//! What a page shows between an input and its settled state, for every client: creation drafts from the first key to the
//! saved entry (NEW-01, EDT-04, EDT-06), and edits of existing rows from the editor to the saved text (EDT-04, EDT-11).
//! A client feeds events (`event`) and draws what `rows` and `screen` answer, which place each draft among the page's rows and
//! draw it as the row it becomes, so one item keeps its place, glyph and text in every frame. A created entry's row keeps the
//! draft's id as its drawing identity (`Node::id`), so no client redraws it as a new row.
//!
//! A draft is `editing` while open, `saving` from Enter or exit until a build lists its entry, and `failed` when its create
//! failed; the client creates the drafts `next` hands it, one at a time in submission order, and answers `created` or `failed`.
//! An edit of an existing row is `editing`, then `saving` with the committed text from the editor's exit until a build shows
//! that text, so the row never shows the old text in between.

use crate::creation::{self, Anchor, Draft, Placed, RowLine, Shown};
use crate::rows::{heading_level, Row};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq)]
enum Status {
    Open,
    Waiting,
    Saving,
    Failed(String),
}

#[derive(Debug, Clone)]
struct Entry {
    page: String,
    draft: Draft,
    status: Status,
    /// The entry its create made, once it answered: its row takes the draft's place in the first build that lists it.
    created: Option<String>,
}

impl Entry {
    fn shown_status(&self) -> &'static str {
        match self.status {
            Status::Open => "editing",
            Status::Failed(_) => "failed",
            Status::Waiting | Status::Saving => "saving",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
enum EditStatus {
    Editing,
    Saving,
    Saved,
    Failed(String),
}

#[derive(Debug, Clone)]
struct Edit {
    page: String,
    key: String,
    /// The item it edits: every row that shows it shows the committed text.
    path: String,
    /// A text item's text, else an item's title.
    text_item: bool,
    /// The text the editor started from.
    base: String,
    /// The text it committed, which the row shows until a build shows it too.
    text: String,
    status: EditStatus,
}

/// What an edited row shows: its committed text and how far its save is.
pub(crate) struct EditShown {
    pub text: Option<String>,
    pub state: &'static str,
    pub error: Option<String>,
}

/// The in-between rows of every page a client shows.
#[derive(Debug, Default)]
pub struct Compose {
    next: u64,
    entries: Vec<Entry>,
    edits: Vec<Edit>,
    /// The draft each created entry was, by page and path, with the folder it was made in: the entry's row there or a result of its query, else its
    /// first row, draws under the draft's id.
    born: HashMap<(String, String), (String, String)>,
    /// The rows each page last showed while a draft was open on it, for the shift rule; gone once a shift moves a draft.
    seen: HashMap<String, Vec<Seen>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Insertion {
    directory_path: String,
    relative_to: Option<String>,
    position: String,
    #[serde(default)]
    depth: usize,
    #[serde(rename = "type", default = "text_type")]
    kind: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    caret: Option<usize>,
}

fn text_type() -> String {
    "text".into()
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "kebab-case")]
enum Direction {
    Indent,
    Outdent,
}

/// What the shift rule reads of a row a page showed.
#[derive(Debug, Clone)]
struct Seen {
    key: String,
    depth: usize,
    shape: Shape,
}

#[derive(Debug, Clone)]
enum Shape {
    Draft,
    Text,
    /// An item row: its entry's place when it is an entry of a directory, its path, and whether it holds entries and shows them.
    Item { entry: Option<(String, String)>, path: String, container: bool, expanded: bool },
    Other,
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case", rename_all_fields = "camelCase", tag = "event")]
enum Event {
    /// A creation command's insertion becomes the open draft; an open draft is left first (EDT-04). `id` and `rest` restore a recovered draft.
    Start { page: String, insertion: Insertion, id: Option<String>, replaces_text_item: Option<Value>, #[serde(default)] rest: Map<String, Value> },
    /// The open draft's field now holds `text`.
    Type { text: String },
    /// The type menu or Change draft type (NEW-05).
    Retype { #[serde(rename = "type")] kind: String, text: String },
    /// Tab or Shift+Tab in the open draft: it goes into the container above it or out beside its parent, as the page last showed its rows.
    Shift { direction: Direction },
    /// A link draft's chosen target, or a replacement's: the draft shows `text`.
    Choose { choice: Value, text: String },
    /// Text with line breaks pasted into an empty draft: one text item per line (BLK-13).
    Paste { text: String },
    Enter { caret: usize },
    Exit {},
    Backspace,
    /// The open draft goes without creating anything, as a link draft does when its chooser opens.
    Drop,
    /// The next creation to send, marked saving; none while one is saving, a failed one holds the rest back, or the next waits on an anchor.
    Next,
    Created { id: String, path: String },
    Failed { id: String, error: String },
    Retry { id: String },
    Discard { id: String },
    /// An existing row's text (a text item's, or an item's title) starts being edited.
    Edit { page: String, key: String, path: String, text: String, #[serde(default)] text_item: bool },
    /// Its editor exited with `text`: whether to save it.
    Commit { key: String, text: String },
    Saved { key: String },
    EditFailed { key: String, error: String },
    /// The editor of `key` closed without committing.
    Cancel { key: String },
    /// The client reloaded `page` after its writes: created drafts and saved edits give way to what the page lists.
    Reloaded { page: String },
    /// The open draft, the submitted ones and the edits, for a client that asks.
    State,
}

fn placement(anchor: &Anchor) -> Value {
    let mut placement = json!({ "directoryPath": anchor.directory_path, "position": anchor.position });
    if let Some(relative_to) = &anchor.relative_to {
        placement["relativeTo"] = json!(relative_to);
    }
    placement
}

impl Compose {
    fn mint(&mut self) -> String {
        self.next += 1;
        format!("new:{}", self.next)
    }

    fn open(&self) -> Option<usize> {
        self.entries.iter().position(|entry| entry.status == Status::Open)
    }

    fn entry(&self, id: &str) -> Option<usize> {
        self.entries.iter().position(|entry| entry.draft.id == id)
    }

    fn edit_of(&self, key: &str) -> Option<usize> {
        self.edits.iter().position(|edit| edit.key == key)
    }

    /// Runs what a draft rule answered for the open draft at `index`: keep editing it, close it, or submit it and open its continuation.
    fn step(&mut self, index: usize, step: Value) -> Value {
        match step["kind"].as_str() {
            Some("edit") => {
                if let Ok(draft) = serde_json::from_value::<Draft>(step["draft"].clone()) {
                    self.entries[index].draft = draft;
                }
                json!({ "kind": "edit", "id": self.entries[index].draft.id, "draft": self.entries[index].draft, "caret": step["caret"], "message": step["message"] })
            }
            Some("submit") => {
                let page = self.entries[index].page.clone();
                if let Ok(submit) = serde_json::from_value::<Draft>(step["submit"].clone()) {
                    self.entries[index].draft = submit;
                }
                self.entries[index].status = Status::Waiting;
                let submitted = self.entries[index].draft.id.clone();
                let next = match serde_json::from_value::<Draft>(step["next"].clone()) {
                    Ok(next) => {
                        let id = next.id.clone();
                        self.entries.push(Entry { page, draft: next, status: Status::Open, created: None });
                        Some(id)
                    }
                    Err(_) => None,
                };
                let open = next.as_ref().map(|id| &self.entries[self.entry(id).unwrap()].draft);
                json!({ "kind": "submit", "id": submitted, "next": open, "caret": step["caret"] })
            }
            _ => {
                let closed = self.entries.remove(index);
                let mut answer = json!({ "kind": "close", "id": closed.draft.id });
                for name in ["trash", "restore"] {
                    if !step[name].is_null() {
                        answer[name] = step[name].clone();
                    }
                }
                answer
            }
        }
    }

    fn start(&mut self, page: String, insertion: Insertion, id: Option<String>, replaces: Option<Value>, rest: Map<String, Value>) -> Value {
        let left = self.leave();
        let id = id.unwrap_or_else(|| self.mint());
        let caret = insertion.caret.unwrap_or_else(|| insertion.text.encode_utf16().count());
        let anchor = Anchor { directory_path: insertion.directory_path, relative_to: insertion.relative_to, pending: None, position: insertion.position };
        let mut draft = Draft { id: id.clone(), anchor, depth: insertion.depth, kind: insertion.kind, text: insertion.text, prefix: None, replaces_text_item: replaces, replacement_choice: None, rest };
        let caret = caret.saturating_sub(creation::shape(&mut draft));
        self.entries.push(Entry { page, draft: draft.clone(), status: Status::Open, created: None });
        json!({ "id": id, "draft": draft, "caret": caret, "left": left })
    }

    /// Leaves the open draft, if any, as any exit does (EDT-04).
    fn leave(&mut self) -> Value {
        let Some(index) = self.open() else { return Value::Null };
        let rule = creation::exit_draft(self.entries[index].draft.clone());
        self.step(index, rule)
    }

    /// Tab or Shift+Tab in the open draft: into the container above it at its depth, at the container's end, which opens;
    /// or out, below its parent entry. Answers the moved draft and the container to expand, or null when it cannot move.
    fn shift(&mut self, direction: Direction) -> Value {
        let Some(index) = self.open() else { return Value::Null };
        let (page, id) = (self.entries[index].page.clone(), self.entries[index].draft.id.clone());
        let Some(rows) = self.seen.get(&page) else { return Value::Null };
        let Some(at) = rows.iter().position(|row| row.key == id) else { return Value::Null };
        let depth = rows[at].depth;
        let above = rows[..at].iter().rev();
        let (anchor, depth, expand) = match direction {
            Direction::Indent => {
                let mut found = None;
                for row in above {
                    if row.depth < depth {
                        break;
                    }
                    if row.depth > depth || matches!(row.shape, Shape::Other) {
                        continue;
                    }
                    if let Shape::Item { entry: Some(_), path, container: true, expanded } = &row.shape {
                        found = Some((path.clone(), (!expanded).then(|| json!({ "key": row.key, "path": path }))));
                    }
                    break;
                }
                let Some((path, expand)) = found else { return Value::Null };
                (Anchor { directory_path: path, relative_to: None, pending: None, position: "end".into() }, depth + 1, expand)
            }
            Direction::Outdent => {
                if depth == 0 {
                    return Value::Null;
                }
                let Some(row) = above.into_iter().find(|row| row.depth < depth) else { return Value::Null };
                let Shape::Item { entry: Some((directory_path, entry_path)), .. } = &row.shape else { return Value::Null };
                (Anchor { directory_path: directory_path.clone(), relative_to: Some(entry_path.clone()), pending: None, position: "below".into() }, depth - 1, None)
            }
        };
        self.seen.remove(&page);
        let draft = &mut self.entries[index].draft;
        draft.anchor = anchor;
        draft.depth = depth;
        json!({ "draft": draft, "expand": expand })
    }

    pub fn event(&mut self, request: &str) -> Result<String, String> {
        let event: Event = serde_json::from_str(request).map_err(|error| error.to_string())?;
        let answer = self.apply(event);
        serde_json::to_string(&answer).map_err(|error| error.to_string())
    }

    fn apply(&mut self, event: Event) -> Value {
        match event {
            Event::Start { page, insertion, id, replaces_text_item, rest } => self.start(page, insertion, id, replaces_text_item, rest),
            Event::Type { text } => {
                let Some(index) = self.open() else { return Value::Null };
                let before = self.entries[index].draft.clone();
                let draft = creation::type_draft(before.clone(), &text);
                let retyped = draft.kind != before.kind || draft.prefix != before.prefix;
                let shaped = creation::draft_heading_level(&draft).is_some() && creation::draft_heading_level(&before).is_none();
                let caret = if shaped { creation::caret_after_typing(&before.text, &text).saturating_sub(draft.prefix.as_deref().map_or(0, |prefix| prefix.encode_utf16().count())) } else { draft.text.encode_utf16().count() };
                self.entries[index].draft = draft;
                json!({ "draft": self.entries[index].draft, "retyped": retyped, "caret": caret })
            }
            Event::Retype { kind, text } => {
                let Some(index) = self.open() else { return Value::Null };
                self.entries[index].draft = creation::retype_draft(self.entries[index].draft.clone(), &kind, &text);
                json!({ "draft": self.entries[index].draft })
            }
            Event::Shift { direction } => self.shift(direction),
            Event::Choose { choice, text } => {
                let Some(index) = self.open() else { return Value::Null };
                let draft = &mut self.entries[index].draft;
                draft.replacement_choice = Some(choice);
                draft.text = text;
                json!({ "draft": draft })
            }
            Event::Paste { text } => {
                let Some(index) = self.open() else { return Value::Null };
                let draft = &mut self.entries[index].draft;
                draft.kind = "text".into();
                let marker = creation::literal_text(&Draft { text: String::new(), ..draft.clone() });
                if !marker.is_empty() {
                    draft.prefix = None;
                }
                draft.text = format!("{marker}{text}");
                draft.rest.insert("pasteLines".into(), Value::Bool(true));
                json!({ "draft": draft })
            }
            Event::Enter { caret } => {
                let Some(index) = self.open() else { return Value::Null };
                let next = self.mint();
                let rule = creation::enter_draft(self.entries[index].draft.clone(), caret, &next);
                self.step(index, rule)
            }
            Event::Exit {} => self.leave(),
            Event::Backspace => {
                let Some(index) = self.open() else { return Value::Null };
                let rule = creation::backspace_draft(self.entries[index].draft.clone());
                self.step(index, rule)
            }
            Event::Drop => match self.open() {
                Some(index) => json!({ "kind": "close", "id": self.entries.remove(index).draft.id }),
                None => Value::Null,
            },
            Event::Next => self.next_creation(),
            // The drafts after it keep following the draft until the rows list its entry, which they then follow.
            Event::Created { id, path } => {
                let Some(index) = self.entry(&id) else { return Value::Null };
                self.entries[index].created = Some(path);
                Value::Bool(true)
            }
            Event::Failed { id, error } => {
                let Some(index) = self.entry(&id) else { return Value::Null };
                self.entries[index].status = Status::Failed(error);
                Value::Bool(true)
            }
            Event::Retry { id } => {
                let Some(index) = self.entry(&id).filter(|index| matches!(self.entries[*index].status, Status::Failed(_))) else { return Value::Null };
                self.entries[index].status = Status::Waiting;
                Value::Bool(true)
            }
            Event::Discard { id } => {
                let Some(index) = self.entry(&id).filter(|index| matches!(self.entries[*index].status, Status::Failed(_))) else { return Value::Null };
                let discarded = self.entries.remove(index);
                for entry in &mut self.entries {
                    if entry.draft.anchor.pending.as_deref() == Some(id.as_str()) {
                        entry.draft.anchor = discarded.draft.anchor.clone();
                    }
                }
                Value::Bool(true)
            }
            Event::Edit { page, key, path, text, text_item } => {
                self.edits.retain(|edit| edit.key != key);
                self.edits.push(Edit { page, key, path, text_item, base: text.clone(), text, status: EditStatus::Editing });
                Value::Bool(true)
            }
            Event::Commit { key, text } => {
                let Some(index) = self.edit_of(&key) else { return json!({ "save": false }) };
                if text == self.edits[index].base {
                    self.edits.remove(index);
                    return json!({ "save": false });
                }
                let edit = &mut self.edits[index];
                edit.text = text;
                edit.status = EditStatus::Saving;
                json!({ "save": true })
            }
            Event::Saved { key } => {
                let Some(index) = self.edit_of(&key) else { return Value::Null };
                self.edits[index].status = EditStatus::Saved;
                Value::Bool(true)
            }
            Event::EditFailed { key, error } => {
                let Some(index) = self.edit_of(&key) else { return Value::Null };
                self.edits[index].status = EditStatus::Failed(error);
                Value::Bool(true)
            }
            Event::Cancel { key } => {
                self.edits.retain(|edit| edit.key != key || edit.status != EditStatus::Editing);
                Value::Bool(true)
            }
            Event::Reloaded { page } => {
                let gone: Vec<usize> = (0..self.entries.len()).filter(|index| self.entries[*index].page == page && self.entries[*index].created.is_some()).collect();
                self.settle(&gone);
                self.edits.retain(|edit| edit.page != page || edit.status != EditStatus::Saved);
                Value::Bool(true)
            }
            Event::State => self.state(),
        }
    }

    /// Takes the entries at `gone` (ascending) out; the drafts that followed one follow its entry, or where it would have gone.
    fn settle(&mut self, gone: &[usize]) {
        for index in gone.iter().rev() {
            let entry = self.entries.remove(*index);
            let anchor = match &entry.created {
                Some(path) => Anchor { directory_path: entry.draft.anchor.directory_path.clone(), relative_to: Some(path.clone()), pending: None, position: "below".into() },
                None => entry.draft.anchor.clone(),
            };
            for other in &mut self.entries {
                if other.draft.anchor.pending.as_deref() == Some(entry.draft.id.as_str()) {
                    other.draft.anchor = Anchor { position: other.draft.anchor.position.clone(), ..anchor.clone() };
                }
            }
        }
    }

    /// Where a draft is created: its anchor, with a submitted draft it follows replaced by that draft's entry; none while that entry does not exist yet.
    fn resolved(&self, anchor: &Anchor) -> Option<Anchor> {
        let Some(pending) = &anchor.pending else { return Some(anchor.clone()) };
        let created = self.entries.iter().find(|entry| entry.draft.id == *pending)?.created.clone()?;
        Some(Anchor { directory_path: anchor.directory_path.clone(), relative_to: Some(created), pending: None, position: anchor.position.clone() })
    }

    fn next_creation(&mut self) -> Value {
        for index in 0..self.entries.len() {
            let entry = &self.entries[index];
            match entry.status {
                Status::Failed(_) => return Value::Null,
                Status::Saving if entry.created.is_none() => return Value::Null,
                Status::Waiting => {
                    let Some(anchor) = self.resolved(&entry.draft.anchor) else { return Value::Null };
                    self.entries[index].status = Status::Saving;
                    let entry = &self.entries[index];
                    let mut job = serde_json::to_value(&entry.draft).unwrap_or_default();
                    job["page"] = json!(entry.page);
                    job["placement"] = placement(&anchor);
                    job["choice"] = creation::replacement_choice(&entry.draft).unwrap_or(Value::Null);
                    return job;
                }
                _ => {}
            }
        }
        Value::Null
    }

    fn state(&self) -> Value {
        let open = self.open().map(|index| json!({ "page": self.entries[index].page, "draft": self.entries[index].draft }));
        let pending: Vec<Value> = self
            .entries
            .iter()
            .filter(|entry| entry.status != Status::Open)
            .map(|entry| {
                let error = match &entry.status { Status::Failed(error) => Some(error.clone()), _ => None };
                json!({ "id": entry.draft.id, "page": entry.page, "status": entry.shown_status(), "created": entry.created, "error": error })
            })
            .collect();
        let edits: Vec<Value> = self.edits.iter().map(|edit| json!({ "key": edit.key, "page": edit.page, "text": edit.text, "status": edit_state(&edit.status) })).collect();
        json!({ "open": open, "pending": pending, "edits": edits })
    }

    /// Places the page's drafts among its rows, drops the drafts whose entry the rows list and the saved edits the
    /// rows show, and answers what each edited or born row draws differently.
    pub(crate) fn overlay(&mut self, page: &str, rows: Vec<Row>) -> (Vec<Row>, Overlay) {
        let mut overlay = Overlay::default();
        let (entries, comments): (Vec<Row>, Vec<Row>) = rows.into_iter().partition(|row| !is_comment_row(row));
        let shown: Vec<usize> = (0..self.entries.len()).filter(|index| self.entries[*index].page == page).collect();
        let mut placed_rows = entries;
        if !shown.is_empty() {
            let lines: Vec<RowLine> = placed_rows.iter().map(RowLine::of).collect();
            let drafts: Vec<Placed> = shown.iter().map(|index| Placed::of(&self.entries[*index].draft, self.entries[*index].created.clone())).collect();
            let grouped = placed_rows.iter().any(|row| matches!(row, Row::Group { depth: 0, .. }));
            let (order, settled) = creation::order(&lines, &drafts, page, grouped);
            let mut slots: Vec<Option<Row>> = placed_rows.into_iter().map(Some).collect();
            placed_rows = order
                .into_iter()
                .filter_map(|slot| match slot {
                    Shown::Line(index) => slots[index].take(),
                    Shown::Draft(index) => Some(draft_row(&self.entries[shown[index]])),
                })
                .collect();
            let mut gone: Vec<usize> = settled.iter().map(|index| shown[*index]).collect();
            gone.sort_unstable();
            for index in &gone {
                let entry = &self.entries[*index];
                if let Some(path) = &entry.created {
                    self.born.insert((page.to_owned(), path.clone()), (entry.draft.id.clone(), entry.draft.anchor.directory_path.clone()));
                }
            }
            self.settle(&gone);
        }
        if self.open().is_some_and(|open| self.entries[open].page == page) {
            self.seen.insert(page.to_owned(), placed_rows.iter().map(seen).collect());
        } else {
            self.seen.remove(page);
        }
        let mut rows = placed_rows;
        rows.extend(comments);
        let mut named: HashSet<String> = HashSet::new();
        for placed in [true, false] {
            for row in &rows {
                // The entry's own row in the folder it was made in, or a result of that folder's query.
                let (key, path, directory) = match row {
                    Row::TextItem { key, entry_path, directory_path, .. } => (key, entry_path, Some(directory_path)),
                    Row::Item { key, entry_path, directory_path, result_of, comments_of: None, .. } => (key, entry_path, directory_path.as_ref().or(result_of.as_ref())),
                    _ => continue,
                };
                let Some((id, made_in)) = self.born.get(&(page.to_owned(), path.clone())) else { continue };
                if (!placed || directory == Some(made_in)) && named.insert(path.clone()) {
                    overlay.born.insert(key.clone(), id.clone());
                }
            }
        }
        let mut shows: HashSet<String> = HashSet::new();
        for row in &mut rows {
            let (key, path, held, text_item) = match row {
                Row::TextItem { key, entry_path, raw_text, as_file: false, .. } => (key.clone(), entry_path.clone(), Some(raw_text.clone()), true),
                Row::Item { key, value, comments_of: None, .. } => (key.clone(), crate::json::path(value).to_owned(), crate::json::text(value, "title").map(str::to_owned), false),
                _ => continue,
            };
            // The row being edited is in its editor; every row of an item whose edit is saving shows the saved text.
            let editing = self.edits.iter().find(|edit| edit.page == page && edit.key == key && edit.status == EditStatus::Editing);
            let saving = || self.edits.iter().find(|edit| edit.path == path && edit.text_item == text_item && edit.status != EditStatus::Editing && (text_item || held.is_some()));
            let Some(edit) = editing.or_else(saving) else { continue };
            if edit.status == EditStatus::Editing {
                overlay.edits.insert(key, EditShown { text: None, state: "editing", error: None });
                continue;
            }
            if held.as_deref() == Some(edit.text.as_str()) && edit.status == EditStatus::Saved {
                shows.insert(path.clone());
                continue;
            }
            if let Row::TextItem { raw_text, heading_level: level, .. } = row {
                *raw_text = edit.text.clone();
                *level = heading_level(&edit.text);
            }
            let error = match &edit.status { EditStatus::Failed(error) => Some(error.clone()), _ => None };
            overlay.edits.insert(key, EditShown { text: Some(edit.text.clone()), state: edit_state(&edit.status), error });
        }
        self.edits.retain(|edit| edit.status != EditStatus::Saved || !shows.contains(&edit.path));
        (rows, overlay)
    }

    /// Whether `page` has drafts or edits to show, so a build without them skips the overlay.
    pub(crate) fn touches(&self, page: &str) -> bool {
        self.entries.iter().any(|entry| entry.page == page) || self.edits.iter().any(|edit| edit.page == page || edit.status != EditStatus::Editing) || self.born.keys().any(|(born, _)| born == page)
    }
}

fn seen(row: &Row) -> Seen {
    let shape = match row {
        Row::Draft { .. } => Shape::Draft,
        Row::TextItem { .. } => Shape::Text,
        Row::Item { directory_path, entry_path, value, expanded, .. } => Shape::Item {
            entry: directory_path.clone().map(|directory| (directory, entry_path.clone())),
            path: crate::json::path(value).to_owned(),
            container: crate::commands::is_container(value),
            expanded: *expanded,
        },
        _ => Shape::Other,
    };
    Seen { key: row.key().to_owned(), depth: row.depth(), shape }
}

fn edit_state(status: &EditStatus) -> &'static str {
    match status {
        EditStatus::Editing => "editing",
        EditStatus::Saving | EditStatus::Saved => "saving",
        EditStatus::Failed(_) => "failed",
    }
}

fn is_comment_row(row: &Row) -> bool {
    matches!(row, Row::CommentsHeading { .. } | Row::CommentAdd { .. } | Row::CommentsOlder { .. } | Row::Item { comments_of: Some(_), .. })
}

fn draft_row(entry: &Entry) -> Row {
    let draft = &entry.draft;
    let error = match &entry.status { Status::Failed(error) => Some(error.clone()), _ => None };
    Row::Draft {
        key: draft.id.clone(),
        directory_path: draft.anchor.directory_path.clone(),
        depth: draft.depth,
        draft_type: draft.kind.clone(),
        text: creation::literal_text(draft),
        heading_level: creation::draft_heading_level(draft).or_else(|| (draft.kind == "text" && entry.status != Status::Open).then(|| heading_level(&draft.text)).flatten()),
        state: entry.shown_status(),
        error,
        replaces: draft.replaces_text_item.as_ref().and_then(|replaced| replaced.get("path")).and_then(Value::as_str).map(str::to_owned),
    }
}

/// What the screen draws differently for edited rows and for rows a draft became, by row key.
#[derive(Default)]
pub(crate) struct Overlay {
    pub edits: HashMap<String, EditShown>,
    pub born: HashMap<String, String>,
}

#[cfg(test)]
mod tests {
    use crate::View;
    use serde_json::{json, Value};

    fn todo(path: &str, title: &str) -> Value {
        json!({ "path": path, "name": path.rsplit('/').next().unwrap(), "entryKind": "directory", "type": "todo", "title": title, "frontmatter": { "status": "ready" } })
    }

    fn put(view: &mut View, entries: Vec<Value>) {
        view.put("item", "home", &json!({ "path": "home", "name": "home", "entryKind": "directory", "type": "folder", "frontmatter": {} }).to_string()).unwrap();
        view.put("listing", "home", &json!({ "entries": entries, "display": { "default": "content" } }).to_string()).unwrap();
    }

    /// Each contents row: its drawing id, state, glyph and label.
    fn frame(view: &View) -> Vec<String> {
        let options = json!({ "mode": "page", "path": "home", "today": "2026-12-14", "layout": "document", "scoped": true });
        let answer: Value = serde_json::from_str(&view.screen(&options.to_string(), &json!({ "client": { "input": "pointer" } }).to_string()).unwrap()).unwrap();
        let contents = answer["screen"]["children"].as_array().unwrap().iter().find(|part| part["component"] == "contents").unwrap().clone();
        contents["children"].as_array().into_iter().flatten().map(|row| {
            let part = |name: &str| row["children"].as_array().unwrap().iter().find(|part| part["component"] == name).cloned().unwrap_or(Value::Null);
            let glyph = part("glyph");
            format!("{} {} {}/{} {}", row["id"].as_str().or(row["key"].as_str()).unwrap(), row["variants"]["state"].as_str().unwrap_or("-"), glyph["variants"]["type"].as_str().unwrap_or("-"), glyph["variants"]["state"].as_str().unwrap_or("-"), part("label")["text"].as_str().unwrap_or("-"))
        }).collect()
    }

    /// The keys of the page's rows with `expanded` rows open.
    fn keys(view: &View, expanded: &[&str]) -> Vec<String> {
        let options = json!({ "mode": "page", "path": "home", "today": "2026-12-14", "layout": "document", "scoped": true, "expandedRows": expanded });
        let page: Value = serde_json::from_str(&view.rows(&options.to_string()).unwrap()).unwrap();
        page["rows"].as_array().unwrap().iter().map(|row| row["key"].as_str().unwrap().to_owned()).collect()
    }

    fn event(view: &View, event: Value) -> Value {
        serde_json::from_str(&view.compose(&event.to_string()).unwrap()).unwrap()
    }

    #[test]
    fn a_todo_keeps_its_row_from_the_first_key_to_the_saved_entry() {
        let mut view = View::new();
        put(&mut view, vec![todo("home/call", "Call")]);
        let started = event(&view, json!({ "event": "start", "page": "home", "insertion": { "directoryPath": "home", "relativeTo": "home/call", "position": "below", "depth": 0, "type": "todo", "text": "" } }));
        assert_eq!(started["id"], "new:1");
        event(&view, json!({ "event": "type", "text": "Buy" }));
        assert_eq!(frame(&view), ["directory:home:entry:home/call - todo/ready Call", "new:1 editing todo/ready Buy"]);
        let entered = event(&view, json!({ "event": "enter", "caret": 3 }));
        assert_eq!((entered["kind"].as_str(), entered["next"]["id"].as_str()), (Some("submit"), Some("new:2")));
        assert_eq!(frame(&view), ["directory:home:entry:home/call - todo/ready Call", "new:1 saving todo/ready Buy", "new:2 editing todo/ready "]);
        let job = event(&view, json!({ "event": "next" }));
        assert_eq!(job["placement"], json!({ "directoryPath": "home", "relativeTo": "home/call", "position": "below" }));
        assert_eq!(event(&view, json!({ "event": "next" })), Value::Null);
        event(&view, json!({ "event": "created", "id": "new:1", "path": "home/buy" }));
        assert_eq!(frame(&view)[1..], ["new:1 saving todo/ready Buy", "new:2 editing todo/ready "]);
        put(&mut view, vec![todo("home/call", "Call"), todo("home/buy", "Buy")]);
        assert_eq!(frame(&view), ["directory:home:entry:home/call - todo/ready Call", "new:1 - todo/ready Buy", "new:2 editing todo/ready "]);
        event(&view, json!({ "event": "type", "text": "Pay" }));
        event(&view, json!({ "event": "exit" }));
        assert_eq!(event(&view, json!({ "event": "next" }))["placement"], json!({ "directoryPath": "home", "relativeTo": "home/buy", "position": "below" }));
    }

    /// The first contents row's label: its text and heading level, and whether the row has a glyph.
    fn label(view: &View) -> (Value, Value, bool) {
        let options = json!({ "mode": "page", "path": "home", "today": "2026-12-14", "layout": "document", "scoped": true });
        let answer: Value = serde_json::from_str(&view.screen(&options.to_string(), &json!({ "client": { "input": "pointer" } }).to_string()).unwrap()).unwrap();
        let contents = answer["screen"]["children"].as_array().unwrap().iter().find(|part| part["component"] == "contents").unwrap().clone();
        let parts = contents["children"][0]["children"].as_array().unwrap().clone();
        let label = parts.iter().find(|part| part["component"] == "label").unwrap();
        (label["text"].clone(), label["level"].clone(), parts.iter().any(|part| part["component"] == "glyph"))
    }

    #[test]
    fn a_heading_draft_draws_its_marker_with_its_level_and_keeps_it_out_of_its_field_until_saved() {
        let mut view = View::new();
        put(&mut view, vec![]);
        let started = event(&view, json!({ "event": "start", "page": "home", "insertion": { "directoryPath": "home", "position": "top", "depth": 0, "type": "text", "text": "# ", "caret": 2 } }));
        assert_eq!((started["draft"]["text"].as_str(), started["draft"]["prefix"].as_str(), started["caret"].as_u64()), (Some(""), Some("# "), Some(0)));
        assert_eq!(label(&view), (json!(""), json!(1), false));
        let typed = event(&view, json!({ "event": "type", "text": "side" }));
        assert_eq!((typed["retyped"].as_bool(), typed["draft"]["text"].as_str()), (Some(false), Some("side")));
        assert_eq!(label(&view), (json!("side"), json!(1), false));
        let retyped = event(&view, json!({ "event": "type", "text": "x" }));
        assert_eq!(retyped["draft"]["prefix"].as_str(), Some("# "));
        event(&view, json!({ "event": "type", "text": "side" }));
        event(&view, json!({ "event": "exit" }));
        assert_eq!(label(&view), (json!("side"), json!(1), false));
        let job = event(&view, json!({ "event": "next" }));
        assert_eq!((job["type"].as_str(), job["text"].as_str()), (Some("text"), Some("# side")));
    }

    #[test]
    fn an_edit_shows_its_text_until_the_saved_text_arrives() {
        let mut view = View::new();
        put(&mut view, vec![todo("home/call", "Call")]);
        let key = "directory:home:entry:home/call";
        event(&view, json!({ "event": "edit", "page": "home", "key": key, "path": "home/call", "text": "Call" }));
        assert_eq!(frame(&view), [format!("{key} editing todo/ready Call")]);
        assert_eq!(event(&view, json!({ "event": "commit", "key": key, "text": "Call Sam" })), json!({ "save": true }));
        assert_eq!(frame(&view), [format!("{key} saving todo/ready Call Sam")]);
        event(&view, json!({ "event": "saved", "key": key }));
        put(&mut view, vec![todo("home/call", "Call Sam")]);
        assert_eq!(frame(&view), [format!("{key} - todo/ready Call Sam")]);
        assert_eq!(event(&view, json!({ "event": "state" }))["edits"], json!([]));
    }

    #[test]
    fn tab_and_shift_tab_move_the_open_draft_under_the_container_above_and_back_out() {
        let mut view = View::new();
        put(&mut view, vec![todo("home/call", "Call"), todo("home/buy", "Buy")]);
        event(&view, json!({ "event": "start", "page": "home", "insertion": { "directoryPath": "home", "relativeTo": "home/call", "position": "below", "depth": 0, "type": "todo", "text": "" } }));
        assert_eq!(event(&view, json!({ "event": "shift", "direction": "indent" })), Value::Null, "no rows were shown yet");
        frame(&view);
        let indented = event(&view, json!({ "event": "shift", "direction": "indent" }));
        assert_eq!(indented["draft"]["anchor"], json!({ "directoryPath": "home/call", "position": "end" }));
        assert_eq!((indented["draft"]["depth"].as_u64(), &indented["expand"]), (Some(1), &json!({ "key": "directory:home:entry:home/call", "path": "home/call" })));
        assert_eq!(event(&view, json!({ "event": "shift", "direction": "indent" })), Value::Null, "the rows must be shown again first");
        assert_eq!(event(&view, json!({ "event": "next" })), Value::Null);
        view.put("item", "home/call", &todo("home/call", "Call").to_string()).unwrap();
        view.put("listing", "home/call", &json!({ "entries": [], "display": { "default": "content" } }).to_string()).unwrap();
        assert_eq!(keys(&view, &["directory:home:entry:home/call"])[..2], ["directory:home:entry:home/call", "new:1"]);
        let outdented = event(&view, json!({ "event": "shift", "direction": "outdent" }));
        assert_eq!(outdented["draft"]["anchor"], json!({ "directoryPath": "home", "relativeTo": "home/call", "position": "below" }));
        assert_eq!((outdented["draft"]["depth"].as_u64(), &outdented["expand"]), (Some(0), &Value::Null));
        frame(&view);
        assert_eq!(event(&view, json!({ "event": "shift", "direction": "outdent" })), Value::Null, "a draft at the top level has nothing to leave");
    }

    #[test]
    fn a_draft_with_no_container_above_it_does_not_indent() {
        let mut view = View::new();
        put(&mut view, vec![todo("home/call", "Call")]);
        event(&view, json!({ "event": "start", "page": "home", "insertion": { "directoryPath": "home", "position": "top", "depth": 0, "type": "todo", "text": "" } }));
        frame(&view);
        assert_eq!(event(&view, json!({ "event": "shift", "direction": "indent" })), Value::Null);
    }

    #[test]
    fn a_failed_create_holds_the_rest_back_until_retry() {
        let view = View::new();
        event(&view, json!({ "event": "start", "page": "home", "insertion": { "directoryPath": "home", "position": "top", "type": "text", "text": "a" } }));
        event(&view, json!({ "event": "enter", "caret": 1 }));
        event(&view, json!({ "event": "type", "text": "b" }));
        event(&view, json!({ "event": "exit" }));
        assert_eq!(event(&view, json!({ "event": "next" }))["id"], "new:1");
        event(&view, json!({ "event": "failed", "id": "new:1", "error": "Offline" }));
        assert_eq!(event(&view, json!({ "event": "next" })), Value::Null);
        assert_eq!(event(&view, json!({ "event": "state" }))["pending"][0]["status"], "failed");
        event(&view, json!({ "event": "retry", "id": "new:1" }));
        assert_eq!(event(&view, json!({ "event": "next" }))["id"], "new:1");
    }
}
