//! The links a Markdown file holds to other items: Markdown links and definitions, wiki links and embeds, the heading a link file points to, and the paths in its header. `linked-from:` reads all but the last.

use crate::model::LinkTarget;
use crate::text::parse_link_file_text;
use percent_encoding::percent_decode_str;
use pulldown_cmark::{CodeBlockKind, Event, LinkType, Options, Parser, Tag, TagEnd};
use regex::Regex;
use saphyr_parser::{Event as Yaml, Parser as YamlParser};
use std::ops::Range;
use std::sync::LazyLock;

static SCHEME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[a-zA-Z][a-zA-Z0-9+.-]*:").unwrap());
static ESCAPED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r##"\\([!"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~])"##).unwrap());

pub struct Reference {
    pub kind: &'static str,
    pub target: String,
}

pub fn heading_link(source: &str) -> Vec<Reference> {
    match parse_link_file_text(source).and_then(|link| link.target) {
        Some(LinkTarget::OriHeading { entry_path, .. }) => vec![Reference { kind: "ori-heading-link", target: entry_path }],
        _ => vec![],
    }
}

pub fn markdown(source_path: &str, source: &str) -> Vec<Reference> {
    let start = body_start(source);
    let body = &source[start..];
    let mut references = Vec::new();
    let mut excluded: Vec<(usize, usize)> = Vec::new();
    if body.contains("](") || body.contains("]:") || body.contains("[[") {
        let parser = Parser::new_ext(body, Options::empty());
        let definitions: Vec<String> = parser.reference_definitions().iter().map(|(_, definition)| definition.dest.to_string()).collect();
        for (event, range) in parser.into_offset_iter() {
            match event {
                Event::Start(Tag::Link { link_type: LinkType::Inline, dest_url, .. }) | Event::Start(Tag::Image { link_type: LinkType::Inline, dest_url, .. }) => {
                    references.extend(resolve(source_path, &dest_url).map(|target| Reference { kind: "markdown-link", target }));
                }
                Event::Code(_) | Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(_) | CodeBlockKind::Indented)) => excluded.push((start + range.start, start + range.end)),
                _ => {}
            }
        }
        references.extend(definitions.iter().filter_map(|dest| resolve(source_path, dest)).map(|target| Reference { kind: "markdown-definition", target }));
    }
    let _ = TagEnd::Paragraph;
    references.extend(wiki_links(source, start, &excluded));
    references.extend(header_values(source).iter().filter_map(|(_, value)| header_path(value)).map(|path| Reference { kind: "header-path", target: path.to_string() }));
    references
}

/// The path a header value is as a whole, from the workspace's root, with or without a leading slash and a heading. It has a folder in it, since a single word is as likely a status or a title. Whether something is there is for the reader to check.
pub fn header_path(value: &str) -> Option<&str> {
    let path = value.split('#').next()?;
    let path = path.strip_prefix('/').unwrap_or(path);
    (path.contains('/') && !path.ends_with('/') && valid_workspace_path(path)).then_some(path)
}

/// The values in a file's header that are text on one line, and where each stands with its quotes. None when the header is not valid YAML.
pub fn header_values(source: &str) -> Vec<(Range<usize>, String)> {
    let end = body_start(source);
    let start = source[..end].find('\n').map_or(0, |line| line + 1);
    let header = &source[start..end];
    let byte = |index: usize| start + header.char_indices().nth(index).map_or(header.len(), |(at, _)| at);
    // A parser that panics must not end the walk of the workspace.
    let events = std::panic::catch_unwind(|| YamlParser::new_from_str(header).collect::<Result<Vec<_>, _>>());
    let scalars = events.into_iter().flatten().flatten().filter_map(|(event, span)| match event {
        Yaml::Scalar(value, ..) if span.start.line() == span.end.line() => Some((byte(span.start.index())..byte(span.end.index()), value.into_owned())),
        _ => None,
    });
    // A key is followed by a colon, which no value is.
    scalars.filter(|(at, _)| !source[at.end..].trim_start_matches(' ').starts_with(':')).collect()
}

fn body_start(source: &str) -> usize {
    let bom = if source.starts_with('\u{feff}') { '\u{feff}'.len_utf8() } else { 0 };
    let rest = &source[bom..];
    if !rest.starts_with("---\n") && !rest.starts_with("---\r\n") {
        return 0;
    }
    let mut offset = bom + rest.find('\n').unwrap() + 1;
    while offset <= source.len() {
        let end = source[offset..].find('\n').map_or(source.len(), |index| offset + index);
        let line = source[offset..end].trim_end_matches('\r');
        if line == "---" || line == "..." {
            return if end == source.len() { source.len() } else { end + 1 };
        }
        if end == source.len() {
            break;
        }
        offset = end + 1;
    }
    0
}

fn wiki_links(source: &str, start: usize, excluded: &[(usize, usize)]) -> Vec<Reference> {
    let bytes = source.as_bytes();
    let mut references = Vec::new();
    let mut offset = start;
    while offset + 1 < bytes.len() {
        if let Some((_, end)) = excluded.iter().find(|(from, to)| offset >= *from && offset < *to) {
            offset = *end;
            continue;
        }
        if bytes[offset] != b'[' || bytes[offset + 1] != b'[' || escaped(bytes, offset) {
            offset += 1;
            continue;
        }
        let Some(close) = wiki_close(bytes, offset + 2) else {
            offset += 1;
            continue;
        };
        let body = &source[offset + 2..close];
        let target = unescaped_index(body, '|').map_or(body, |alias| &body[..alias]);
        let path = unescaped_index(target, '#').map_or(target, |fragment| &target[..fragment]).trim();
        if valid_workspace_path(path) {
            references.push(Reference { kind: if offset > 0 && bytes[offset - 1] == b'!' { "wiki-embed" } else { "wiki-link" }, target: path.to_string() });
        }
        offset = close + 2;
    }
    references
}

fn wiki_close(bytes: &[u8], from: usize) -> Option<usize> {
    let mut offset = from;
    while offset + 1 < bytes.len() {
        if bytes[offset] == b'\n' || bytes[offset] == b'\r' {
            return None;
        }
        if bytes[offset] == b']' && bytes[offset + 1] == b']' && !escaped(bytes, offset) {
            return Some(offset);
        }
        offset += 1;
    }
    None
}

fn escaped(bytes: &[u8], index: usize) -> bool {
    bytes[..index].iter().rev().take_while(|byte| **byte == b'\\').count() % 2 == 1
}

fn unescaped_index(text: &str, wanted: char) -> Option<usize> {
    text.char_indices().find(|(index, c)| *c == wanted && !escaped(text.as_bytes(), *index)).map(|(index, _)| index)
}

/// The workspace path a Markdown destination names, relative to the file that holds it; none for anchors, other schemes and anything outside the workspace.
fn resolve(source_path: &str, raw: &str) -> Option<String> {
    let path = ['#', '?'].iter().filter_map(|c| unescaped_index(raw, *c)).min().map_or(raw, |at| &raw[..at]);
    let unescaped = ESCAPED.replace_all(path, "$1").into_owned();
    let decoded = percent_decode_str(&unescaped).decode_utf8().map_or(unescaped.clone(), |text| text.into_owned());
    let decoded = decoded.trim();
    if decoded.is_empty() || decoded.starts_with('#') || decoded.starts_with("//") || SCHEME.is_match(decoded) {
        return None;
    }
    let normalized = match decoded.strip_prefix('/') {
        Some(rooted) => normalize(rooted),
        None => {
            let directory = source_path.rfind('/').map_or(".", |index| &source_path[..index]);
            normalize(&format!("{directory}/{decoded}"))
        }
    };
    valid_workspace_path(&normalized).then(|| normalized.trim_end_matches('/').to_string())
}

fn valid_workspace_path(value: &str) -> bool {
    !value.is_empty() && !value.starts_with('/') && !value.contains('\0') && normalize(value) == value.trim_end_matches('/') && normalize(value) != ".." && !normalize(value).starts_with("../")
}

/// `path.posix.normalize`.
fn normalize(path: &str) -> String {
    if path.is_empty() {
        return ".".into();
    }
    let absolute = path.starts_with('/');
    let mut stack: Vec<&str> = Vec::new();
    for segment in path.split('/') {
        match segment {
            "" | "." => {}
            ".." if stack.last().is_some_and(|last| *last != "..") => {
                stack.pop();
            }
            ".." if absolute => {}
            other => stack.push(other),
        }
    }
    let mut result = stack.join("/");
    if result.is_empty() {
        result = if absolute { "/".into() } else { ".".into() };
    }
    if path.ends_with('/') && !result.ends_with('/') {
        result.push('/');
    }
    if absolute && !result.starts_with('/') {
        result.insert(0, '/');
    }
    result
}
