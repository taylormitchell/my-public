//! Creation (NEW-01 to NEW-06): New item, the gutter's Add, typed prefixes, the type menu, a draft's type, and Turn into.
//! Where a draft goes, what type it starts as, what a prefix or the menu makes of it and what Turn into writes are
//! `ori-view`'s (`View::creation`, `ori_view::draft` and the drafts' `compose`); this file asks it and carries the answer out.

use crate::client::{Placement, Position, Result};
use crate::page::{self, Kind, Row, Spec};
use crate::service::Worker;
use crate::tab::{OpenDraft, Status, Tab};
use serde_json::{Value, json};

/// One of `ori-view`'s stateless draft rules (`type`, `slash`, `turn-into`, …).
pub fn rule(request: Value) -> Value {
    ori_view::draft(&request.to_string()).ok().and_then(|answer| serde_json::from_str(&answer).ok()).unwrap_or(Value::Null)
}

/// The level of the heading a text draft's `text` already is, by `ori-view`'s rule.
pub fn heading_level(text: &str) -> Option<usize> {
    rule(json!({ "event": "heading-level", "text": text })).as_u64().map(|level| level as usize)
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
pub const DRAFTS: &[&str] = &["text", "todo", "folder", "file", "md", "query", "symlink", "provider-link"];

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

/// What a creation command's insertion opened on the worker: a link chooser, or a draft and the page built with it.
enum Begun { Nothing, Link(Value), Draft(Value, Box<page::Built>) }

/// Opens a draft where an `insertion` answer says (`compose`'s `start`) and builds the page with it; a link type opens nothing.
fn begin(worker: &mut Worker, spec: &Spec, insertion: Value) -> Result<Begun> {
    if !insertion.is_object() { return Ok(Begun::Nothing); }
    if matches!(insertion["type"].as_str(), Some("symlink" | "provider-link")) { return Ok(Begun::Link(insertion)); }
    let start = json!({ "event": "start", "page": spec.path, "insertion": insertion, "policy": policy(spec) });
    let started = serde_json::from_str(&worker.store.view().compose(&start.to_string())?).map_err(|error| error.to_string())?;
    Ok(Begun::Draft(started, Box::new(page::load(worker, spec)?)))
}

/// What leaving a draft does depends on whether the layout is flat (LAY-10).
fn policy(spec: &Spec) -> Value { json!({ "flat": spec.layout != "document" }) }

fn placement(at: &Value) -> Placement {
    Placement { parent: at["directoryPath"].as_str().unwrap_or_default().to_owned(), relative_to: at["relativeTo"].as_str().map(str::to_owned), position: position(at["position"].as_str().unwrap_or("end")) }
}

fn text_of(draft: &Value, name: &str) -> String { draft[name].as_str().unwrap_or_default().to_owned() }

impl Tab {
    pub(crate) fn policy(&self) -> Value { policy(&self.spec) }

    /// Whether line `i` is the draft open in this tab's field.
    pub fn is_open(&self, i: usize) -> bool { self.open.as_ref().is_some_and(|open| open.id == self.lines[i].ident) }

    /// Leaves the focused field, as any exit does (EDT-04), before a creation command opens a draft elsewhere.
    fn leave_field(&mut self) {
        let Some(i) = self.focused() else { return };
        let field = self.lines[i].field();
        self.commit_field(&field);
        self.blur();
    }

    fn begun(&mut self, begun: Result<Begun>) {
        match begun {
            Ok(Begun::Link(insertion)) => self.choose_link_target(&insertion),
            Ok(Begun::Draft(started, built)) => {
                self.left(&started["left"]);
                let (id, draft) = (text_of(&started, "id"), &started["draft"]);
                self.open = Some(OpenDraft { id: id.clone(), kind: text_of(draft, "type"), text: text_of(draft, "text"), replaces: None });
                self.focus_on = Some((id, started["caret"].as_u64().unwrap_or(0) as usize));
                self.apply_built(*built);
            }
            Ok(Begun::Nothing) => {}
            Err(error) => self.status = Status::error(error),
        }
    }

    /// A link type's insertion: its target is chosen in the palette, then linked where the draft would have gone.
    fn choose_link_target(&mut self, insertion: &Value) {
        let (directory, provider) = (insertion["directoryPath"].as_str().unwrap_or_default(), insertion["type"] == "provider-link");
        let (caption, placeholder) = if provider { (format!("Place a link from a provider in /{directory}"), "Search") } else { (format!("Place a link in /{directory}"), "Search items") };
        self.effects.push(crate::commands::Effect::Choose(crate::palette::Chooser { caption, placeholder: placeholder.into(), action: crate::palette::Choice::Link { at: placement(insertion), replaces: None, provider } }));
    }

    pub(crate) fn insert(&mut self, label: &'static str, request: Value) {
        self.leave_field();
        let spec = self.spec.clone();
        self.run(label, move |worker| ask(worker, &spec, request).and_then(|insertion| begin(worker, &spec, insertion)), |tab, begun, _| tab.begun(begun));
    }

    /// Opens a draft where an `insertion` answer says.
    pub(crate) fn start_draft(&mut self, insertion: Value) {
        let spec = self.spec.clone();
        self.run("add", move |worker| begin(worker, &spec, insertion), |tab, begun, _| tab.begun(begun));
    }

    /// A creation command (Add inside, Add to section, New todo, …) on `targets`: a draft where `ori-view` says, of the type it
    /// names; a link type chooses its target in the palette.
    pub fn create_with(&mut self, command: &str, targets: &crate::commands::Targets) {
        self.insert("add", json!({ "kind": "insertion", "command": command, "keys": targets.keys }));
    }

    /// New item: a draft at the top of the page, or of the zoomed section, of the type the page's query names (web's `startDraftAtTop`).
    pub fn new_item(&mut self) {
        if self.can_add() { self.insert("new item", json!({ "kind": "insertion", "command": "item.create", "keys": [] })); }
    }

    /// The gutter's Add: a draft below the row, or above it with Alt; beside a todo row it is a todo draft (NEW-01, NEW-02).
    pub fn gutter_add(&mut self, uid: u64, above: bool, follow: bool) {
        let Some(i) = self.index_of_uid(uid) else { return };
        let (key, name) = (self.lines[i].row.key.clone(), self.lines[i].id());
        self.leave_field();
        let spec = self.spec.clone();
        let command = if above { "item.insert-above" } else { "item.insert-below" };
        self.run("add", move |worker| {
            let key = crate::placement::current_key(worker, &key, &name);
            let insertion = ask(worker, &spec, json!({ "kind": "insertion", "command": command, "keys": [key], "followRow": follow }))?;
            begin(worker, &spec, insertion)
        }, |tab, begun, _| tab.begun(begun));
    }

    /// What leaving the open draft did (`compose`'s `exit`, `backspace`, or a `start` that left it): it closed, giving back or
    /// trashing the blank text it would have replaced, or it was submitted and waits to be created; `edit` keeps it open.
    pub(crate) fn left(&mut self, answer: &Value) {
        let id = text_of(answer, "id");
        let restores = self.open.as_ref().filter(|open| open.id == id && answer["restore"] == true).and_then(|open| open.replaces.clone());
        let at = self.lines.iter().position(|line| line.ident == id);
        match answer["kind"].as_str() {
            Some("close") => {
                if let Some(i) = at { self.lines.remove(i); }
                if let Some(blank) = answer["trash"].as_str() { self.trash_blank(blank.to_owned()); }
                if let Some(key) = restores { self.focus_on = Some((key, 0)); }
            }
            Some("submit") => {
                // It is no field once it saves, so nothing else takes its focus away.
                if let Some(line) = at.map(|i| &mut self.lines[i]) && let Kind::Draft { state, .. } = &mut line.row.kind { *state = "saving".into(); line.edit.focused = false; }
                if self.open.as_ref().is_some_and(|open| open.id == id) { self.open = None; }
                self.pump();
                return;
            }
            Some("edit") => {
                if let Some(message) = answer["message"].as_str() { self.status = Status::error(message); }
                return;
            }
            _ => return,
        }
        if self.open.as_ref().is_some_and(|open| open.id == id) { self.open = None; }
        self.recompose();
    }

    /// Sends the next creation the drafts hold, if one is due: one at a time, in the order they were submitted, each placed
    /// after the entry it follows (EDT-09). The build that shows it saving is queued ahead of the write, which holds the worker until it
    /// answers; its answer reaches `compose` on the worker, ahead of the build that lists the entry.
    pub(crate) fn pump(&mut self) {
        let job = self.compose(json!({ "event": "next" }));
        self.recompose();
        if !job.is_object() { return; }
        let spec = self.spec.clone();
        self.run("create", move |worker| {
            let (at, kind, text) = (placement(&job["placement"]), text_of(&job, "type"), text_of(&job, "text"));
            let path = match job["replacesTextItem"]["path"].as_str() {
                Some(blank) => replace_blank(worker, &spec, blank, &kind, named(&kind, &text), &at),
                None => create(worker, &spec, &kind, &text, &at),
            };
            let answer = match &path { Ok(path) => json!({ "event": "created", "id": job["id"], "path": path }), Err(error) => json!({ "event": "failed", "id": job["id"], "error": error }) };
            let _ = worker.store.view().compose(&answer.to_string());
            path
        }, |tab, path, _| {
            if let Err(error) = path { tab.status = Status::error(error); }
            tab.pump();
        });
    }

    /// Retry on a failed draft: it is sent again, and the drafts it held back after it.
    pub fn retry_create(&mut self, id: &str) {
        self.compose(json!({ "event": "retry", "id": id }));
        self.pump();
    }

    /// The open draft's field changed: `compose` takes its text, and a typed prefix retypes it (NEW-06).
    pub fn follow_draft(&mut self, i: usize) {
        let Some(open) = self.open.clone().filter(|open| open.id == self.lines[i].ident && open.text != self.lines[i].edit.text) else { return };
        let typed = self.compose(json!({ "event": "type", "text": self.lines[i].edit.text }));
        let (kind, text) = (text_of(&typed["draft"], "type"), text_of(&typed["draft"], "text"));
        let reshaped = typed["retyped"] == true || heading_level(&open.text) != heading_level(&text);
        self.set_open(i, kind, text, typed["caret"].as_u64().unwrap_or(0) as usize);
        if reshaped { self.recompose(); }
    }

    /// The open draft at line `i` is `kind` holding `text`, with the caret at `caret` (UTF-16 units).
    pub(crate) fn set_open(&mut self, i: usize, kind: String, text: String, caret: usize) {
        let line = &mut self.lines[i];
        if line.edit.text != text { line.edit.replace_text(text.clone()); line.edit.set_caret(byte_at(&text, caret)); }
        if let Kind::Draft { kind: shown, .. } = &mut line.row.kind { shown.clone_from(&kind); }
        if let Some(open) = self.open.as_mut() { open.kind = kind; open.text = text; }
    }

    /// The type menu's choice: the open draft becomes that type with the option's text, keeping where it goes (NEW-05).
    pub fn retype_draft(&mut self, field: &str, kind: &str, text: &str) {
        let Some(i) = self.index_of(field).filter(|&i| self.is_open(i)) else { return };
        let retyped = self.compose(json!({ "event": "retype", "type": kind, "text": text }));
        self.set_open(i, text_of(&retyped["draft"], "type"), text_of(&retyped["draft"], "text"), text.encode_utf16().count());
        self.recompose();
    }

    /// Ends the open draft in `field` for a link type's chooser, giving where it was going and the blank text it replaces.
    pub fn drop_draft(&mut self, field: &str) -> Option<(Placement, Option<String>)> {
        let i = self.index_of(field).filter(|&i| self.is_open(i))?;
        let draft = self.compose(json!({ "event": "state" }))["open"]["draft"].clone();
        let chosen = (placement(&draft["anchor"]), draft["replacesTextItem"]["path"].as_str().map(str::to_owned));
        self.compose(json!({ "event": "drop" }));
        self.lines.remove(i);
        self.open = None;
        self.blur();
        self.recompose();
        Some(chosen)
    }

    /// What Link to item or Link from… creates where the draft was: a link to the item (`/symlink/create`), or a
    /// `<title>.uri` file holding the provider thing's URI (web's `createDraft`).
    pub fn create_link(&mut self, at: Placement, replaces: Option<String>, provider: bool, found: &crate::app::Hit) {
        let (target, title) = (found.path.clone(), found.text.clone());
        if let Some(blank) = replaces {
            let (kind, fields) = if provider { ("provider-link", json!({ "title": title, "uri": target })) } else { ("symlink", json!({ "targetPath": target })) };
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
        self.write("create", move |worker| if provider {
            body["name"] = json!(format!("{}.uri", title.replace('/', "-")));
            body["body"] = json!(format!("{target}\n"));
            worker.client.call("/file/create", body)
        } else {
            body["targetPath"] = json!(target);
            worker.client.call("/symlink/create", body)
        });
    }

    /// The type menu's choice on an existing blank text (NEW-05): the line becomes a draft of `kind` that replaces the text
    /// when it commits; until then `ori-view` keeps the text off the page.
    pub fn stage_replacement(&mut self, field: &str, kind: &str, text: &str) {
        let Some(i) = self.index_of(field) else { return };
        if let Some(key) = self.editing_row.take() { self.compose(json!({ "event": "cancel", "key": key })); }
        let row = self.lines[i].row.clone();
        let insertion = json!({ "directoryPath": row.directory, "relativeTo": row.path, "position": "above", "depth": row.depth, "type": kind, "text": text });
        let started = self.compose(json!({ "event": "start", "page": self.spec.path, "insertion": insertion, "policy": self.policy(), "replacesTextItem": { "path": row.path } }));
        self.left(&started["left"]);
        let id = text_of(&started, "id");
        let Some(i) = self.index_of(field) else { return };
        let line = &mut self.lines[i];
        line.ident = id.clone();
        line.row = Row { key: id.clone(), kind: Kind::Draft { kind: kind.to_owned(), state: "editing".into() }, path: String::new(), text: text.to_owned(), ..row.clone() };
        line.edit.replace_text(text.to_owned());
        line.edit.set_caret(text.len());
        self.open = Some(OpenDraft { id, kind: kind.to_owned(), text: text.to_owned(), replaces: Some(row.key) });
        self.recompose();
    }

    /// Link to item or provider thing on an existing blank text: the text stays as it was saved until the chosen link replaces it.
    pub fn leave_for_link(&mut self, i: usize) -> (Placement, Option<String>) {
        if let Some(key) = self.editing_row.take() { self.compose(json!({ "event": "cancel", "key": key })); }
        let line = &mut self.lines[i];
        line.edit.replace_text(line.row.text.clone());
        let path = line.row.path.clone();
        let at = Placement { parent: line.row.directory.clone(), relative_to: Some(path.clone()), position: Position::Above };
        self.blur();
        (at, Some(path))
    }

    /// The blank text a closed replacement gives up goes to the trash (BLK-05).
    fn trash_blank(&mut self, blank: String) {
        self.mark_removing(&blank);
        self.run("remove", move |worker| worker.client.remove(std::slice::from_ref(&blank)).map(|()| blank), |tab, removed, _| {
            match removed { Ok(blank) => tab.unmark_removing(&blank), Err(error) => tab.status = Status::error(error) }
            tab.reload();
        });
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
