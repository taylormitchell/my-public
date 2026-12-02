//! The Trash page (ORG-05 to ORG-09), web's `TrashPage.tsx` on desktop: what was deleted or cut, grouped by the command
//! that removed it, newest first as `/trash/list` gives it. A click previews an entry, Cmd-click or Shift-click selects it,
//! and a right-click opens its menu (Preview, Restore, Reveal original folder, Select, Delete permanently). The selection's
//! pill restores, reveals or deletes permanently; Delete permanently asks first, in web's words (`src/client/trash.ts`).
//! The page is a tab's view apart from its item page: opening any page, Back or the sidebar leaves it.

use crate::app::State;
use crate::look::{self, Look};
use crate::panes::TabId;
use crate::tab::{Status, Tab};
use rune::{Color, El, PointerPress, PopupItem, PopupMenu, Tx, col, el, row, text};
use serde_json::{Value, json};

#[derive(Default)]
pub struct Trash { pub list: Option<Value>, pub error: Option<String>, pub selected: Vec<String> }

/// What Delete permanently asks, and what failed when it ran.
pub struct Confirm { pub tab: TabId, pub ids: Vec<String>, pub scope: String, pub error: Option<String>, pub deleting: bool }

/// A trashed entry's preview: its text, or why it has none.
/// `body` is the text, or with `text` false why there is none.
pub struct Preview { pub title: String, pub path: String, pub text: bool, pub body: Result<String, String> }

fn name(entry: &Value) -> String {
    let path = entry["originalPath"].as_str().unwrap_or_default();
    path.rsplit('/').next().filter(|name| !name.is_empty()).unwrap_or(path).to_owned()
}

fn parent(path: &str) -> String { path.rsplit_once('/').map_or(String::new(), |(parent, _)| parent.to_owned()) }

/// What the confirmation says: the exact scope (web's `permanentDeleteConfirmation`).
fn scope(entries: &[&Value]) -> String {
    if let [entry] = entries { return format!("Delete {} at /{} permanently?", name(entry), entry["originalPath"].as_str().unwrap_or_default()); }
    let shown: Vec<String> = entries.iter().take(3).map(|entry| format!("{} (/{})", name(entry), entry["originalPath"].as_str().unwrap_or_default())).collect();
    let more = if entries.len() > 3 { format!(" and {} more", entries.len() - 3) } else { String::new() };
    format!("Delete {} entries permanently: {}{more}?", entries.len(), shown.join(", "))
}

const WARNING: &str = "This cannot be undone. Folders, todos, and queries include everything inside them.";

/// A record's stored command as the page shows it: records stored as Remove are deletions (`trashCommandLabel`).
fn command_label(command: &str) -> &str { if command == "Remove" { "Delete" } else { command } }

impl Tab {
    pub fn open_trash(&mut self) {
        self.save_editor();
        self.clear_selection();
        self.pending = None;
        self.trash = Some(Trash::default());
        self.load_trash();
    }

    pub fn load_trash(&mut self) {
        self.run("trash", |worker| worker.client.call("/trash/list", json!({})), |tab, answer, _| {
            let Some(trash) = tab.trash.as_mut() else { return };
            match answer {
                Ok(list) => {
                    let ids: Vec<String> = list["entries"].as_array().into_iter().flatten().filter_map(|entry| entry["id"].as_str().map(str::to_owned)).collect();
                    trash.selected.retain(|id| ids.contains(id));
                    trash.list = Some(list);
                    trash.error = None;
                }
                Err(error) => trash.error = Some(error),
            }
        });
    }

    fn trash_entries(&self) -> Vec<Value> {
        self.trash.as_ref().and_then(|trash| trash.list.as_ref()).and_then(|list| list["entries"].as_array().cloned()).unwrap_or_default()
    }

    pub fn restore_trash(&mut self, ids: Vec<String>) {
        self.run("remove", move |worker| worker.client.call("/trash/restore", json!({ "ids": ids })), |tab, answer, _| {
            match answer {
                Ok(answer) => {
                    let restored: Vec<String> = answer["results"].as_array().into_iter().flatten().filter_map(|entry| entry["id"].as_str().map(str::to_owned)).collect();
                    if let Some(trash) = tab.trash.as_mut() { trash.selected.retain(|id| !restored.contains(id)); }
                    let failures: Vec<String> = answer["failures"].as_array().into_iter().flatten().map(|failure| format!("{}: {}", failure["path"].as_str().unwrap_or_default(), failure["error"].as_str().unwrap_or_default())).collect();
                    tab.status = if failures.is_empty() { format!("Restored {} {}", restored.len(), if restored.len() == 1 { "entry" } else { "entries" }).into() } else { Status::error(failures.join("; ")) };
                }
                Err(error) => tab.status = Status::error(error),
            }
            tab.load_trash();
        });
    }

    pub fn toggle_trash_selected(&mut self, id: &str) {
        let Some(trash) = self.trash.as_mut() else { return };
        if let Some(i) = trash.selected.iter().position(|picked| picked == id) { trash.selected.remove(i); } else { trash.selected.push(id.to_owned()); }
    }

    fn reveal_trashed(&mut self, original: &str) {
        let place = parent(original);
        self.trash = None;
        if place == self.spec.path { self.reload(); } else { self.open(&place); }
    }
}

impl State {
    fn trash_act(&mut self, id: TabId, f: impl FnOnce(&mut Tab)) { self.act(id, f); }

    pub fn confirm_delete(&mut self, id: TabId, ids: Vec<String>) {
        let Some(tab) = self.tabs.get(&id) else { return };
        let entries = tab.trash_entries();
        let picked: Vec<&Value> = entries.iter().filter(|entry| entry["id"].as_str().is_some_and(|entry| ids.iter().any(|id| id == entry))).collect();
        if picked.is_empty() { return; }
        self.sheet = Some(crate::sheets::Sheet::Confirm(Confirm { tab: id, scope: scope(&picked), ids, error: None, deleting: false }));
    }

    pub fn delete_permanently(&mut self) {
        let Some(crate::sheets::Sheet::Confirm(confirm)) = &mut self.sheet else { return };
        if confirm.deleting { return; }
        confirm.deleting = true;
        let (id, ids) = (confirm.tab, confirm.ids.clone());
        let Some(tab) = self.tabs.get_mut(&id) else { return };
        tab.run("remove", move |worker| worker.client.call("/trash/delete-permanently", json!({ "ids": ids })), move |tab, answer, _| {
            let failure = match answer {
                Ok(answer) if answer["failures"].as_array().is_some_and(|failures| !failures.is_empty()) => {
                    let failures = answer["failures"].as_array().unwrap();
                    Some((failures.iter().map(|failure| format!("{}: {}", failure["path"].as_str().unwrap_or_default(), failure["error"].as_str().unwrap_or_default())).collect::<Vec<_>>().join("; "),
                        failures.iter().filter_map(|failure| failure["id"].as_str().map(str::to_owned)).collect::<Vec<_>>()))
                }
                Ok(_) => None,
                Err(error) => Some((error, Vec::new())),
            };
            match failure {
                Some((error, ids)) => tab.effects.push(crate::commands::Effect::DeleteFailed { error, ids }),
                None => {
                    if let Some(trash) = tab.trash.as_mut() { trash.selected.clear(); }
                    tab.effects.push(crate::commands::Effect::CloseSheet);
                }
            }
            tab.load_trash();
        });
    }

    pub fn preview_trashed(&mut self, id: TabId, entry: Value) {
        let Some(tab) = self.tabs.get_mut(&id) else { return };
        let trash_id = entry["id"].as_str().unwrap_or_default().to_owned();
        tab.run("trash", move |worker| worker.client.call("/trash/preview", json!({ "id": trash_id })), move |tab, answer, _| {
            let text = answer.as_ref().is_ok_and(|result| result["kind"] == "text");
            let body = answer.map(|result| match result["kind"].as_str() {
                Some("text") => result["text"].as_str().unwrap_or_default().to_owned(),
                Some("directory") => "Directory contents cannot be previewed in Trash.".to_owned(),
                Some("symlink") => "Symlink targets cannot be previewed in Trash.".to_owned(),
                _ => { let size = result["size"].as_f64().unwrap_or(0.0); format!("This item cannot be previewed ({}).", if size < 1024.0 { format!("{size} B") } else { format!("{:.1} KB", size / 1024.0) }) }
            });
            let preview = Preview { title: format!("Preview {}", name(&entry)), path: format!("/{}", entry["originalPath"].as_str().unwrap_or_default()), text, body };
            tab.effects.push(crate::commands::Effect::TrashPreview(preview));
        });
    }

    fn trash_menu(&mut self, id: TabId, entry: Value, press: PointerPress, tx: &mut Tx) {
        let Some(tab) = self.tabs.get(&id) else { return };
        let trash_id = entry["id"].as_str().unwrap_or_default().to_owned();
        let selected = tab.trash.as_ref().is_some_and(|trash| trash.selected.contains(&trash_id));
        let menu = PopupMenu::new()
            .item(PopupItem::new("preview", "Preview")).item(PopupItem::new("restore", "Restore")).item(PopupItem::new("reveal", "Reveal original folder"))
            .item(PopupItem::new("select", if selected { "Deselect" } else { "Select" })).separator().item(PopupItem::new("delete", "Delete permanently"));
        tx.popup_menu(menu, press, move |s: &mut State, picked, _| match picked {
            Some("preview") => s.preview_trashed(id, entry.clone()),
            Some("restore") => s.trash_act(id, |tab| tab.restore_trash(vec![trash_id.clone()])),
            Some("reveal") => { let original = entry["originalPath"].as_str().unwrap_or_default().to_owned(); s.trash_act(id, |tab| tab.reveal_trashed(&original)) }
            Some("select") => s.trash_act(id, |tab| tab.toggle_trash_selected(&trash_id)),
            Some("delete") => s.confirm_delete(id, vec![trash_id.clone()]),
            _ => {}
        });
    }
}

/// The page under the toolbar: the title, the groups, what could not be read, and the selection's pill.
pub fn page(tab: &Tab, t: &Look) -> El {
    let id = tab.id;
    let trash = tab.trash.as_ref().unwrap();
    let mut body = col().key("trash-page").w_full().child(text("Trash").key("trash-title").font(look::PAGE_TITLE).color(t.text).pl(16.0).pb(8.0));
    let note = |words: String, color: Color| text(words).font(look::BODY).color(color).px(16.0).py(8.0).wrap().w_full();
    let Some(list) = &trash.list else {
        return body.child(match &trash.error { Some(error) => note(format!("Trash could not be loaded: {error}"), t.danger), None => note("Loading Trash…".into(), t.text_secondary) });
    };
    let entries = list["entries"].as_array().cloned().unwrap_or_default();
    let unavailable = list["unavailable"].as_array().cloned().unwrap_or_default();
    if entries.is_empty() && unavailable.is_empty() {
        return body.child(col().key("trash-empty").w_full().items_center().gap(6.0).pt(64.0)
            .child(rune::icon(&look::TRASH, 28.0).color(t.faint))
            .child(text("Trash is empty").font(look::STRONG).color(t.text))
            .child(text("Deleted items appear here until you delete them permanently.").font(look::BODY).color(t.text_secondary)));
    }
    let mut groups: Vec<(String, String, String, Vec<Value>)> = Vec::new();
    for entry in entries {
        let group = entry["groupId"].as_str().unwrap_or_default().to_owned();
        match groups.iter_mut().find(|(id, ..)| *id == group) {
            Some((.., members)) => members.push(entry),
            None => groups.push((group, entry["command"].as_str().unwrap_or_default().to_owned(), entry["removedAt"].as_str().unwrap_or_default().to_owned(), vec![entry])),
        }
    }
    let selecting = !trash.selected.is_empty();
    for (group, command, removed, members) in groups {
        let when = chrono::DateTime::parse_from_rfc3339(&removed).map(|at| at.with_timezone(&chrono::Local).format("%-d %b %Y, %H:%M").to_string()).unwrap_or(removed);
        let mut section = col().key(format!("trash-group:{group}")).w_full().pt(8.0).pb(12.0)
            .child(row().w_full().px(16.0).pt(8.0).pb(4.0).gap(10.0).child(text(command_label(&command).to_owned()).font(rune::TextStyle::new(13.0, 600.0)).color(t.text_secondary).grow(1.0)).child(text(when).font(look::SMALL).color(t.text_secondary)));
        for entry in members {
            let trash_id = entry["id"].as_str().unwrap_or_default().to_owned();
            let selected = trash.selected.contains(&trash_id);
            let (toggle, menu_entry, preview) = (trash_id.clone(), entry.clone(), entry.clone());
            section = section.child(col().key(format!("trash-row:{trash_id}")).w_full().min_h(52.0).pl(12.0).pr(8.0).py(4.0).gap(2.0).justify_center().radius(6.0)
                .fill(if selected { t.selection } else { Color::TRANSPARENT }).hover_fill(if selected { t.selection } else { t.row_hover })
                .child(text(name(&entry)).font(look::STRONG).color(t.text).wrap().w_full())
                .child(text(format!("/{}", entry["originalPath"].as_str().unwrap_or_default())).font(look::SMALL).color(t.text_secondary).wrap().w_full())
                .on_press_tx(move |s: &mut State, tx: &mut Tx| if selecting || tx.mods().cmd || tx.mods().shift { s.trash_act(id, |tab| tab.toggle_trash_selected(&toggle)) } else { s.preview_trashed(id, preview.clone()) })
                .on_secondary_press(move |s: &mut State, press: PointerPress, tx: &mut Tx| s.trash_menu(id, menu_entry.clone(), press, tx)));
        }
        body = body.child(section);
    }
    for entry in unavailable {
        let path = entry["originalPath"].as_str().map(|path| format!("/{path}: ")).unwrap_or_default();
        body = body.child(text(format!("{path}{}", entry["error"].as_str().unwrap_or_default())).font(look::BODY).color(t.danger).px(16.0).py(4.0).wrap().w_full());
    }
    body
}

/// The selection's pill on the Trash page: Restore, Reveal for one entry, and Delete permanently.
pub fn pill(tab: &Tab, t: &Look) -> Option<El> {
    let id = tab.id;
    let trash = tab.trash.as_ref()?;
    if trash.selected.is_empty() { return None; }
    let entries = tab.trash_entries();
    let one = (trash.selected.len() == 1).then(|| entries.iter().find(|entry| entry["id"] == trash.selected[0].as_str()).and_then(|entry| entry["originalPath"].as_str().map(str::to_owned))).flatten();
    let divider = || el().w(1.0).h(18.0).mx(2.0).fill(t.border);
    let button = |label: &str, danger: bool| text(label.to_owned()).font(look::SMALL).color(if danger { t.danger } else { t.text }).px(8.0).py(6.0).radius(6.0).hover_fill(t.hover);
    let (restore, delete) = (trash.selected.clone(), trash.selected.clone());
    let mut pill = row().key("selection-pill").h(40.0).px(4.0).gap(2.0).center_y().radius(8.0).fill(t.bg).border(1.0, t.border)
        .shadow(8.0, 24.0, Color::BLACK.alpha(if t.dark { 0.4 } else { 0.12 }))
        .child(text(format!("{} selected", trash.selected.len())).font(look::SMALL).color(t.text_secondary).px(8.0)).child(divider())
        .child(button("Restore", false).key("pill:restore").on_press(move |s: &mut State| s.trash_act(id, |tab| tab.restore_trash(restore.clone()))));
    if let Some(original) = one { pill = pill.child(button("Reveal", false).key("pill:reveal").on_press(move |s: &mut State| s.trash_act(id, |tab| tab.reveal_trashed(&original)))); }
    pill = pill.child(button("Delete permanently", true).key("pill:delete-permanently").on_press(move |s: &mut State| s.confirm_delete(id, delete.clone())));
    Some(pill.child(divider()).child(button("✕", false).key("pill:clear").on_press(move |s: &mut State| s.trash_act(id, |tab| if let Some(trash) = tab.trash.as_mut() { trash.selected.clear() }))))
}

/// Delete permanently's question: the scope, that it cannot be undone, any failure, and Cancel or Delete permanently.
pub fn confirm_body(confirm: &Confirm, t: &Look) -> El {
    let para = |words: String, color: Color| text(words).font(look::BODY).color(color).wrap().w_full();
    let mut body = col().w_full().gap(8.0).child(para(confirm.scope.clone(), t.text)).child(para(WARNING.into(), t.text_secondary));
    if let Some(error) = &confirm.error { body = body.child(para(error.clone(), t.danger)); }
    let action = |label: &str| text(label.to_owned()).font(look::STRONG).px(12.0).py(4.0).radius(6.0);
    body.child(row().w_full().gap(6.0).justify_end().pt(4.0)
        .child(action("Cancel").key("confirm-cancel").color(t.text).border(1.0, t.card_border).hover_fill(t.hover).on_press(|s: &mut State| if !matches!(&s.sheet, Some(crate::sheets::Sheet::Confirm(confirm)) if confirm.deleting) { s.sheet = None }))
        .child(action(if confirm.deleting { "Deleting…" } else { "Delete permanently" }).key("confirm-delete").color(Color::WHITE).fill(t.danger).on_press(|s: &mut State| s.delete_permanently())))
}

pub fn preview_body(preview: &Preview, t: &Look) -> El {
    let body = col().w_full().gap(8.0).child(text(preview.path.clone()).font(look::SMALL).color(t.text_secondary).wrap().w_full());
    match &preview.body {
        Ok(words) if preview.text => body.child(text(words.clone()).font(look::SMALL).color(t.text).wrap().w_full().px(10.0).py(10.0).radius(8.0).fill(t.hover)),
        Ok(words) => body.child(text(words.clone()).font(look::BODY).color(t.text).wrap().w_full()),
        Err(error) => body.child(text(error.clone()).font(look::BODY).color(t.danger).wrap().w_full()),
    }
}
