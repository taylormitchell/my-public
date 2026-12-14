//! Creation (NEW-01 to NEW-06): New item, the gutter's Add, typed prefixes, the type menu, a draft's type, and Turn into.
//! Where a draft goes, what type it starts as, what a prefix or the menu makes of it and what Turn into writes are
//! `ori-view`'s (`View::creation` and `ori_view::draft`); this file asks it and carries the answer out.

use crate::client::{Placement, Position, Result};
use crate::page::{self, Kind, Row, Spec};
use crate::service::Worker;
use crate::tab::{Draft, Line, Status, Tab, new_uid};
use serde_json::{Value, json};

/// One of `ori-view`'s stateless draft rules (`type`, `slash`, `turn-into`, …).
pub fn rule(request: Value) -> Value {
    ori_view::draft(&request.to_string()).ok().and_then(|answer| serde_json::from_str(&answer).ok()).unwrap_or(Value::Null)
}

/// The level of the heading a text draft's `text` already is, by `ori-view`'s rule.
pub fn heading_level(text: &str) -> Option<usize> {
    rule(json!({ "event": "heading-level", "text": text })).as_u64().map(|level| level as usize)
}

/// The draft holding `text`, as `ori-view`'s draft rules take it.
fn shared(draft: &Draft, text: &str) -> Value {
    json!({
        "id": "", "anchor": { "directoryPath": draft.at.parent, "position": "end" }, "depth": 0, "type": draft.kind, "text": text,
        "replacesTextItem": draft.replaces.as_ref().map(|path| json!({ "path": path })), "untouched": draft.untouched,
    })
}

/// What leaving a draft with `text` by any route does (EDT-04, EDT-06), as `ori-view`'s `exit` rule says: `close`, `submit`
/// (with the draft to create) or `edit`. An empty draft stays as a blank text.
pub fn exit(draft: &Draft, text: &str, flat: bool) -> Value {
    rule(json!({ "event": "exit", "draft": shared(draft, text), "policy": { "flat": flat } }))
}

/// What Enter in a draft with `text` and the caret at byte `caret` does (BLK-03, NEW-04, EDT-06), as `ori-view`'s `enter` rule
/// says: `edit` (the draft retyped or cleared, or a message), or `submit` with the draft to create and its continuation `next`.
/// Its carets count UTF-16 units; `byte_at` turns one back into a byte offset.
pub fn enter(draft: &Draft, text: &str, caret: usize, flat: bool) -> Value {
    let caret = text[..caret].encode_utf16().count();
    rule(json!({ "event": "enter", "draft": shared(draft, text), "caret": caret, "policy": { "flat": flat }, "nextId": "next" }))
}

/// The byte offset in `text` of an `ori-view` caret, which counts UTF-16 units.
pub fn byte_at(text: &str, caret: usize) -> usize {
    let mut units = 0;
    text.char_indices().find(|(_, c)| { units += c.len_utf16(); units > caret }).map_or(text.len(), |(i, _)| i)
}

/// Asks `View::creation` against the page's rows, first rebuilding them if the workspace changed since they were built.
pub fn ask(worker: &mut Worker, spec: &Spec, request: Value) -> Result<Value> {
    if !page::current(worker, spec) { page::load(worker, spec)?; }
    let options = worker.options.clone().unwrap_or_default();
    serde_json::from_str(&worker.store.view().creation(&options, &request.to_string())?).map_err(|error| error.to_string())
}

/// The types the window drafts; the link types end the draft and choose their target in the palette.
pub const DRAFTS: &[&str] = &["text", "todo", "folder", "file", "md", "query", "symlink", "session-link"];

/// What an empty draft of `kind` shows in its field.
pub fn placeholder(kind: &str) -> &'static str {
    match kind {
        "todo" => "New todo",
        "folder" => "Folder name",
        "file" | "md" => "File name",
        "query" => "Query name",
        _ => "",
    }
}

fn position(name: &str) -> Position {
    match name {
        "top" => Position::Top,
        "above" => Position::Above,
        "below" => Position::Below,
        _ => Position::End,
    }
}

impl Tab {
    fn after_contents(&self, i: usize) -> usize {
        let depth = self.lines[i].row.depth;
        let mut end = i + 1;
        while end < self.lines.len() && self.lines[end].row.depth > depth { end += 1; }
        end
    }

    /// Opens a draft where an `insertion` answer says, beside the line `beside`, or at the top of the page or zoomed section.
    pub(crate) fn start_draft(&mut self, insertion: &Value, beside: Option<u64>) {
        let Some(directory) = insertion["directoryPath"].as_str() else { return };
        let where_ = insertion["position"].as_str().unwrap_or("end");
        let relative_to = insertion["relativeTo"].as_str().map(str::to_owned);
        if let Some(kind @ ("symlink" | "session-link")) = insertion["type"].as_str() {
            let (at, session) = (Placement { parent: directory.to_owned(), relative_to, position: position(where_) }, kind == "session-link");
            let (caption, placeholder) = if session { (format!("Place a session link in /{directory}"), "Search sessions") } else { (format!("Place a link in /{directory}"), "Search items") };
            self.effects.push(crate::commands::Effect::Choose(crate::palette::Chooser { caption, placeholder: placeholder.into(), action: crate::palette::Choice::Link { at, replaces: None, session } }));
            return;
        }
        let text = insertion["text"].as_str().unwrap_or_default().to_owned();
        let depth = insertion["depth"].as_u64().unwrap_or(0) as usize;
        let beside = beside.and_then(|uid| self.index_of_uid(uid));
        let after = relative_to.as_deref().and_then(|path| self.lines.iter().position(|line| line.row.path == path && line.draft.is_none()));
        // As `ori-view`'s `place` puts it: a draft that is not a text is saved as a result when the page's query fits it, and results come first.
        let result_bound = directory == self.spec.path && insertion["type"].as_str().is_some_and(|kind| kind != "text");
        let first = self.lines.iter().position(|line| line.row.depth == 0 && line.draft.is_none() && if result_bound { matches!(line.row.kind, Kind::Text { .. } | Kind::Item { comment: false, .. }) } else { line.row.directory == directory });
        let (index, anchor) = match (beside, where_) {
            (Some(i), "above") => (i, self.lines[i].uid),
            (Some(i), _) => (self.after_contents(i), self.lines[i].uid),
            (None, "below") if after.is_some() => { let i = after.unwrap(); (self.after_contents(i), self.lines[i].uid) }
            (None, _) => (first.unwrap_or(0), first.map_or(0, |i| self.lines[i].uid)),
        };
        let uid = new_uid();
        let row = Row { key: format!("draft:{uid}"), kind: Kind::Text { heading: None, as_file: false }, path: String::new(), directory: directory.to_owned(), depth, text: text.clone(), expandable: false, expanded: false };
        let mut line = Line::new(uid, row);
        line.saved = String::new();
        let above = beside.is_none() && where_ != "below" || where_ == "above";
        let at = Placement { parent: directory.to_owned(), relative_to, position: position(where_) };
        line.draft = Some(Draft { at, anchor, above, creating: false, kind: insertion["type"].as_str().unwrap_or("text").to_owned(), replaces: None, untouched: insertion["untouched"].as_bool().unwrap_or(false) });
        let field = line.field();
        self.lines.insert(index.min(self.lines.len()), line);
        self.focus_field(&field, text.len());
    }

    pub(crate) fn insert(&mut self, label: &'static str, request: Value, beside: Option<u64>) {
        let spec = self.spec.clone();
        self.run(label, move |worker| ask(worker, &spec, request), move |tab, answer, _| match answer {
            Ok(insertion) if insertion.is_object() => tab.start_draft(&insertion, beside),
            Ok(_) => {}
            Err(error) => tab.status = Status::error(error),
        });
    }

    /// A creation command (Add inside, Add to section, New todo, …) on `targets`: a draft where `ori-view` says, of the type it
    /// names, beside the line `beside`; a link type chooses its target in the palette.
    pub fn create_with(&mut self, command: &str, targets: &crate::commands::Targets, beside: Option<u64>) {
        let header = targets.keys.first().is_some_and(|key| key.starts_with("header:"));
        self.insert("add", json!({ "kind": "insertion", "command": command, "keys": targets.keys }), if header { None } else { beside });
    }

    /// New item: a draft at the top of the page, or of the zoomed section, of the type the page's query names (web's `startDraftAtTop`).
    pub fn new_item(&mut self) {
        if self.can_add() { self.insert("new item", json!({ "kind": "insertion", "command": "item.create", "keys": [] }), None); }
    }

    /// The gutter's Add: a draft below the row, or above it with Alt; beside a todo row it is a todo draft (NEW-01, NEW-02).
    pub fn gutter_add(&mut self, uid: u64, above: bool, follow: bool) {
        let Some(i) = self.index_of_uid(uid) else { return };
        let (key, name) = (self.lines[i].row.key.clone(), self.lines[i].id());
        let spec = self.spec.clone();
        let command = if above { "item.insert-above" } else { "item.insert-below" };
        self.run("add", move |worker| {
            let key = crate::placement::current_key(worker, &key, &name);
            ask(worker, &spec, json!({ "kind": "insertion", "command": command, "keys": [key], "followRow": follow }))
        }, move |tab, answer, _| match answer {
            Ok(insertion) if insertion.is_object() => tab.start_draft(&insertion, Some(uid)),
            Ok(_) => {}
            Err(error) => tab.status = Status::error(error),
        });
    }

    /// A typed `[] `, `[ ] ` or `> ` at the start of an empty text draft makes it a todo or folder draft, and a heading marker
    /// or bullet makes a todo, folder or query draft a text draft (NEW-06).
    pub fn follow_prefix(&mut self, i: usize) {
        let line = &mut self.lines[i];
        let Some(draft) = line.draft.as_mut().filter(|draft| !draft.creating) else { return };
        let typed = rule(json!({ "event": "type", "draft": shared(draft, ""), "text": line.edit.text }));
        let Some(kind) = typed["type"].as_str().filter(|kind| *kind != draft.kind) else { return };
        draft.kind = kind.to_owned();
        line.edit.replace_text(typed["text"].as_str().unwrap_or_default().to_owned());
        line.edit.set_caret(line.edit.text.len());
    }

    /// The type menu's choice: the draft becomes that type with the option's text, keeping where it goes; an existing text
    /// takes Text or Heading's text (NEW-05).
    pub fn retype_draft(&mut self, field: &str, kind: &str, text: &str) {
        let Some(i) = self.index_of(field) else { return };
        let line = &mut self.lines[i];
        if let Some(draft) = line.draft.as_mut() { draft.kind = kind.to_owned(); draft.untouched = false; }
        line.edit.replace_text(text.to_owned());
        line.edit.set_caret(text.len());
    }

    /// Ends the draft in `field` for a link type's chooser, giving where it was going and the blank text it replaces.
    pub fn drop_draft(&mut self, field: &str) -> Option<(Placement, Option<String>)> {
        let i = self.index_of(field)?;
        let draft = self.lines[i].draft.as_ref()?;
        let chosen = (draft.at.clone(), draft.replaces.clone());
        self.lines.remove(i);
        self.blur();
        Some(chosen)
    }

    /// What Link to item or Link to session creates where the draft was: a link to the item (`/symlink/create`), or a
    /// `<title>.uri` file holding the session's URI (web's `createDraft`).
    pub fn create_link(&mut self, at: Placement, replaces: Option<String>, session: bool, found: &crate::app::Hit) {
        let (target, title) = (found.path.clone(), found.text.clone());
        if let Some(blank) = replaces {
            let (kind, fields) = if session { ("session-link", json!({ "title": title, "sessionUri": target })) } else { ("symlink", json!({ "targetPath": target })) };
            let spec = self.spec.clone();
            self.mark_removing(&blank);
            self.run("create", move |worker| replace_blank(worker, &spec, &blank, kind, fields, &at).map(|_| blank), |tab, replaced, _| {
                match replaced { Ok(blank) => tab.unmark_removing(&blank), Err(error) => tab.status = Status::error(error) }
                tab.reload();
            });
            return;
        }
        let mut body = json!({ "parentPath": at.parent, "position": at.position.name() });
        if let Some(relative_to) = &at.relative_to { body["relativeTo"] = json!(relative_to); }
        self.write("create", move |worker| if session {
            body["name"] = json!(format!("{}.uri", title.replace('/', "-")));
            body["body"] = json!(format!("{target}\n"));
            worker.client.call("/file/create", body)
        } else {
            body["targetPath"] = json!(target);
            worker.client.call("/symlink/create", body)
        });
    }

    /// The type menu's choice on an existing blank text (NEW-05): the line becomes a draft of `kind` that replaces the text
    /// when it commits; until then the text item stays, hidden.
    pub fn stage_replacement(&mut self, field: &str, kind: &str) {
        let Some(i) = self.index_of(field) else { return };
        let (anchor, above) = match (i.checked_sub(1), self.lines.get(i + 1)) {
            (Some(previous), _) => (self.lines[previous].uid, false),
            (None, Some(next)) => (next.uid, true),
            (None, None) => (0, false),
        };
        let line = &mut self.lines[i];
        let path = line.row.path.clone();
        let at = Placement { parent: line.row.directory.clone(), relative_to: Some(path.clone()), position: Position::Above };
        line.draft = Some(Draft { at, anchor, above, creating: false, kind: kind.to_owned(), replaces: Some(path.clone()), untouched: false });
        line.edit.replace_text(String::new());
        self.mark_removing(&path);
    }

    /// Link to item or session on an existing blank text: the text stays as it was saved until the chosen link replaces it.
    pub fn leave_for_link(&mut self, i: usize) -> (Placement, Option<String>) {
        let line = &mut self.lines[i];
        line.edit.replace_text(line.saved.clone());
        let path = line.row.path.clone();
        let at = Placement { parent: line.row.directory.clone(), relative_to: Some(path.clone()), position: Position::Above };
        self.blur();
        (at, Some(path))
    }

    /// Ends an uncreated draft: its line goes, and a staged replacement gives its text item back (NEW-05).
    pub fn forget_draft(&mut self, i: usize) {
        let line = self.lines.remove(i);
        if let Some(blank) = line.draft.and_then(|draft| draft.replaces) { self.unmark_removing(&blank); self.reload(); }
    }

    /// Backspace in an empty draft of another type: it goes back to a text draft (BLK-05), or a staged replacement back to
    /// the blank text it would replace (NEW-05).
    pub fn untype_draft(&mut self, i: usize) -> bool {
        let line = &mut self.lines[i];
        if let Some(draft) = line.draft.as_ref().filter(|draft| !draft.creating && draft.kind != "text" && draft.replaces.is_some()) && line.edit.text.is_empty() {
            let blank = draft.replaces.clone().unwrap_or_default();
            line.draft = None;
            self.unmark_removing(&blank);
            return true;
        }
        match line.draft.as_mut() {
            Some(draft) if !draft.creating && draft.kind != "text" && line.edit.text.is_empty() => { draft.kind = "text".into(); true }
            _ => false,
        }
    }

    /// Turn into heading, or back into text (`item.turn-into-heading`): the text item's text as `ori-view` turns it.
    pub fn turn_into_heading(&mut self, i: usize) {
        let Kind::Text { heading, .. } = self.lines[i].row.kind else { return };
        let raw = match heading { Some(level) => page::heading_marker(level) + &self.lines[i].row.text, None => self.lines[i].row.text.clone() };
        let turned = rule(json!({ "event": "turn-into", "text": raw, "heading": heading.is_none() }));
        let Some(text) = turned.as_str().map(str::to_owned) else { return };
        let (path, uid) = (self.lines[i].id(), self.lines[i].uid);
        self.lines[i].pending += 1;
        self.run("turn into", move |worker| { let path = worker.resolve(&path); worker.client.write_text(&path, &text) }, move |tab, written, _| {
            tab.settled(uid);
            if let Err(error) = written { tab.status = Status::error(error); }
            tab.reload();
        });
    }

    /// Turn into todo (`item.convert-text-to-todo`): the engine makes the text item a todo with its text as the title.
    pub fn turn_into_todo(&mut self, i: usize) {
        let (path, uid) = (self.lines[i].id(), self.lines[i].uid);
        self.lines[i].pending += 1;
        self.run("turn into todo", move |worker| {
            let path = worker.resolve(&path);
            let read = worker.client.call("/fs/read", json!({ "path": path }))?;
            worker.client.call("/file/convert-to-todos", json!({ "entries": [{ "path": path, "expectedHash": read["contentHash"] }] })).map(|_| ())
        }, move |tab, converted, _| {
            tab.settled(uid);
            if let Err(error) = converted { tab.status = Status::error(error); }
            tab.reload();
        });
    }
}

/// Creates what a draft became: text items through `create_texts`, every other type as an item, a todo with the view it is
/// made in so a query page's todo gets the view's fields and lands in the Todos destination (QRY-13, QRY-14).
pub fn create(worker: &mut Worker, spec: &Spec, kind: &str, text: &str, at: &Placement) -> Result<String> {
    if kind == "text" {
        return worker.client.create_texts(&[text.to_owned()], at).and_then(|paths| paths.into_iter().next().ok_or_else(|| "no path for the new row".to_owned()));
    }
    let view = if kind == "todo" {
        ask(worker, spec, json!({ "kind": "view", "directoryPath": at.parent, "relativeTo": at.relative_to }))?
    } else { Value::Null };
    worker.client.create_item(kind, text, at, view)
}

/// What a draft of `kind` sends `/file/replace-blank` for its text: a todo or query's title, else the entry's name.
pub fn named(kind: &str, text: &str) -> Value {
    match kind {
        "todo" | "query" => json!({ "title": text }),
        "md" if !text.to_lowercase().ends_with(".md") => json!({ "name": format!("{text}.md") }),
        _ => json!({ "name": text }),
    }
}

/// The blank text item `blank` goes to the trash and an entry of `kind` takes its place, in one Undo step (NEW-05).
pub fn replace_blank(worker: &mut Worker, spec: &Spec, blank: &str, kind: &str, fields: Value, at: &Placement) -> Result<String> {
    let blank = worker.resolve(blank);
    let read = worker.client.call("/fs/read", json!({ "path": blank }))?;
    let (as_of, time_zone) = (chrono::Local::now().format("%Y-%m-%d").to_string(), iana_time_zone::get_timezone().unwrap_or_else(|_| "UTC".to_owned()));
    let mut body = json!({ "path": blank, "baseVersion": read["contentHash"], "directoryPath": at.parent, "type": kind, "asOf": as_of, "timeZone": time_zone });
    body.as_object_mut().unwrap().extend(fields.as_object().cloned().unwrap_or_default());
    if kind == "todo" { body["view"] = ask(worker, spec, json!({ "kind": "view", "directoryPath": at.parent, "relativeTo": at.relative_to }))?; }
    crate::client::path_of(&worker.client.call("/file/replace-blank", body)?)
}

impl Tab {
    /// Adds files from this machine to the folder at `parent`, one call and one Undo step each, in the order given; a failure
    /// leaves the rest going (web's `addFiles`). A folder cannot be added.
    pub fn add_files(&mut self, parent: String, files: Vec<std::path::PathBuf>) {
        for file in files {
            let name = file.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
            if file.is_dir() || name.is_empty() { self.status = Status::error("Folders cannot be added; drop their files instead"); continue; }
            let parent = parent.clone();
            self.status = format!("Adding {name}").into();
            self.run("create", move |worker| {
                let bytes = std::fs::read(&file).map_err(|error| format!("{name}: {error}"))?;
                worker.client.add_file(&parent, &name, &bytes)
            }, |tab, added, _| {
                match added { Ok(item) => tab.status = format!("Added /{}", item["path"].as_str().unwrap_or_default()).into(), Err(error) => tab.status = Status::error(error) }
                tab.reload();
            });
        }
    }

    /// Files dropped on the page go to the opened folder or todo (web's `addFileTarget`).
    pub fn drop_files(&mut self, files: Vec<std::path::PathBuf>) {
        let item = &self.header.item;
        if self.trash.is_some() || item["type"] == "error" || !page::is_directory(item) { self.status = Status::error("Open a folder to add files to it"); return; }
        let parent = self.spec.path.clone();
        self.add_files(parent, files);
    }
}
