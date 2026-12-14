//! Editing the page's rows from the keyboard, as Ori's web outliner does (`src/web/components/entries/row-keys.ts`,
//! `TextItemRowView.tsx`). Every write is queued on the worker and the line shows the result at once; a structural change
//! (create, remove, move, complete) rebuilds the page once its answer lands.

use crate::tab::{Draft, Line, Open, Status, Tab, new_uid};
use crate::client::{Placement, Position};
use crate::page::{Kind, Row, row_key_for};
use crate::placement;
use crate::app::State;
use serde_json::json;
use rune::{Key, KeyEvent, TextEdit, Tx};
use ori_view::selection::{Answer, Event};

fn parent_of(path: &str) -> String { path.rsplit_once('/').map_or(String::new(), |(parent, _)| parent.to_owned()) }

/// The row's key once its entry is at `path`: an entry row's key names its directory, a result's names its query.
fn rekey(row: &mut Row, path: &str) {
    if row.key.starts_with("directory:") {
        row.directory = parent_of(path);
        row.key = row_key_for(path);
    } else {
        row.key = row.key.replace(&row.path, path);
    }
    row.path = path.to_owned();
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
        if let Some(i) = self.index_of(field) { let id = self.sid(i); self.select(Event::Edit { id }); }
    }

    pub(crate) fn editable(&self, from: usize, step: isize) -> Option<usize> {
        let mut i = from as isize + step;
        while i >= 0 && (i as usize) < self.lines.len() {
            if self.lines[i as usize].row.editable() { return Some(i as usize); }
            i += step;
        }
        None
    }

    /// Queues a write of the line's text if it changed: a draft is created, a todo renamed, a text item written. Returns how
    /// later calls name its entry.
    pub fn commit(&mut self, i: usize) -> String {
        if self.lines[i].draft.as_ref().is_some_and(|draft| !draft.creating) {
            // A draft with no text waits; only leaving it decides whether it becomes a blank text (`exit_field`).
            if self.lines[i].edit.text.trim().is_empty() { return self.lines[i].id(); }
            return self.create_draft(i);
        }
        let line = &mut self.lines[i];
        let text = line.edit.text.clone();
        let id = line.id();
        let uid = line.uid;
        if text == line.saved { return id; }
        let renames = line.row.renames();
        if renames && text.trim().is_empty() {
            self.status = Status::error("A name or title is required");
            return id;
        }
        line.saved = text.clone();
        line.pending += 1;
        let name = id.clone();
        if renames {
            self.run("rename", move |worker| {
                let path = worker.resolve(&name);
                let renamed = worker.client.rename_title(&path, &text);
                if let Ok(renamed) = &renamed { worker.alias(&path, renamed); }
                renamed
            }, move |s, renamed, _| {
                s.settled(uid);
                match renamed {
                    Ok(path) => if let Some(line) = s.line_mut(uid) && line.draft.is_none() { rekey(&mut line.row, &path) },
                    Err(error) => s.status = Status::error(error),
                }
                s.reload();
            });
        } else {
            let text = match line.row.kind { Kind::Text { heading: Some(level), .. } => crate::page::heading_marker(level) + &text, _ => text };
            self.run("write", move |worker| {
                let path = worker.resolve(&name);
                worker.client.write_text(&path, &text)
            }, move |s, written, _| {
                s.settled(uid);
                if let Err(error) = written { s.status = Status::error(error); }
            });
        }
        id
    }

    /// Queues the draft's create call with its text, empty or not, and returns how later calls name its entry.
    fn create_draft(&mut self, i: usize) -> String {
        let line = &mut self.lines[i];
        let text = line.edit.text.clone();
        let id = line.id();
        let uid = line.uid;
        let Some(draft) = line.draft.as_mut() else { return id };
        draft.creating = true;
        let (at, kind, replaces) = (draft.at.clone(), draft.kind.clone(), draft.replaces.clone());
        line.saved = text.clone();
        line.pending += 1;
        let name = id.clone();
        let spec = self.spec.clone();
        let replaced = replaces.clone();
        self.run("create", move |worker| {
            let at = worker.resolve_placement(&at);
            let path = match &replaces {
                Some(blank) => crate::creation::replace_blank(worker, &spec, blank, &kind, crate::creation::named(&kind, &text), &at),
                None => crate::creation::create(worker, &spec, &kind, &text, &at),
            };
            if let Ok(path) = &path { worker.alias(&name, path); }
            path
        }, move |s, path, _| {
            s.settled(uid);
            if let (Ok(_), Some(blank)) = (&path, &replaced) { s.unmark_removing(blank); }
            match path {
                Ok(path) => match s.line_mut(uid) {
                    // It keeps its `draft:` key until a build lists the entry and takes the line over (`apply_built`).
                    Some(line) => { line.created = line.draft.take(); line.row.path = path; }
                    None => s.mark_removing(&path),
                },
                Err(error) => {
                    if let Some(Line { draft: Some(draft), .. }) = s.line_mut(uid) { draft.creating = false; }
                    s.status = Status::error(error);
                }
            }
            s.reload();
        });
        id
    }

    /// Leaving a field by any route commits it (EDT-04); a draft ends as `ori-view`'s `exit` rule says (EDT-06).
    pub(crate) fn commit_field(&mut self, field: &str) {
        let Some(i) = self.index_of(field) else { return };
        let Some(draft) = self.lines[i].draft.as_ref().filter(|draft| !draft.creating) else { self.commit(i); return };
        let step = crate::creation::exit(draft, &self.lines[i].edit.text, self.spec.layout != "document");
        match step["kind"].as_str() {
            Some("close") => self.forget_draft(i),
            Some("submit") => {
                let (kind, text) = (step["submit"]["type"].as_str().unwrap_or_default().to_owned(), step["submit"]["text"].as_str().unwrap_or_default().to_owned());
                let line = &mut self.lines[i];
                if let Some(draft) = line.draft.as_mut() && !kind.is_empty() { draft.kind = kind; }
                if line.edit.text != text { line.edit.replace_text(text); }
                self.create_draft(i);
            }
            _ => if let Some(message) = step["message"].as_str() { self.status = Status::error(message) },
        }
    }

    /// Enter: the text after the caret goes to a new row below; at the start of a nonempty row the new row goes above (NEW-04).
    /// In a draft, `ori-view`'s `enter` rule decides (BLK-03, EDT-06), and in an item's title `continue_title`.
    fn enter(&mut self, i: usize) {
        let (start, end) = self.lines[i].edit.range();
        let text = self.lines[i].edit.text.clone();
        let above = start == 0 && end == 0 && !text.is_empty();
        if self.lines[i].draft.is_none() && self.lines[i].row.renames() {
            self.continue_title(i, above);
            return;
        }
        if self.lines[i].row.directory.is_empty() { return; }
        if let Some(draft) = self.lines[i].draft.as_ref().filter(|draft| !draft.creating) {
            let step = crate::creation::enter(draft, &text, start, self.spec.layout != "document");
            let field = self.lines[i].field();
            if step["kind"] != "submit" {
                if let Some(message) = step["message"].as_str() { self.status = Status::error(message); }
                let (kind, text) = (step["draft"]["type"].as_str().unwrap_or_default(), step["draft"]["text"].as_str().unwrap_or_default());
                self.retype_draft(&field, kind, text);
                self.lines[i].edit.set_caret(crate::creation::byte_at(text, step["caret"].as_u64().unwrap_or(0) as usize));
                return;
            }
            let (kind, keep) = (step["submit"]["type"].as_str().unwrap_or_default(), step["submit"]["text"].as_str().unwrap_or_default());
            if let Some(draft) = self.lines[i].draft.as_mut() { draft.kind = kind.to_owned(); }
            if keep != text { self.lines[i].edit.replace_text(keep.to_owned()); }
            let next = &step["next"];
            let (above, next_kind, next_text) = (next["anchor"]["position"] == "above", next["type"].as_str().unwrap_or("text").to_owned(), next["text"].as_str().unwrap_or_default().to_owned());
            let caret = crate::creation::byte_at(&next_text, step["caret"].as_u64().unwrap_or(0) as usize);
            let id = self.create_draft(i);
            self.open_draft(i, id, above, next_kind, next_text, caret);
            return;
        }
        let (keep, next) = if above { (text.clone(), String::new()) } else { (text[..start].to_owned(), text[end..].to_owned()) };
        if keep != text { self.lines[i].edit.replace_text(keep); }
        let id = self.commit(i);
        self.open_draft(i, id, above, "text".to_owned(), next, 0);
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
            let answer = answer.unwrap_or_default();
            let target = json!({ "path": path, "type": kind, "point": answer["point"], "firstChild": answer["firstChild"] });
            let step = crate::creation::rule(json!({ "event": "rename", "target": target, "savedPath": id, "above": above }));
            if let Some(reason) = step["unavailable"].as_str() { tab.status = Status { text: reason.to_owned(), error: false }; return; }
            let next = &step["next"];
            let mut insertion = next["point"]["placement"].clone();
            let Some(fields) = insertion.as_object_mut() else { return };
            fields.insert("depth".to_owned(), next["point"]["depth"].clone());
            fields.insert("type".to_owned(), next["type"].clone());
            fields.insert("untouched".to_owned(), json!(true));
            let first_child = !answer["firstChild"].is_null() && !above;
            let beside = if first_child { tab.lines.get(i + 1).map(|line| line.uid) } else { Some(uid) };
            tab.start_draft(&insertion, beside);
        });
    }

    /// A draft of `kind` holding `text`, beside line `i` whose entry later calls name `id`, with the caret at `caret`.
    fn open_draft(&mut self, i: usize, id: String, above: bool, kind: String, text: String, caret: usize) {
        let row = self.lines[i].row.clone();
        let uid = new_uid();
        let draft_row = Row { key: format!("draft:{uid}"), kind: Kind::Text { heading: None, as_file: false }, path: String::new(), text, expandable: false, expanded: false, ..row.clone() };
        let mut draft = Line::new(uid, draft_row);
        draft.saved = String::new();
        let at = Placement { parent: row.directory.clone(), relative_to: Some(id), position: if above { Position::Above } else { Position::Below } };
        draft.draft = Some(Draft { at, anchor: self.lines[i].uid, above, creating: false, kind, replaces: None, untouched: true });
        let field = draft.field();
        self.lines.insert(if above { i } else { i + 1 }, draft);
        self.focus_field(&field, caret);
    }

    /// Backspace at the start of a row: an empty row goes and the caret goes to the end of the row above; otherwise the row
    /// joins the text row above it.
    fn backspace_at_start(&mut self, i: usize) {
        if self.untype_draft(i) { return; }
        if let Kind::Text { heading: Some(level), as_file: false } = self.lines[i].row.kind {
            // The marker sits before the field, so Backspace at its start takes the marker away: the heading becomes text.
            self.lines[i].row.kind = Kind::Text { heading: None, as_file: false };
            self.lines[i].saved = crate::page::heading_marker(level) + &self.lines[i].saved;
            self.commit(i);
            return;
        }
        let Some(previous) = self.editable(i, -1) else { return };
        let text = self.lines[i].edit.text.clone();
        let line = &self.lines[i];
        let both_text = matches!(line.row.kind, Kind::Text { .. }) && matches!(self.lines[previous].row.kind, Kind::Text { .. });
        if !text.is_empty() && (!both_text || self.lines[previous].row.depth != line.row.depth) { return; }
        let caret = self.lines[previous].edit.text.len();
        if !text.is_empty() {
            let joined = format!("{}{}", self.lines[previous].edit.text, text);
            self.lines[previous].edit.replace_text(joined);
            self.commit(previous);
        }
        let previous_field = self.lines[previous].field();
        if self.lines[i].draft.as_ref().is_some_and(|draft| !draft.creating) {
            self.forget_draft(i);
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

    /// Removes the row's entry (a command's Delete); a draft that was never made just goes.
    pub(crate) fn remove_line(&mut self, i: usize) {
        if self.lines[i].draft.as_ref().is_some_and(|draft| !draft.creating) { self.forget_draft(i); return; }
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

    /// Move up, Move down, Move to top or bottom, Indent or Outdent (PLC-03, PLC-05): `ori-view` says where the row goes,
    /// against the rows it last built, and the worker carries it out. The row keeps its focus and caret.
    pub fn place(&mut self, i: usize, kind: &'static str) {
        if self.lines[i].draft.as_ref().is_some_and(|draft| !draft.creating) && self.lines[i].edit.text.trim().is_empty() { return; }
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

    /// A placement's answer: lines follow their entries to their new paths, and the container an Indent or drop opened expands.
    pub(crate) fn placed(&mut self, applied: crate::client::Result<placement::Applied>) {
        match applied {
            Ok(applied) => {
                for (old, new) in &applied.moved {
                    if let Some(line) = self.lines.iter_mut().find(|line| &line.row.path == old && line.draft.is_none()) { rekey(&mut line.row, new); }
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
            // Escape commits the field (EDT-04), and an empty draft stays as a blank text (EDT-06); the row it leaves is selected, or the cursor goes to the row above when it is gone (INT-04).
            let uid = s.lines[i].uid;
            s.commit_field(field);
            let answer = s.select_editing(Event::Escape, Some(uid));
            if s.index_of_uid(uid).is_none() { s.cursor = s.lines.len().checked_sub(1).map(|last| i.saturating_sub(1).min(last)); }
            if answer.blur { tx.blur(); }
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

const HALF_PAGE: usize = 10;

/// Where a focus-moving command (`selection.next`, `selection.first`, ...) puts the row cursor, given where it is and how many rows there are.
fn move_target(id: &str, cursor: usize, rows: usize) -> Option<usize> {
    let last = rows - 1;
    Some(match id {
        "selection.next" => (cursor + 1).min(last),
        "selection.previous" => cursor.saturating_sub(1),
        "selection.first" => 0,
        "selection.last" => last,
        "selection.half-page-down" => (cursor + HALF_PAGE).min(last),
        "selection.half-page-up" => cursor.saturating_sub(HALF_PAGE),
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
    fn scroll_to(tx: &mut Tx, answer: Answer) {
        if let Some(uid) = answer.focus { tx.scroll_into_view(format!("row:{uid}")); }
    }
    match ev.key {
        Key::Down if m.cmd && !m.shift && !m.alt => s.activate(cursor),
        Key::Enter if m.cmd && !m.shift && !m.alt => s.activate_with(cursor, Open::Side),
        Key::Down if !m.alt && !m.shift => { reveal(s, tx, (cursor + 1).min(s.lines.len() - 1)) }
        Key::Up if !m.alt && !m.shift => { reveal(s, tx, cursor.saturating_sub(1)) }
        Key::Down | Key::Up if m.shift && !m.alt && !m.cmd => {
            let answer = s.extend_selection(if ev.key == Key::Down { 1 } else { -1 });
            scroll_to(tx, answer);
        }
        Key::Escape if !s.selected.is_empty() => drop(s.select(Event::Escape)),
        Key::Enter if !m.cmd && !m.alt && s.lines[cursor].row.editable() => { let (field, caret) = (s.lines[cursor].field(), s.lines[cursor].edit.text.len()); s.focus_field(&field, caret) }
        Key::Enter if !m.cmd && !m.alt => s.activate_physical(cursor),
        _ => {
            if s.cursor.is_none() { s.cursor = Some(cursor); }
            let pending = s.pending_key.take();
            match crate::keys::pressed(ev, pending.as_deref(), tx) {
                crate::keys::Pressed::Command(id) => match move_target(id, cursor, s.lines.len()) {
                    Some(to) => reveal(s, tx, to),
                    None => s.run_key(id),
                },
                crate::keys::Pressed::Pending(first) => s.pending_key = Some(first),
                crate::keys::Pressed::None => return false,
            }
        }
    }
    true
}
