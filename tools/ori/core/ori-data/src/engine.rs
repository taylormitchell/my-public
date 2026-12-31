//! Opens a workspace and answers `list` and `get` from its files, and writes `complete`.

use crate::agent_activity::AgentActivity;
use crate::model::*;
use crate::schedule;
use ori_view::decision;
use crate::text::*;
use crate::query::{collate_compare, ListOptions};
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

const FRONTMATTER_READ_LIMIT: usize = 64 * 1024;
const CONTENT_READ_LIMIT: usize = 1024 * 1024;
const LEGACY_METADATA: &str = ".ori.json";
const METADATA: &str = ".ori/meta.json";
const COMMENT_FOLDERS: [&str; 2] = ["log", ".ori/comments"];
const COMMENTS_SCHEMA_VERSION: u64 = 3;
pub(crate) const DEFAULT_HIDDEN: &str = "-dot:true -log:true";
pub(crate) const DEFAULT_FILTER: &str = "-status:done -status:closed -status:completed -status:answered -status:withdrawn";

pub struct Engine {
    pub(crate) index: std::sync::Mutex<Option<crate::index::Index>>,
    pub(crate) recorder: std::sync::Mutex<crate::mutations::Recorder>,
    pub(crate) write_lock: std::sync::Mutex<()>,
    /// Set while `index_rebuild` walks the workspace, which it does without holding the index lock.
    pub(crate) building: std::sync::atomic::AtomicBool,
    pub(crate) root: PathBuf,
    settings: std::sync::Mutex<(Stamp, std::sync::Arc<Settings>)>,
    opened_lock: std::sync::Mutex<()>,
    agent_activity: std::sync::Mutex<(crate::agent_activity::Stamp, std::sync::Arc<AgentActivity>)>,
}

/// What the workspace's settings and schema files say, read again when either file changes.
pub(crate) struct Settings {
    ignore: Gitignore,
    pub(crate) hidden: String,
    pub(crate) filter: String,
    pub(crate) new_format_first: bool,
    pub(crate) todos_moved: bool,
    policy: String,
}

impl Settings {
    /// Whether the workspace's ignore patterns drop the path; loops take the settings once and ask this, since `Engine::settings` stats the settings files on every call.
    pub(crate) fn ignores(&self, path: &str, directory: bool) -> bool {
        !path.is_empty() && self.ignore.matched_path_or_any_parents(Path::new(path), directory).is_ignore()
    }
}

type Stamp = [Option<(std::time::SystemTime, u64, u64)>; 2];

fn settings_stamp(root: &Path) -> Stamp {
    [".ori/settings.json", ".ori/schema.json"].map(|name| fs::metadata(root.join(name)).ok().and_then(|meta| Some((meta.modified().ok()?, meta.len(), file_id(&meta)))))
}

/// A file written by rename has a new inode, which tells two writes in the same clock tick apart.
#[cfg(unix)]
fn file_id(meta: &fs::Metadata) -> u64 {
    std::os::unix::fs::MetadataExt::ino(meta)
}

#[cfg(not(unix))]
fn file_id(_meta: &fs::Metadata) -> u64 {
    0
}

fn read_settings(root: &Path) -> Result<Settings> {
    let settings: Value = fs::read_to_string(root.join(".ori/settings.json")).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or(Value::Null);
    let text = |key: &str, default: &str| settings.get(key).and_then(Value::as_str).unwrap_or(default).to_string();
    let mut builder = GitignoreBuilder::new(root);
    let patterns = settings.get("ignore").and_then(Value::as_array).map(|items| items.iter().filter_map(Value::as_str).collect::<Vec<_>>()).unwrap_or_default();
    let git_ignored = if settings.get("gitignore").and_then(Value::as_bool).unwrap_or(true) { git_ignored_patterns(root) } else { Vec::new() };
    for pattern in [".git/", "node_modules/"].into_iter().chain(patterns.iter().copied()).chain(git_ignored.iter().map(String::as_str)) {
        builder.add_line(None, pattern).map_err(|error| Error::Invalid(error.to_string()))?;
    }
    let schema = fs::read_to_string(root.join(".ori/schema.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|value| value.get("schemaVersion").and_then(Value::as_u64))
        .unwrap_or(0);
    Ok(Settings {
        ignore: builder.build().map_err(|error| Error::Invalid(error.to_string()))?,
        hidden: text("hidden", DEFAULT_HIDDEN),
        filter: text("filter", DEFAULT_FILTER),
        new_format_first: schema >= COMMENTS_SCHEMA_VERSION,
        todos_moved: schema >= crate::moved::TODOS_MOVED_SCHEMA_VERSION,
        policy: format!("{}\n{}", settings.get("gitignore").and_then(Value::as_bool).unwrap_or(true), patterns.join("\n")),
    })
}

/// Everything git ignores when the workspace is its repository root, as anchored patterns: asked of git, so nested `.gitignore` files and `.git/info/exclude` apply, as in TypeScript's `ignore-policy.ts`. A workspace Tide syncs (it holds a `.tide-id`) asks `tide ignored` instead.
fn git_ignored_patterns(root: &Path) -> Vec<String> {
    let listed = tide_ignored(root).or_else(|| git_ignored(root)).unwrap_or_default();
    listed
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(|path| path.chars().fold(String::from("/"), |mut pattern, character| {
            if "\\*?[]".contains(character) {
                pattern.push('\\');
            }
            pattern.push(character);
            pattern
        }))
        .collect()
}

fn tide_ignored(root: &Path) -> Option<String> {
    if !root.join(".tide-id").exists() {
        return None;
    }
    let home = std::env::var_os("HOME").map(|home| Path::new(&home).join(".local/bin/tide"));
    home.into_iter().chain([PathBuf::from("tide")]).find_map(|tide| {
        let output = std::process::Command::new(tide).args(["ignored", "-z", "--dir"]).arg(root).output().ok()?;
        output.status.success().then(|| String::from_utf8_lossy(&output.stdout).into_owned())
    })
}

fn git_ignored(root: &Path) -> Option<String> {
    let run = |args: &[&str]| {
        let output = std::process::Command::new("git").arg("-C").arg(root).args(args).output().ok()?;
        output.status.success().then(|| String::from_utf8_lossy(&output.stdout).into_owned())
    };
    let top = run(&["rev-parse", "--show-toplevel"])?;
    if Path::new(top.trim()) != root {
        return None;
    }
    run(&["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"])
}

pub(crate) struct Backed {
    pub(crate) item: Item,
    pub(crate) text: Option<String>,
    pub(crate) absolute: PathBuf,
    pub(crate) source: Option<PathBuf>,
}

impl Engine {
    pub fn open(root: impl AsRef<Path>) -> Result<Engine> {
        let root = fs::canonicalize(root.as_ref()).map_err(io)?;
        let stamp = settings_stamp(&root);
        let settings = std::sync::Arc::new(read_settings(&root)?);
        Ok(Engine {
            index: std::sync::Mutex::new(None),
            recorder: std::sync::Mutex::default(),
            write_lock: std::sync::Mutex::new(()),
            building: std::sync::atomic::AtomicBool::new(false),
            settings: std::sync::Mutex::new((stamp, settings)),
            opened_lock: std::sync::Mutex::default(),
            agent_activity: std::sync::Mutex::default(),
            root,
        })
    }

    /// Remembers that the user opened an item's page on `device`, for its `openedAt`. The first call for a query after five minutes shares it with the other devices.
    pub fn record_open(&self, path: &str, device: &str) -> Result<()> {
        let path = normalize(path)?;
        if device.is_empty() || !device.chars().all(|char| char.is_ascii_alphanumeric() || "-_.".contains(char)) || device.starts_with('.') {
            return Err(Error::Invalid(format!("Not a device name: {device}")));
        }
        let _writing = self.opened_lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        crate::agent_activity::record_open(&self.root, device, &path, chrono::Utc::now().timestamp_millis()).map_err(io)
    }

    /// What `.ori/agent-activity/` and `.ori/opened/` say now, read again when a file there changes.
    pub(crate) fn agent_activity(&self) -> std::sync::Arc<AgentActivity> {
        let mut guard = self.agent_activity.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut stamp = crate::agent_activity::stamp(&self.root);
        if crate::agent_activity::publish_opens(&self.root, &stamp) {
            stamp = crate::agent_activity::stamp(&self.root);
        }
        if guard.0 != stamp {
            let activity = crate::agent_activity::read(&self.root, &stamp);
            *guard = (stamp, std::sync::Arc::new(activity));
        }
        guard.1.clone()
    }

    /// The settings as the files say now: a change to `.ori/settings.json` or `.ori/schema.json` (a hidden expression, an ignore pattern, a migration to a newer schema) applies to the next call.
    /// The workspace's `hidden` and `filter` expressions, with their defaults.
    pub fn visibility_expressions(&self) -> (String, String) {
        let settings = self.settings();
        (settings.hidden.clone(), settings.filter.clone())
    }

    pub(crate) fn settings(&self) -> std::sync::Arc<Settings> {
        let mut guard = self.settings.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let stamp = settings_stamp(&self.root);
        if guard.0 != stamp {
            if let Ok(settings) = read_settings(&self.root) {
                *guard = (stamp, std::sync::Arc::new(settings));
            }
        }
        guard.1.clone()
    }

    /// Asks git again what it ignores, as every index build and refresh does; between them the answer from the last read stands.
    pub(crate) fn reload_settings(&self) {
        let mut guard = self.settings.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let stamp = settings_stamp(&self.root);
        if let Ok(settings) = read_settings(&self.root) {
            *guard = (stamp, std::sync::Arc::new(settings));
        }
    }

    pub fn get(&self, path: &str) -> Result<Item> {
        let path = normalize(path)?;
        if is_comment_path(&path) {
            return self.index_item(&path)?.ok_or_else(|| self.not_found(&path));
        }
        let mut item = self.backed(&path)?.map(|backed| backed.item).ok_or_else(|| self.not_found(&path))?;
        crate::agent_activity::touch(&mut item, &self.agent_activity());
        Ok(item)
    }

    pub fn list(&self, path: &str, include_hidden: bool) -> Result<Listing> {
        self.list_with(path, &ListOptions { include_hidden, ..ListOptions::default() })
    }

    /// A directory's entries in order; for a query, also its results, marked `is_result`, arranged by its order slots. `hidden_paths` and `filtered_paths` name what the workspace's visibility expressions drop and fold, and `group` carries a saved group's headings.
    pub fn list_with(&self, path: &str, options: &ListOptions) -> Result<Listing> {
        let path = normalize(path)?;
        let directory = self.backed(&path)?.ok_or_else(|| self.not_found(&path))?;
        if directory.item.entry_kind != EntryKind::Directory {
            return Err(Error::Invalid(format!("Item is not a directory: {path}")));
        }
        let metadata = self.metadata_fields(&directory.absolute);
        let display = parse_display(metadata.get("display"));
        let children = self.children(&directory)?;
        let mut own: Vec<Entry> = place(children, &metadata).into_iter().map(|child| self.entry(child, &display)).collect::<Result<_>>()?;
        if let Some(named) = &options.entry_paths {
            own.retain(|entry| named.contains(&entry.item.path));
        }
        let activity = self.agent_activity();
        own.iter_mut().for_each(|entry| crate::agent_activity::touch(&mut entry.item, &activity));
        let page = self.listing_page(&directory.item, own, &metadata, options)?;
        Ok(Listing { directory: directory.item, entries: page.entries, display, hidden_paths: page.hidden_paths, filtered_paths: page.filtered_paths, truncated: false, group: page.group, notices: page.notices })
    }

    /// Completes or reopens a todo, writing its metadata as the TypeScript mutation does.
    pub fn complete(&self, path: &str, completed: bool, as_of: Option<&str>, time_zone: Option<&str>) -> Result<Completion> {
        let path = normalize(path)?;
        let backed = self.backed(&path)?.ok_or_else(|| self.not_found(&path))?;
        let source = match (&backed.item.item_type[..], &backed.source) {
            ("todo", Some(source)) => source.clone(),
            _ => return Err(Error::Invalid(format!("Item is not a todo: {path}"))),
        };
        let mut metadata = parse_metadata(&fs::read(&source).map_err(io)?, &source)?;
        let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let assignee = metadata.get("assignee").and_then(Value::as_str).map(str::to_string);
        let advanced = schedule::complete_metadata(&mut metadata, completed, as_of, time_zone, &now)?;
        let content = format!("{}\n", serde_json::to_string_pretty(&metadata).map_err(|e| Error::Io(e.to_string()))?);
        self.write_metadata(&source, &content)?;
        if let Some(previous) = assignee.filter(|previous| metadata.get("assignee").and_then(Value::as_str) != Some(previous)) {
            self.untracked(|| self.write_comment(&backed.absolute, &now, "Cleared assignee", &format!("Cleared assignment to {previous}")))?;
        }
        Ok(Completion { item: self.get(&path)?, advanced })
    }

    fn write_comment(&self, directory: &Path, created_at: &str, summary: &str, body: &str) -> Result<()> {
        let folder = directory.join(if self.settings().new_format_first { COMMENT_FOLDERS[1] } else { COMMENT_FOLDERS[0] });
        self.make_dir_all(&folder)?;
        let random = std::hash::BuildHasher::hash_one(&std::collections::hash_map::RandomState::new(), created_at);
        let target = folder.join(format!("{}-{:08x}.md", created_at.replace([':', '.'], "-"), random as u32));
        self.write_atomic(&target, format!("---\ncreatedAt: {created_at}\nsummary: {summary}\n---\n\n{body}\n").as_bytes())
    }

    /// A text file's content for a preview, with its media type; none of the body for a file that is not text or too large.
    pub fn content(&self, path: &str) -> Result<FileContent> {
        let path = normalize(path)?;
        let backed = self.backed(&path)?.ok_or_else(|| self.not_found(&path))?;
        let extension = extension(&backed.item.name);
        let kind = ori_view::file_kind(&backed.item.name);
        if backed.item.entry_kind != EntryKind::File || !kind.text {
            return Ok(FileContent { path, body: None, truncated: false, media_type: kind.media_type.into() });
        }
        let read = read_bounded(&backed.absolute, CONTENT_READ_LIMIT)?;
        let body = (!read.truncated && read.valid).then(|| if extension == ".md" { parse_document(&read.text).1 } else { read.text });
        Ok(FileContent { path, body, truncated: read.truncated, media_type: kind.media_type.into() })
    }

    /// `/fs/read`: a text file's source (frontmatter included) with its size and the sha256 a later write can guard with.
    pub fn file_read(&self, path: &str) -> Result<Value> {
        let path = normalize(path)?;
        let backed = self.backed(&path)?.ok_or_else(|| self.not_found(&path))?;
        let item = self.get(&path)?;
        let answer = |content: Option<String>, media_type: &str, size: u64, truncated: bool, hash: Option<String>| -> Result<Value> {
            Ok(serde_json::json!({ "item": serde_json::to_value(&item).map_err(|error| Error::Invalid(error.to_string()))?, "content": content, "mediaType": media_type, "size": size, "truncated": truncated, "contentHash": hash }))
        };
        let source = match (&backed.source, backed.item.entry_kind) {
            (Some(source), kind) if kind != EntryKind::Symlink => source.clone(),
            (_, EntryKind::Symlink) => return answer(None, "application/x-symlink", 0, false, None),
            _ => return answer(None, "inode/directory", 0, false, None),
        };
        let kind = ori_view::file_kind(&source.file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_default());
        let media_type = kind.media_type;
        let size = fs::symlink_metadata(&source).map_err(io)?.len();
        if !kind.text {
            return answer(None, media_type, size, false, None);
        }
        let mut bytes = Vec::new();
        fs::File::open(&source).map_err(io)?.take(CONTENT_READ_LIMIT as u64 + 1).read_to_end(&mut bytes).map_err(io)?;
        let truncated = bytes.len() > CONTENT_READ_LIMIT || size as usize > bytes.len();
        bytes.truncate(CONTENT_READ_LIMIT);
        let text = String::from_utf8(bytes.clone()).ok();
        let hash = (!truncated && text.is_some()).then(|| { use sha2::Digest; format!("{:x}", sha2::Sha256::digest(&bytes)) });
        answer(text.filter(|_| !truncated), media_type, size, truncated, hash)
    }

    /// What decides which paths are ignored: the index records it and rebuilds when it changes.
    pub(crate) fn ignore_policy(&self) -> String {
        self.settings().policy.clone()
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// The item an index row holds: a comment, or what `get` returns for any other indexed path. None when the path is not indexed, is ignored or is gone.
    pub(crate) fn index_item(&self, path: &str) -> Result<Option<Item>> {
        if !is_comment_path(path) {
            return if is_storage_path(path) { Ok(None) } else { Ok(self.backed(path)?.map(|backed| backed.item)) };
        }
        let absolute = self.absolute(path);
        let Ok(stat) = fs::symlink_metadata(&absolute) else { return Ok(None) };
        if !stat.is_file() || self.ignored(path, false) {
            return Ok(None);
        }
        let read = read_bounded(&absolute, FRONTMATTER_READ_LIMIT)?;
        let (mut frontmatter, body) = parse_document(&read.text);
        let name = path.rsplit('/').next().unwrap().to_string();
        let title = comment_title(&frontmatter, &body);
        if !frontmatter.contains_key("createdAt") {
            if let Some(created) = comment_created_at(&frontmatter, &name) {
                frontmatter.insert("createdAt".into(), Value::String(created));
            }
        }
        Ok(Some(Item {
            path: path.into(),
            name,
            item_type: "comment".into(),
            entry_kind: EntryKind::File,
            target_path: None,
            title,
            frontmatter,
            link: None,
            assignee: None,
            review_link: None,
            link_items: vec![],
            owner: None,
            activity_at: None,
            touched_at: None,
            opened_at: None,
            latest_comment: None,
            decision: None,
            open_decisions: None,
            has_children: false,
            editable_source: !read.truncated && read.valid,
        }))
    }

    /// A directory's comments, newest first, with how many it has (`listComments`): the names in both folders, and only the files in the page read.
    pub fn comments_list(&self, path: &str, offset: usize, limit: Option<usize>) -> Result<Value> {
        let path = normalize(path)?;
        let directory = self.backed(&path)?.ok_or_else(|| self.not_found(&path))?;
        if directory.item.entry_kind != EntryKind::Directory {
            return Err(Error::Invalid(format!("Item is not a folder: {path}")));
        }
        let current = if self.settings().new_format_first { COMMENT_FOLDERS[1] } else { COMMENT_FOLDERS[0] };
        let other = if current == COMMENT_FOLDERS[0] { COMMENT_FOLDERS[1] } else { COMMENT_FOLDERS[0] };
        let mut by_name: BTreeMap<String, &str> = BTreeMap::new();
        for folder in [other, current] {
            let Ok(entries) = fs::read_dir(directory.absolute.join(folder)) else { continue };
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if entry.file_type().is_ok_and(|kind| kind.is_file()) && name.ends_with(".md") {
                    by_name.insert(name, folder);
                }
            }
        }
        let total = by_name.len();
        let page = by_name.into_iter().rev().skip(offset).take(limit.unwrap_or(usize::MAX));
        let entries = page.map(|(name, folder)| self.comment(&join(&path, &format!("{folder}/{name}")))).collect::<Result<Vec<_>>>()?;
        Ok(serde_json::json!({ "total": total, "entries": entries }))
    }

    /// A comment as the server's `getComment` answers it (`OriComment`): the file's fields and its body without the trailing newline.
    pub fn comment(&self, path: &str) -> Result<Value> {
        let path = normalize(path)?;
        if !is_comment_path(&path) {
            return Err(Error::Invalid(format!("Item is not a comment: {path}")));
        }
        let text = fs::read_to_string(self.absolute(&path)).map_err(|_| self.not_found(&path))?;
        let (frontmatter, body) = parse_document(&text);
        let name = path.rsplit('/').next().unwrap().to_string();
        let field = |key: &str| frontmatter.get(key).and_then(Value::as_str).map_or(Value::Null, Value::from);
        let stored = body.strip_suffix('\n').map(|body| body.strip_suffix('\r').unwrap_or(body)).unwrap_or(&body);
        Ok(serde_json::json!({
            "path": path,
            "name": name,
            "directoryPath": comment_directory_path(&path),
            "createdAt": comment_created_at(&frontmatter, &name),
            "summary": field("summary"),
            "title": comment_title(&frontmatter, &body),
            "author": field("author"),
            "tag": field("tag"),
            "about": field("about"),
            "body": stored,
        }))
    }

    /// Whether a path exists and is not a directory (a symlink to one is not): what a refresh reads alone, where a directory is read with everything under it.
    pub(crate) fn is_leaf(&self, path: &str) -> bool {
        fs::symlink_metadata(self.absolute(path)).is_ok_and(|stat| !stat.is_dir())
    }

    pub(crate) fn is_nested_repository(&self, path: &str) -> bool {
        fs::symlink_metadata(self.absolute(path).join(".git")).is_ok()
    }

    pub(crate) fn not_found(&self, path: &str) -> Error {
        Error::NotFound(format!("Item not found: {path} (Ori root: {}; expected an exact root-relative path)", self.root.display()))
    }

    pub(crate) fn ignored(&self, path: &str, directory: bool) -> bool {
        self.settings().ignores(path, directory)
    }

    pub(crate) fn absolute(&self, path: &str) -> PathBuf {
        if path.is_empty() { self.root.clone() } else { self.root.join(path) }
    }

    pub(crate) fn metadata_files(&self) -> [&'static str; 2] {
        if self.settings().new_format_first { [METADATA, LEGACY_METADATA] } else { [LEGACY_METADATA, METADATA] }
    }

    pub(crate) fn read_metadata_source(&self, directory: &Path) -> Result<Option<(PathBuf, Vec<u8>)>> {
        for name in self.metadata_files() {
            let file = directory.join(name);
            match fs::read(&file) {
                Ok(bytes) => return Ok(Some((file, bytes))),
                Err(error) if matches!(error.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) || error.raw_os_error() == Some(21) => {}
                Err(error) => return Err(io(error)),
            }
        }
        Ok(None)
    }

    pub(crate) fn metadata_fields(&self, directory: &Path) -> Fields {
        match self.read_metadata_source(directory) {
            Ok(Some((_, bytes))) => match serde_json::from_slice::<Value>(&bytes) {
                Ok(Value::Object(fields)) => fields,
                _ => Fields::new(),
            },
            _ => Fields::new(),
        }
    }

    pub(crate) fn write_metadata(&self, source: &Path, content: &str) -> Result<()> {
        let directory = if source.ends_with(LEGACY_METADATA) { source.parent() } else { source.parent().and_then(Path::parent) }.unwrap();
        let [target, leftover] = self.metadata_files().map(|name| directory.join(name));
        self.write_atomic(&target, content.as_bytes())?;
        if self.remove_file(&leftover).is_ok() && leftover.parent().and_then(Path::file_name).is_some_and(|name| name == ".ori") {
            let _ = self.remove_dir(leftover.parent().unwrap());
        }
        Ok(())
    }

    pub(crate) fn backed(&self, path: &str) -> Result<Option<Backed>> {
        let absolute = self.absolute(path);
        let Ok(stat) = fs::symlink_metadata(&absolute) else { return Ok(None) };
        if !path.is_empty() {
            let parent = fs::canonicalize(absolute.parent().unwrap()).map_err(io)?;
            if !parent.starts_with(&self.root) {
                return Err(Error::Invalid(format!("Item path escapes configured root: {path}")));
            }
            if self.ignored(path, stat.is_dir()) {
                return Ok(None);
            }
        }
        self.backing(path, absolute, &stat).map(Some)
    }

    fn backing(&self, path: &str, absolute: PathBuf, stat: &fs::Metadata) -> Result<Backed> {
        let name = if path.is_empty() { String::new() } else { path.rsplit('/').next().unwrap().to_string() };
        let mut item = Item {
            path: path.into(),
            name,
            item_type: "file".into(),
            entry_kind: EntryKind::File,
            target_path: None,
            title: None,
            frontmatter: Fields::new(),
            link: None,
            assignee: None,
            review_link: None,
            link_items: vec![],
            owner: None,
            activity_at: None,
            touched_at: None,
            opened_at: None,
            latest_comment: None,
            decision: None,
            open_decisions: None,
            has_children: false,
            editable_source: false,
        };
        if stat.file_type().is_symlink() {
            item.item_type = "symlink".into();
            item.entry_kind = EntryKind::Symlink;
            item.target_path = self.symlink_target(&absolute);
            return Ok(Backed { item, text: None, absolute, source: None });
        }
        if stat.is_dir() {
            return self.directory_backing(item, absolute);
        }
        let ext = extension(&item.name);
        let mut text = None;
        let mut editable = None;
        if ext == ".md" {
            let read = read_bounded(&absolute, FRONTMATTER_READ_LIMIT)?;
            let (frontmatter, _) = parse_document(&read.text);
            item.frontmatter = frontmatter;
            if !read.truncated {
                editable = Some(read.valid);
                if read.valid {
                    text = Some(read.text);
                }
            }
        }
        let declared = item.frontmatter.get("type").and_then(Value::as_str).filter(|t| *t != "todo" && *t != "query").map(str::to_string);
        if ext == ".uri" {
            let read = read_bounded(&absolute, FRONTMATTER_READ_LIMIT)?;
            item.link = if read.truncated { None } else { parse_link_file_text(&read.text) };
        }
        item.item_type = declared.unwrap_or_else(|| if ext == ".uri" { "link".into() } else if ext.len() > 1 && ext != ".link" { ext[1..].to_string() } else { "file".into() });
        item.title = item.frontmatter.get("title").and_then(Value::as_str).map(str::to_string);
        if ext == ".md" && decision::is_decision_name(&item.name) {
            item.item_type = "decision".into();
            item.decision = text.as_deref().map(decision::parse);
            item.title = item.title.filter(|title| !title.trim().is_empty()).or_else(|| Some(item.name[..item.name.len() - decision::EXTENSION.len()].to_string()));
        }
        item.editable_source = match editable {
            Some(flag) => flag,
            None if ori_view::file_kind(&item.name).text => {
                let read = read_bounded(&absolute, CONTENT_READ_LIMIT)?;
                !read.truncated && read.valid
            }
            None => false,
        };
        Ok(Backed { item, text, source: Some(absolute.clone()), absolute })
    }

    fn directory_backing(&self, mut item: Item, absolute: PathBuf) -> Result<Backed> {
        item.entry_kind = EntryKind::Directory;
        item.item_type = "folder".into();
        let mut source = None;
        match self.read_metadata_source(&absolute).and_then(|stored| stored.map(|(file, bytes)| parse_metadata(&bytes, &file).and_then(|m| typed(m, &file).map(|t| (file, t)))).transpose()) {
            Ok(Some((file, Some((kind, metadata))))) => {
                item.item_type = kind.into();
                item.frontmatter = metadata;
                source = Some(file);
            }
            Ok(Some((_, None))) | Ok(None) => {}
            Err(Error::Invalid(message)) => {
                item.item_type = "error".into();
                item.frontmatter = Fields::from_iter([("error".to_string(), Value::String(message))]);
            }
            Err(_) => {}
        }
        if item.item_type == "folder" && source.is_none() {
            let listing = self.read_metadata_source(&absolute).ok().flatten().and_then(|(_, bytes)| serde_json::from_slice::<Value>(&bytes).ok());
            if let Some(Value::Object(metadata)) = listing {
                item.frontmatter = listing_fields(&metadata);
            }
        }
        if item.item_type == "todo" {
            item.title = item.frontmatter.get("title").and_then(Value::as_str).map(str::to_string);
        }
        let (visible, names) = match self.entry_names(&item.path, &absolute) {
            Ok(found) => found,
            Err(_) => (1, HashSet::new()),
        };
        item.has_children = visible > 0;
        if let Some(file) = &source {
            let read = read_bounded(file, CONTENT_READ_LIMIT)?;
            item.editable_source = !read.truncated && read.valid;
        }
        if item.item_type == "todo" {
            if let Some(file) = &source {
                self.todo_fields(&mut item, &absolute, file, &names)?;
            }
        }
        Ok(Backed { item, text: None, absolute, source })
    }

    /// Each assignee, review and link a todo carries, and its latest activity.
    fn todo_fields(&self, item: &mut Item, directory: &Path, metadata_file: &Path, names: &HashSet<String>) -> Result<()> {
        let linked = |value: Option<&Value>| value.and_then(Value::as_str).and_then(parse_link).map(|link| LinkedItem { uri: link.uri, target: link.target, title: None });
        item.assignee = linked(item.frontmatter.get("assignee"));
        item.review_link = linked(item.frontmatter.get("review").and_then(Value::as_object).and_then(|r| r.get("url")));
        item.link_items = item.frontmatter.get("links").and_then(Value::as_array).map(|links| links.iter().filter_map(|value| linked(Some(value))).collect()).unwrap_or_default();
        item.owner = item.frontmatter.get("owner").and_then(Value::as_str).map(str::to_string);
        item.open_decisions = Some(
            names
                .iter()
                .filter(|name| decision::is_decision_name(name))
                .filter(|name| read_bounded(&directory.join(name), FRONTMATTER_READ_LIMIT).is_ok_and(|read| decision::status_of(&read.text) == "open"))
                .count(),
        );
        let newest = self.newest_comment(directory, names);
        let latest_comment = newest.map(|(name, text)| {
            let (frontmatter, body) = parse_document(&text);
            let string = |key: &str| frontmatter.get(key).and_then(Value::as_str).map(str::to_string);
            LatestComment { created_at: comment_created_at(&frontmatter, &name), summary: string("summary"), title: comment_title(&frontmatter, &body), author: string("author") }
        });
        let modified = fs::metadata(metadata_file)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|elapsed| (elapsed.as_secs() as f64 * 1000.0 + f64::from(elapsed.subsec_nanos()) / 1e6).trunc() as i64);
        let created = item.frontmatter.get("createdAt").and_then(Value::as_str).and_then(parse_instant);
        let completed = item.frontmatter.get("completedAt").and_then(Value::as_str).and_then(parse_instant);
        let comment = latest_comment.as_ref().and_then(|c| c.created_at.as_deref()).and_then(parse_instant);
        let activity_at = [created, completed, comment, modified]
            .into_iter()
            .flatten()
            .max()
            .and_then(chrono::DateTime::<chrono::Utc>::from_timestamp_millis)
            .map(|time| time.to_rfc3339_opts(chrono::SecondsFormat::Millis, true));
        item.activity_at = Some(activity_at);
        crate::agent_activity::touch(item, &self.agent_activity());
        item.latest_comment = Some(latest_comment);
        Ok(())
    }

    fn newest_comment(&self, directory: &Path, names: &HashSet<String>) -> Option<(String, String)> {
        let mut found: BTreeMap<String, PathBuf> = BTreeMap::new();
        for folder in COMMENT_FOLDERS {
            if !names.contains(folder.split('/').next().unwrap()) {
                continue;
            }
            let Ok(entries) = fs::read_dir(directory.join(folder)) else { continue };
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if entry.file_type().is_ok_and(|t| t.is_file()) && name.ends_with(".md") {
                    found.insert(name, entry.path());
                }
            }
        }
        let (name, path) = found.into_iter().max_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()))?;
        Some((name, String::from_utf8_lossy(&fs::read(path).ok()?).into_owned()))
    }

    fn entry_names(&self, path: &str, absolute: &Path) -> std::io::Result<(usize, HashSet<String>)> {
        let mut visible = 0;
        let mut names = HashSet::new();
        let settings = self.settings();
        for entry in fs::read_dir(absolute)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().to_string();
            let child = join(path, &name);
            names.insert(name);
            if is_storage_path(&child) {
                continue;
            }
            if !settings.ignores(&child, entry.file_type()?.is_dir()) {
                visible += 1;
            }
        }
        Ok((visible, names))
    }

    fn symlink_target(&self, absolute: &Path) -> Option<String> {
        let target = fs::canonicalize(absolute).ok()?;
        let relative = target.strip_prefix(&self.root).ok()?;
        Some(relative.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"))
    }

    pub(crate) fn children(&self, directory: &Backed) -> Result<Vec<Backed>> {
        let mut children = vec![];
        let settings = self.settings();
        for entry in fs::read_dir(&directory.absolute).map_err(io)? {
            let entry = entry.map_err(io)?;
            let name = entry.file_name().to_string_lossy().to_string();
            let path = join(&directory.item.path, &name);
            let file_type = entry.file_type().map_err(io)?;
            if is_storage_path(&path) || is_comment_path(&path) || settings.ignores(&path, file_type.is_dir()) {
                continue;
            }
            let Ok(stat) = fs::symlink_metadata(entry.path()) else { continue };
            children.push(self.backing(&path, entry.path(), &stat)?);
        }
        Ok(children)
    }

    pub(crate) fn entry(&self, child: Backed, display: &DirectoryDisplay) -> Result<Entry> {
        let item = child.item;
        let content = item.entry_kind == EntryKind::File && shows_content(&item, display) && item.editable_source;
        let text = if content {
            let raw = match child.text {
                Some(text) => text,
                None => String::from_utf8_lossy(&fs::read(&child.absolute).map_err(io)?).into_owned(),
            };
            Some(text_item_editor_text(&raw))
        } else {
            None
        };
        let raw_text = text.filter(|text| !text.contains('\n'));
        let target = match (&item.entry_kind, &item.target_path) {
            (EntryKind::Symlink, Some(target)) => self.index_item(target)?,
            _ => None,
        };
        let (presentation_kind, rendered_text) = match &raw_text {
            Some(raw) => (
                match parse_directory_text(raw) {
                    DirectoryText::Heading { .. } => Presentation::Heading,
                    DirectoryText::Text => Presentation::Text,
                },
                rendered_directory_text(raw),
            ),
            None => (Presentation::Entry, rendered_entry_text(&item, target.as_ref())),
        };
        Ok(Entry { item, is_result: false, presentation_kind, rendered_text, raw_text, target })
    }
}

pub(crate) fn io(error: std::io::Error) -> Error {
    Error::Io(error.to_string())
}

pub(crate) fn join(parent: &str, name: &str) -> String {
    if parent.is_empty() { name.to_string() } else { format!("{parent}/{name}") }
}

pub(crate) fn normalize(input: &str) -> Result<String> {
    let invalid = || Error::Invalid(format!("Invalid item path: {input}"));
    let input = input.strip_prefix("./").unwrap_or(input);
    if input.starts_with('/') || input.contains('\0') {
        return Err(invalid());
    }
    let trimmed = input.strip_suffix('/').unwrap_or(input);
    if trimmed.split('/').any(|part| part == ".." || part == "." && trimmed != ".") || trimmed.contains("//") {
        return Err(invalid());
    }
    Ok(if trimmed == "." { String::new() } else { trimmed.to_string() })
}

pub(crate) fn extension(name: &str) -> String {
    match name.rfind('.') {
        Some(index) if index > 0 => name[index..].to_lowercase(),
        _ => String::new(),
    }
}

pub(crate) fn is_storage_path(path: &str) -> bool {
    let base = path.rsplit('/').next().unwrap_or("");
    if base == LEGACY_METADATA {
        return true;
    }
    if path == ".ori/views" || path.starts_with(".ori/views/") {
        return false;
    }
    path == ".ori" || path.starts_with(".ori/") || path.ends_with("/.ori") || path.contains("/.ori/")
}

struct Bounded {
    text: String,
    truncated: bool,
    valid: bool,
}

fn read_bounded(path: &Path, limit: usize) -> Result<Bounded> {
    let mut bytes = Vec::new();
    fs::File::open(path).map_err(io)?.take(limit as u64 + 1).read_to_end(&mut bytes).map_err(io)?;
    let truncated = bytes.len() > limit;
    bytes.truncate(limit);
    Ok(match String::from_utf8(bytes) {
        Ok(text) => Bounded { text, truncated, valid: true },
        Err(_) => Bounded { text: String::new(), truncated, valid: false },
    })
}

/// Splits `---`-fenced YAML frontmatter from the body; anything that does not parse as a mapping is no frontmatter.
pub(crate) fn parse_document(source: &str) -> (Fields, String) {
    let opening = if source.starts_with("---\n") { 4 } else if source.starts_with("---\r\n") { 5 } else { return (Fields::new(), source.into()) };
    let mut from = opening;
    while let Some(index) = source[from..].find("\n---") {
        let found = from + index;
        let after = found + 4;
        let end = if source[after..].starts_with("\r\n") { Some(after + 2) } else if source[after..].starts_with('\n') { Some(after + 1) } else if after == source.len() { Some(after) } else { None };
        if let Some(end) = end {
            let line_start = if source.as_bytes()[found - 1] == b'\r' && found - 1 >= opening { found - 1 } else { found };
            let yaml = &source[opening..line_start];
            let rest = source[end..].strip_prefix("\r\n").or_else(|| source[end..].strip_prefix('\n')).unwrap_or(&source[end..]);
            return match serde_yaml::from_str::<Value>(yaml) {
                Ok(Value::Object(fields)) => (fields, rest.to_string()),
                _ => (Fields::new(), source.into()),
            };
        }
        from = found + 1;
    }
    (Fields::new(), source.into())
}

fn comment_created_at(frontmatter: &Fields, name: &str) -> Option<String> {
    if let Some(Value::String(created)) = frontmatter.get("createdAt") {
        return Some(created.clone());
    }
    let caps = regex::Regex::new(r"^(\d{4}-\d{2}-\d{2})(?:T(\d{2})-(\d{2})(?:-(\d{2}))?(?:-(\d{3}))?Z?)?").unwrap().captures(name)?;
    let part = |index: usize, default: &str| caps.get(index).map_or(default, |m| m.as_str()).to_string();
    let text = format!("{}T{}:{}:{}.{}Z", &caps[1], part(2, "00"), part(3, "00"), part(4, "00"), part(5, "000"));
    chrono::DateTime::parse_from_rfc3339(&text).ok().map(|time| time.with_timezone(&chrono::Utc).to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
}

fn comment_title(frontmatter: &Fields, body: &str) -> Option<String> {
    if let Some(summary) = frontmatter.get("summary").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        return Some(summary.to_string());
    }
    let line = body.lines().map(str::trim).find(|line| !line.is_empty())?;
    let steps: [(&str, &str); 5] = [
        (r"^#{1,6}\s+", ""),
        (r"^>\s*", ""),
        (r"^(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?", ""),
        (r"!?\[([^\]]*)\]\([^)]*\)", "$1"),
        (r"\[\[([^\]|]*)(?:\|([^\]]*))?\]\]", "$1"),
    ];
    let text = steps.iter().fold(line.to_string(), |text, (pattern, with)| regex::Regex::new(pattern).unwrap().replace_all(&text, *with).into_owned());
    Some(strip_emphasis(&text).trim().to_string()).filter(|text| !text.is_empty())
}

/// Unwraps `**x**`, `__x__`, `*x*`, `_x_`, `~~x~~` and `` `x` `` pairs, trying the markers in that order at each position.
fn strip_emphasis(text: &str) -> String {
    const MARKERS: [&str; 6] = ["**", "__", "*", "_", "~~", "`"];
    let mut out = String::new();
    let mut rest = text;
    'scan: while let Some(first) = rest.chars().next() {
        for marker in MARKERS {
            if let Some(after) = rest.strip_prefix(marker) {
                let skip = after.chars().next().map_or(0, char::len_utf8);
                if let Some(close) = after[skip..].find(marker).map(|index| index + skip).filter(|_| skip > 0) {
                    out.push_str(&after[..close]);
                    rest = &after[close + marker.len()..];
                    continue 'scan;
                }
            }
        }
        out.push(first);
        rest = &rest[first.len_utf8()..];
    }
    out
}

fn parse_instant(value: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(value)
        .map(|time| time.timestamp_millis())
        .ok()
        .or_else(|| chrono::NaiveDate::parse_from_str(value, "%Y-%m-%d").ok().map(|date| date.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp_millis()))
}

pub(crate) fn parse_metadata(source: &[u8], file: &Path) -> Result<Fields> {
    match serde_json::from_slice::<Value>(source) {
        Ok(Value::Object(fields)) => Ok(fields),
        _ => Err(Error::Invalid(format!("Invalid directory metadata: {}", file.display()))),
    }
}

/// A directory's metadata makes it a todo, or a folder with a query; plain folder metadata is neither.
fn typed(metadata: Fields, file: &Path) -> Result<Option<(&'static str, Fields)>> {
    let kind = metadata.get("type");
    if let Some(kind) = kind {
        if kind != "todo" && kind != "query" {
            let shown = match kind {
                Value::String(text) => text.clone(),
                other => other.to_string(),
            };
            return Err(Error::Invalid(format!("Invalid directory metadata: unknown type {shown} ({})", file.display())));
        }
    }
    let has_query = metadata.get("query").is_some_and(Value::is_string);
    if kind.is_none() && !has_query {
        return Ok(None);
    }
    if metadata.get("order").is_some_and(|order| !order.as_array().is_some_and(|items| items.iter().all(Value::is_string))) {
        let label = if kind.is_some_and(|kind| kind == "todo") { "todo" } else { "query" };
        return Err(Error::Invalid(format!("Invalid {label} directory metadata: order must be an array of strings ({})", file.display())));
    }
    if kind.is_some_and(|kind| kind == "todo") {
        return Ok(Some(("todo", metadata)));
    }
    let mut metadata = metadata;
    if !has_query {
        metadata.insert("query".into(), "".into());
    }
    Ok(Some(("folder", metadata)))
}

fn listing_fields(metadata: &Fields) -> Fields {
    let mut fields = Fields::new();
    for key in ["sort", "group", "icon"] {
        if let Some(Value::String(value)) = metadata.get(key) {
            fields.insert(key.into(), Value::String(value.clone()));
        }
    }
    if let Some(Value::Array(names)) = metadata.get("fieldOrder") {
        let mut unique: Vec<Value> = vec![];
        for name in names.iter().filter(|name| name.is_string()) {
            if !unique.contains(name) {
                unique.push(name.clone());
            }
        }
        if !unique.is_empty() {
            fields.insert("fieldOrder".into(), Value::Array(unique));
        }
    }
    fields
}

pub(crate) fn parse_display(value: Option<&Value>) -> DirectoryDisplay {
    let item_display = |value: &Value| match value.as_str() {
        Some("content") => Some(ItemDisplay::Content),
        Some("file") => Some(ItemDisplay::File),
        _ => None,
    };
    let Some(Value::Object(stored)) = value else { return DirectoryDisplay::default() };
    let items = stored
        .get("items")
        .and_then(Value::as_object)
        .map(|items| items.iter().filter_map(|(name, value)| item_display(value).map(|display| (name.clone(), display))).collect())
        .unwrap_or_default();
    DirectoryDisplay { default: stored.get("default").and_then(item_display), items }
}

fn shows_content(item: &Item, display: &DirectoryDisplay) -> bool {
    item.item_type != "error" && item.item_type != "link" && item.name.to_lowercase().ends_with(".md") && display.items.get(&item.name).copied().or(display.default).unwrap_or(ItemDisplay::File) == ItemDisplay::Content
}

/// The order a directory shows: placed names in stored order, then the rest by the saved sort or by name.
pub(crate) fn place(mut children: Vec<Backed>, metadata: &Fields) -> Vec<Backed> {
    let order: Vec<&str> = metadata.get("order").and_then(Value::as_array).map(|items| items.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    children.sort_by(|a, b| a.item.name.encode_utf16().cmp(b.item.name.encode_utf16()));
    let mut placed = vec![];
    for name in &order {
        if let Some(index) = children.iter().position(|child| child.item.name == *name) {
            placed.push(children.remove(index));
        }
    }
    if let Some(sort) = metadata.get("sort").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        let field = sort.trim_start_matches('-');
        let key = |child: &Backed| -> Option<String> {
            match field {
                "type" => Some(child.item.item_type.clone()),
                "name" => Some(child.item.name.clone()),
                "path" => Some(child.item.path.clone()),
                other => child.item.frontmatter.get(other).and_then(|v| match v {
                    Value::String(text) => Some(text.clone()),
                    Value::Null => None,
                    other => Some(other.to_string()),
                }),
            }
        };
        let descending = sort.starts_with('-');
        children.sort_by(|a, b| match (key(a), key(b)) {
            (Some(x), Some(y)) if x != y => if descending { collate_compare(&y, &x) } else { collate_compare(&x, &y) },
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (Some(_), None) => std::cmp::Ordering::Less,
            _ => collate_compare(&a.item.name, &b.item.name),
        });
    }
    placed.extend(children);
    placed
}
