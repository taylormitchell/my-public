//! Labels and links: how an entry's text reads, and how link files and URIs parse.

use crate::model::{EntryKind, Item, Link, LinkMetadata, LinkTarget};
use percent_encoding::percent_decode_str;
use regex::Regex;
use std::sync::LazyLock;
use url::Url;

static INLINE_LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[\[([^\[\]\n]+)\]\]").unwrap());
static TITLE_LINK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[\[([^\[\]\n|]+)(?:\|([^\[\]\n]*))?\]\]|\[([^\[\]\n]+)\]\(([^()\s]+)\)").unwrap());
static WHITESPACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());
static SESSION_ID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^ses_[A-Za-z0-9]+$").unwrap());
static SERVER_ID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$").unwrap());
static SQLITE_URI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^sqlite://([^/?#]+)(/.*)$").unwrap());

pub enum DirectoryText {
    Text,
    Heading { level: usize, text: String },
}

pub fn parse_directory_text(value: &str) -> DirectoryText {
    let level = value.chars().take_while(|c| *c == '#').count();
    if !(1..=6).contains(&level) {
        return DirectoryText::Text;
    }
    let rest = &value[level..];
    if rest.is_empty() {
        return DirectoryText::Heading { level, text: String::new() };
    }
    let trimmed = rest.trim_start_matches(|c: char| c.is_whitespace() && c != '\n' && c != '\r');
    if trimmed.len() == rest.len() || trimmed.contains(['\n', '\r']) {
        return DirectoryText::Text;
    }
    DirectoryText::Heading { level, text: trimmed.trim_end().to_string() }
}

pub fn text_item_editor_text(value: &str) -> String {
    let normalized = value.replace("\r\n", "\n").replace('\r', "\n");
    normalized.strip_suffix('\n').unwrap_or(&normalized).to_string()
}

pub fn inline_item_link_label(path: &str) -> &str {
    let path = path.strip_suffix('/').unwrap_or(path);
    &path[path.rfind('/').map_or(0, |index| index + 1)..]
}

fn render_inline_item_links(value: &str) -> String {
    INLINE_LINK.replace_all(value, |caps: &regex::Captures| inline_item_link_label(&caps[1]).to_string()).into_owned()
}

pub fn rendered_directory_text(value: &str) -> String {
    let text = match parse_directory_text(value) {
        DirectoryText::Heading { level, text } => format!("{} {}", "#".repeat(level), text),
        DirectoryText::Text => WHITESPACE.replace_all(value, " ").into_owned(),
    };
    render_inline_item_links(&text)
}

/// A todo title as plain text: each link shows only its label.
pub fn plain_title_text(value: &str) -> String {
    TITLE_LINK
        .replace_all(value, |caps: &regex::Captures| match caps.get(1) {
            Some(path) => {
                let label = caps.get(2).map(|m| m.as_str().trim()).unwrap_or("");
                if label.is_empty() { inline_item_link_label(path.as_str().trim()).to_string() } else { label.to_string() }
            }
            None => caps[3].to_string(),
        })
        .into_owned()
}

fn decode(value: &str) -> Option<String> {
    percent_decode_str(value).decode_utf8().ok().map(|decoded| decoded.into_owned())
}

pub fn remote_link_path(uri: &str) -> Option<String> {
    if let Some(path) = uri.strip_prefix("dropbox:").filter(|_| uri.starts_with("dropbox:/")) {
        return decode(path);
    }
    SQLITE_URI.captures(uri).and_then(|caps| decode(&caps[2]))
}

fn display_entry_text(item: &Item) -> String {
    let uses_title = item.entry_kind == EntryKind::Directory
        || item.item_type == "comment"
        || item.link.as_ref().is_some_and(|link| link.target.is_some());
    let name = match &item.link {
        Some(link) if remote_link_path(&link.uri).is_some() => item.name.strip_suffix(".uri").unwrap_or(&item.name).to_string(),
        _ => item.name.clone(),
    };
    let title = item.title.as_deref().filter(|_| uses_title).map(|title| plain_title_text(title).trim().to_string()).filter(|t| !t.is_empty());
    title.or(Some(name).filter(|name| !name.is_empty())).unwrap_or_else(|| ".".into())
}

pub fn rendered_entry_text(entry: &Item, target: Option<&Item>) -> String {
    let symlink = entry.entry_kind == EntryKind::Symlink;
    let subject = if symlink && target.is_none_or(|t| t.item_type != "todo") { entry } else { target.unwrap_or(entry) };
    let folder_symlink = symlink && target.is_some_and(|t| t.item_type == "folder");
    let slash = if subject.item_type == "folder" || folder_symlink { "/" } else { "" };
    let label = format!("{}{slash}", display_entry_text(subject));
    if !symlink {
        return label;
    }
    let destination = match entry.target_path.as_deref() {
        None => "[unavailable]",
        Some("") => ".",
        Some(path) => path,
    };
    format!("{label}  -> {destination}")
}

fn valid_item_path(path: &str, allow_empty: bool) -> bool {
    if allow_empty && path.is_empty() {
        return true;
    }
    !path.is_empty() && !path.starts_with('/') && !path.contains(['\\', '\0']) && path.split('/').all(|part| !part.is_empty() && part != "." && part != "..")
}

fn parent_path(path: &str) -> &str {
    path.rfind('/').map_or("", |index| &path[..index])
}

fn is_comment_folder(path: &str) -> bool {
    let base = path.rsplit('/').next().unwrap_or("");
    base == "log" || (base == "comments" && parent_path(path).rsplit('/').next() == Some(".ori"))
}

pub fn is_comment_path(path: &str) -> bool {
    path.ends_with(".md") && !parent_path(path).is_empty() && is_comment_folder(parent_path(path))
}

pub(crate) fn comment_directory_path(path: &str) -> &str {
    let folder = parent_path(path);
    if folder.rsplit('/').next() == Some("log") { parent_path(folder) } else { parent_path(parent_path(folder)) }
}

pub fn is_comment_folder_path(path: &str) -> bool {
    is_comment_folder(path)
}

/// A link URI as the item model reads it: an OpenCode session, an Ori heading, or any other URI.
pub fn parse_link(input: &str) -> Option<Link> {
    let uri = input.trim();
    if uri.is_empty() || uri.chars().any(char::is_whitespace) {
        return None;
    }
    let url = Url::parse(uri).ok()?;
    let other = || Link { uri: uri.to_string(), target: None, metadata: vec![] };
    match url.scheme() {
        "ori" => parse_heading_link(&url, uri),
        "opencode-session" | "opencode" => {
            let hostname = url.host_str().unwrap_or("");
            if !url.username().is_empty()
                || url.password().is_some()
                || url.port().is_some()
                || url.query().is_some_and(|q| !q.is_empty())
                || url.fragment().is_some_and(|f| !f.is_empty())
                || !SERVER_ID.is_match(hostname)
            {
                return None;
            }
            let segments: Vec<&str> = url.path().split('/').filter(|s| !s.is_empty()).collect();
            let session = if url.scheme() == "opencode-session" {
                (segments.len() == 1).then(|| segments[0])
            } else if hostname == "session" {
                (segments.len() == 1).then(|| segments[0])
            } else {
                (segments.first() == Some(&"session") && segments.len() == 2).then(|| segments[1])
            }?;
            SESSION_ID.is_match(session).then(|| Link {
                uri: format!("opencode://session/{session}"),
                target: Some(LinkTarget::OpencodeSession { session_id: session.to_string() }),
                metadata: vec![],
            })
        }
        _ => Some(other()),
    }
}

fn parse_heading_link(url: &Url, uri: &str) -> Option<Link> {
    let hash = url.fragment().filter(|f| !f.is_empty())?;
    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() || url.host().is_some() || url.query().is_some() {
        return None;
    }
    let directory_path = decode(url.path().trim_start_matches('/')).unwrap_or_default();
    let entry_path = decode(hash).unwrap_or_default();
    let ok = valid_item_path(&directory_path, true)
        && valid_item_path(&entry_path, false)
        && entry_path.ends_with(".md")
        && (parent_path(&entry_path) == directory_path || (is_comment_path(&entry_path) && comment_directory_path(&entry_path) == directory_path));
    ok.then(|| Link { uri: uri.to_string(), target: Some(LinkTarget::OriHeading { directory_path, entry_path }), metadata: vec![] })
}

/// A link file in `text/uri-list` form (LNK-12): the link is its first line that is neither blank nor a `#` comment, and each `# key: value` comment, before or after it, is metadata. Lines of one key join with `\n` in order; other comments are ignored.
pub fn parse_link_file_text(source: &str) -> Option<Link> {
    let mut uri = None;
    let mut metadata: Vec<LinkMetadata> = vec![];
    for line in source.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if let Some(comment) = line.strip_prefix('#') {
            let Some((key, value)) = metadata_line(comment) else { continue };
            match metadata.iter_mut().find(|field| field.key == key) {
                Some(field) => {
                    field.value.push('\n');
                    field.value.push_str(value);
                }
                None => metadata.push(LinkMetadata { key, value: value.to_string() }),
            }
        } else if uri.is_none() && !line.trim().is_empty() {
            uri = Some(line.trim());
        }
    }
    let mut link = parse_link(uri?)?;
    link.metadata = metadata;
    Some(link)
}

/// `key: value` after a comment's `#`: the key is letters, digits, `-` and `_`, read in lower case, and one space after the `#` and after the colon is dropped.
fn metadata_line(comment: &str) -> Option<(String, &str)> {
    let (key, value) = comment.strip_prefix(' ').unwrap_or(comment).split_once(':')?;
    let valid = !key.is_empty() && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    valid.then(|| (key.to_ascii_lowercase(), value.strip_prefix(' ').unwrap_or(value)))
}

/// The text of a link file (LNK-12): the URI line first, then `# key: value` for each line of each value; empty values are left out.
pub fn link_file_text(uri: &str, metadata: &[LinkMetadata]) -> String {
    let mut text = format!("{}\n", uri.trim());
    for LinkMetadata { key, value } in metadata.iter().filter(|field| !field.value.is_empty()) {
        for line in value.replace("\r\n", "\n").replace('\r', "\n").split('\n') {
            text.push_str(&if line.is_empty() { format!("# {key}:\n") } else { format!("# {key}: {line}\n") });
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    fn field(key: &str, value: &str) -> LinkMetadata {
        LinkMetadata { key: key.into(), value: value.into() }
    }

    #[test]
    fn reads_an_old_one_line_file() {
        let link = parse_link_file_text("https://example.com/a\n").unwrap();
        assert_eq!(link.uri, "https://example.com/a");
        assert!(link.metadata.is_empty());
        assert_eq!(parse_link_file_text("https://example.com/#section").unwrap().uri, "https://example.com/#section");
        assert_eq!(parse_link_file_text("# only a comment\n"), None);
    }

    #[test]
    fn reads_metadata_before_and_after_the_uri() {
        let link = parse_link_file_text("# title: Quote Leap\nhttps://example.com/a\n# description: A post\n# saved from the web\n").unwrap();
        assert_eq!(link.uri, "https://example.com/a");
        assert_eq!(link.metadata, vec![field("title", "Quote Leap"), field("description", "A post")]);
    }

    #[test]
    fn joins_a_multi_line_selection() {
        let link = parse_link_file_text("https://example.com/a\n# selection: first line\n# selection:\n# selection:   indented\n# note: n\n").unwrap();
        assert_eq!(link.metadata, vec![field("selection", "first line\n\n  indented"), field("note", "n")]);
    }

    #[test]
    fn keeps_hashes_and_colons_inside_values() {
        let link = parse_link_file_text("https://example.com/#top\n# title: C# tips: part #2\n# Note to self: not metadata\n").unwrap();
        assert_eq!(link.uri, "https://example.com/#top");
        assert_eq!(link.metadata, vec![field("title", "C# tips: part #2")]);
    }

    #[test]
    fn skips_blank_lines_and_reads_crlf() {
        let link = parse_link_file_text("\r\n# Title: Page\r\n\r\n  https://example.com/a  \r\n\r\n# selection: one\r\n# selection: two\r\nhttps://example.com/b\r\n").unwrap();
        assert_eq!(link.uri, "https://example.com/a");
        assert_eq!(link.metadata, vec![field("title", "Page"), field("selection", "one\ntwo")]);
    }

    #[test]
    fn writes_the_uri_first_and_round_trips() {
        let metadata = vec![field("title", "C# tips"), field("description", ""), field("selection", "a\r\n\n# b"), field("note", "x: y")];
        let text = link_file_text("https://example.com/a", &metadata);
        assert_eq!(text, "https://example.com/a\n# title: C# tips\n# selection: a\n# selection:\n# selection: # b\n# note: x: y\n");
        let link = parse_link_file_text(&text).unwrap();
        assert_eq!(link.metadata, vec![field("title", "C# tips"), field("selection", "a\n\n# b"), field("note", "x: y")]);
    }
}
