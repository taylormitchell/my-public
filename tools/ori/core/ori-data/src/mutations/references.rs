//! Reference rewrites for a move or rename: Markdown links and definitions, wiki links, paths in headers, query path references, Ori heading
//! link files and symlink targets are rewritten so they follow the moved item (ARCHITECTURE, "Link Wire Formats").

use super::{exists, yaml_scalar};
use crate::engine::{io, Engine};
use crate::index::references::{header_path, header_values};
use crate::model::*;
use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use regex::Regex;
use serde_json::Value;
use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, PartialEq)]
pub struct PathMapping {
    pub old_path: String,
    pub new_path: String,
}

/// A lookup that finds nothing, for reversals that restore the references themselves.
pub struct NoReferences;

impl ReferenceLookup for NoReferences {
    fn sources_for_move(&self, _old_path: &str) -> Result<Vec<String>> {
        Ok(vec![])
    }
}

/// Finds the sources that may hold a reference to, or relative to, a moved path. The reference index (phase Q) implements it
/// with a lookup; `WalkReferences` reads the whole workspace, which is enough to test without an index.
pub trait ReferenceLookup {
    /// Source paths (Markdown files, link files, directory metadata files, symlinks) that refer to `old_path` or anything under
    /// it, plus sources under `old_path` that hold relative references or are symlinks. A superset is fine: the rewrite skips
    /// what does not change.
    fn sources_for_move(&self, old_path: &str) -> Result<Vec<String>>;
}

pub struct WalkReferences<'a>(pub &'a Engine);

impl ReferenceLookup for WalkReferences<'_> {
    fn sources_for_move(&self, _old_path: &str) -> Result<Vec<String>> {
        let mut sources = vec![];
        self.0.walk_sources("", &mut sources)?;
        sources.sort();
        Ok(sources)
    }
}

#[derive(Debug)]
pub struct SourceRewrite {
    pub old_path: String,
    pub new_path: String,
    pub symlink: bool,
    pub original: String,
    pub content: String,
}

#[derive(Debug, Default)]
pub struct ReferencePlan {
    pub mappings: Vec<PathMapping>,
    pub sources: Vec<SourceRewrite>,
}

impl Engine {
    fn walk_sources(&self, dir: &str, out: &mut Vec<String>) -> Result<()> {
        let settings = self.settings();
        for entry in fs::read_dir(self.absolute(dir)).map_err(io)? {
            let entry = entry.map_err(io)?;
            let name = entry.file_name().to_string_lossy().to_string();
            let path = if dir.is_empty() { name.clone() } else { format!("{dir}/{name}") };
            let kind = entry.file_type().map_err(io)?;
            if kind.is_symlink() {
                if !settings.ignores(&path, false) {
                    out.push(path);
                }
            } else if kind.is_dir() {
                if name == ".ori" {
                    for file in ["meta.json"] {
                        if entry.path().join(file).is_file() {
                            out.push(format!("{path}/{file}"));
                        }
                    }
                    if let Ok(comments) = fs::read_dir(entry.path().join("comments")) {
                        for comment in comments.flatten().map(|c| c.file_name().to_string_lossy().to_string()).filter(|n| n.ends_with(".md")) {
                            out.push(format!("{path}/comments/{comment}"));
                        }
                    }
                } else if !settings.ignores(&path, true) {
                    self.walk_sources(&path, out)?;
                }
            } else if kind.is_file() && (name.ends_with(".md") || name.ends_with(".uri") || name == ".ori.json") && !settings.ignores(&path, false) {
                out.push(path);
            }
        }
        Ok(())
    }

    /// Plans every rewrite the mappings need, reading sources before anything moves.
    pub fn prepare_move(&self, lookup: &dyn ReferenceLookup, mappings: Vec<PathMapping>) -> Result<ReferencePlan> {
        let mut mappings: Vec<_> = mappings.into_iter().filter(|m| m.old_path != m.new_path).collect();
        mappings.sort_by_key(|m| std::cmp::Reverse(m.old_path.len()));
        for mapping in mappings.iter().filter(|m| !m.new_path.starts_with(".ori/trash")) {
            self.refuse_in_todo(&self.absolute(crate::mutations::parent_item_path(&mapping.new_path)))?;
            self.refuse_arrival(&self.absolute(&mapping.old_path), &mapping.new_path)?;
        }
        let mut paths = std::collections::BTreeSet::new();
        for mapping in &mappings {
            paths.extend(lookup.sources_for_move(&mapping.old_path)?);
        }
        let mut sources = vec![];
        for path in paths {
            let absolute = self.absolute(&path);
            let new_path = map_path(&path, &mappings);
            let Ok(stat) = fs::symlink_metadata(&absolute) else { continue };
            if stat.file_type().is_symlink() {
                let raw = fs::read_link(&absolute).map_err(io)?;
                let raw = raw.to_string_lossy().to_string();
                let abs_target = if raw.starts_with('/') { normalize_abs(Path::new(&raw)) } else { normalize_abs(&absolute.parent().unwrap().join(&raw)) };
                let target_path = workspace_path(&self.root, &abs_target);
                let new_target = target_path.as_ref().map(|target| map_path(target, &mappings));
                let new_abs_target = match &new_target {
                    Some(target) if target.is_empty() => self.root.clone(),
                    Some(target) => self.root.join(target),
                    None => abs_target.clone(),
                };
                if new_path == path && new_abs_target == abs_target {
                    continue;
                }
                let content = if raw.starts_with('/') {
                    new_abs_target.to_string_lossy().to_string()
                } else {
                    let new_dir = self.absolute(&new_path).parent().unwrap().to_path_buf();
                    let relative = relative_path(&new_dir, &new_abs_target);
                    if relative.is_empty() { ".".into() } else { relative }
                };
                if content != raw {
                    sources.push(SourceRewrite { old_path: path, new_path, symlink: true, original: raw, content });
                }
                continue;
            }
            if !stat.is_file() {
                continue;
            }
            let Ok(text) = fs::read_to_string(&absolute) else { continue };
            let content = rewrite_text(&path, &new_path, &text, &mappings, |target| exists(&self.absolute(target)));
            if content != text && !self.writes_in_todo(&path, &content) {
                sources.push(SourceRewrite { old_path: path, new_path, symlink: false, original: text, content });
            }
        }
        Ok(ReferencePlan { mappings, sources })
    }

    /// Writes the planned rewrites at the sources' new paths; call after the entry has moved.
    pub fn apply_references(&self, plan: &ReferencePlan) -> Result<()> {
        self.apply_sources(plan, |_| true)
    }

    /// The sources the plan leaves where they are (a query folder whose `/path` slots follow a move) and the ones that move with the entries, separately, so a batch can rewrite the first before the moves edit the same files' order.
    pub(crate) fn apply_sources(&self, plan: &ReferencePlan, wanted: impl Fn(bool) -> bool) -> Result<()> {
        for source in plan.sources.iter().filter(|source| wanted(source.old_path == source.new_path)) {
            let absolute = self.absolute(&source.new_path);
            if source.symlink {
                self.replace_symlink(&absolute, &source.content)?;
            } else {
                self.note_reference(&source.new_path);
                self.write_atomic(&absolute, source.content.as_bytes())?;
            }
        }
        Ok(())
    }
}

fn path_within(path: &str, parent: &str) -> bool {
    path == parent || path.strip_prefix(parent).is_some_and(|rest| rest.starts_with('/'))
}

pub fn map_path(path: &str, mappings: &[PathMapping]) -> String {
    match mappings.iter().find(|m| path_within(path, &m.old_path)) {
        Some(m) => format!("{}{}", m.new_path, &path[m.old_path.len()..]),
        None => path.to_string(),
    }
}

fn normalize_abs(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn workspace_path(root: &Path, absolute: &Path) -> Option<String> {
    let relative = absolute.strip_prefix(root).ok()?;
    Some(relative.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"))
}

fn relative_path(from_dir: &Path, to: &Path) -> String {
    let from: Vec<_> = from_dir.components().collect();
    let to: Vec<_> = to.components().collect();
    let common = from.iter().zip(&to).take_while(|(a, b)| a == b).count();
    let mut parts: Vec<String> = vec!["..".into(); from.len() - common];
    parts.extend(to[common..].iter().map(|c| c.as_os_str().to_string_lossy().to_string()));
    parts.join("/")
}

fn posix_relative(from_dir: &str, to: &str) -> String {
    let from: Vec<&str> = from_dir.split('/').filter(|p| !p.is_empty() && *p != ".").collect();
    let to: Vec<&str> = to.split('/').filter(|p| !p.is_empty()).collect();
    let common = from.iter().zip(&to).take_while(|(a, b)| a == b).count();
    let mut parts: Vec<&str> = vec![".."; from.len() - common];
    parts.extend(&to[common..]);
    parts.join("/")
}

fn dirname(path: &str) -> &str {
    path.rfind('/').map_or("", |index| &path[..index])
}

struct Occurrence {
    kind: Kind,
    raw: String,
    target: Option<String>,
    start: usize,
    end: usize,
}

#[derive(PartialEq, Clone, Copy)]
enum Kind {
    MarkdownLink,
    Wiki,
    Header,
    QueryPath,
    QueryOrder,
    Heading,
}

fn is_metadata(path: &str) -> bool {
    path.ends_with(".ori/meta.json") || path.ends_with(".ori.json")
}

fn valid_workspace_path(value: &str) -> bool {
    !value.is_empty() && !value.starts_with('/') && !value.ends_with('/') && !value.contains('\0') && value.trim_end_matches('/').split('/').all(|part| !part.is_empty() && part != "." && part != "..")
}

fn normalize_relative(joined: &str) -> String {
    let mut parts: Vec<&str> = vec![];
    for part in joined.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                if parts.last().is_some_and(|last| *last != "..") {
                    parts.pop();
                } else {
                    parts.push("..");
                }
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

fn split_destination(raw: &str) -> (&str, &str) {
    let bytes = raw.as_bytes();
    for (index, byte) in bytes.iter().enumerate() {
        if (*byte == b'#' || *byte == b'?') && !escaped(raw, index) {
            return (&raw[..index], &raw[index..]);
        }
    }
    (raw, "")
}

fn escaped(value: &str, index: usize) -> bool {
    value.as_bytes()[..index].iter().rev().take_while(|b| **b == b'\\').count() % 2 == 1
}

fn decode_markdown_path(value: &str) -> String {
    let unescaped = Regex::new(r##"\\([!"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~])"##).unwrap().replace_all(value, "$1").into_owned();
    percent_decode_str(&unescaped).decode_utf8().map(|d| d.into_owned()).unwrap_or(unescaped)
}

const ENCODE: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.').remove(b'!').remove(b'~').remove(b'*').remove(b'\'').remove(b'(').remove(b')');

fn encode_markdown_path(value: &str) -> String {
    value.split('/').map(|segment| utf8_percent_encode(segment, ENCODE).to_string()).collect::<Vec<_>>().join("/")
}

fn resolve_markdown_target(source_path: &str, raw: &str) -> Option<String> {
    let (path, _) = split_destination(raw);
    let decoded = decode_markdown_path(path);
    let decoded = decoded.trim();
    if decoded.is_empty() || decoded.starts_with('#') || decoded.starts_with("//") || Regex::new(r"^[a-zA-Z][a-zA-Z0-9+.-]*:").unwrap().is_match(decoded) {
        return None;
    }
    let normalized = match decoded.strip_prefix('/') {
        Some(rest) => normalize_relative(rest),
        None => normalize_relative(&format!("{}/{}", dirname(source_path), decoded)),
    };
    (!decoded.ends_with('/') && valid_workspace_path(&normalized)).then_some(normalized)
}

fn body_start(source: &str) -> usize {
    let bom = if source.starts_with('\u{feff}') { 3 } else { 0 };
    if !source[bom..].starts_with("---\n") && !source[bom..].starts_with("---\r\n") {
        return 0;
    }
    let delimiter_end = source[bom..].find('\n').map_or(source.len(), |i| bom + i + 1);
    let close = Regex::new(r"(?m)^(?:---|\.\.\.)\r?$").unwrap();
    match close.find_at(source, delimiter_end) {
        Some(found) => source[found.start()..].find('\n').map_or(source.len(), |i| found.start() + i + 1),
        None => 0,
    }
}

/// Byte ranges of fenced code blocks and inline code spans, which hold no links.
fn code_ranges(source: &str, from: usize) -> Vec<(usize, usize)> {
    let mut ranges = vec![];
    let mut offset = from;
    let mut fence: Option<(usize, char, usize)> = None;
    for line in source[from..].split_inclusive('\n') {
        let trimmed = line.trim_start_matches(' ');
        let indent = line.len() - trimmed.len();
        let marker = trimmed.chars().next().filter(|c| *c == '`' || *c == '~');
        let run = marker.map_or(0, |m| trimmed.chars().take_while(|c| *c == m).count());
        match fence {
            None if indent < 4 && run >= 3 => fence = Some((offset, marker.unwrap(), run)),
            Some((start, m, len)) if indent < 4 && marker == Some(m) && run >= len && trimmed[run..].trim().is_empty() => {
                ranges.push((start, offset + line.len()));
                fence = None;
            }
            _ => {}
        }
        offset += line.len();
    }
    if let Some((start, _, _)) = fence {
        ranges.push((start, source.len()));
    }
    let bytes = source.as_bytes();
    let mut index = from;
    while index < bytes.len() {
        if bytes[index] != b'`' {
            index += 1;
            continue;
        }
        let run = bytes[index..].iter().take_while(|b| **b == b'`').count();
        let mut search = index + run;
        let mut closing = None;
        while search < bytes.len() {
            if bytes[search] == b'`' {
                let length = bytes[search..].iter().take_while(|b| **b == b'`').count();
                if length == run {
                    closing = Some(search + length);
                    break;
                }
                search += length;
            } else {
                search += 1;
            }
        }
        match closing {
            Some(end) => {
                if !ranges.iter().any(|(s, e)| index >= *s && index < *e) {
                    ranges.push((index, end));
                }
                index = end;
            }
            None => index += run,
        }
    }
    ranges.sort();
    ranges
}

fn in_ranges(ranges: &[(usize, usize)], position: usize) -> bool {
    ranges.iter().any(|(s, e)| position >= *s && position < *e)
}

fn markdown_references(source_path: &str, source: &str) -> Vec<Occurrence> {
    let start = body_start(source);
    let excluded = code_ranges(source, start);
    let mut found = vec![];
    let inline = Regex::new(r"\]\(\s*(<[^>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)").unwrap();
    for capture in inline.captures_iter(&source[start..]) {
        let group = capture.get(1).unwrap();
        let (mut s, mut e) = (start + group.start(), start + group.end());
        if source[s..e].starts_with('<') && source[s..e].ends_with('>') {
            s += 1;
            e -= 1;
        }
        if in_ranges(&excluded, s) || s == e {
            continue;
        }
        let raw = source[s..e].to_string();
        found.push(Occurrence { kind: Kind::MarkdownLink, target: resolve_markdown_target(source_path, &raw), raw, start: s, end: e });
    }
    let definition = Regex::new(r"(?m)^ {0,3}\[[^\]\n]+\]:[ \t]*(<[^>\n]*>|\S+)").unwrap();
    for capture in definition.captures_iter(&source[start..]) {
        let group = capture.get(1).unwrap();
        let (mut s, mut e) = (start + group.start(), start + group.end());
        if source[s..e].starts_with('<') && source[s..e].ends_with('>') {
            s += 1;
            e -= 1;
        }
        if in_ranges(&excluded, s) {
            continue;
        }
        let raw = source[s..e].to_string();
        found.push(Occurrence { kind: Kind::MarkdownLink, target: resolve_markdown_target(source_path, &raw), raw, start: s, end: e });
    }
    let mut offset = start;
    while offset + 1 < source.len() {
        let Some(index) = source[offset..].find("[[") else { break };
        let at = offset + index;
        if in_ranges(&excluded, at) || escaped(source, at) {
            offset = at + 2;
            continue;
        }
        let Some(close) = find_wiki_close(source, at + 2) else {
            offset = at + 2;
            continue;
        };
        let raw_body = &source[at + 2..close];
        let target = find_unescaped(raw_body, '|').map_or(raw_body, |i| &raw_body[..i]);
        let path = find_unescaped(target, '#').map_or(target, |i| &target[..i]).trim();
        if !path.is_empty() && valid_workspace_path(path) {
            let lead = target.len() - target.trim_start().len();
            let s = at + 2 + lead;
            found.push(Occurrence { kind: Kind::Wiki, raw: target.trim().to_string(), target: Some(path.to_string()), start: s, end: s + target.trim().len() });
        }
        offset = close + 2;
    }
    found.extend(header_values(source).into_iter().filter_map(|(at, raw)| Some(Occurrence { kind: Kind::Header, target: Some(header_path(&raw)?.to_string()), raw, start: at.start, end: at.end })));
    found.sort_by_key(|o| o.start);
    found
}

fn find_wiki_close(source: &str, from: usize) -> Option<usize> {
    let bytes = source.as_bytes();
    let mut offset = from;
    while offset + 1 < bytes.len() {
        if bytes[offset] == b'\n' || bytes[offset] == b'\r' {
            return None;
        }
        if bytes[offset] == b']' && bytes[offset + 1] == b']' && !escaped(source, offset) {
            return Some(offset);
        }
        offset += 1;
    }
    None
}

fn find_unescaped(value: &str, character: char) -> Option<usize> {
    value.char_indices().find(|(index, c)| *c == character && !escaped(value, *index)).map(|(index, _)| index)
}

fn metadata_references(source: &str) -> Vec<Occurrence> {
    let Ok(Value::Object(fields)) = serde_json::from_str::<Value>(source) else { return vec![] };
    if !fields.get("query").is_some_and(Value::is_string) && fields.get("type").and_then(Value::as_str) != Some("query") {
        return vec![];
    }
    let mut found = vec![];
    if let (Some(Value::Array(order)), Some(property)) = (fields.get("order"), Regex::new(r#""order"\s*:\s*\["#).unwrap().find(source)) {
        let open = property.end() - 1;
        let mut depth = 0;
        let mut in_string = false;
        let mut escape = false;
        let mut end = None;
        for (index, byte) in source.bytes().enumerate().skip(open) {
            if in_string {
                if escape { escape = false } else if byte == b'\\' { escape = true } else if byte == b'"' { in_string = false }
                continue;
            }
            match byte {
                b'"' => in_string = true,
                b'[' => depth += 1,
                b']' => {
                    depth -= 1;
                    if depth == 0 {
                        end = Some(index);
                        break;
                    }
                }
                _ => {}
            }
        }
        if let Some(end) = end {
            let strings = Regex::new(r#""(?:\\.|[^"\\])*""#).unwrap();
            for (index, found_string) in strings.find_iter(&source[open + 1..end]).enumerate() {
                if let Some(Value::String(value)) = order.get(index) {
                    if value.starts_with('/') && valid_workspace_path(&value[1..]) {
                        let s = open + 1 + found_string.start() + 1;
                        found.push(Occurrence { kind: Kind::QueryOrder, raw: value.clone(), target: Some(value[1..].to_string()), start: s, end: open + 1 + found_string.end() - 1 });
                    }
                }
            }
        }
    }
    if let Some(Value::String(query)) = fields.get("query") {
        if let Some(property) = Regex::new(r#""query"\s*:\s*("(?:\\.|[^"\\])*")"#).unwrap().captures(source) {
            let group = property.get(1).unwrap();
            let query_start = group.start() + 1;
            let token = Regex::new(r#"(?:^|\s)-?(?:path|directory|linked-from):([^\s"']+)"#).unwrap();
            // Offsets are found in the decoded query, then in the raw JSON text by searching the token's escaped form.
            let raw_query = &source[group.start() + 1..group.end() - 1];
            let mut search_from = 0;
            for capture in token.captures_iter(query) {
                let target = capture.get(1).unwrap().as_str();
                if !valid_workspace_path(target) {
                    continue;
                }
                let escaped_target = serde_json::to_string(target).unwrap();
                let escaped_target = &escaped_target[1..escaped_target.len() - 1];
                if let Some(position) = raw_query[search_from..].find(escaped_target) {
                    let s = query_start + search_from + position;
                    found.push(Occurrence { kind: Kind::QueryPath, raw: target.to_string(), target: Some(target.to_string()), start: s, end: s + escaped_target.len() });
                    search_from += position + escaped_target.len();
                }
            }
        }
    }
    found
}

fn heading_reference(source: &str) -> Vec<Occurrence> {
    let mut line_start = 0;
    for line in source.split('\n') {
        let uri = line.trim();
        if !uri.is_empty() && !line.starts_with('#') {
            let start = line_start + line.find(uri).unwrap_or(0);
            return match parse_link(uri) {
                Some(Link { target: Some(LinkTarget::OriHeading { entry_path, .. }), .. }) => vec![Occurrence { kind: Kind::Heading, raw: uri.to_string(), target: Some(entry_path), start, end: start + uri.len() }],
                _ => vec![],
            };
        }
        line_start += line.len() + 1;
    }
    vec![]
}

fn parse_link(input: &str) -> Option<Link> {
    crate::text::parse_link(input)
}

fn json_fragment(value: &str) -> String {
    let encoded = serde_json::to_string(value).unwrap();
    encoded[1..encoded.len() - 1].to_string()
}

fn render_moved(occurrence: &Occurrence, old_source: &str, new_source: &str, new_target: &str) -> String {
    match occurrence.kind {
        Kind::Heading => {
            let newline = if occurrence.raw.ends_with('\n') { "\n" } else { "" };
            let directory = if crate::text::is_comment_path(new_target) { crate::text::comment_directory_path(new_target).to_string() } else { dirname(new_target).to_string() };
            format!("ori:/{}#{}{newline}", directory.split('/').map(encode_query).collect::<Vec<_>>().join("/"), encode_query(new_target))
        }
        Kind::Wiki => {
            let suffix = find_unescaped(&occurrence.raw, '#').map_or("", |i| &occurrence.raw[i..]);
            format!("{new_target}{suffix}")
        }
        Kind::Header => occurrence.raw.replacen(occurrence.target.as_deref().unwrap_or_default(), new_target, 1),
        Kind::QueryPath | Kind::QueryOrder => {
            let value = if occurrence.kind == Kind::QueryOrder { format!("/{new_target}") } else { new_target.to_string() };
            if is_metadata(old_source) { json_fragment(&value) } else { value }
        }
        Kind::MarkdownLink => {
            let (path, suffix) = split_destination(&occurrence.raw);
            let decoded = decode_markdown_path(path);
            let rooted = decoded.starts_with('/');
            let explicit_dot = decoded.starts_with("./");
            let trailing = decoded.ends_with('/');
            let mut rendered = if rooted { format!("/{new_target}") } else { posix_relative(dirname(new_source), new_target) };
            if rendered.is_empty() {
                rendered = ".".into();
            }
            if !rooted && explicit_dot && !rendered.starts_with('.') {
                rendered = format!("./{rendered}");
            }
            if trailing && !rendered.ends_with('/') {
                rendered.push('/');
            }
            format!("{}{suffix}", encode_markdown_path(&rendered))
        }
    }
}

fn encode_query(value: &str) -> String {
    utf8_percent_encode(value, ENCODE).to_string()
}

/// A header value in the quotes the old one has. A plain one gets quotes only when YAML would not read it back without.
fn in_header(content: &str, at: std::ops::Range<usize>, value: &str) -> String {
    match content.as_bytes()[at.start] {
        b'\'' => format!("'{}'", value.replace('\'', "''")),
        b'"' => serde_json::to_string(value).unwrap(),
        _ => {
            let plain = format!("{}{value}{}", &content[..at.start], &content[at.end..]);
            let reads_back = header_values(&plain).contains(&(at.start..at.start + value.len(), value.to_string()));
            if reads_back { yaml_scalar(&Value::String(value.into())) } else { serde_json::to_string(value).unwrap() }
        }
    }
}

/// `is_there` tells the paths in a header from other text: something is at the old path, or already at the new one when a cut entry was pasted.
fn rewrite_text(path: &str, new_path: &str, content: &str, mappings: &[PathMapping], is_there: impl Fn(&str) -> bool) -> String {
    let references = if is_metadata(path) {
        metadata_references(content)
    } else if path.ends_with(".uri") {
        heading_reference(content)
    } else {
        markdown_references(path, content)
    };
    let mut replacements = vec![];
    for reference in &references {
        let Some(target) = &reference.target else { continue };
        let new_target = map_path(target, mappings);
        let source_moved = new_path != path;
        let target_moved = &new_target != target;
        if !target_moved && !(source_moved && reference.kind == Kind::MarkdownLink) {
            continue;
        }
        if reference.kind == Kind::Header && !is_there(target) && !is_there(&new_target) {
            continue;
        }
        let value = render_moved(reference, path, new_path, &new_target);
        let value = if reference.kind == Kind::Header { in_header(content, reference.start..reference.end, &value) } else { value };
        if value != content[reference.start..reference.end] {
            replacements.push((reference.start, reference.end, value));
        }
    }
    let mut result = content.to_string();
    replacements.sort_by_key(|r| std::cmp::Reverse(r.0));
    for (start, end, value) in replacements {
        result.replace_range(start..end, &value);
    }
    result
}

#[cfg(test)]
pub(super) fn rewrite_for_test(path: &str, content: &str, mappings: &[PathMapping]) -> String {
    rewrite_text(path, path, content, mappings, |target| !target.contains("nothing"))
}
