//! Documents (`src/server/document.ts`): a directory as one editable text of tag lines, read and written back as the
//! creates, renames, removes, edits and order changes that turn the old rows into the new ones; `document.patch`; and the
//! two text item commands that replace entries, `/file/replace-blank` and `/file/convert-to-todos`.

use super::ops::{reserve_file_name, text_file_stem, todo_text};
use super::*;
use crate::engine::{parse_document as parse_frontmatter_document, Backed};
use crate::query::{has_query, order_key, stored_order};
use crate::text::text_item_editor_text;
use crate::ListOptions;
use regex::Regex;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet, VecDeque};

const TODO_FIELDS: [&str; 9] = ["status", "url", "next", "description", "review", "reviewurl", "blocked", "blockedby", "assignee"];
const TAG_LINE: &str = r"^<(text-item|blank|file|directory|todo|query|symlink|result)(\s|>|/)";

type TodoFields = HashMap<String, String>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Kind {
    TextItem,
    File,
    Directory,
    Todo,
    Query,
    Symlink,
    Result,
}

#[derive(Debug, Clone)]
struct DocEntry {
    path: String,
    kind: Kind,
    text: Option<String>,
    title: Option<String>,
    query: Option<String>,
    target: Option<String>,
    fields: Option<TodoFields>,
    source_path: Option<String>,
    generated: bool,
}

impl DocEntry {
    fn new(kind: Kind) -> Self {
        DocEntry { path: String::new(), kind, text: None, title: None, query: None, target: None, fields: None, source_path: None, generated: false }
    }
}

/// What a document shows: by default what the clients show, so entries the workspace `hidden` rule drops or the `filter` rule folds are left out, and writes leave them where they are.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentView {
    #[serde(default)]
    pub include_hidden: bool,
    #[serde(default)]
    pub include_filtered: bool,
    pub as_of: Option<String>,
    pub time_zone: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub path: String,
    pub resolved_path: String,
    pub content: String,
    pub hidden_paths: Vec<String>,
    pub filtered_paths: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DocumentChange {
    #[serde(rename = "oldText")]
    pub old_text: String,
    #[serde(rename = "newText")]
    pub new_text: String,
}

/// `/file/replace-blank`: the blank text item at `path` (its content hash is `base_version`) becomes an entry of `kind`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceBlank {
    pub path: String,
    pub base_version: String,
    pub directory_path: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub title: Option<String>,
    pub name: Option<String>,
    pub target_path: Option<String>,
    pub uri: Option<String>,
    pub as_of: Option<String>,
    pub time_zone: Option<String>,
    pub view: Option<ViewContext>,
    pub todo_parent: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertEntry {
    pub path: String,
    pub expected_hash: String,
}

struct QueryInfo {
    order: Vec<String>,
    result_paths: Vec<String>,
}

/// A directory's rows in the order the clients show them, and which of them this view leaves out.
struct Projection {
    rows: Vec<Entry>,
    omitted: HashSet<String>,
    hidden_paths: Vec<String>,
    filtered_paths: Vec<String>,
    query: Option<QueryInfo>,
}

pub(crate) fn is_directory_metadata_path(path: &str) -> bool {
    let name = basename(path);
    name == ".ori.json" || (name == "meta.json" && basename(parent_item_path(path)) == ".ori")
}

fn esc(value: &str) -> String {
    let amp = Regex::new(r"&((?:quot|amp|lt|gt|#\d+);)").unwrap();
    amp.replace_all(value, "&amp;$1").replace('"', "&quot;").replace('\n', "&#10;").replace('\r', "&#13;")
}

fn unesc(value: &str) -> String {
    Regex::new(r"&(quot|amp|lt|gt|#\d+);")
        .unwrap()
        .replace_all(value, |captures: &regex::Captures| {
            let name = &captures[1];
            match name {
                "quot" => "\"".to_string(),
                "amp" => "&".to_string(),
                "lt" => "<".to_string(),
                "gt" => ">".to_string(),
                _ => name[1..].parse::<u32>().ok().and_then(char::from_u32).map_or_else(|| captures[0].to_string(), String::from),
            }
        })
        .into_owned()
}

fn escape_plain(value: &str) -> String {
    if value.starts_with('\\') || Regex::new(TAG_LINE).unwrap().is_match(value) { format!("\\{value}") } else { value.to_string() }
}

fn tag_spec(name: &str) -> (Vec<&'static str>, Vec<&'static str>) {
    match name {
        "text-item" => (vec!["path"], vec![]),
        "blank" => (vec![], vec![]),
        "file" | "directory" => (vec!["path"], vec!["path"]),
        "todo" => ([&["path", "title", "query"][..], &TODO_FIELDS].concat(), vec!["title"]),
        "query" => (vec!["path", "query"], vec!["path"]),
        "symlink" => ([&["path", "target", "title"][..], &TODO_FIELDS].concat(), vec!["target"]),
        _ => (vec!["path", "title"], vec!["path"]),
    }
}

fn attributes(source: &str) -> Result<Vec<(String, String)>> {
    let mut found: Vec<(String, String)> = vec![];
    for captures in Regex::new(r#"\s+([a-z]+)="([^"]*)""#).unwrap().captures_iter(source) {
        if found.iter().any(|(key, _)| key == &captures[1]) {
            return Err(invalid(format!("Duplicate document attribute: {}", &captures[1])));
        }
        found.push((captures[1].to_string(), unesc(&captures[2])));
    }
    Ok(found)
}

fn parse_lines(content: &str) -> Result<Vec<DocEntry>> {
    if content.is_empty() {
        return Ok(vec![]);
    }
    let tag_line = Regex::new(TAG_LINE).unwrap();
    let paired_tag = Regex::new(r#"^<text-item((?:\s+[a-z]+="[^"]*")*)\s*>(.*)</text-item>$"#).unwrap();
    let closed_tag = Regex::new(r#"^<([a-z-]+)((?:\s+[a-z]+="[^"]*")*)\s*/>$"#).unwrap();
    let with_children = Regex::new(r"^<[a-z-]+[^>]*>.*</[a-z-]+>$").unwrap();
    let normalized = Regex::new(r"\r\n?").unwrap().replace_all(content, "\n").into_owned();
    let mut entries = vec![];
    for line in normalized.split('\n').filter(|line| !line.trim().is_empty()) {
        if !line.starts_with('<') || !tag_line.is_match(line) {
            let mut entry = DocEntry::new(Kind::TextItem);
            entry.text = Some(line.strip_prefix('\\').unwrap_or(line).to_string());
            entries.push(entry);
            continue;
        }
        let paired = paired_tag.captures(line);
        let closed = if paired.is_some() { None } else { closed_tag.captures(line) };
        let (name, source, body) = match (&paired, &closed) {
            (Some(paired), _) => ("text-item", paired[1].to_string(), Some(paired[2].to_string())),
            (None, Some(closed)) => (closed.get(1).unwrap().as_str(), closed[2].to_string(), None),
            _ => return Err(invalid(if with_children.is_match(line) { "Document tags cannot contain children" } else { "Malformed document tag" })),
        };
        let attrs = attributes(&source)?;
        let attr = |key: &str| attrs.iter().find(|(name, _)| name == key).map(|(_, value)| value.clone());
        let (allowed, required) = tag_spec(name);
        if let Some((unknown, _)) = attrs.iter().find(|(key, _)| !allowed.contains(&key.as_str())) {
            return Err(invalid(format!("Invalid {name} attribute: {unknown}")));
        }
        if let Some(missing) = required.iter().find(|key| attr(key).is_none_or(|value| value.is_empty())) {
            return Err(invalid(format!("{name} {missing} is required")));
        }
        match name {
            "blank" => {
                let mut entry = DocEntry::new(Kind::TextItem);
                entry.text = Some(String::new());
                entries.push(entry);
            }
            "text-item" => {
                let bad = || invalid("Text item body must be a JSON string");
                let text = match serde_json::from_str::<Value>(body.as_deref().unwrap_or("")) {
                    Ok(Value::String(text)) => text,
                    _ => return Err(bad()),
                };
                if attr("path").is_some_and(|path| !path.is_empty() && !path.ends_with(".md")) {
                    return Err(invalid("Text item path must end in .md"));
                }
                let mut entry = DocEntry::new(Kind::TextItem);
                entry.path = attr("path").unwrap_or_default();
                entry.text = Some(text);
                entries.push(entry);
            }
            "result" => {
                let mut entry = DocEntry::new(Kind::Result);
                entry.path = attr("path").unwrap_or_default();
                entry.title = attr("title");
                entries.push(entry);
            }
            _ => {
                let kind = match name {
                    "file" => Kind::File,
                    "directory" => Kind::Directory,
                    "todo" => Kind::Todo,
                    "query" => Kind::Query,
                    _ => Kind::Symlink,
                };
                let fields: TodoFields = TODO_FIELDS.iter().filter_map(|field| attr(field).map(|value| (field.to_string(), value))).collect();
                let mut entry = DocEntry::new(kind);
                entry.path = attr("path").unwrap_or_default();
                entry.title = attr("title");
                entry.query = attr("query");
                entry.target = attr("target");
                entry.generated = entry.path.is_empty();
                entry.fields = (!fields.is_empty()).then_some(fields);
                entries.push(entry);
            }
        }
    }
    Ok(entries)
}

fn text_field(value: Option<&Value>) -> Option<String> {
    value.and_then(Value::as_str).filter(|text| !text.trim().is_empty()).map(str::to_string)
}

fn todo_field_values(frontmatter: &Fields) -> TodoFields {
    let record = |key: &str| frontmatter.get(key).and_then(Value::as_object).cloned().unwrap_or_default();
    let (review, blocked) = (record("review"), record("blocked"));
    let status = text_field(frontmatter.get("status")).filter(|status| status != "ready");
    [
        ("status", status),
        ("url", text_field(frontmatter.get("url"))),
        ("next", text_field(frontmatter.get("next"))),
        ("description", text_field(frontmatter.get("description"))),
        ("review", text_field(review.get("ask"))),
        ("reviewurl", text_field(review.get("url"))),
        ("blocked", text_field(blocked.get("reason"))),
        ("blockedby", text_field(blocked.get("by"))),
        ("assignee", text_field(frontmatter.get("assignee"))),
    ]
    .into_iter()
    .filter_map(|(key, value)| value.map(|value| (key.to_string(), value)))
    .collect()
}

fn todo_attributes(frontmatter: &Fields) -> String {
    let values = todo_field_values(frontmatter);
    TODO_FIELDS.iter().filter_map(|field| values.get(*field).map(|value| format!(" {field}=\"{}\"", esc(value)))).collect()
}

/// An omitted attribute leaves its field alone; an empty one clears it.
fn todo_patch(fields: Option<&TodoFields>, frontmatter: &Fields) -> Result<Fields> {
    let mut patch = Fields::new();
    let Some(fields) = fields else { return Ok(patch) };
    let current = todo_field_values(frontmatter);
    let changed = |field: &str| fields.get(field).is_some_and(|value| value != current.get(field).map_or("", String::as_str));
    if let Some(status) = fields.get("status").filter(|status| *status != current.get("status").map_or("ready", String::as_str)) {
        if status.trim().is_empty() {
            return Err(invalid("todo status cannot be empty"));
        }
        patch.insert("status".into(), json!(status));
    }
    for field in ["url", "next", "description", "assignee"] {
        if changed(field) {
            let value = &fields[field];
            patch.insert(field.into(), if value.is_empty() { Value::Null } else { json!(value) });
        }
    }
    let pick = |field: &str| fields.get(field).or_else(|| current.get(field)).cloned().unwrap_or_default();
    if changed("review") || changed("reviewurl") {
        let (ask, url) = (pick("review"), pick("reviewurl"));
        if ask.is_empty() && !url.is_empty() {
            return Err(invalid("reviewurl needs a review ask"));
        }
        patch.insert("review".into(), if ask.is_empty() { Value::Null } else if url.is_empty() { json!({ "ask": ask }) } else { json!({ "ask": ask, "url": url }) });
    }
    if changed("blocked") || changed("blockedby") {
        let (reason, by) = (pick("blocked"), pick("blockedby"));
        let mut blocked = Fields::new();
        if !reason.is_empty() {
            blocked.insert("reason".into(), json!(reason));
        }
        if !by.is_empty() {
            blocked.insert("by".into(), json!(by));
        }
        patch.insert("blocked".into(), if blocked.is_empty() { Value::Null } else { Value::Object(blocked) });
    }
    Ok(patch)
}

fn kind_for(entry: &Entry) -> Kind {
    if entry.raw_text.is_some() {
        Kind::TextItem
    } else if entry.item.entry_kind == EntryKind::Symlink {
        Kind::Symlink
    } else if entry.item.item_type == "todo" {
        Kind::Todo
    } else if has_query(&entry.item) {
        Kind::Query
    } else if entry.item.entry_kind == EntryKind::Directory {
        Kind::Directory
    } else {
        Kind::File
    }
}

fn direct_path(path: &str, root: &str) -> Result<String> {
    let parts: Vec<&str> = path.split('/').collect();
    let outside = if root.is_empty() { path.contains('/') } else { !path.starts_with(&format!("{root}/")) };
    if path.is_empty() || parts.contains(&".") || parts.contains(&"..") || path.starts_with('/') || outside {
        return Err(invalid(format!("Path is not a direct child: {path}")));
    }
    if !root.is_empty() && parts.len() != root.split('/').count() + 1 {
        return Err(invalid(format!("Path is not a direct child: {path}")));
    }
    Ok(path.to_string())
}

fn child_path(root: &str, name: &str) -> String {
    if root.is_empty() { name.to_string() } else { format!("{root}/{name}") }
}

/// Settles the parsed entries' paths: explicit ones, generated names for todos and links, the existing entry each new one renames (by kind, in order), and for text items the file they keep (by path, then identical text, then position).
fn compile_entries(parsed: &mut [DocEntry], old: &[Entry], root: &str, taken: &HashSet<String>) -> Result<()> {
    let by_path: HashMap<&str, &Entry> = old.iter().map(|entry| (entry.item.path.as_str(), entry)).collect();
    let mut used: HashSet<String> = HashSet::new();
    for entry in parsed.iter_mut().filter(|entry| entry.kind != Kind::TextItem && !entry.generated) {
        entry.path = direct_path(&entry.path, root)?;
        if !used.insert(entry.path.clone()) {
            return Err(invalid(format!("Duplicate document path: {}", entry.path)));
        }
    }
    for entry in parsed.iter_mut().filter(|entry| entry.generated) {
        let base = if entry.kind == Kind::Todo { slugify(entry.title.as_deref().unwrap_or("")) } else { basename(entry.target.as_deref().unwrap_or("")).to_string() };
        let base = if base.is_empty() { if entry.kind == Kind::Todo { "todo".to_string() } else { "symlink".to_string() } } else { base };
        let mut name = base.clone();
        let mut suffix = 2;
        while taken.contains(&child_path(root, &name)) || used.contains(&child_path(root, &name)) {
            name = format!("{base}-{suffix}");
            suffix += 1;
        }
        entry.path = child_path(root, &name);
        used.insert(entry.path.clone());
    }
    let reserved: HashSet<String> = parsed.iter().filter(|entry| entry.kind != Kind::TextItem && by_path.contains_key(entry.path.as_str())).map(|entry| entry.path.clone()).collect();
    let mut unmatched: HashMap<Kind, VecDeque<String>> = HashMap::new();
    for entry in old {
        let kind = kind_for(entry);
        if kind != Kind::TextItem && !reserved.contains(&entry.item.path) {
            unmatched.entry(kind).or_default().push_back(entry.item.path.clone());
        }
    }
    for entry in parsed.iter_mut().filter(|entry| entry.kind != Kind::TextItem && !entry.generated && !reserved.contains(&entry.path)) {
        entry.source_path = unmatched.get_mut(&entry.kind).and_then(VecDeque::pop_front);
    }

    let is_text_item = |entry: Option<&Entry>| entry.is_some_and(|entry| entry.raw_text.is_some());
    let text_indexes: Vec<usize> = parsed.iter().enumerate().filter(|(_, entry)| entry.kind == Kind::TextItem).map(|(index, _)| index).collect();
    let mut sources: HashMap<usize, String> = HashMap::new();
    for &index in &text_indexes {
        let path = &parsed[index].path;
        if !path.is_empty() && is_text_item(by_path.get(path.as_str()).copied()) && !used.contains(path) {
            used.insert(path.clone());
            sources.insert(index, path.clone());
        }
    }
    for &index in &text_indexes {
        if sources.contains_key(&index) {
            continue;
        }
        let text = parsed[index].text.as_deref();
        if let Some(exact) = old.iter().find(|entry| entry.raw_text.is_some() && entry.raw_text.as_deref() == text && !used.contains(&entry.item.path)) {
            used.insert(exact.item.path.clone());
            sources.insert(index, exact.item.path.clone());
        }
    }
    for &index in &text_indexes {
        if sources.contains_key(&index) {
            continue;
        }
        if let Some(positional) = old.get(index).filter(|entry| entry.raw_text.is_some() && !used.contains(&entry.item.path)) {
            used.insert(positional.item.path.clone());
            sources.insert(index, positional.item.path.clone());
        }
    }
    let mut names: HashSet<String> = taken.iter().chain(used.iter()).map(|path| basename(path).to_lowercase()).collect();
    for &index in &text_indexes {
        parsed[index].path = match sources.remove(&index) {
            Some(path) => path,
            None => child_path(root, &reserve_file_name(&text_file_stem(parsed[index].text.as_deref().unwrap_or("")), ".md", &mut names)),
        };
    }
    Ok(())
}

fn link_name(engine: &Engine, target_path: &str) -> String {
    let last = target_path.rsplit('/').next().unwrap_or("");
    if !last.is_empty() {
        return last.to_string();
    }
    engine.root().file_name().map(|name| name.to_string_lossy().to_string()).filter(|name| !name.is_empty()).unwrap_or_else(|| "workspace".into())
}

impl Engine {
    fn document_target(&self, path: &str) -> Result<(String, Backed)> {
        let requested = self.backed(path)?.ok_or_else(|| self.not_found(path))?;
        if requested.item.entry_kind != EntryKind::Symlink {
            return Ok((path.to_string(), requested));
        }
        let resolved = requested.item.target_path.clone().ok_or_else(|| invalid(format!("Document symlink is broken or targets outside the workspace: {path}")))?;
        let storage = self.backed(&resolved)?.ok_or_else(|| self.not_found(&resolved))?;
        Ok((resolved, storage))
    }

    fn read_text_document(&self, backed: &Backed, path: &str) -> Result<String> {
        let source = backed.source.clone().filter(|_| backed.item.entry_kind == EntryKind::File).ok_or_else(|| invalid(format!("Item is not an editable text document: {path}")))?;
        if is_directory_metadata_path(&backed.item.path) {
            return Err(invalid(format!("Ori metadata is not an editable document: {path}")));
        }
        if !backed.item.editable_source {
            return Err(invalid(format!("Unsupported document media type: {path}")));
        }
        fs::read_to_string(source).map_err(io)
    }

    fn project_directory(&self, path: &str, view: &DocumentView) -> Result<Projection> {
        let (hidden, filter) = self.visibility_expressions();
        let options = ListOptions {
            include_hidden: true,
            as_of: view.as_of.clone(),
            time_zone: view.time_zone.clone(),
            entry_paths: None,
            visibility: Some((if view.include_hidden { String::new() } else { hidden }, if view.include_filtered { String::new() } else { filter })),
        };
        let listing = self.list_with(path, &options)?;
        let query = has_query(&listing.directory).then(|| QueryInfo {
            order: stored_order(&self.metadata_fields(&self.absolute(path))),
            result_paths: listing.entries.iter().filter(|entry| entry.is_result).map(|entry| entry.item.path.clone()).collect(),
        });
        let omitted = listing.hidden_paths.iter().chain(&listing.filtered_paths).cloned().collect();
        Ok(Projection { rows: listing.entries, omitted, hidden_paths: listing.hidden_paths, filtered_paths: listing.filtered_paths, query })
    }

    /// `document.read`: a text file's source, or a directory as tag lines.
    pub fn document_read(&self, path: &str, view: &DocumentView) -> Result<Document> {
        let path = normalize(path)?;
        let (resolved, target) = self.document_target(&path)?;
        if target.item.entry_kind != EntryKind::Directory {
            return Ok(Document { path, content: self.read_text_document(&target, &resolved)?, resolved_path: resolved, hidden_paths: vec![], filtered_paths: vec![] });
        }
        let projection = self.project_directory(&resolved, view)?;
        let shown: Vec<&Entry> = projection.rows.iter().filter(|row| !projection.omitted.contains(&row.item.path)).collect();
        Ok(Document { path, content: self.render_document(&shown)?, resolved_path: resolved, hidden_paths: projection.hidden_paths, filtered_paths: projection.filtered_paths })
    }

    fn render_document(&self, rows: &[&Entry]) -> Result<String> {
        let mut lines: Vec<String> = vec![];
        for row in rows {
            let item = &row.item;
            if row.is_result {
                lines.push(format!("<result path=\"{}\" title=\"{}\" />", esc(&item.path), esc(item.title.as_deref().unwrap_or(&item.name))));
                continue;
            }
            if let Some(text) = &row.raw_text {
                if text.is_empty() {
                    lines.push("<blank />".into());
                } else if text.contains('\n') || text.trim().is_empty() {
                    lines.push(format!("<text-item path=\"{}\">{}</text-item>", esc(&item.path), serde_json::to_string(text).map_err(|error| invalid(error.to_string()))?));
                } else {
                    lines.push(escape_plain(text));
                }
                continue;
            }
            let path = esc(&item.path);
            let title = esc(item.title.as_deref().unwrap_or(&item.name));
            if item.entry_kind == EntryKind::Symlink {
                let target = self.raw_symlink_target(&item.path)?;
                let target_item = item.target_path.as_ref().and_then(|target| self.backed(target).ok().flatten()).map(|backed| backed.item).filter(|target| target.item_type == "todo");
                let (title, fields) = match &target_item {
                    Some(todo) => (format!(" title=\"{}\"", esc(todo.title.as_deref().unwrap_or(&todo.name))), todo_attributes(&todo.frontmatter)),
                    None => (String::new(), String::new()),
                };
                lines.push(format!("<symlink path=\"{path}\" target=\"{}\"{title}{fields} />", esc(&target)));
            } else if item.item_type == "todo" {
                let query = if has_query(item) { format!(" query=\"{}\"", esc(item.frontmatter.get("query").and_then(Value::as_str).unwrap_or(""))) } else { String::new() };
                lines.push(format!("<todo path=\"{path}\" title=\"{title}\"{}{query} />", todo_attributes(&item.frontmatter)));
            } else if has_query(item) {
                lines.push(format!("<query path=\"{path}\" query=\"{}\" />", esc(item.frontmatter.get("query").and_then(Value::as_str).unwrap_or(""))));
            } else if item.entry_kind == EntryKind::Directory {
                lines.push(format!("<directory path=\"{path}\" />"));
            } else {
                lines.push(format!("<file path=\"{path}\" />"));
            }
        }
        Ok(lines.join("\n"))
    }

    /// A symlink's target as written: absolute stays, a relative one inside the workspace is root-relative.
    fn raw_symlink_target(&self, path: &str) -> Result<String> {
        let link = self.backed(path)?.ok_or_else(|| self.not_found(path))?;
        let target = fs::read_link(&link.absolute).map_err(io)?;
        let raw = target.to_string_lossy().to_string();
        if raw.starts_with('/') {
            return Ok(raw);
        }
        let mut resolved = PathBuf::new();
        for component in link.absolute.parent().unwrap_or(Path::new("")).join(&target).components() {
            match component {
                std::path::Component::ParentDir => {
                    resolved.pop();
                }
                std::path::Component::CurDir => {}
                other => resolved.push(other.as_os_str()),
            }
        }
        Ok(match resolved.strip_prefix(self.root()) {
            Ok(relative) if !relative.as_os_str().is_empty() => relative.to_string_lossy().replace('\\', "/"),
            _ => raw,
        })
    }

    /// `document.write`: a plain file's text, or a directory's rows turned into the writes that make them so.
    pub fn document_write(&self, path: &str, content: &str, view: &DocumentView, lookup: &dyn ReferenceLookup) -> Result<()> {
        let path = normalize(path)?;
        let (resolved, target) = self.document_target(&path)?;
        if target.item.entry_kind != EntryKind::Directory {
            self.read_text_document(&target, &resolved)?;
            return self.write_file(&resolved, content, None).map(drop);
        }
        self.apply_directory_document(&resolved, content, view, lookup)
    }

    /// `document.patch`: exact, sequential changes to the document as it reads now, written back.
    pub fn document_patch(&self, path: &str, changes: &[DocumentChange], view: &DocumentView, lookup: &dyn ReferenceLookup) -> Result<()> {
        let mut content = self.document_read(path, view)?.content;
        for change in changes {
            if change.old_text.is_empty() {
                if !content.is_empty() {
                    return Err(Error::Conflict("Empty oldText is only valid for an empty document".into()));
                }
                content = change.new_text.clone();
                continue;
            }
            if content.matches(&change.old_text).count() != 1 {
                return Err(Error::Conflict("Document change did not match exactly once".into()));
            }
            content = content.replacen(&change.old_text, &change.new_text, 1);
        }
        self.document_write(path, &content, view, lookup)
    }

    fn apply_directory_document(&self, path: &str, current: &str, view: &DocumentView, lookup: &dyn ReferenceLookup) -> Result<()> {
        let mut projection = self.project_directory(path, view)?;
        let visible: Vec<&Entry> = projection.rows.iter().filter(|row| !projection.omitted.contains(&row.item.path)).collect();
        if self.todos_moved() {
            self.refuse_in_todo(&self.absolute(path))?;
            let shown = self.render_document(&visible)?;
            let is_todo_line = |line: &str| line.starts_with("<todo ") || line.starts_with("<symlink ") && line.contains(" title=\"");
            if current.lines().any(|line| is_todo_line(line) && !shown.lines().any(|before| before == line)) {
                return Err(crate::moved::todos_moved_error());
            }
        }
        let old_entries: Vec<Entry> = visible.iter().filter(|row| !row.is_result).map(|row| (*row).clone()).collect();
        let visible_results: Vec<Item> = visible.iter().filter(|row| row.is_result).map(|row| row.item.clone()).collect();
        let parsed = parse_lines(current)?;
        let places_results = parsed.iter().any(|entry| entry.kind == Kind::Result);
        if places_results {
            validate_result_lines(&parsed, &visible_results, projection.query.as_ref())?;
        } else {
            projection.omitted.extend(visible_results.iter().map(|item| item.path.clone()));
        }
        let all_children = self.child_placements(path)?;
        let mut compiled: Vec<DocEntry> = parsed.iter().filter(|entry| entry.kind != Kind::Result).cloned().collect();
        let taken: HashSet<String> = all_children.iter().cloned().collect();
        compile_entries(&mut compiled, &old_entries, path, &taken)?;
        for entry in &compiled {
            if let Some(source) = &entry.source_path {
                self.refuse_arrival(&self.absolute(source), &entry.path)?;
            }
        }
        let visible_paths: HashSet<&str> = old_entries.iter().map(|entry| entry.item.path.as_str()).collect();
        for entry in &compiled {
            if !visible_paths.contains(entry.path.as_str()) && taken.contains(&entry.path) {
                return Err(invalid(format!("Document path collides with an unprojected entry: {}", entry.path)));
            }
            let prior = old_entries.iter().find(|old| old.item.path == entry.path).or_else(|| old_entries.iter().find(|old| Some(&old.item.path) == entry.source_path.as_ref()));
            if prior.is_some_and(|prior| kind_for(prior) != entry.kind) {
                return Err(invalid(format!("Unsupported kind replacement: {}", entry.path)));
            }
            if entry.kind != Kind::Symlink {
                continue;
            }
            let target = entry.target.as_deref().unwrap_or("");
            let unchanged = match prior {
                Some(prior) => self.raw_symlink_target(&prior.item.path)? == target,
                None => false,
            };
            if unchanged {
                continue;
            }
            if !target.starts_with('/') && target.split('/').all(|part| !part.is_empty() && part != "." && part != "..") {
                let planned = compiled.iter().find(|candidate| candidate.path == target);
                if planned.is_some_and(|planned| planned.kind == Kind::TextItem) || (planned.is_none() && old_entries.iter().any(|old| old.item.path == target)) || (planned.is_none() && self.backed(target)?.is_none()) {
                    return Err(invalid(format!("Symlink target not found: {target}")));
                }
            } else {
                return Err(invalid("Symlink target must be a workspace-relative path"));
            }
        }
        let renamed: HashMap<String, String> = compiled.iter().filter_map(|entry| entry.source_path.clone().map(|source| (source, entry.path.clone()))).collect();
        let mut compiled_paths = compiled.iter().map(|entry| entry.path.clone());
        let parsed_paths: Vec<String> = parsed.iter().map(|entry| if entry.kind == Kind::Result { entry.path.clone() } else { compiled_paths.next().unwrap_or_default() }).collect();
        let mut layout = layout_with_omitted(&projection, &parsed_paths, &renamed);
        let result_paths: HashSet<&str> = projection.query.as_ref().map(|query| query.result_paths.iter().map(String::as_str).collect()).unwrap_or_default();
        let own_order: Vec<String> = layout.iter().filter(|entry| !result_paths.contains(entry.as_str())).cloned().collect();
        if let Some(query) = &projection.query {
            if !places_results && !query.order.iter().any(|key| key.starts_with('/')) {
                layout = own_order.iter().chain(&query.result_paths).cloned().collect();
            }
        }
        self.execute_plan(path, &old_entries, &compiled, lookup)?;
        match &projection.query {
            None => self.set_directory_order(path, &own_order),
            Some(query) => {
                let pinned = query.order.iter().any(|key| key.starts_with('/'));
                let keys: Vec<String> = layout.iter().filter(|entry| places_results || pinned || !result_paths.contains(entry.as_str())).map(|entry| order_key(entry, &own_order)).collect();
                let retained = query.order.iter().filter(|key| !keys.contains(key) && key.starts_with('/')).cloned();
                let previous: Vec<String> = projection.rows.iter().map(|row| renamed.get(&row.item.path).cloned().unwrap_or_else(|| row.item.path.clone())).collect();
                if previous != layout {
                    self.set_query_order(path, keys.iter().cloned().chain(retained).collect())?;
                }
                Ok(())
            }
        }
    }

    /// Records exact order keys for own entries and workspace references (QRY-05).
    pub fn set_query_order(&self, path: &str, order: Vec<String>) -> Result<()> {
        let path = normalize(path)?;
        let backed = self.backed(&path)?.ok_or_else(|| self.not_found(&path))?;
        if !has_query(&backed.item) {
            return Err(invalid(format!("Item is not a query: {path}")));
        }
        self.update_container_metadata(&path, |metadata| set_order(metadata, order))
    }

    fn execute_plan(&self, root: &str, old: &[Entry], next: &[DocEntry], lookup: &dyn ReferenceLookup) -> Result<()> {
        let retained: HashSet<&str> = next.iter().flat_map(|entry| std::iter::once(entry.path.as_str()).chain(entry.source_path.as_deref())).collect();
        (|| -> Result<()> {
            for entry in old.iter().filter(|entry| !retained.contains(entry.item.path.as_str())) {
                self.remove_entry(&entry.item.path, "Remove", lookup)?;
            }
            let mut ordered: Vec<&DocEntry> = next.iter().collect();
            ordered.sort_by_key(|entry| entry.kind == Kind::Symlink);
            for entry in ordered {
                let mut previous = old.iter().find(|candidate| candidate.item.path == *entry.source_path.as_ref().unwrap_or(&entry.path)).cloned();
                if let (Some(_), Some(prior)) = (&entry.source_path, previous.as_mut()) {
                    self.rename(&prior.item.path, basename(&entry.path), RenameField::Name, lookup)?;
                    prior.item.path = entry.path.clone();
                    prior.item.name = basename(&entry.path).to_string();
                }
                let name = basename(&entry.path).to_string();
                let Some(previous) = previous else {
                    self.create_document_entry(root, &name, entry, lookup)?;
                    continue;
                };
                match entry.kind {
                    Kind::TextItem if previous.raw_text != entry.text => {
                        self.write_file(&previous.item.path, &format!("{}\n", entry.text.as_deref().unwrap_or("")), None)?;
                    }
                    Kind::Todo => {
                        let mut patch = todo_patch(entry.fields.as_ref(), &previous.item.frontmatter)?;
                        if let Some(title) = entry.title.as_ref().filter(|title| title.as_str() != previous.item.title.as_deref().unwrap_or("")) {
                            patch.insert("title".into(), json!(title));
                        }
                        if !patch.is_empty() {
                            self.update_todo(&previous.item.path, &patch, &Clock::default(), lookup)?;
                        }
                        if let Some(query) = entry.query.as_deref().filter(|query| !has_query(&previous.item) || Some(*query) != previous.item.frontmatter.get("query").and_then(Value::as_str)) {
                            self.update_listing_field(&previous.item.path, "query", Some(query))?;
                        }
                    }
                    Kind::Query => {
                        let query = entry.query.as_deref().unwrap_or("");
                        if query != previous.item.frontmatter.get("query").and_then(Value::as_str).unwrap_or("") {
                            self.update_listing_field(&previous.item.path, "query", Some(query))?;
                        }
                    }
                    Kind::Symlink => {
                        if let Some(target) = &entry.target {
                            if self.raw_symlink_target(&previous.item.path)? != *target {
                                self.retarget_symlink(&previous.item.path, target)?;
                            } else {
                                self.update_symlink_target(&previous.item.path, entry, lookup)?;
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(())
        })()
    }

    fn remove_entry(&self, path: &str, command: &str, lookup: &dyn ReferenceLookup) -> Result<()> {
        let removal = self.remove(&[path.to_string()], command, lookup)?;
        match removal.failures.first() {
            Some(failure) => Err(invalid(failure.error.clone())),
            None => Ok(()),
        }
    }

    fn create_document_entry(&self, root: &str, name: &str, entry: &DocEntry, lookup: &dyn ReferenceLookup) -> Result<()> {
        let input = |kind: CreateKind, title: &str| CreateInput {
            parent_path: root.to_string(),
            title: title.to_string(),
            name: None,
            kind,
            target_path: None,
            body: None,
            description: None,
            fields: None,
            placement: Placement::default(),
            exact_name: false,
            strict_name: true,
            as_of: None,
            display: None,
            create_parent: false,
        };
        match entry.kind {
            Kind::TextItem => {
                let mut create = input(CreateKind::File, name);
                create.body = Some(format!("{}\n", entry.text.as_deref().unwrap_or("")));
                create.display = name.ends_with(".md").then_some(ItemDisplay::Content);
                self.create(create)?;
            }
            Kind::File => drop(self.create(input(CreateKind::File, name))?),
            Kind::Directory => {
                let mut create = input(CreateKind::Folder, name);
                create.exact_name = true;
                self.create(create)?;
            }
            Kind::Todo => {
                let mut create = input(CreateKind::Todo, entry.title.as_deref().unwrap_or(name));
                create.name = Some(name.to_string());
                create.exact_name = true;
                create.fields = Some(Fields::new());
                self.create(create)?;
                let patch = todo_patch(entry.fields.as_ref(), &Fields::new())?;
                if !patch.is_empty() {
                    self.update_todo(&entry.path, &patch, &Clock::default(), lookup)?;
                }
                if let Some(query) = entry.query.as_deref() {
                    self.update_listing_field(&entry.path, "query", Some(query))?;
                }
            }
            Kind::Query => {
                let mut create = input(CreateKind::Query, name);
                create.exact_name = true;
                create.fields = Some(Fields::from_iter([("query".to_string(), json!(entry.query.as_deref().unwrap_or("")))]));
                self.create(create)?;
            }
            Kind::Symlink => {
                let mut create = input(CreateKind::Symlink, name);
                create.exact_name = true;
                create.target_path = entry.target.clone();
                self.create(create)?;
            }
            Kind::Result => {}
        }
        Ok(())
    }

    /// A symlink line's title and todo fields describe its target, so editing them edits the target, as Rename and field edits on a symlink row do (LNK-01). They apply only while the line keeps its target.
    fn update_symlink_target(&self, path: &str, entry: &DocEntry, lookup: &dyn ReferenceLookup) -> Result<()> {
        if entry.title.is_none() && entry.fields.is_none() {
            return Ok(());
        }
        let Some(target_path) = self.backed(path)?.and_then(|link| link.item.target_path) else { return Ok(()) };
        let Some(target) = self.backed(&target_path)?.map(|backed| backed.item) else { return Ok(()) };
        if target.item_type != "todo" {
            return Ok(());
        }
        let mut patch = todo_patch(entry.fields.as_ref(), &target.frontmatter)?;
        if let Some(title) = entry.title.as_ref().filter(|title| Some(title.as_str()) != Some(target.title.as_deref().unwrap_or(&target.name))) {
            patch.insert("title".into(), json!(title));
        }
        if !patch.is_empty() {
            self.update_todo(&target_path, &patch, &Clock::default(), lookup)?;
        }
        Ok(())
    }

    /// A content-mode text item's body and the sha256 of its stored bytes, or `None` when the entry is not one.
    fn text_item_content(&self, path: &str) -> Result<Option<(String, String)>> {
        let backed = self.backed(path)?.ok_or_else(|| self.not_found(path))?;
        let Some(source) = backed.source.clone().filter(|_| self.shows_content(&backed.item)) else { return Ok(None) };
        let bytes = fs::read(source).map_err(io)?;
        let hash = format!("{:x}", Sha256::digest(&bytes));
        Ok(String::from_utf8(bytes).ok().map(|text| (parse_frontmatter_document(&text).1, hash)))
    }

    /// `/file/replace-blank`: a blank text item goes to trash and an entry of the chosen kind takes its place; if the entry cannot be made the mutation fails and the engine rolls the removal back.
    pub fn replace_blank(&self, input: &ReplaceBlank, lookup: &dyn ReferenceLookup) -> Result<Item> {
        let path = normalize(&input.path)?;
        let changed = || Error::Conflict("The blank text item changed before replacement".into());
        if input.kind == "todo" && self.todos_moved() {
            return Err(crate::moved::todos_moved_error());
        }
        if parent_item_path(&path) != input.directory_path {
            return Err(Error::Conflict("Text item replacement directory changed".into()));
        }
        match self.text_item_content(&path)? {
            Some((body, hash)) if body.trim().is_empty() && hash == input.base_version => {}
            _ => return Err(changed()),
        }
        let removal = self.remove(&[path.clone()], "Replace blank text item", lookup)?;
        let record = removal.records.first().ok_or_else(|| Error::Conflict(removal.failures.first().map_or("Blank text item could not be removed".to_string(), |failure| failure.error.clone())))?;
        let exists = |path: &Option<String>| path.as_ref().filter(|path| self.backed(path).ok().flatten().is_some()).cloned();
        let placement = match (exists(&record.next_path), exists(&record.previous_path)) {
            (Some(next), _) => Placement { relative_to: Some(next), position: Some(Position::Above) },
            (None, Some(previous)) => Placement { relative_to: Some(previous), position: Some(Position::Below) },
            _ => Placement { relative_to: None, position: Some(Position::End) },
        };
        self.create_replacement(input, placement, lookup)
    }

    fn create_replacement(&self, input: &ReplaceBlank, placement: Placement, _lookup: &dyn ReferenceLookup) -> Result<Item> {
        let required = |value: &Option<String>, message: &str| value.clone().filter(|value| !value.is_empty()).ok_or_else(|| invalid(message));
        let create = |kind: CreateKind, title: String| CreateInput {
            parent_path: input.directory_path.clone(),
            title,
            name: None,
            kind,
            target_path: None,
            body: None,
            description: None,
            fields: None,
            placement: placement.clone(),
            exact_name: false,
            strict_name: false,
            as_of: None,
            display: None,
            create_parent: false,
        };
        match input.kind.as_str() {
            "todo" => {
                let mut todo = create(CreateKind::Todo, required(&input.title, "Todo title is required")?);
                todo.fields = Some(Fields::new());
                todo.as_of = input.as_of.clone();
                self.create_todo_in_view(todo, input.view.as_ref(), &input.todo_parent, input.time_zone.as_deref())
            }
            "folder" => {
                let name = required(&input.name, "Folder name is required")?;
                let mut folder = create(CreateKind::Folder, name.clone());
                folder.name = Some(name);
                folder.exact_name = true;
                self.create(folder)
            }
            kind @ ("file" | "md") => {
                let name = required(&input.name, if kind == "file" { "File name is required" } else { "Markdown note name is required" })?;
                let mut file = create(if kind == "file" { CreateKind::File } else { CreateKind::Md }, name.clone());
                file.name = Some(name);
                self.create(file)
            }
            "query" => {
                let mut query = create(CreateKind::Query, required(&input.title, "Query title is required")?);
                query.fields = Some(Fields::from_iter([("query".to_string(), json!(""))]));
                self.create(query)
            }
            "symlink" => {
                let target_path = input.target_path.clone().ok_or_else(|| invalid("Link target is required"))?;
                let target = self.backed(&target_path)?.ok_or_else(|| invalid(format!("Link target is unavailable: {target_path}")))?;
                let title = target.item.title.clone().unwrap_or_else(|| if target.item.name.is_empty() { link_name(self, &target_path) } else { target.item.name.clone() });
                let mut link = create(CreateKind::Symlink, title);
                link.target_path = Some(target_path);
                self.create(link)
            }
            "provider-link" => {
                let (title, uri) = (required(&input.title, "Link title and URI are required"), required(&input.uri, "Link title and URI are required"));
                let (title, uri) = (title?, uri?);
                let link = crate::text::parse_link(&uri).filter(|link| link.target.is_none()).ok_or_else(|| invalid("Invalid link URI"))?;
                let name = format!("{title}.uri");
                let mut file = create(CreateKind::File, title);
                file.name = Some(name);
                file.body = Some(format!("{}\n", link.uri));
                self.create(file)
            }
            other => Err(invalid(format!("Unknown replacement type: {other}"))),
        }
    }

    /// `/file/convert-to-todos`: each selected nonblank text item becomes a todo above it, and the text item goes to trash; entries that changed, are not text items or could not be converted are reported and left.
    pub fn convert_to_todos(&self, entries: &[ConvertEntry], view: Option<&ViewContext>, clock: &Clock, todo_parent: &str, lookup: &dyn ReferenceLookup) -> Result<Value> {
        if self.todos_moved() {
            return Err(crate::moved::todos_moved_error());
        }
        let (mut converted, mut skipped, mut failures) = (vec![], vec![], vec![]);
        for entry in entries {
            let mut todo_path: Option<String> = None;
            let outcome = (|| -> Result<Option<String>> {
                let content = self.text_item_content(&entry.path)?;
                let Some((body, _)) = content.as_ref().filter(|(_, hash)| *hash == entry.expected_hash) else {
                    return Err(invalid(if content.is_some() { "Text item changed elsewhere" } else { "Entry is not an editable text item" }));
                };
                let Some((title, done)) = todo_text(&text_item_editor_text(body)) else { return Ok(None) };
                let mut todo = CreateInput {
                    parent_path: parent_item_path(&entry.path).to_string(),
                    title,
                    name: None,
                    kind: CreateKind::Todo,
                    target_path: None,
                    body: None,
                    description: None,
                    fields: Some(Fields::from_iter([("status".to_string(), json!(if done { "done" } else { "ready" }))])),
                    placement: Placement { relative_to: Some(entry.path.clone()), position: Some(Position::Above) },
                    exact_name: false,
                    strict_name: false,
                    as_of: clock.as_of.clone(),
                    display: None,
                    create_parent: false,
                };
                todo.as_of = clock.as_of.clone();
                let created = self.create_todo_in_view(todo, view, todo_parent, clock.time_zone.as_deref())?;
                todo_path = Some(created.path.clone());
                let removal = self.remove(&[entry.path.clone()], "Convert text item", lookup)?;
                if !removal.records.iter().any(|record| record.original_path == entry.path) {
                    return Err(invalid(removal.failures.first().map_or("Source text item could not be removed".to_string(), |failure| failure.error.clone())));
                }
                Ok(Some(created.path))
            })();
            match outcome {
                Ok(Some(created)) => converted.push(json!({ "path": entry.path, "todoPath": created })),
                Ok(None) => skipped.push(entry.path.clone()),
                Err(error) => {
                    let mut failure = json!({ "path": entry.path, "error": error.to_string() });
                    if let Some(created) = todo_path {
                        failure["createdPath"] = json!(created);
                    }
                    failures.push(failure);
                }
            }
        }
        Ok(json!({ "converted": converted, "skippedPaths": skipped, "failures": failures }))
    }
}

/// Result lines stand for the query's matches. They can move but not be added, removed or edited, because only matching decides membership.
fn validate_result_lines(parsed: &[DocEntry], visible_results: &[Item], query: Option<&QueryInfo>) -> Result<()> {
    let lines: Vec<&DocEntry> = parsed.iter().filter(|entry| entry.kind == Kind::Result).collect();
    if query.is_none() {
        return Err(invalid(format!("Result lines belong only in query documents: {}", lines[0].path)));
    }
    let shown: HashMap<&str, &Item> = visible_results.iter().map(|item| (item.path.as_str(), item)).collect();
    let mut seen: HashSet<&str> = HashSet::new();
    for line in lines {
        let item = shown.get(line.path.as_str()).ok_or_else(|| invalid(format!("Not a result shown in this document: {}. Results come from the query expression; a result line can only be moved", line.path)))?;
        if !seen.insert(line.path.as_str()) {
            return Err(invalid(format!("Duplicate document path: {}", line.path)));
        }
        if line.title.as_deref().is_some_and(|title| title != item.title.as_deref().unwrap_or(&item.name)) {
            return Err(invalid(format!("Result lines are read-only: {}. Rename or edit the item at its own path", line.path)));
        }
    }
    if let Some(missing) = visible_results.iter().find(|item| !seen.contains(item.path.as_str())) {
        return Err(invalid(format!("Results cannot be removed from a query document: {}. A result leaves the query only when it stops matching, for example when it is completed or rescheduled", missing.path)));
    }
    Ok(())
}

/// Puts each entry the view left out back after the visible row it followed, or after the nearest earlier one that the write kept.
fn layout_with_omitted(projection: &Projection, next_paths: &[String], renamed: &HashMap<String, String>) -> Vec<String> {
    let kept: HashSet<&String> = next_paths.iter().collect();
    let mut following: HashMap<Option<String>, Vec<String>> = HashMap::new();
    let mut anchor: Option<String> = None;
    for row in &projection.rows {
        let path = &row.item.path;
        if projection.omitted.contains(path) {
            following.entry(anchor.clone()).or_default().push(path.clone());
            continue;
        }
        let next = renamed.get(path).unwrap_or(path);
        if kept.contains(next) {
            anchor = Some(next.clone());
        }
    }
    let mut layout = following.remove(&None).unwrap_or_default();
    for path in next_paths {
        layout.push(path.clone());
        layout.extend(following.get(&Some(path.clone())).cloned().unwrap_or_default());
    }
    layout
}
