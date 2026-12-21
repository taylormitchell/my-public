//! Editing the page's rows from the keyboard, as Ori's web outliner does (`src/web/components/entries/row-keys.ts`,
//! `TextItemRowView.tsx`). Every write is queued on the worker and the line shows the result at once; a structural change
//! (create, remove, move, complete) rebuilds the page once its answer lands.

use crate::tab::{Line, Open, OpenDraft, Status, Tab, new_uid};
use crate::page::{Kind, Row, row_key_for};
use crate::placement;
use crate::app::State;
use serde_json::json;
use rune::{Key, KeyEvent, TextEdit, Tx};
use ori_view::selection::{Answer, Event};

fn parent_of(path: &str) -> String { path.rsplit_once('/').map_or(String::new(), |(parent, _)| parent.to_owned()) }

/// The line's key once its entry is at `path`: an entry row's key names its directory, a result's names its query.
fn rekey(line: &mut Line, path: &str) {
    let row = &mut line.row;
    if row.key.starts_with("directory:") {
        row.directory = parent_of(path);
        row.key = row_key_for(path);
    } else {
        row.key = row.key.replace(&row.path, path);
    }
    row.path = path.to_owned();
    line.ident = row.key.clone();
}

/// Tells `compose` how the write of the edit `key` went, on the worker, ahead of the build after it.
fn saved(worker: &mut crate::service::Worker, key: &str, written: Result<(), &String>) {
    let event = match written { Ok(()) => json!({ "event": "saved", "key": key }), Err(error) => json!({ "event": "edit-failed", "key": key, "error": error }) };
    let _ = worker.store.view().compose(&event.to_string());
}

impl Tab {
    pub fn index_of(&self, field: &str) -> Option<usize> { self.lines.iter().position(|line| line.field() == field) }

    pub fn focused(&self) -> Option<usize> { self.lines.iter().position(|line| line.edit.focused) }

    pub(crate) fn edit_of(&mut self, field: &str) -> &mut TextEdit {
        match self.index_of(field) {
            Some(i) => &mut self.lines[i].edit,
            None => &mut self.scratch,
        }
    }

    pub fn focus_field(&mut self, field: &str, caret: usize) {
        for line in &mut self.lines {
            line.edit.focused = line.field() == field;
            if line.edit.focused { line.edit.set_caret(caret); }
        }
        self.took_focus = true;
        if let Some(i) = self.index_of(field) { self.follow_field(i); let id = self.sid(i); self.select(Event::Edit { id }); }
    }

    pub(crate) fn editable(&self, from: usize, step: isize) -> Option<usize> {
        let mut i = from as isize + step;
        while i >= 0 && (i as usize) < self.lines.len() {
            if self.lines[i as usize].row.editable() { return Some(i as usize); }
            i += step;
        }
        None
    }

    /// Tells `compose` that line `i`'s text starts being edited, from the text its field holds, so the row shows what its
    /// editor leaves with until the saved text arrives (EDT-04).
    pub(crate) fn open_edit(&mut self, i: usize) {
        let (row, text) = (&self.lines[i].row, &self.lines[i].edit.text);
        if row.is_draft() || !row.editable() || self.editing_row.as_deref() == Some(row.key.as_str()) { return; }
        let base = match row.kind { Kind::Text { heading: Some(level), .. } => crate::page::heading_marker(level) + text, _ => text.clone() };
        let edit = json!({ "event": "edit", "page": self.spec.path, "key": row.key, "path": row.path, "text": base, "textItem": !row.renames() });
        // The field focus left commits first (EDT-04).
        if let Some(other) = self.editing_row.clone() {
            match self.lines.iter().position(|line| line.row.key == other) {
                Some(j) => { self.commit(j); }
                None => { self.editing_row = None; self.compose(json!({ "event": "cancel", "key": other })); }
            }
        }
        self.editing_row = Some(edit["key"].as_str().unwrap_or_default().to_owned());
        self.compose(edit);
    }

    /// The focused field changed: the open draft follows its text, and an existing row's edit opens.
    pub fn follow_field(&mut self, i: usize) {
        if self.is_open(i) { self.follow_draft(i) } else { self.open_edit(i) }
    }

    /// Queues a write of the line's text if `compose` says its edit changed it: a todo renamed, a text item written. Returns
    /// how later calls name its entry.
    pub fn commit(&mut self, i: usize) -> String {
        let line = &self.lines[i];
        let id = line.id();
        if self.editing_row.as_deref() != Some(line.row.key.as_str()) { return id; }
        let (key, text, renames, uid) = (line.row.key.clone(), line.edit.text.clone(), line.row.renames(), line.uid);
        self.editing_row = None;
        if renames && text.trim().is_empty() {
            self.status = Status::error("A name or title is required");
            self.compose(json!({ "event": "cancel", "key": key }));
            let line = &mut self.lines[i];
            line.edit.replace_text(line.row.text.clone());
            return id;
        }
        let text = match line.row.kind { Kind::Text { heading: Some(level), .. } => crate::page::heading_marker(level) + &text, _ => text };
        if self.compose(json!({ "event": "commit", "key": key, "text": text }))["save"] != true { return id; }
        self.lines[i].pending += 1;
        self.recompose();
        let name = id.clone();
        if renames {
            self.run("rename", move |worker| {
                let path = worker.resolve(&name);
                let renamed = worker.client.rename_title(&path, &text);
                if let Ok(renamed) = &renamed { worker.alias(&path, renamed); }
                saved(worker, &key, renamed.as_ref().map(|_| ()));
                renamed
            }, move |s, renamed, _| {
                s.settled(uid);
                match renamed {
                    Ok(path) => if let Some(line) = s.line_mut(uid) { rekey(line, &path) },
                    Err(error) => s.status = Status::error(error),
                }
                s.reload();
            });
        } else {
            self.run("write", move |worker| {
                let path = worker.resolve(&name);
                let written = worker.client.write_text(&path, &text);
                saved(worker, &key, written.as_ref().map(|_| ()));
                written
            }, move |s, written, _| {
                s.settled(uid);
                if let Err(error) = written { s.status = Status::error(error); }
            });
        }
        id
    }

    /// Leaving a field by any route commits it (EDT-04); the open draft ends as `ori-view`'s `exit` rule says (EDT-06).
    pub(crate) fn commit_field(&mut self, field: &str) {
        let Some(i) = self.index_of(field) else { return };
        if !self.is_open(i) { self.commit(i); return; }
        let left = self.compose(json!({ "event": "exit" }));
        self.left(&left);
    }

    /// Enter: the text after the caret goes to a new row below; at the start of a nonempty row the new row goes above (NEW-04).
    /// In a draft, `ori-view`'s `enter` rule decides (BLK-03, EDT-06), and in an item's title `continue_title`.
    fn enter(&mut self, i: usize) {
        let (start, end) = self.lines[i].edit.range();
        let text = self.lines[i].edit.text.clone();
        let above = start == 0 && end == 0 && !text.is_empty();
        if self.is_open(i) {
            let splits = self.open.as_ref().is_some_and(|open| open.kind == "text");
            let entered = self.compose(json!({ "event": "enter", "caret": text[..start].encode_utf16().count() }));
            if entered["kind"] == "edit" {
                if let Some(message) = entered["message"].as_str() { self.status = Status::error(message); }
                let draft = &entered["draft"];
                self.set_open(i, draft["type"].as_str().unwrap_or("text").to_owned(), draft["text"].as_str().unwrap_or_default().to_owned(), entered["caret"].as_u64().unwrap_or(0) as usize);
                self.recompose();
                return;
            }
            if entered["kind"] != "submit" { return; }
            let next = &entered["next"];
            let above = next["anchor"]["position"] == "above";
            if splits && !above { self.lines[i].edit.replace_text(text[..start].to_owned()); }
            if let Kind::Draft { state, .. } = &mut self.lines[i].row.kind { *state = "saving".into(); }
            self.open = None;
            if next.is_object() { self.continue_at(i, above, next, entered["caret"].as_u64().unwrap_or(0) as usize); } else { self.blur(); }
            self.pump();
            return;
        }
        if self.lines[i].row.renames() {
            self.continue_title(i, above);
            return;
        }
        if self.lines[i].row.directory.is_empty() || self.lines[i].row.is_draft() { return; }
        let (keep, rest) = if above { (text.clone(), String::new()) } else { (text[..start].to_owned(), text[end..].to_owned()) };
        if keep != text { self.lines[i].edit.replace_text(keep); }
        self.commit(i);
        let row = &self.lines[i].row;
        let insertion = json!({ "directoryPath": row.directory, "relativeTo": row.path, "position": if above { "above" } else { "below" }, "depth": row.depth, "type": "text", "text": rest, "caret": 0 });
        let started = self.compose(json!({ "event": "start", "page": self.spec.path, "insertion": insertion }));
        self.left(&started["left"]);
        self.continue_at(i, above, &started["draft"], 0);
        self.recompose();
    }

    /// The draft Enter opened beside line `i`, drawn there in this frame and focused with the caret at `caret` (UTF-16 units),
    /// until the build that places it takes its line over. It borrows the glyph of a draft of its type that it continues.
    fn continue_at(&mut self, i: usize, above: bool, draft: &serde_json::Value, caret: usize) {
        let (id, kind, text) = (draft["id"].as_str().unwrap_or_default().to_owned(), draft["type"].as_str().unwrap_or("text").to_owned(), draft["text"].as_str().unwrap_or_default().to_owned());
        let source = &self.lines[i];
        let row = Row { key: id.clone(), kind: Kind::Draft { kind: kind.clone(), state: "editing".into() }, path: String::new(), text: text.clone(), expandable: false, expanded: false, ..source.row.clone() };
        let mut line = Line::new(new_uid(), row);
        line.node = source.node.filter(|_| kind != "text" && matches!(&source.row.kind, Kind::Draft { kind: was, .. } if *was == kind));
        let field = line.field();
        self.lines.insert(if above { i } else { i + 1 }, line);
        self.open = Some(OpenDraft { id, kind, text: text.clone(), replaces: None });
        self.focus_field(&field, crate::creation::byte_at(&text, caret));
    }

    /// Enter in an item's title or name: it saves, and a draft starts where `ori-view`'s `rename-target` and `rename` rules
    /// say, below the row as Insert below places it (a query result's in the query's order), above it, or as an expanded
    /// todo's first child (NEW-04).
    fn continue_title(&mut self, i: usize, above: bool) {
        let line = &self.lines[i];
        let (uid, key, path, spec) = (line.uid, line.row.key.clone(), line.row.path.clone(), self.spec.clone());
        let kind = line.row.item().and_then(|item| item["type"].as_str()).unwrap_or("file").to_owned();
        let name = path.clone();
        self.run("enter", move |worker| {
            let key = crate::placement::current_key(worker, &key, &name);
            crate::creation::ask(worker, &spec, json!({ "kind": "rename-target", "keys": [key] }))
        }, move |tab, answer, _| {
            let Some(i) = tab.index_of_uid(uid) else { return };
            let id = tab.commit(i);
            tab.blur();
            let answer = answer.unwrap_or_default();
            let target = json!({ "path": path, "type": kind, "point": answer["point"], "firstChild": answer["firstChild"] });
            let step = crate::creation::rule(json!({ "event": "rename", "target": target, "savedPath": id, "above": above }));
            if let Some(reason) = step["unavailable"].as_str() { tab.status = Status { text: reason.to_owned(), error: false }; return; }
            let next = &step["next"];
            let mut insertion = next["point"]["placement"].clone();
            let Some(fields) = insertion.as_object_mut() else { return };
            fields.insert("depth".to_owned(), next["point"]["depth"].clone());
            fields.insert("type".to_owned(), next["type"].clone());
            tab.start_draft(insertion);
        });
    }

    /// Backspace at the start of a row: an empty row goes and the caret goes to the end of the row above; otherwise the row
    /// joins the text row above it. In an empty draft, and at the start of a heading draft's title, `ori-view`'s `backspace` rule decides (BLK-05, NEW-05).
    fn backspace_at_start(&mut self, i: usize) {
        let heading = self.node_of(&self.lines[i]).is_some_and(|node| node.children.iter().any(|part| part.component == Some(ori_view::Component::Label) && part.level.is_some()));
        if self.is_open(i) && (self.lines[i].edit.text.is_empty() || heading) {
            let answer = self.compose(json!({ "event": "backspace" }));
            if answer["kind"] == "edit" {
                let draft = &answer["draft"];
                self.set_open(i, draft["type"].as_str().unwrap_or("text").to_owned(), draft["text"].as_str().unwrap_or_default().to_owned(), answer["caret"].as_u64().unwrap_or(0) as usize);
                self.recompose();
                return;
            }
            let restores = answer["restore"] == true;
            let previous = self.editable(i, -1).map(|j| (self.lines[j].field(), self.lines[j].edit.text.len()));
            self.left(&answer);
            if let Some((field, caret)) = previous.filter(|_| !restores) { self.focus_field(&field, caret); }
            return;
        }
        if let Kind::Text { heading: Some(_), as_file: false } = self.lines[i].row.kind {
            // The marker sits before the field, so Backspace at its start takes the marker away: the heading becomes text.
            self.open_edit(i);
            self.lines[i].row.kind = Kind::Text { heading: None, as_file: false };
            self.commit(i);
            return;
        }
        let Some(previous) = self.editable(i, -1) else { return };
        let text = self.lines[i].edit.text.clone();
        let line = &self.lines[i];
        let texty = |line: &Line| matches!(line.row.kind, Kind::Text { .. } | Kind::Draft { .. }) && !matches!(&line.row.kind, Kind::Draft { kind, .. } if kind != "text");
        let both_text = texty(line) && matches!(self.lines[previous].row.kind, Kind::Text { .. });
        if !text.is_empty() && (!both_text || self.lines[previous].row.depth != line.row.depth) { return; }
        let caret = self.lines[previous].edit.text.len();
        if !text.is_empty() {
            let joined = format!("{}{}", self.lines[previous].edit.text, text);
            self.open_edit(previous);
            self.lines[previous].edit.replace_text(joined);
            self.commit(previous);
        }
        let previous_field = self.lines[previous].field();
        if self.is_open(i) {
            self.compose(json!({ "event": "drop" }));
            self.lines.remove(i);
            self.open = None;
            self.recompose();
            self.focus_field(&previous_field, caret);
            return;
        }
        let line = self.lines.remove(i);
        let id = line.id();
        let old_path = line.row.path.clone();
        if !old_path.is_empty() { self.mark_removing(&old_path); }
        self.run("remove", move |worker| {
            let path = worker.resolve(&id);
            worker.client.remove(std::slice::from_ref(&path)).map(|()| path)
        }, move |s, removed, _| {
            match removed {
                Ok(path) => s.unmark_removing(&path),
                Err(error) => s.status = Status::error(error),
            }
            s.unmark_removing(&old_path);
            s.reload();
        });
        self.focus_field(&previous_field, caret);
    }

    /// Removes the row's entry (a command's Delete); the open draft, or one whose create failed, just goes.
    pub(crate) fn remove_line(&mut self, i: usize) {
        if let Kind::Draft { state, .. } = &self.lines[i].row.kind {
            let event = if self.is_open(i) { json!({ "event": "drop" }) } else if state == "failed" { json!({ "event": "discard", "id": self.lines[i].ident }) } else { return };
            self.compose(event);
            if self.is_open(i) { self.open = None; }
            self.lines.remove(i);
            self.recompose();
            return;
        }
        let line = self.lines.remove(i);
        let (id, old_path) = (line.id(), line.row.path.clone());
        if !old_path.is_empty() { self.mark_removing(&old_path); }
        self.run("remove", move |worker| {
            let path = worker.resolve(&id);
            worker.client.remove(std::slice::from_ref(&path)).map(|()| path)
        }, move |s, removed, _| {
            match removed {
                Ok(path) => s.unmark_removing(&path),
                Err(error) => s.status = Status::error(error),
            }
            s.unmark_removing(&old_path);
            s.reload();
        });
    }

    /// Move up, Move down, Move to top or bottom, Indent or Outdent (PLC-03): `ori-view` says where the row goes,
    /// against the rows it last built, and the worker carries it out. The row keeps its focus and caret.
    pub fn place(&mut self, i: usize, kind: &'static str) {
        if self.lines[i].row.is_draft() {
            if self.is_open(i) && matches!(kind, "indent" | "outdent") { self.shift_draft(kind); }
            return;
        }
        let name = self.commit(i);
        let key = self.lines[i].row.key.clone();
        self.lines[i].pending += 1;
        let uid = self.lines[i].uid;
        let (tab, spec) = (self.id, self.spec.clone());
        let selection = if self.is_selected(uid) { self.selection_names() } else { Vec::new() };
        self.run("place", move |worker| {
            let key = placement::current_key(worker, &key, &name);
            let selection = placement::current_keys(worker, &selection);
            let keys = if selection.is_empty() { vec![key] } else { selection.clone() };
            let structure = placement::ask(worker, &spec, &selection, json!({ "op": "structure", "kind": kind, "keys": keys }))?;
            if let Some(request) = crate::page::structure_request(&structure) { crate::page::predict(worker, tab, &spec, request); }
            placement::apply(worker, &structure)
        }, move |s, applied, _| {
            s.settled(uid);
            s.placed(applied);
        });
    }

    /// Indent or Outdent of the open draft: `ori-view` moves it and says which closed container it opens.
    fn shift_draft(&mut self, direction: &str) {
        let shifted = self.compose(json!({ "event": "shift", "direction": direction }));
        if !shifted.is_object() { return; }
        if let (Some(key), Some(path)) = (shifted["expand"]["key"].as_str(), shifted["expand"]["path"].as_str()) { self.spec.expanded.insert(key.to_owned(), path.to_owned()); }
        self.recompose();
    }

    /// A placement's answer: lines follow their entries to their new paths, and the container an Indent or drop opened expands.
    pub(crate) fn placed(&mut self, applied: crate::client::Result<placement::Applied>) {
        match applied {
            Ok(applied) => {
                for (old, new) in &applied.moved {
                    if let Some(line) = self.lines.iter_mut().find(|line| &line.row.path == old && !line.row.is_draft()) { rekey(line, new); }
                }
                if let Some((key, path)) = applied.expand { self.spec.expanded.insert(key, path); }
                match applied.message { Some(message) => self.status = message.into(), None => self.status.clear() }
            }
            Err(error) => self.status = Status::error(error),
        }
        self.reload();
    }

    pub fn toggle(&mut self, uid: u64) {
        let Some(i) = self.index_of_uid(uid) else { return };
        let Some(done) = self.lines[i].row.todo().map(|todo| todo.done()) else { return };
        let id = self.lines[i].id();
        self.lines[i].pending += 1;
        let (tab, spec) = (self.id, self.spec.clone());
        self.run("complete", move |worker| {
            let path = worker.resolve(&id);
            crate::page::predict(worker, tab, &spec, json!({ "kind": "complete", "paths": [path], "completed": !done }));
            worker.client.complete(&path, !done)
        }, move |s, completed, _| {
            s.settled(uid);
            if let Err(error) = completed { s.status = Status::error(error); }
            s.reload();
        });
    }
}

/// Alt-Up and Alt-Down move a row one place; with Cmd, to the top or bottom of its list.
fn place_kind(down: bool, cmd: bool) -> &'static str {
    match (down, cmd) { (false, false) => "up", (true, false) => "down", (false, true) => "top", (true, true) => "bottom" }
}

/// What the focused field needs from layout to move the caret to a neighbouring row: the caret's x, and the fields above and below.
#[derive(Clone, Default)]
pub struct Nav {
    pub caret_x: Option<f32>,
    pub prev: Option<(String, [f32; 4])>,
    pub next: Option<(String, [f32; 4])>,
}

pub fn field_keys(s: &mut Tab, field: &str, ev: &KeyEvent, tx: &mut Tx, nav: &Nav) -> bool {
    let Some(i) = s.index_of(field) else { return false };
    let edit = &s.lines[i].edit;
    if edit.is_composing() { return false; }
    let (start, end) = edit.range();
    let len = edit.text.len();
    let m = ev.mods;
    let plain = !m.cmd && !m.alt && !m.ctrl && !m.shift;
    match ev.key {
        Key::Enter if plain => { s.enter(i); true }
        Key::Backspace if plain && start == 0 && end == 0 => { s.backspace_at_start(i); true }
        Key::Tab if !m.cmd && !m.alt && !m.ctrl => { s.place(i, if m.shift { "outdent" } else { "indent" }); true }
        Key::Up | Key::Down if m.alt && !m.shift => { s.place(i, place_kind(ev.key == Key::Down, m.cmd)); true }
        Key::Down if m.cmd && !m.shift => match s.lines[i].row.target().filter(|_| s.lines[i].row.is_container()) {
            Some(target) => { s.commit(i); s.open(&target); true }
            None => false,
        },
        Key::Enter if m.cmd && !m.shift => match s.lines[i].row.target().filter(|_| s.lines[i].row.is_container()) {
            Some(target) => { s.commit(i); s.open_with(&target, Open::Side); true }
            None => false,
        },
        Key::Up | Key::Down if plain => vertical(s, i, ev, tx, nav),
        Key::Left if plain && start == 0 && end == 0 => match s.editable(i, -1) {
            Some(j) => { let (field, caret) = (s.lines[j].field(), s.lines[j].edit.text.len()); s.focus_field(&field, caret); true }
            None => false,
        },
        Key::Right if plain && start == len && end == len => match s.editable(i, 1) {
            Some(j) => { let field = s.lines[j].field(); s.focus_field(&field, 0); true }
            None => false,
        },
        Key::Escape => {
            // Escape commits the field (EDT-04), and an empty draft stays as a blank text (EDT-06); the row it leaves is selected, or the cursor goes to the row above when it is gone.
            let uid = s.lines[i].uid;
            s.commit_field(field);
            let answer = s.select_editing(Event::Escape, Some(uid));
            if s.index_of_uid(uid).is_none() { s.cursor = s.lines.len().checked_sub(1).map(|last| i.saturating_sub(1).min(last)); }
            // The field is left now, not when the window next sees the blur, so nothing opens a new edit of it in between.
            if answer.blur { tx.blur(); if let Some(line) = s.line_mut(uid) { line.edit.focused = false; } }
            true
        }
        Key::Up | Key::Down if m.shift && !m.cmd && !m.alt && !m.ctrl && if ev.key == Key::Up { start == 0 } else { end == len } => { let uid = s.lines[i].uid; if s.select_editing(Event::Escape, Some(uid)).blur { tx.blur(); } true }
        Key::Command('a') if m.cmd && !m.shift && !m.alt && start == 0 && end == len => { let uid = s.lines[i].uid; if s.select_editing(Event::Escape, Some(uid)).blur { tx.blur(); } true }
        _ => false,
    }
}

/// Up and Down move inside a wrapped row until its first or last visual line, then to the row above or below at the same x
/// (row-keys.ts: `caretPoint`, `caretFromPoint`). Both reads run after this handler, in order, before the view commits.
fn vertical(s: &mut Tab, i: usize, ev: &KeyEvent, tx: &mut Tx, nav: &Nav) -> bool {
    if s.pass_vertical {
        s.pass_vertical = false;
        return false;
    }
    let down = ev.key == Key::Down;
    let target = if down { nav.next.clone() } else { nav.prev.clone() };
    let resend = ev.clone();
    let leaving = s.lines[i].field();
    let to = target.as_ref().map(|(field, _)| field.clone());
    s.crossing = None;
    let id = s.id;
    tx.text_line(leaving.clone(), s.lines[i].edit.focus, move |s: &mut State, line, tx| {
        let Some(line) = line else { return };
        let Some(s) = s.tabs.get_mut(&id) else { return };
        if if down { line.next.is_some() } else { line.prev.is_some() } {
            s.pass_vertical = true;
            tx.send_key(resend);
        } else if to.is_some() {
            s.crossing = to;
        } else if let Some(i) = s.index_of(&leaving) {
            let edge = if down { s.lines[i].edit.text.len() } else { 0 };
            s.lines[i].edit.set_caret(edge);
        }
    });
    if let Some((field, rect)) = target {
        let x = nav.caret_x.unwrap_or(rect[0]).clamp(rect[0], rect[0] + rect[2]);
        let y = if down { rect[1] + 2.0 } else { rect[1] + rect[3] - 2.0 };
        tx.text_offset_at(field.clone(), x, y, move |s: &mut State, offset, _| {
            s.act(id, |s| {
                if s.crossing.as_deref() != Some(field.as_str()) { return; }
                s.crossing = None;
                s.focus_field(&field, offset.unwrap_or(0));
            });
        });
    }
    true
}

const HALF_PAGE: i32 = 10;

/// Where a focus-moving command (`selection.next`, `selection.first`, ...) puts the row cursor.
enum Move { Step(i32), First, Last }

fn move_target(id: &str) -> Option<Move> {
    Some(match id {
        "selection.next" => Move::Step(1),
        "selection.previous" => Move::Step(-1),
        "selection.first" => Move::First,
        "selection.last" => Move::Last,
        "selection.half-page-down" => Move::Step(HALF_PAGE),
        "selection.half-page-up" => Move::Step(-HALF_PAGE),
        _ => return None,
    })
}

/// Keys the window passes to the active tab: navigation anywhere, and the row cursor while no field has focus: Up, Down, Enter
/// to edit or open, Cmd-Enter to open to the side and Cmd-Down to open are the window's; every other key is the shared key
/// table's (`keys.rs`), run on the cursor's row or the selection. `elsewhere` is whether a window field (search, the
/// switcher) has focus.
pub fn tab_keys(s: &mut Tab, ev: &KeyEvent, tx: &mut Tx, elsewhere: bool) -> bool {
    let m = ev.mods;
    match ev.key {
        Key::Command('[') if m.cmd && !m.shift => { s.go_back(); return true }
        Key::Command(']') if m.cmd && !m.shift => { s.go_forward(); return true }
        Key::Up if m.cmd && !m.alt => { s.go_up(); return true }
        Key::Command('z') if m.cmd && !s.has_focus() && !elsewhere => { if m.shift { s.redo() } else { s.undo() }; return true }
        _ => {}
    }
    if s.has_focus() || elsewhere { return false; }
    // A page with no rows has no cursor, and New item still starts its first draft.
    if s.lines.is_empty() { return matches!(crate::keys::pressed(ev, None, tx), crate::keys::Pressed::Command("item.create")) && { s.new_item(); true }; }
    let cursor = s.cursor.unwrap_or(0).min(s.lines.len() - 1);
    fn reveal(s: &mut Tab, tx: &mut Tx, to: usize) {
        let id = s.sid(to);
        scroll_to(tx, s.select(Event::Move { id }));
    }
    fn step(s: &mut Tab, tx: &mut Tx, cursor: usize, by: i32) {
        s.cursor = Some(cursor);
        scroll_to(tx, s.select(Event::Step { step: by }));
    }
    fn scroll_to(tx: &mut Tx, answer: Answer) {
        if let Some(uid) = answer.focus { tx.scroll_into_view(format!("row:{uid}")); }
    }
    match ev.key {
        Key::Down if m.cmd && !m.shift && !m.alt => s.activate(cursor),
        Key::Enter if m.cmd && !m.shift && !m.alt => s.activate_with(cursor, Open::Side),
        Key::Down if !m.alt && !m.shift => step(s, tx, cursor, 1),
        Key::Up if !m.alt && !m.shift => step(s, tx, cursor, -1),
        Key::Down | Key::Up if m.shift && !m.alt && !m.cmd => {
            let answer = s.extend_selection(if ev.key == Key::Down { 1 } else { -1 });
            scroll_to(tx, answer);
        }
        Key::Escape if !s.selected.is_empty() => drop(s.select(Event::Escape)),
        Key::Enter if !m.cmd && !m.alt && s.lines[cursor].row.editable() => { let (field, caret) = (s.lines[cursor].field(), s.lines[cursor].edit.text.len()); s.focus_field(&field, caret) }
        Key::Enter if !m.cmd && !m.alt => s.activate(cursor),
        _ => {
            if s.cursor.is_none() { s.cursor = Some(cursor); }
            let pending = s.pending_key.take();
            match crate::keys::pressed(ev, pending.as_deref(), tx) {
                crate::keys::Pressed::Command(id) => match move_target(id) {
                    Some(Move::Step(by)) => step(s, tx, cursor, by),
                    Some(Move::First) => reveal(s, tx, 0),
                    Some(Move::Last) => reveal(s, tx, s.lines.len() - 1),
                    None => s.run_key(id),
                },
                crate::keys::Pressed::Pending(first) => s.pending_key = Some(first),
                crate::keys::Pressed::None => return false,
            }
        }
    }
    true
}
