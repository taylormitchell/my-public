//! Ori's writes: create, rename, move with placement and reference rewrites, todo field updates and comments. Each follows
//! the TypeScript `OriMutationService` and writes the same files; `scripts/diff-mutations.ts` holds the two to byte equality.

mod decision;
mod document;
mod ops;
mod placement;
mod references;
mod remove;
mod state;
mod structure;
mod view;
pub use document::{ConvertEntry, Document, DocumentChange, DocumentView, ReplaceBlank};
pub(crate) use document::is_directory_metadata_path;
pub use structure::{CapturedTarget, IndentDirection, ShiftEntry};
pub use view::{ViewContext, ViewGroup};
pub(crate) use state::parsed_settings;
mod todo;
mod writes;

pub(crate) use writes::Recorder;
pub use writes::Effect;

pub use ops::{PasteItem, ReorderHost};

pub use references::{NoReferences, PathMapping, ReferenceLookup, ReferencePlan, WalkReferences};

use crate::engine::{io, is_storage_path, join, normalize, parse_document, parse_metadata};
use crate::model::*;
use crate::text::{is_comment_path, plain_title_text};
use crate::history::History;
use crate::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Position {
    Top,
    Above,
    Below,
    End,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CreateKind {
    File,
    Md,
    Folder,
    Todo,
    Query,
    Symlink,
}

impl CreateKind {
    fn is_directory(self) -> bool {
        matches!(self, CreateKind::Folder | CreateKind::Todo | CreateKind::Query)
    }
}

/// Where an entry goes among its siblings; the engine's default is the end, as the TypeScript service's.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Placement {
    pub relative_to: Option<String>,
    pub position: Option<Position>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateInput {
    pub parent_path: String,
    pub title: String,
    pub name: Option<String>,
    #[serde(rename = "type")]
    pub kind: CreateKind,
    pub target_path: Option<String>,
    pub body: Option<String>,
    pub description: Option<String>,
    pub fields: Option<Fields>,
    #[serde(flatten)]
    pub placement: Placement,
    #[serde(default)]
    pub exact_name: bool,
    #[serde(default)]
    pub strict_name: bool,
    pub as_of: Option<String>,
    pub display: Option<ItemDisplay>,
    #[serde(default)]
    pub create_parent: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum RenameField {
    #[default]
    Title,
    Name,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Clock {
    pub as_of: Option<String>,
    pub time_zone: Option<String>,
}

/// Every write the Rust core makes, as the clients' routes send them.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum Mutation {
    Create(CreateInput),
    Rename { path: String, title: String, #[serde(default)] field: RenameField },
    Move { path: String, parent_path: String, #[serde(flatten)] placement: Placement },
    UpdateTodo { path: String, patch: Fields, #[serde(flatten)] clock: Clock },
    Complete { path: String, completed: bool, #[serde(flatten)] clock: Clock },
    ScheduleLater { path: String, as_of: Option<String> },
    AddComment { path: String, body: String, summary: Option<String>, tag: Option<String>, about: Option<String>, author: Option<String>, name: Option<String> },
    UpdateComment { path: String, summary: Option<Option<String>>, body: Option<String> },
    Remove { paths: Vec<String>, #[serde(default = "default_remove_command")] command: String, #[serde(default)] targets: Option<Vec<CapturedTarget>> },
    MoveAndLeaveLinks { paths: Vec<String>, parent_path: String, #[serde(flatten)] placement: Placement },
    MoveAndLink { parent_path: String, items: Vec<PasteItem>, #[serde(flatten)] placement: Placement },
    SetDirectoryOrder { path: String, ordered_paths: Vec<String> },
    RetargetSymlink { path: String, target_path: String },
    ShiftMany { entries: Vec<ShiftEntry>, direction: IndentDirection },
    Restore { ids: Vec<String> },
    DeletePermanently { ids: Vec<String> },
    CreateMany { parent_path: String, texts: Vec<String>, #[serde(flatten)] placement: Placement },
    Copy { path: String, parent_path: String, #[serde(flatten)] placement: Placement },
    Paste { parent_path: String, items: Vec<PasteItem>, #[serde(flatten)] placement: Placement },
    PasteCut { id: String, parent_path: String, current_path: Option<String>, #[serde(flatten)] placement: Placement },
    ReturnToTrash { id: String, current_path: String },
    MoveMany { paths: Vec<String>, parent_path: String, #[serde(flatten)] placement: Placement },
    Reorder { host_kind: ReorderHost, host_path: String, paths: Vec<String>, #[serde(flatten)] placement: Placement, #[serde(flatten)] clock: Clock },
    CreateInView { #[serde(flatten)] input: CreateInput, view: Option<ViewContext>, todo_parent: String, time_zone: Option<String> },
    SetDisplay { paths: Vec<String>, display: ItemDisplay },
    SetDirectoryDisplay { path: String, display: ItemDisplay },
    /// `continues` says that this is a later save of the editing the last one began: they are one undo step.
    WriteFile { path: String, body: String, expected_hash: Option<String>, #[serde(default)] continues: bool },
    UpdateSettings { patch: Fields, #[serde(default)] expected: Fields },
    UpdateListingField { path: String, field: String, value: Option<String> },
    SetFieldOrder { path: String, names: Vec<String> },
    RemoveQuery { path: String },
    ClearQueryResultOrder { path: String },
    DocumentWrite { path: String, content: String, #[serde(flatten)] view: DocumentView },
    DocumentPatch { path: String, changes: Vec<DocumentChange>, #[serde(flatten)] view: DocumentView },
    ReplaceBlank(ReplaceBlank),
    ViewDrop { paths: Vec<String>, group: ViewGroup, host_kind: ReorderHost, host_path: String, #[serde(flatten)] placement: Placement, #[serde(flatten)] clock: Clock },
    ConvertToTodos { entries: Vec<ConvertEntry>, view: Option<ViewContext>, todo_parent: String, #[serde(flatten)] clock: Clock },
    /// Remove on rows: each deletes its link or item, or takes a fact away from a query match (ORG-04).
    ViewRemove { rows: Vec<ori_view::remove::Removal>, #[serde(default = "default_remove_command")] command: String, #[serde(default)] targets: Option<Vec<CapturedTarget>>, #[serde(flatten)] clock: Clock },
    /// Move on rows (ORI-213): each moves its entry, or is linked at the destination and loses its query match's fact.
    ViewMove { rows: Vec<ori_view::remove::Moving>, parent_path: String, #[serde(flatten)] placement: Placement, #[serde(flatten)] clock: Clock },
    /// Answers, sends, reopens or withdraws a decision, or records its delivery (DCN-03).
    Decide { path: String, change: ori_view::decision::Change },
    /// Writes a new decision file (DCN-02).
    CreateDecision { parent_path: String, decision: ori_view::decision::NewDecision, author: Option<String>, as_of: Option<String>, #[serde(flatten)] placement: Placement },
}

fn default_remove_command() -> String {
    "Remove".into()
}

/// What a mutation changed: the resulting item, and for a rename or move the path it came from.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub old_path: Option<String>,
    pub item: Option<Item>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trash: Option<Value>,
    /// The items a batch operation produced, in order (`createMany`, paste, `moveMany`, reorder).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub items: Option<Vec<Item>>,
    /// Every workspace path the mutation wrote, moved or removed (the paths an index refresh takes).
    pub changed_paths: Vec<String>,
}

fn invalid(message: impl Into<String>) -> Error {
    Error::Invalid(message.into())
}

pub(crate) fn pretty(fields: &Fields) -> String {
    format!("{}\n", serde_json::to_string_pretty(fields).expect("json serializes"))
}

pub(crate) fn parent_item_path(path: &str) -> &str {
    path.rfind('/').map_or("", |index| &path[..index])
}

pub(crate) fn basename(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

pub fn slugify(value: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    let lowered: String = plain_title_text(value).to_lowercase().nfkd().filter(|c| c.is_ascii_alphanumeric() || c.is_whitespace() || *c == '-').collect();
    let hyphenated = regex::Regex::new(r"\s+").unwrap().replace_all(lowered.trim(), "-").into_owned();
    let collapsed = regex::Regex::new(r"-+").unwrap().replace_all(&hyphenated, "-").into_owned();
    let trimmed = collapsed.trim_matches('-');
    let cut: String = trimmed.chars().take(80).collect();
    cut.trim_end_matches('-').to_string()
}

pub(crate) fn valid_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !is_storage_path(name) && !name.contains('/') && !name.contains('\0')
}

fn numbered_name(requested: &str, copy: u32, file: bool) -> String {
    if copy == 1 {
        return requested.to_string();
    }
    let ext = if file { extension_case(requested) } else { String::new() };
    let stem = &requested[..requested.len() - ext.len()];
    format!("{stem}-{copy}{ext}")
}

fn extension_case(name: &str) -> String {
    if ori_view::decision::is_decision_name(name) {
        return name[name.len() - ori_view::decision::EXTENSION.len()..].to_string();
    }
    match name.rfind('.') {
        Some(index) if index > 0 => name[index..].to_string(),
        _ => String::new(),
    }
}

pub(crate) fn exists(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

fn display_value(value: ItemDisplay) -> &'static str {
    match value {
        ItemDisplay::Content => "content",
        ItemDisplay::File => "file",
    }
}

fn parse_item_display(value: Option<&Value>) -> Option<ItemDisplay> {
    match value.and_then(Value::as_str) {
        Some("content") => Some(ItemDisplay::Content),
        Some("file") => Some(ItemDisplay::File),
        _ => None,
    }
}

fn display_of(metadata: &Fields) -> (Option<ItemDisplay>, Vec<(String, ItemDisplay)>) {
    let Some(Value::Object(stored)) = metadata.get("display") else { return (None, vec![]) };
    let items = match stored.get("items") {
        Some(Value::Object(items)) => items.iter().filter_map(|(name, value)| parse_item_display(Some(value)).map(|d| (name.clone(), d))).collect(),
        _ => vec![],
    };
    (parse_item_display(stored.get("default")), items)
}

fn with_directory_display(metadata: &mut Fields, default: Option<ItemDisplay>, items: Vec<(String, ItemDisplay)>) {
    metadata.shift_remove("display");
    if default.is_none() && items.is_empty() {
        return;
    }
    let mut display = Fields::new();
    if let Some(default) = default {
        display.insert("default".into(), display_value(default).into());
    }
    if !items.is_empty() {
        display.insert("items".into(), Value::Object(items.into_iter().map(|(name, value)| (name, Value::from(display_value(value)))).collect()));
    }
    metadata.insert("display".into(), Value::Object(display));
}

pub(crate) fn entry_display(metadata: &Fields, name: &str) -> Option<ItemDisplay> {
    display_of(metadata).1.into_iter().find(|(key, _)| key == name).map(|(_, value)| value)
}

pub(crate) fn with_entry_display(metadata: &mut Fields, name: &str, value: Option<ItemDisplay>) {
    let (default, items) = display_of(metadata);
    if entry_display(metadata, name) == value {
        return;
    }
    let mut items: Vec<_> = items.into_iter().filter(|(key, _)| key != name).collect();
    if let Some(value) = value {
        items.push((name.to_string(), value));
    }
    with_directory_display(metadata, default, items);
}

fn string_array(value: Option<&Value>) -> Vec<String> {
    value.and_then(Value::as_array).map(|items| items.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default()
}

pub(crate) fn append_missing_order_entries(value: Option<&Value>, names: &[String]) -> Vec<String> {
    let mut order: Vec<String> = vec![];
    let is_metadata = |entry: &str| entry == ".ori.json" || entry.starts_with(".ori/") || entry == ".ori";
    for entry in string_array(value) {
        if is_metadata(&entry) || (!entry.starts_with('/') && !names.contains(&entry)) || order.contains(&entry) {
            continue;
        }
        order.push(entry);
    }
    let mut sorted = names.to_vec();
    sorted.sort();
    for name in sorted {
        if !is_metadata(&name) && !order.contains(&name) {
            order.push(name);
        }
    }
    order
}

fn place_key(existing: Vec<String>, key: &str, relative_to: Option<&str>, position: Position) -> Vec<String> {
    let mut keys: Vec<String> = existing.into_iter().filter(|entry| entry != key).collect();
    if position == Position::Top {
        keys.insert(0, key.to_string());
        return keys;
    }
    let Some(relative_to) = relative_to.filter(|_| position != Position::End) else {
        keys.push(key.to_string());
        return keys;
    };
    match keys.iter().position(|entry| entry == relative_to) {
        None => keys.push(key.to_string()),
        Some(index) => keys.insert(index + usize::from(position == Position::Below), key.to_string()),
    }
    keys
}

fn order_value(order: Vec<String>) -> Value {
    Value::Array(order.into_iter().map(Value::from).collect())
}

fn set_order(metadata: &mut Fields, order: Vec<String>) {
    metadata.insert("order".into(), order_value(order));
}

impl Engine {
    pub(crate) fn require_directory(&self, path: &str) -> Result<PathBuf> {
        let absolute = self.absolute(path);
        match fs::symlink_metadata(&absolute) {
            Ok(stat) if stat.is_dir() => self.refuse_in_todo(&absolute).map(|()| absolute),
            Ok(_) => Err(invalid(format!("Cannot create children under: {path}"))),
            Err(_) => Err(Error::NotFound(format!("Item not found: {path}"))),
        }
    }

    pub(crate) fn container_metadata(&self, directory: &Path) -> Result<(Fields, Option<PathBuf>)> {
        match self.read_metadata_source(directory)? {
            Some((file, bytes)) => Ok((parse_metadata(&bytes, &file)?, Some(file))),
            None => Ok((Fields::new(), None)),
        }
    }

    pub(crate) fn write_container_metadata(&self, directory: &Path, source: Option<PathBuf>, metadata: &Fields) -> Result<()> {
        let source = source.unwrap_or_else(|| directory.join(self.metadata_files()[0]));
        self.write_metadata(&source, &pretty(metadata))
    }

    /// The names a directory lists for placement: its entries without storage files and ignored paths.
    pub(crate) fn child_names(&self, path: &str) -> Result<Vec<String>> {
        let mut names = vec![];
        let settings = self.settings();
        for entry in fs::read_dir(self.absolute(path)).map_err(io)? {
            let entry = entry.map_err(io)?;
            let name = entry.file_name().to_string_lossy().to_string();
            let child = join(path, &name);
            if is_storage_path(&child) || settings.ignores(&child, entry.file_type().map_err(io)?.is_dir()) {
                continue;
            }
            names.push(name);
        }
        Ok(names)
    }

    pub(crate) fn update_container_metadata(&self, path: &str, mutate: impl FnOnce(&mut Fields)) -> Result<()> {
        let directory = self.absolute(path);
        let (mut metadata, source) = self.container_metadata(&directory)?;
        mutate(&mut metadata);
        self.write_container_metadata(&directory, source, &metadata)
    }

    fn validate_placement(&self, parent_path: &str, placement: &Placement) -> Result<()> {
        let position = placement.position.unwrap_or(Position::End);
        if matches!(position, Position::End | Position::Top) {
            return Ok(());
        }
        let anchor = placement.relative_to.as_deref();
        if let Some(anchor) = anchor {
            if self.anchored_on_result(parent_path, anchor)? {
                return Ok(());
            }
        }
        if anchor.is_none_or(|anchor| !self.child_names(parent_path).map_or(false, |names| names.iter().any(|name| join(parent_path, name) == anchor))) {
            let shown = if parent_path.is_empty() { "." } else { parent_path };
            return Err(invalid(format!("Placement anchor no longer exists in {shown}: {}", anchor.unwrap_or("(none)"))));
        }
        Ok(())
    }

    pub(crate) fn update_child_order(&self, parent_path: &str, created_name: &str, placement: &Placement, display: Option<ItemDisplay>) -> Result<()> {
        let children = self.child_names(parent_path)?;
        let relative_child = placement.relative_to.as_deref().and_then(|anchor| children.iter().find(|name| join(parent_path, name) == anchor)).cloned();
        let position = placement.position.unwrap_or(Position::End);
        let query_order = self.result_anchored_order(parent_path, &[join(parent_path, created_name)], placement)?;
        self.note_placed(parent_path, &[created_name.to_string()]);
        self.update_container_metadata(parent_path, |metadata| {
            let order = append_missing_order_entries(metadata.get("order"), &children);
            if let Some(display) = display {
                with_entry_display(metadata, created_name, Some(display));
            }
            set_order(metadata, place_key(order, created_name, relative_child.as_deref(), position));
            if let Some(order) = query_order {
                set_order(metadata, order);
            }
        })
    }

    pub fn create(&self, input: CreateInput) -> Result<Item> {
        let title = input.title.trim().to_string();
        if title.is_empty() {
            return Err(invalid("Title is required"));
        }
        let requested = input.name.as_deref().unwrap_or(&title).trim().to_string();
        if requested.is_empty() {
            return Err(invalid("Name is required"));
        }
        let typed_todo = input.kind == CreateKind::Query && input.fields.as_ref().is_some_and(|fields| fields.get("type").is_some_and(|kind| kind == "todo"));
        if (input.kind == CreateKind::Todo || typed_todo) && self.todos_moved() {
            return Err(crate::moved::todos_moved_error());
        }
        let parent_path = normalize(&input.parent_path)?;
        if !self.absolute(&parent_path).exists() && (input.kind == CreateKind::Query || input.create_parent) {
            self.make_dir_all(&self.absolute(&parent_path))?;
        }
        let parent = self.require_directory(&parent_path)?;
        let is_text = input.kind == CreateKind::File && input.display == Some(ItemDisplay::Content);
        let exact = input.exact_name || input.kind != CreateKind::Todo;
        let slug = if exact { requested.clone() } else { slugify(&requested) };
        if !valid_name(&slug) {
            return Err(invalid(format!("Title has no usable filename: {requested}")));
        }
        let description = input.description.clone().or_else(|| if input.kind == CreateKind::Todo { input.fields.as_ref().and_then(|f| f.get("description")).and_then(Value::as_str).map(str::to_string) } else { None });
        let metadata = match input.kind {
            CreateKind::Todo => Some(todo::todo_metadata(input.fields.clone().unwrap_or_default(), &title, description.as_deref(), input.as_of.as_deref())?),
            CreateKind::Query => Some(todo::query_metadata(input.fields.clone().unwrap_or_default())?),
            _ => None,
        };
        let content = match input.kind {
            CreateKind::File | CreateKind::Md => {
                let body = input.body.clone().unwrap_or_default();
                Some(if is_text { format!("{}\n", body.replace("\r\n", "\n").replace('\r', "\n").trim_end_matches('\n')) } else { body })
            }
            _ => None,
        };
        let link_target = if input.kind == CreateKind::Symlink {
            let target = input.target_path.as_deref().ok_or_else(|| invalid("Symlink target is required"))?;
            let target = normalize(target)?;
            if !self.absolute(&target).exists() && fs::symlink_metadata(self.absolute(&target)).is_err() {
                return Err(Error::NotFound(format!("Item not found: {target}")));
            }
            let relative = pathdiff_relative(&parent, &self.absolute(&target));
            Some(if relative.is_empty() { ".".to_string() } else { relative })
        } else {
            None
        };
        let requested_name = if input.kind == CreateKind::Md && extension_case(&slug).is_empty() { format!("{slug}.md") } else { slug.clone() };
        if let Some(content) = &content {
            self.refuse_todo_write(&join(&parent_path, &requested_name), content.as_bytes())?;
        }
        let install = |absolute: &Path| -> std::io::Result<()> {
            match input.kind {
                CreateKind::Folder => self.make_dir(absolute),
                CreateKind::Todo | CreateKind::Query => {
                    self.make_dir(absolute)?;
                    let source = absolute.join(self.metadata_files()[0]);
                    self.write_metadata(&source, &pretty(metadata.as_ref().unwrap())).map_err(|e| std::io::Error::other(e.to_string()))
                }
                CreateKind::File | CreateKind::Md => {
                    self.create_file(absolute, content.as_ref().unwrap().as_bytes())
                }
                CreateKind::Symlink => self.make_symlink(link_target.as_ref().unwrap(), absolute),
            }
        };
        let name = if input.strict_name {
            let absolute = parent.join(&requested_name);
            if exists(&absolute) {
                return Err(invalid(format!("Item already exists: {}", join(&parent_path, &requested_name))));
            }
            install(&absolute).map_err(io)?;
            requested_name
        } else {
            let mut allocated = None;
            for copy in 1..=10_000 {
                let name = numbered_name(&requested_name, copy, !input.kind.is_directory());
                match install(&parent.join(&name)) {
                    Ok(()) => {
                        allocated = Some(name);
                        break;
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(error) => return Err(io(error)),
                }
            }
            allocated.ok_or_else(|| invalid(format!("Could not allocate a unique name for: {slug}")))?
        };
        self.update_child_order(&parent_path, &name, &input.placement, input.display)?;
        let created = self.get(&join(&parent_path, &name))?;
        if let Some(assignee) = created.assignee.as_ref() {
            self.add_comment(&created.path, "Assigned agent", &format!("Assigned to {}", assignee.uri))?;
        }
        Ok(created)
    }

    pub fn rename(&self, path: &str, title: &str, field: RenameField, lookup: &dyn ReferenceLookup) -> Result<Outcome> {
        let path = normalize(path)?;
        let next_title = title.trim();
        if next_title.is_empty() {
            return Err(invalid("Name is required"));
        }
        let backed = self.backed(&path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {path}")))?;
        if path.is_empty() {
            return Err(invalid("Cannot rename the root item"));
        }
        if is_comment_path(&path) {
            return Err(invalid("A comment's name never changes"));
        }
        if field == RenameField::Title && backed.item.item_type == "todo" {
            let source = backed.source.clone().ok_or_else(|| invalid(format!("Item has no writable metadata: {path}")))?;
            let mut metadata = parse_metadata(&fs::read(&source).map_err(io)?, &source)?;
            metadata.insert("title".into(), next_title.into());
            self.write_metadata(&source, &pretty(&metadata))?;
            return Ok(Outcome { old_path: Some(path.clone()), item: Some(self.get(&path)?), trash: None, items: None, changed_paths: vec![] });
        }
        if !valid_name(next_title) {
            return Err(invalid(format!("Invalid filename: {next_title}")));
        }
        let parent_path = parent_item_path(&path).to_string();
        let parent_absolute = self.absolute(&parent_path);
        let own = basename(&path).to_string();
        let file = backed.item.entry_kind != EntryKind::Directory;
        let next_name = {
            let mut found = None;
            for copy in 1..=10_000 {
                let name = numbered_name(next_title, copy, file);
                if !exists(&parent_absolute.join(&name)) {
                    found = Some(name);
                    break;
                }
                if copy == 1 && own.to_lowercase() == name.to_lowercase() {
                    let entries: Vec<String> = fs::read_dir(&parent_absolute).map_err(io)?.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_string()).collect();
                    if !entries.contains(&name) || name == own {
                        found = Some(name);
                        break;
                    }
                }
            }
            found.ok_or_else(|| invalid(format!("Could not allocate a copy for: {next_title}")))?
        };
        let next_path = join(&parent_path, &next_name);
        if next_path == path {
            return Ok(Outcome { old_path: Some(path), item: Some(backed.item), trash: None, items: None, changed_paths: vec![] });
        }
        let siblings = self.child_names(&parent_path)?;
        let plan = self.prepare_move(lookup, vec![PathMapping { old_path: path.clone(), new_path: next_path.clone() }])?;
        self.rename_path(&self.absolute(&path), &self.absolute(&next_path))?;
        self.apply_references(&plan)?;
        self.remap_settings(&plan.mappings)?;
        self.update_container_metadata(&parent_path, |metadata| {
            if let Some(display) = entry_display(metadata, &own) {
                with_entry_display(metadata, &own, None);
                with_entry_display(metadata, &next_name, Some(display));
            }
            let order = append_missing_order_entries(metadata.get("order"), &siblings).into_iter().map(|entry| if entry == own { next_name.clone() } else { entry }).collect();
            set_order(metadata, order);
        })?;
        self.rename_comment_about(&parent_absolute, &own, &next_name)?;
        Ok(Outcome { old_path: Some(path), item: Some(self.get(&next_path)?), trash: None, items: None, changed_paths: vec![] })
    }

    pub fn move_item(&self, path: &str, parent_path: &str, placement: &Placement, lookup: &dyn ReferenceLookup) -> Result<Outcome> {
        self.move_one(path, parent_path, placement, Some(lookup)).map(|(outcome, plan)| {
            drop(plan);
            outcome
        })
    }

    /// One move; with no `lookup` the caller owns the reference plan (`move_many` plans once for every path).
    pub(crate) fn move_one(&self, path: &str, parent_path: &str, placement: &Placement, lookup: Option<&dyn ReferenceLookup>) -> Result<(Outcome, Option<ReferencePlan>)> {
        let path = normalize(path)?;
        let parent_path = normalize(parent_path)?;
        if path.is_empty() {
            return Err(invalid("Cannot move the root item"));
        }
        if is_comment_path(&path) {
            return Err(invalid("A comment stays with its directory"));
        }
        if parent_path == path || parent_path.starts_with(&format!("{path}/")) {
            return Err(invalid("Cannot move an item into itself"));
        }
        let source = self.backed(&path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {path}")))?;
        let parent = self.require_directory(&parent_path)?;
        self.validate_placement(&parent_path, placement)?;
        let old_parent_path = parent_item_path(&path).to_string();
        let old_siblings = self.child_names(&old_parent_path)?;
        let name = source.item.name.clone();
        let storage_name = basename(&path).to_string();
        let next_path = join(&parent_path, &name);
        let destination = parent.join(&storage_name);
        if next_path != path && exists(&destination) {
            return Err(invalid(format!("Item already exists: {next_path}")));
        }
        let moving = old_parent_path != parent_path;
        let plan = match lookup {
            Some(lookup) => Some(self.prepare_move(lookup, vec![PathMapping { old_path: path.clone(), new_path: next_path.clone() }])?),
            None => None,
        };
        let mut display = None;
        if moving {
            display = entry_display(&self.container_metadata(&self.absolute(&old_parent_path))?.0, &name);
            self.move_physical(&self.absolute(&path), &destination)?;
            if let Some(plan) = &plan {
                self.apply_references(plan)?;
                self.remap_settings(&plan.mappings)?;
            }
            if !self.is_moved_todo(&self.absolute(&old_parent_path)) {
                self.update_container_metadata(&old_parent_path, |metadata| {
                    with_entry_display(metadata, &name, None);
                    let order = append_missing_order_entries(metadata.get("order"), &old_siblings).into_iter().filter(|entry| *entry != name).collect();
                    set_order(metadata, order);
                })?;
            }
        }
        self.update_child_order(&parent_path, &name, placement, display)?;
        Ok((Outcome { old_path: Some(path), item: Some(self.get(&next_path)?), trash: None, items: None, changed_paths: vec![] }, plan))
    }

    /// A moved or renamed path stays the workspace's default parent or favourite (`remapWorkspacePathStates` in settings.ts).
    fn remap_settings(&self, mappings: &[PathMapping]) -> Result<()> {
        let file = self.absolute(".ori/settings.json");
        let Ok(source) = fs::read_to_string(&file) else { return self.remap_view_state(mappings) };
        let Ok(Value::Object(mut settings)) = serde_json::from_str::<Value>(&source) else { return self.remap_view_state(mappings) };
        let remap = |path: &str| mappings.iter().find(|m| path == m.old_path || path.starts_with(&format!("{}/", m.old_path))).map(|m| format!("{}{}", m.new_path, &path[m.old_path.len()..]));
        let mut changed = false;
        for field in ["defaultParent", "todoParent", "viewParent", "notesParent"] {
            if let Some(next) = settings.get(field).and_then(Value::as_str).and_then(remap) {
                settings.insert(field.into(), next.into());
                changed = true;
            }
        }
        if let Some(Value::Array(favourites)) = settings.get_mut("favourites") {
            for favourite in favourites.iter_mut() {
                if let Some(next) = favourite.as_str().and_then(remap) {
                    *favourite = next.into();
                    changed = true;
                }
            }
        }
        if changed {
            self.write_atomic(&file, pretty(&settings).as_bytes())?;
        }
        self.remap_view_state(mappings)
    }

    pub fn update_todo(&self, path: &str, patch: &Fields, clock: &Clock, lookup: &dyn ReferenceLookup) -> Result<Item> {
        todo::update_todo(self, path, patch, clock, lookup)
    }

    fn comment_folder(&self, directory: &Path) -> PathBuf {
        directory.join(if self.settings().new_format_first { ".ori/comments" } else { "log" })
    }

    /// An agent-written entry for the log: a comment with a summary and body, no tag.
    pub fn add_comment(&self, path: &str, summary: &str, body: &str) -> Result<()> {
        self.untracked(|| self.write_comment_file(path, body, Some(summary), None, None, None, None)).map(|_| ())
    }

    pub fn write_comment_file(&self, path: &str, body: &str, summary: Option<&str>, tag: Option<&str>, about: Option<&str>, author: Option<&str>, name: Option<&str>) -> Result<String> {
        let path = normalize(path)?;
        let directory = self.require_directory(&path).map_err(|error| match error {
            Error::Conflict(_) => error,
            _ => invalid(format!("Item is not a folder: {path}")),
        })?;
        if let Some(about) = about {
            if basename(about) != about || is_storage_path(about) || !exists(&directory.join(about)) {
                return Err(invalid(format!("About must name an entry in {}: {about}", if path.is_empty() { "the workspace root" } else { &path })));
            }
        }
        let created_at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let stem = name.map(|n| n.strip_suffix(".md").unwrap_or(n).to_string()).filter(|s| !s.is_empty());
        if let Some(stem) = &stem {
            if stem == "." || stem == ".." || stem.contains('/') {
                return Err(invalid(format!("Invalid comment name: {}", name.unwrap_or(""))));
            }
        }
        let file_name = match stem {
            Some(stem) => format!("{stem}.md"),
            None => format!("{}-{}.md", created_at.replace([':', '.'], "-"), &uuid::Uuid::new_v4().to_string()[..8]),
        };
        let mut frontmatter = Fields::new();
        frontmatter.insert("createdAt".into(), created_at.into());
        for (key, value) in [("summary", summary), ("author", author), ("tag", tag), ("about", about)] {
            if let Some(value) = value.filter(|v| !v.is_empty()) {
                frontmatter.insert(key.into(), value.into());
            }
        }
        let folder = self.comment_folder(&directory);
        let relative = format!("{}/{file_name}", folder.strip_prefix(&directory).unwrap().to_string_lossy());
        self.write_atomic(&folder.join(&file_name), serialize_document(&frontmatter, body).as_bytes())?;
        Ok(join(&path, &relative))
    }

    pub fn update_comment(&self, path: &str, summary: Option<Option<&str>>, body: Option<&str>) -> Result<()> {
        let path = normalize(path)?;
        if !is_comment_path(&path) {
            return Err(invalid(format!("Item is not a comment: {path}")));
        }
        self.refuse_in_todo(&self.absolute(&crate::text::comment_directory_path(&path)))?;
        let absolute = self.absolute(&path);
        let (mut frontmatter, old_body) = parse_document(&fs::read_to_string(&absolute).map_err(io)?);
        if let Some(summary) = summary {
            match summary.map(str::trim).filter(|s| !s.is_empty()) {
                Some(text) => {
                    frontmatter.insert("summary".into(), text.into());
                }
                None => {
                    frontmatter.shift_remove("summary");
                }
            }
        }
        let body = body.map(str::to_string).unwrap_or(old_body);
        if !frontmatter.get("summary").is_some_and(Value::is_string) && body.trim().is_empty() {
            return Err(invalid("A comment needs a summary or a body"));
        }
        self.write_atomic(&absolute, serialize_document(&frontmatter, &body).as_bytes())
    }

    fn rename_comment_about(&self, directory: &Path, old: &str, new: &str) -> Result<()> {
        for folder in [".ori/comments", "log"] {
            let Ok(entries) = fs::read_dir(directory.join(folder)) else { continue };
            for entry in entries.flatten() {
                let file = entry.path();
                if file.extension().is_none_or(|e| e != "md") {
                    continue;
                }
                let Ok(source) = fs::read_to_string(&file) else { continue };
                if !source.contains(old) {
                    continue;
                }
                let (mut frontmatter, body) = parse_document(&source);
                if frontmatter.get("about").and_then(Value::as_str) != Some(old) {
                    continue;
                }
                frontmatter.insert("about".into(), new.into());
                self.write_atomic(&file, serialize_document(&frontmatter, &body).as_bytes())?;
            }
        }
        Ok(())
    }

    /// Applies one mutation as the clients' routes send it; `lookup` finds the references a move rewrites. The outcome lists the
    /// paths it changed, and an open index is refreshed with them.
    pub fn apply(&self, mutation: Mutation, lookup: &dyn ReferenceLookup) -> Result<Outcome> {
        self.apply_recorded(None, mutation, lookup)
    }

    /// `apply` that also records what the mutation did as a step of `history`, for Undo.
    pub fn apply_in(&self, history: &mut History, mutation: Mutation, lookup: &dyn ReferenceLookup) -> Result<Outcome> {
        self.apply_recorded(Some(history), mutation, lookup)
    }

    fn apply_recorded(&self, history: Option<&mut History>, mutation: Mutation, lookup: &dyn ReferenceLookup) -> Result<Outcome> {
        let label = self.mutation_label(&mutation);
        let continues = matches!(mutation, Mutation::WriteFile { continues: true, .. });
        let _writing = self.write_lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        self.begin_recording();
        let result = self.dispatch(mutation, lookup);
        let recorded = self.end_recording();
        let mut paths = recorded.paths;
        if result.is_err() && !recorded.effects.is_empty() {
            paths.extend(self.roll_back(recorded.effects));
        } else if let Some(history) = history {
            if !(continues && history.extend(&recorded.effects)) {
                history.record(label, recorded.effects, recorded.residual);
            }
        }
        self.refresh_index(&paths);
        result.map(|outcome| Outcome { changed_paths: paths, ..outcome })
    }

    /// Reads the changed paths into the index when one is open; a failed refresh drops it, so the next use rebuilds.
    pub(crate) fn refresh_index(&self, paths: &[String]) {
        let open = self.index.lock().map(|index| index.as_ref().is_some_and(|index| !index.needs_build().unwrap_or(true))).unwrap_or(false);
        if open && !paths.is_empty() && self.index_refresh(paths).is_err() {
            if let Ok(mut index) = self.index.lock() {
                *index = None;
            }
        }
    }

    fn mutation_label(&self, mutation: &Mutation) -> String {
        let name = |path: &str| basename(path).to_string();
        let many = |paths: &[String]| if paths.len() == 1 { name(&paths[0]) } else { format!("{} entries", paths.len()) };
        match mutation {
            Mutation::Create(input) | Mutation::CreateInView { input, .. } => format!("Create {}", input.title.trim()),
            Mutation::Rename { path, .. } => format!("Rename {}", name(path)),
            Mutation::Move { path, .. } => format!("Move {}", name(path)),
            Mutation::UpdateTodo { path, .. } => format!("Update {}", name(path)),
            Mutation::Complete { path, completed, .. } => format!("{} {}", if *completed { "Complete" } else { "Reopen" }, name(path)),
            Mutation::ScheduleLater { path, .. } => format!("Schedule {} later", name(path)),
            Mutation::AddComment { .. } => "Add comment".into(),
            Mutation::UpdateComment { .. } => "Edit comment".into(),
            Mutation::Remove { paths, command, .. } => format!("{command} {}", many(paths)),
            Mutation::MoveAndLeaveLinks { paths, .. } => format!("Move {}", many(paths)),
            Mutation::MoveAndLink { items, .. } => format!("Move {} items", items.len()),
            Mutation::SetDirectoryOrder { path, .. } => format!("Reorder {}", name(path)),
            Mutation::RetargetSymlink { path, .. } => format!("Retarget {}", name(path)),
            Mutation::ShiftMany { entries, .. } => format!("Shift {} items", entries.len()),
            Mutation::Restore { ids } => format!("Restore {} entries", ids.len()),
            Mutation::DeletePermanently { .. } => "Delete permanently".into(),
            Mutation::CreateMany { texts, .. } => format!("Create {} items", texts.len()),
            Mutation::Copy { path, .. } => format!("Duplicate {}", name(path)),
            Mutation::Paste { items, .. } => format!("Paste {} items", items.len()),
            Mutation::PasteCut { .. } => "Paste".into(),
            Mutation::ReturnToTrash { .. } => "Return to trash".into(),
            Mutation::MoveMany { paths, .. } => format!("Move {}", many(paths)),
            Mutation::Reorder { paths, .. } => format!("Reorder {}", many(paths)),
            Mutation::SetDisplay { paths, .. } => format!("Change display of {}", many(paths)),
            Mutation::SetDirectoryDisplay { path, .. } => format!("Change display of {}", name(path)),
            Mutation::WriteFile { path, .. } => format!("Edit {}", name(path)),
            Mutation::Decide { path, change } => decision::label(change, &name(path)),
            Mutation::CreateDecision { decision, .. } => format!("Ask {}", decision.title.trim()),
            Mutation::UpdateSettings { .. } => "Update workspace settings".into(),
            Mutation::UpdateListingField { field, .. } => if field == "query" { "Update saved query".into() } else { format!("Update {field}") },
            Mutation::SetFieldOrder { path, .. } => format!("Reorder fields of {}", name(path)),
            Mutation::RemoveQuery { .. } => "Remove query".into(),
            Mutation::ClearQueryResultOrder { .. } => "Clear query order".into(),
            Mutation::DocumentWrite { path, .. } | Mutation::DocumentPatch { path, .. } => format!("Edit {path}"),
            Mutation::ViewDrop { paths, group, .. } => format!("Move {} to {}", many(paths), group.key),
            Mutation::ReplaceBlank(_) => "Replace blank text item".into(),
            Mutation::ConvertToTodos { .. } => "Convert text items to todos".into(),
            Mutation::ViewMove { rows, .. } => if rows.len() == 1 { format!("Move {}", name(rows[0].moved.as_deref().or(rows[0].link.as_deref()).unwrap_or_default())) } else { format!("Move {} items", rows.len()) },
            Mutation::ViewRemove { rows, command, .. } => if rows.len() == 1 { format!("{command} {}", name(rows[0].delete.as_deref().or(rows[0].unmatch.as_ref().map(|found| found.path.as_str())).unwrap_or_default())) } else { format!("{command} {} items", rows.len()) },
        }
    }

    /// A todo read or written through a symlink to it is the todo the link points to.
    pub fn todo_at(&self, path: &str) -> String {
        match normalize(path).and_then(|path| self.backed(&path)) {
            Ok(Some(backed)) if backed.item.entry_kind == EntryKind::Symlink => backed.item.target_path.unwrap_or_else(|| path.to_string()),
            _ => path.to_string(),
        }
    }

    fn dispatch(&self, mutation: Mutation, lookup: &dyn ReferenceLookup) -> Result<Outcome> {
        let item = |item| Outcome { old_path: None, item: Some(item), trash: None, items: None, changed_paths: vec![] };
        let items = |items| Outcome { old_path: None, item: None, trash: None, items: Some(items), changed_paths: vec![] };
        match mutation {
            Mutation::Create(input) => self.create(input).map(item),
            Mutation::Rename { path, title, field } => self.rename(&path, &title, field, lookup),
            Mutation::Move { path, parent_path, placement } => self.move_item(&path, &parent_path, &placement, lookup),
            Mutation::UpdateTodo { path, patch, clock } => self.update_todo(&self.todo_at(&path), &patch, &clock, lookup).map(item),
            Mutation::Complete { path, completed, clock } => self.complete(&self.todo_at(&path), completed, clock.as_of.as_deref(), clock.time_zone.as_deref()).map(|done| Outcome { trash: Some(serde_json::json!({ "advanced": done.advanced })), ..item(done.item) }),
            Mutation::ScheduleLater { path, as_of } => todo::schedule_later(self, &self.todo_at(&path), as_of.as_deref()).map(|(scheduled, days)| Outcome { trash: Some(serde_json::json!({ "days": days })), ..item(scheduled) }),
            Mutation::AddComment { path, body, summary, tag, about, author, name } => {
                let comment = self.write_comment_file(&path, &body, summary.as_deref(), tag.as_deref(), about.as_deref(), author.as_deref(), name.as_deref())?;
                Ok(Outcome { old_path: Some(comment), item: None, trash: None, items: None, changed_paths: vec![] })
            }
            Mutation::Remove { paths, command, targets } => {
                if let Some(targets) = &targets {
                    self.check_targets(&paths, targets)?;
                }
                Ok(Outcome { old_path: None, item: None, trash: Some(serde_json::json!(self.remove(&paths, &command, lookup)?)), items: None, changed_paths: vec![] })
            }
            Mutation::MoveAndLeaveLinks { paths, parent_path, placement } => {
                let moved = self.move_and_leave_links(&paths, &parent_path, &placement, lookup)?;
                Ok(Outcome { old_path: None, item: None, trash: Some(serde_json::json!(moved)), items: Some(moved.iter().filter_map(|m| m.item.clone()).collect()), changed_paths: vec![] })
            }
            Mutation::MoveAndLink { parent_path, items: entries, placement } => {
                let (moved, linked) = self.move_and_link(&parent_path, &entries, &placement, lookup)?;
                Ok(Outcome { old_path: None, item: None, trash: Some(serde_json::json!({ "moved": moved.iter().map(|m| serde_json::json!({ "oldPath": m.old_path, "item": m.item })).collect::<Vec<_>>(), "linked": linked })), items: None, changed_paths: vec![] })
            }
            Mutation::SetDirectoryOrder { path, ordered_paths } => self.set_directory_order(&path, &ordered_paths).map(|()| Outcome { old_path: None, item: None, trash: None, items: None, changed_paths: vec![] }),
            Mutation::RetargetSymlink { path, target_path } => self.retarget_symlink(&path, &target_path).map(item),
            Mutation::ShiftMany { entries, direction } => Ok(Outcome { old_path: None, item: None, trash: Some(self.shift_many(&entries, direction)?), items: None, changed_paths: vec![] }),
            Mutation::Restore { ids } => Ok(Outcome { old_path: None, item: None, trash: Some(serde_json::json!(self.restore(&ids, lookup)?)), items: None, changed_paths: vec![] }),
            Mutation::DeletePermanently { ids } => Ok(Outcome { old_path: None, item: None, trash: Some(serde_json::json!(self.delete_permanently(&ids)?)), items: None, changed_paths: vec![] }),
            Mutation::CreateMany { parent_path, texts, placement } => self.create_many(&parent_path, &texts, &placement).map(items),
            Mutation::Copy { path, parent_path, placement } => self.copy_item(&path, &parent_path, &placement).map(item),
            Mutation::Paste { parent_path, items: pasted, placement } => self.paste_many(&parent_path, &pasted, &placement).map(items),
            Mutation::PasteCut { id, parent_path, current_path, placement } => {
                let (path, mode) = self.paste_cut(&id, &parent_path, current_path.as_deref(), &placement, lookup)?;
                Ok(Outcome { old_path: Some(path), item: None, trash: Some(serde_json::json!({ "mode": mode })), items: None, changed_paths: vec![] })
            }
            Mutation::ReturnToTrash { id, current_path } => {
                self.return_to_trash(&id, &current_path, lookup)?;
                Ok(Outcome { old_path: None, item: None, trash: None, items: None, changed_paths: vec![] })
            }
            Mutation::MoveMany { paths, parent_path, placement } => {
                let moved = self.move_many(&paths, &parent_path, &placement, lookup)?;
                Ok(Outcome { old_path: None, item: None, trash: Some(serde_json::json!(moved)), items: Some(moved.iter().filter_map(|m| m.item.clone()).collect()), changed_paths: vec![] })
            }
            Mutation::Reorder { host_kind, host_path, paths, placement, clock } => self.reorder_items(host_kind, &host_path, &paths, &placement, &clock).map(items),
            Mutation::CreateInView { input, view, todo_parent, time_zone } => self.create_todo_in_view(input, view.as_ref(), &todo_parent, time_zone.as_deref()).map(item),
            Mutation::SetDisplay { paths, display } => self.set_item_display(&paths, display).map(|()| Outcome { old_path: None, item: None, trash: None, items: None, changed_paths: vec![] }),
            Mutation::SetDirectoryDisplay { path, display } => self.set_directory_display(&path, display).map(|()| Outcome { old_path: None, item: None, trash: None, items: None, changed_paths: vec![] }),
            Mutation::WriteFile { path, body, expected_hash, .. } => self.write_file(&path, &body, expected_hash.as_deref()).map(item),
            Mutation::UpdateSettings { patch, expected } => self.update_settings(&patch, &expected).map(|()| Outcome { old_path: None, item: None, trash: None, items: None, changed_paths: vec![] }),
            Mutation::UpdateListingField { path, field, value } => self.update_listing_field(&path, &field, value.as_deref()).map(item),
            Mutation::SetFieldOrder { path, names } => self.set_field_order(&path, &names).map(item),
            Mutation::RemoveQuery { path } => self.remove_query(&path).map(item),
            Mutation::ClearQueryResultOrder { path } => self.clear_query_result_order(&path).map(item),
            Mutation::UpdateComment { path, summary, body } => {
                self.update_comment(&path, summary.as_ref().map(|s| s.as_deref()), body.as_deref())?;
                Ok(Outcome { old_path: None, item: None, trash: None, items: None, changed_paths: vec![] })
            }
            Mutation::DocumentWrite { path, content, view } => self.document_write(&path, &content, &view, lookup).map(|()| Outcome { old_path: None, item: None, trash: None, items: None, changed_paths: vec![] }),
            Mutation::DocumentPatch { path, changes, view } => self.document_patch(&path, &changes, &view, lookup).map(|()| Outcome { old_path: None, item: None, trash: None, items: None, changed_paths: vec![] }),
            Mutation::ViewDrop { paths, group, host_kind, host_path, placement, clock } => self.view_drop(&paths, &group, host_kind, &host_path, &placement, &clock, lookup).map(|dropped| Outcome { old_path: None, item: None, trash: Some(serde_json::json!({ "paths": dropped })), items: None, changed_paths: vec![] }),
            Mutation::ReplaceBlank(input) => self.replace_blank(&input, lookup).map(item),
            Mutation::Decide { path, change } => self.decide(&path, &change).map(item),
            Mutation::CreateDecision { parent_path, decision, author, as_of, placement } => self.create_decision(&parent_path, &decision, author.as_deref(), as_of.as_deref(), placement).map(item),
            Mutation::ViewMove { rows, parent_path, placement, clock } => Ok(Outcome { old_path: None, item: None, trash: Some(self.view_move(&rows, &parent_path, &placement, &clock, lookup)?), items: None, changed_paths: vec![] }),
            Mutation::ViewRemove { rows, command, targets, clock } => Ok(Outcome { old_path: None, item: None, trash: Some(self.view_remove(&rows, &command, targets.as_deref(), &clock, lookup)?), items: None, changed_paths: vec![] }),
            Mutation::ConvertToTodos { entries, view, todo_parent, clock } => Ok(Outcome { old_path: None, item: None, trash: Some(self.convert_to_todos(&entries, view.as_ref(), &clock, &todo_parent, lookup)?), items: None, changed_paths: vec![] }),
        }
    }

    /// `apply` with the walk-based reference lookup, for callers without an index.
    pub fn apply_walking(&self, mutation: Mutation) -> Result<Outcome> {
        self.apply(mutation, &WalkReferences(self))
    }
}

pub(crate) fn pathdiff_relative(from: &Path, to: &Path) -> String {
    let from: Vec<_> = from.components().collect();
    let to: Vec<_> = to.components().collect();
    let common = from.iter().zip(&to).take_while(|(a, b)| a == b).count();
    let mut parts: Vec<String> = vec!["..".into(); from.len() - common];
    parts.extend(to[common..].iter().map(|c| c.as_os_str().to_string_lossy().to_string()));
    parts.join("/")
}

fn yaml_scalar(value: &Value) -> String {
    match value {
        Value::String(text) => {
            let plain = !text.is_empty()
                && text.trim() == text
                && !text.contains(['\n', '\t', '\r'])
                && !text.contains(": ")
                && !text.contains(" #")
                && !text.ends_with(':')
                && !text.starts_with(['-', '?', ':', ',', '[', ']', '{', '}', '#', '&', '*', '!', '|', '>', '\'', '"', '%', '@', '`'])
                && !matches!(text.as_str(), "true" | "false" | "null" | "~" | "True" | "False" | "Null" | "TRUE" | "FALSE" | "NULL")
                && text.parse::<f64>().is_err();
            if plain { text.clone() } else { serde_json::to_string(text).unwrap() }
        }
        other => other.to_string(),
    }
}

/// `serializeOriDocument`: `---`-fenced YAML frontmatter, a blank line, the body without surrounding blank lines.
pub(crate) fn serialize_document(frontmatter: &Fields, body: &str) -> String {
    let yaml: String = frontmatter.iter().map(|(key, value)| format!("{key}: {}\n", yaml_scalar(value))).collect();
    let body = body.strip_prefix("\r\n").or_else(|| body.strip_prefix('\n')).unwrap_or(body).trim_end();
    format!("---\n{yaml}---\n{}", if body.is_empty() { String::new() } else { format!("\n{body}\n") })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn placement_keeps_the_stored_order_and_adds_missing_names() {
        let names: Vec<String> = ["b", "a", "c"].map(String::from).to_vec();
        let order = append_missing_order_entries(Some(&serde_json::json!(["c", "gone", "/result"])), &names);
        assert_eq!(order, ["c", "/result", "a", "b"]);
        assert_eq!(place_key(order.clone(), "b", Some("c"), Position::Below), ["c", "b", "/result", "a"]);
        assert_eq!(place_key(order, "a", None, Position::Top), ["a", "c", "/result", "b"]);
    }

    #[test]
    fn slug_matches_the_title_filename_rules() {
        assert_eq!(slugify("Épsilon  Note, v2!"), "epsilon-note-v2");
    }

    #[test]
    fn a_move_rewrites_relative_wiki_and_query_references_but_not_code() {
        let mappings = [PathMapping { old_path: "lab/target.md".into(), new_path: "x/target.md".into() }];
        let source = "[a](target.md) `[b](target.md)` [[lab/target.md#h]]\n";
        assert_eq!(references::rewrite_for_test("lab/refs.md", source, &mappings), "[a](../x/target.md) `[b](target.md)` [[x/target.md#h]]\n");
    }

    #[test]
    fn a_move_rewrites_header_values_that_are_paths_and_nothing_else() {
        let mappings = [PathMapping { old_path: "lab/ä".into(), new_path: "x/b: c, d".into() }, PathMapping { old_path: "active".into(), new_path: "x/active".into() }];
        let source = "---\r\n# lab/ä\r\nstatus: active\r\nlinks:   # ü\r\n  - lab/ä/n.md   # lab/ä\r\n  - 'lab/ä'\r\n  - \"/lab/ä/n.md#Top\"\r\n  - lab/äh.md\r\n  - see lab/ä/n.md\r\n  - lab/ä/nothing\r\n  - https://ori.taylors.tech/lab/ä\r\nlab/ä: {a: active/n.md, b: [active/n.md]}\r\ntext: |\r\n  lab/ä\r\n---\r\nlab/ä\r\n";
        let expected = "---\r\n# lab/ä\r\nstatus: active\r\nlinks:   # ü\r\n  - \"x/b: c, d/n.md\"   # lab/ä\r\n  - 'x/b: c, d'\r\n  - \"/x/b: c, d/n.md#Top\"\r\n  - lab/äh.md\r\n  - see lab/ä/n.md\r\n  - lab/ä/nothing\r\n  - https://ori.taylors.tech/lab/ä\r\nlab/ä: {a: x/active/n.md, b: [x/active/n.md]}\r\ntext: |\r\n  lab/ä\r\n---\r\nlab/ä\r\n";
        assert_eq!(references::rewrite_for_test("lab/refs.md", source, &mappings), expected);
        let comma = [PathMapping { old_path: "lab/a".into(), new_path: "x/b, c".into() }];
        assert_eq!(references::rewrite_for_test("r.md", "---\na: lab/a\nb: [lab/a]\n---\n", &comma), "---\na: x/b, c\nb: [\"x/b, c\"]\n---\n");
    }
}
