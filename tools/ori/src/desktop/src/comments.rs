//! Add comment (COM-06), web's `AddCommentSheet.tsx`: one focused field whose text is the comment. A comment goes on a
//! folder or todo; on a file it goes on the file's folder, about the file (web's `commentTargetFor`, client logic that
//! `ori-view` does not own yet). Save posts `/comments/add`.

use crate::app::State;
use crate::look::{self, Look};
use crate::panes::TabId;
use rune::{El, TextEdit, col, el, row, text, text_input};
use serde_json::json;

/// Where a comment on the entry at `path` goes: the entry itself when it is a directory, else its folder, about it.
pub fn target(path: &str, directory: bool) -> Option<(String, Option<String>)> {
    if directory { return Some((path.to_owned(), None)); }
    if path.is_empty() { return None; }
    let (parent, name) = path.rsplit_once('/').unwrap_or(("", path));
    Some((parent.to_owned(), Some(name.to_owned())))
}

/// A comment's time on its row, as web's `commentTimeLabel`: the time today, the month and day this year, otherwise with the year.
pub fn time_label(created: &str) -> String {
    use chrono::Datelike;
    let Ok(at) = chrono::DateTime::parse_from_rfc3339(created) else { return created.to_owned() };
    let (at, now) = (at.with_timezone(&chrono::Local), chrono::Local::now());
    if at.date_naive() == now.date_naive() { at.format("%-I:%M %p").to_string() } else if at.year() == now.year() { at.format("%b %-d").to_string() } else { at.format("%b %-d, %Y").to_string() }
}

pub struct CommentForm {
    pub tab: TabId,
    path: String,
    /// What the comment is on: the entry it is about, else its directory.
    pub on: String,
    pub edit: TextEdit,
    about: Option<String>,
    error: Option<String>,
    saving: bool,
}

impl State {
    pub fn comment_form(&mut self) -> Option<&mut CommentForm> {
        match &mut self.sheet { Some(crate::sheets::Sheet::Comment(form)) => Some(form), _ => None }
    }

    pub fn open_comment(&mut self, id: TabId, path: String, about: Option<String>) {
        let Some(tab) = self.tabs.get_mut(&id) else { return };
        tab.blur();
        let on = match &about {
            Some(about) => tab.conn.title_of(&if path.is_empty() { about.clone() } else { format!("{path}/{about}") }),
            None if path.is_empty() => "the workspace root".to_owned(),
            None => tab.conn.title_of(&path),
        };
        let mut edit = TextEdit::new("");
        edit.focused = true;
        self.palette = None;
        self.sheet = Some(crate::sheets::Sheet::Comment(Box::new(CommentForm { tab: id, path, on, edit, about, error: None, saving: false })));
    }

    pub fn save_comment(&mut self) {
        let Some(form) = self.comment_form() else { return };
        let body = form.edit.text.trim().to_owned();
        if form.saving || body.is_empty() { return; }
        form.saving = true;
        let mut request = json!({ "path": form.path, "body": body });
        if let Some(about) = &form.about { request["about"] = json!(about); }
        let id = form.tab;
        self.act(id, |tab| tab.run("write", move |worker| worker.client.call("/comments/add", request), |tab, added, _| {
            tab.effects.push(match added { Ok(_) => crate::commands::Effect::CloseSheet, Err(error) => crate::commands::Effect::SheetError(error) });
            tab.reload();
        }));
    }
}

/// The comment field, any error, and Cancel and Add. Enter adds; Shift-Enter breaks the line.
pub fn body(form: &CommentForm, t: &Look) -> El {
    let input = text_input(&form.edit, look::BODY).key("comment-input").color(t.text).w_full().min_h(60.0).px(8.0).py(4.0).radius(6.0)
        .border(1.0, t.accent)
        .on_edit(|s: &mut State| s.sheet_edit(0))
        .on_input_key(|s: &mut State, ev, tx| match ev.key {
            rune::Key::Escape => { s.sheet = None; tx.blur(); true }
            rune::Key::Enter if ev.mods.shift => { if let Some(form) = s.comment_form() { form.edit.insert("\n") } true }
            rune::Key::Enter => { s.save_comment(); if s.sheet.is_none() { tx.blur(); } true }
            _ => false,
        });
    let empty = form.edit.text.trim().is_empty();
    let mut body = col().w_full().gap(10.0).child(input);
    if let Some(error) = &form.error { body = body.child(text(error.clone()).font(look::SMALL).color(t.danger).wrap().w_full()); }
    let action = |words: &str| text(words.to_owned()).font(look::STRONG).px(12.0).py(4.0).radius(6.0);
    body.child(row().w_full().gap(6.0).justify_end()
        .child(action("Cancel").key("comment-cancel").color(t.text).border(1.0, t.card_border).hover_fill(t.hover).on_press(|s: &mut State| s.sheet = None))
        .child(action(if form.saving { "Adding…" } else { "Add" }).key("comment-save").color(rune::Color::WHITE).fill(if empty { t.accent.alpha(0.5) } else { t.accent }).on_press(|s: &mut State| s.save_comment())))
        .child(el().h(2.0))
}

impl CommentForm {
    pub fn failed(&mut self, error: String) { self.saving = false; self.error = Some(error); }
}
