//! Add comment (COM-06), web's `AddCommentSheet.tsx`: Summary, Body, Tag (None or Decision) and About, a choice of the
//! directory's children. A comment goes on a folder or todo; on a file it goes on the file's folder, about the file
//! (web's `commentTargetFor`, client logic that `ori-view` does not own yet). Save posts `/comments/add`.

use crate::app::State;
use crate::look::{self, Look};
use crate::panes::TabId;
use rune::{El, PopupItem, PopupMenu, TextEdit, Tx, col, el, row, text, text_input};
use serde_json::{Value, json};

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
    /// What the form says the comment is on.
    on: String,
    /// Summary, then Body.
    pub edits: Vec<TextEdit>,
    decision: bool,
    about: Option<String>,
    /// The directory's children About offers, by name with their labels, once its listing is read.
    pub choices: Vec<(String, String)>,
    error: Option<String>,
    saving: bool,
}

impl CommentForm {
    pub fn new(tab: TabId, path: String, about: Option<String>, on: String) -> CommentForm {
        let mut edits = vec![TextEdit::new(""), TextEdit::new("")];
        edits[0].focused = true;
        CommentForm { tab, path, on, edits, decision: false, about, choices: Vec::new(), error: None, saving: false }
    }
}

/// About's choices from the directory's listing: its shown children that are not text items, and the preset one.
fn choices(listing: &Value, preset: Option<&str>) -> Vec<(String, String)> {
    let hidden: Vec<&str> = listing["hiddenPaths"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    listing["entries"].as_array().into_iter().flatten()
        .filter(|entry| Some(entry["name"].as_str().unwrap_or_default()) == preset || entry["rawText"].is_null() && !hidden.contains(&entry["path"].as_str().unwrap_or_default()))
        .map(|entry| {
            let name = entry["name"].as_str().unwrap_or_default().to_owned();
            let label = if entry["type"] == "todo" { entry["title"].as_str().filter(|title| !title.is_empty()).map_or(name.clone(), str::to_owned) } else { name.clone() };
            (name, label)
        }).collect()
}

impl State {
    pub fn comment_form(&mut self) -> Option<&mut CommentForm> {
        match &mut self.sheet { Some(crate::sheets::Sheet::Comment(form)) => Some(form), _ => None }
    }

    pub fn open_comment(&mut self, id: TabId, path: String, about: Option<String>) {
        let Some(tab) = self.tabs.get_mut(&id) else { return };
        tab.blur();
        let on = if path.is_empty() { "the workspace root".to_owned() } else { tab.conn.title_of(&path) };
        let (listed, preset) = (path.clone(), about.clone());
        tab.run("comments", move |worker| worker.client.list(&listed), move |tab, listing, _| {
            if let Ok(listing) = listing { tab.effects.push(crate::commands::Effect::CommentChoices(choices(&listing, preset.as_deref()))); }
        });
        self.palette = None;
        self.sheet = Some(crate::sheets::Sheet::Comment(Box::new(CommentForm::new(id, path, about, on))));
    }

    pub fn save_comment(&mut self) {
        let Some(form) = self.comment_form() else { return };
        if form.saving { return; }
        let (summary, body) = (form.edits[0].text.trim().to_owned(), form.edits[1].text.trim().to_owned());
        if summary.is_empty() && body.is_empty() { form.error = Some("Enter a summary or a body.".into()); return; }
        if summary.contains('\n') { form.error = Some("The summary must be one line.".into()); return; }
        form.saving = true;
        let mut request = json!({ "path": form.path, "body": body });
        if !summary.is_empty() { request["summary"] = json!(summary); }
        if form.decision { request["tag"] = json!("decision"); }
        if let Some(about) = &form.about { request["about"] = json!(about); }
        let id = form.tab;
        self.act(id, |tab| tab.run("write", move |worker| worker.client.call("/comments/add", request), |tab, added, _| {
            tab.effects.push(match added { Ok(_) => crate::commands::Effect::CloseSheet, Err(error) => crate::commands::Effect::SheetError(error) });
            tab.reload();
        }));
    }

    fn about_menu(&mut self, tx: &mut Tx) {
        let Some(form) = self.comment_form() else { return };
        let mut menu = PopupMenu::new().item(PopupItem::new("", "Nothing in particular").checked(form.about.is_none()));
        for (name, label) in &form.choices { menu = menu.item(PopupItem::new(name.clone(), label.clone()).checked(form.about.as_deref() == Some(name.as_str()))); }
        if let Some(about) = form.about.clone().filter(|about| !form.choices.iter().any(|(name, _)| name == about)) { menu = menu.item(PopupItem::new(about.clone(), about).checked(true)); }
        tx.popup_menu(menu, "comment-about", |s: &mut State, picked, _| if let (Some(picked), Some(form)) = (picked, s.comment_form()) {
            form.about = (!picked.is_empty()).then(|| picked.to_owned());
            form.error = None;
        });
    }
}

/// The comment's place, the fields, any error, and Cancel and Save (Enter in Summary or Cmd-Enter saves).
pub fn body(form: &CommentForm, t: &Look) -> El {
    let label = |words: &str| text(words.to_owned()).font(look::SMALL).color(t.text_secondary);
    let keys = |s: &mut State, ev: &rune::KeyEvent, tx: &mut Tx, enter: bool| match ev.key {
        rune::Key::Escape => { s.sheet = None; tx.blur(); true }
        rune::Key::Enter if enter || ev.mods.cmd => { s.save_comment(); if s.sheet.is_none() { tx.blur(); } true }
        _ => false,
    };
    let field = |i: usize, single: bool| {
        let input = text_input(&form.edits[i], look::BODY).key(format!("comment-input:{i}")).color(t.text).w_full().px(8.0).py(4.0).radius(6.0)
            .border(1.0, if form.edits[i].focused { t.accent } else { t.card_border })
            .on_edit(move |s: &mut State| s.sheet_edit(i))
            .on_input_key(move |s: &mut State, ev, tx: &mut Tx| keys(s, ev, tx, single));
        if single { input.single_line() } else { input.min_h(96.0) }
    };
    let segment = |words: &str, on: bool, decision: bool| text(words.to_owned()).font(look::STRONG).color(if on { t.accent } else { t.text_secondary }).px(8.0).py(2.0).radius(5.0)
        .fill(if on { t.accent.alpha(0.12) } else { rune::Color::TRANSPARENT }).key(format!("comment-tag:{words}"))
        .on_press(move |s: &mut State| if let Some(form) = s.comment_form() { form.decision = decision });
    let about = form.about.as_ref().map_or("Nothing in particular".to_owned(), |about| form.choices.iter().find(|(name, _)| name == about).map_or(about.clone(), |(_, label)| label.clone()));
    let mut body = col().w_full().gap(10.0)
        .child(text(format!("On {}", form.on)).font(look::BODY).color(t.text).wrap().w_full())
        .child(col().w_full().gap(4.0).child(label("Summary")).child(field(0, true)))
        .child(col().w_full().gap(4.0).child(label("Body")).child(field(1, false)))
        .child(col().w_full().gap(4.0).child(label("Tag")).child(row().gap(4.0).child(segment("None", !form.decision, false)).child(segment("Decision", form.decision, true))))
        .child(col().w_full().gap(4.0).child(label("About")).child(text(about).key("comment-about").font(look::BODY).color(t.text).w_full().px(8.0).py(4.0).radius(6.0).border(1.0, t.card_border).hover_fill(t.hover)
            .on_press_tx(|s: &mut State, tx: &mut Tx| s.about_menu(tx))));
    if let Some(error) = &form.error { body = body.child(text(error.clone()).font(look::SMALL).color(t.danger).wrap().w_full()); }
    let action = |words: &str| text(words.to_owned()).font(look::STRONG).px(12.0).py(4.0).radius(6.0);
    body.child(row().w_full().gap(6.0).justify_end()
        .child(action("Cancel").key("comment-cancel").color(t.text).border(1.0, t.card_border).hover_fill(t.hover).on_press(|s: &mut State| s.sheet = None))
        .child(action(if form.saving { "Saving…" } else { "Save" }).key("comment-save").color(rune::Color::WHITE).fill(t.accent).on_press(|s: &mut State| s.save_comment())))
        .child(el().h(2.0))
}

impl CommentForm {
    pub fn failed(&mut self, error: String) { self.saving = false; self.error = Some(error); }
}
