//! Row and page commands (CMD-02): which commands a row, the selection or the page offers, in what order, with what
//! label and whether each applies are `ori-view`'s (`View::commands`); this file asks it on the worker, draws its menu as a
//! native menu with the keys from the shared key table (`keys.rs`), and runs the command picked. A command with no handler
//! here is left out by the client record's `handles`, not by a check in the window.
//!
//! The page's … menu is composed here as web's `headerMenu` composes it (`src/web/lib/row-actions.ts`): `ori-view` builds
//! row and selection menus only, so header, section and trash menus are still each client's (a step 2c candidate).

use crate::client::Result;
use crate::page::{self, Spec};
use crate::service::Worker;
use crate::tab::{Open, Status, Tab};
use rune::{PointerPress, PopupItem, PopupMenu};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;

/// The command ids this window runs, which `ori-view` offers and nothing else.
pub const HANDLES: &[&str] = &[
    "item.open", "item.open-to-right", "item.open-file", "item.complete", "item.remove", "item.delete", "item.reorder-up", "item.reorder-down", "item.indent", "item.outdent",
    "item.expand", "item.collapse", "item.toggle-contents", "item.edit", "item.edit-text", "item.favourite",
    "nav.parent", "nav.back", "nav.forward", "nav.root", "nav.reveal", "view.refresh", "history.undo", "history.redo", "help.open", "settings.workspace", "command.open",
    "todo.status", "todo.schedule.today", "todo.schedule.tomorrow", "todo.schedule.this-weekend", "todo.schedule.next-week", "todo.schedule.later", "todo.unblock",
    "item.move-to", "item.move-and-leave-links", "item.symlink-in", "todo.schedule.set", "todo.schedule.clear",
    "item.turn-into-heading", "item.convert-text-to-todo", "item.insert-below", "item.insert-above",
    "todo.description", "todo.next.set", "todo.url.set", "todo.links.set", "todo.review.set", "todo.open-url", "todo.copy-url", "todo.reminder.set", "todo.block",
    "todo.assign", "item.message-assignee", "link.mark-read", "link.open", "todo.calendar.block", "todo.calendar.link",
    "view.zoom-in", "item.fold-section", "view.hidden-toggle", "view.filter", "view.filter-clear", "settings.hidden",
    "view.expand-layer", "view.collapse-layer", "view.expand-all", "view.collapse-all", "view.expand-to-layers.1", "view.expand-to-layers.2", "view.expand-to-layers.3",
    "view.expand-to-layers.4", "view.expand-to-layers.5", "view.expand-to-layers.6", "view.expand-to-layers.7", "view.expand-to-layers.8", "view.expand-to-layers.9",
    "query.add", "query.remove", "query.expression", "query.edit", "view.sort.add", "view.group.add", "query.order.clear",
    "item.copy", "item.copy-links", "item.copy-rendered", "item.cut", "item.paste", "item.paste-below", "item.paste-above", "item.paste-inside",
    "item.paste-symlink-below", "item.paste-symlink-above", "item.paste-symlink-inside", "trash.open", "comment.add",
    "nav.reveal-target", "item.show-as-content", "item.show-as-file", "view.markdown-display", "item.add-field", "item.add-inside", "item.add-to-section",
    "item.rename-file", "comment.copy-link", "selection.row", "selection.through", "selection.section",
    "nav.todos", "nav.views", "nav.notes", "index.refresh", "workspace.migrate", "item.quick-note",
    "item.create-text", "item.create-heading", "item.create-todo", "item.create-folder", "item.create-file", "item.create-note", "query.create",
    "directory.item-picker", "directory.link-from",
];

/// Commands a key runs without `ori-view` offering them (`run_key`, `outline::tab_keys`, `app::window_keys`), so they are not in `HANDLES`.
pub const KEY_ONLY: &[&str] = &[
    "row.menu", "selection.extend-next", "selection.extend-previous", "selection.all", "selection.clear", "item.create", "view.layout-toggle",
    "selection.next", "selection.previous", "selection.first", "selection.last", "selection.half-page-down", "selection.half-page-up", "command.open",
    "file.toggle-preview",
];

/// The forms and choosers this window shows (`ActionForm` kinds), which commands that open one need.
pub const FORMS: &[&str] = &["todo-text", "help", "settings", "assign-agent", "query", "facets", "trash", "comment"];

/// What a command acts on: the rows' keys in display order (`header:<path>` for the opened item, none for the page), the
/// window's lines for them, whether they are the selection, and the selection's keys when there is one (`picked`), which
/// Select and Select through read.
#[derive(Clone, Debug, Default)]
pub struct Targets { pub keys: Vec<String>, pub uids: Vec<u64>, pub selection: bool, pub picked: Vec<String> }

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Listed { pub label: String, pub hint: Option<String>, pub available: bool, pub current: bool, pub reason: Option<String>, pub icon: Option<String>, pub plugin: Option<String> }

/// `ori-view`'s answer for some targets: every command's evaluation, and the menu it composes for them.
#[derive(Clone, Debug, Default)]
pub struct Answer { pub commands: HashMap<String, Listed>, pub entries: Vec<Value>, pub title: Option<String>, pub unlisted: Vec<String>, pub remove: Value, pub delete: Value, pub cut: Value, pub moving: Value }

impl Answer {
    fn parse(value: Value) -> Answer {
        let commands = value["commands"].as_array().into_iter().flatten()
            .filter_map(|command| Some((command["id"].as_str()?.to_owned(), serde_json::from_value(command.clone()).ok()?))).collect();
        Answer {
            commands,
            entries: value["menu"]["entries"].as_array().cloned().unwrap_or_default(),
            title: value["menu"]["title"].as_str().map(str::to_owned),
            unlisted: value["unlisted"].as_array().into_iter().flatten().filter_map(|id| id.as_str().map(str::to_owned)).collect(),
            remove: value["remove"].clone(),
            delete: value["delete"].clone(),
            cut: value["cut"].clone(),
            moving: value["move"].clone(),
        }
    }

    pub fn available(&self, id: &str) -> bool { self.commands.get(id).is_some_and(|command| command.available) }

    pub fn label(&self, id: &str) -> String { self.commands.get(id).map_or_else(|| id.to_owned(), |command| command.label.clone()) }

    /// The available ones of `ids`, as menu rows.
    fn rows(&self, ids: &[&str]) -> Vec<Entry> {
        ids.iter().filter(|id| self.available(id)).map(|id| self.entry(id)).collect()
    }

    /// The plugin commands that apply, in a stable order.
    fn plugin_rows(&self) -> Vec<Entry> {
        let mut ids: Vec<&String> = self.commands.iter().filter(|(_, command)| command.available && command.plugin.is_some()).map(|(id, _)| id).collect();
        ids.sort();
        ids.into_iter().map(|id| self.entry(id)).collect()
    }

    fn entry(&self, id: &str) -> Entry {
        let listed = self.commands.get(id).cloned().unwrap_or_default();
        Entry::Command { id: id.to_owned(), label: listed.label, hint: listed.hint, current: listed.current, reason: None, icon: listed.icon }
    }
}

/// A row of a menu as the window draws it: a command, a choice of the window's own (`layout:cards`), a submenu, or a line.
#[derive(Clone, Debug, PartialEq)]
pub enum Entry {
    Command { id: String, label: String, hint: Option<String>, current: bool, reason: Option<String>, icon: Option<String> },
    Choice { id: String, label: String, checked: bool },
    Submenu { label: String, children: Vec<Entry> },
    Separator,
}

impl Entry {
    /// Every command and choice under this row, submenus spread in place, with their submenu's name (command search's rows).
    pub fn flatten(entries: &[Entry], prefix: &str, out: &mut Vec<(String, Entry)>) {
        for entry in entries {
            match entry {
                Entry::Submenu { label, children } => Entry::flatten(children, &format!("{prefix}{label}: "), out),
                Entry::Separator => {}
                other => out.push((prefix.to_owned(), other.clone())),
            }
        }
    }
}

/// Joins the non-empty groups with a line between them (web's `groups`).
fn groups(lists: Vec<Vec<Entry>>) -> Vec<Entry> {
    let mut out = Vec::new();
    for list in lists.into_iter().filter(|list| !list.is_empty()) {
        if !out.is_empty() { out.push(Entry::Separator); }
        out.extend(list);
    }
    out
}

/// A nested list; a single entry is shown inline instead (web's `submenu`).
fn submenu(label: &str, children: Vec<Entry>) -> Vec<Entry> {
    if children.len() <= 1 { children } else { vec![Entry::Submenu { label: label.to_owned(), children }] }
}

/// The shared menu's entries as the window's: a command entry names only its id, so its label and current flag are the
/// command's; a divider starts a group; a folded row (`expand`) spreads its children in place. Slots name client rows this
/// window does not have yet (link-item-*, phase V step 3), so they are left out.
fn shared(entries: &[Value], answer: &Answer) -> Vec<Entry> {
    let mut out = Vec::new();
    for entry in entries {
        if entry["divider"] == true && !out.is_empty() { out.push(Entry::Separator); }
        if let Some(children) = entry["children"].as_array() {
            let children = shared(children, answer);
            if entry["expand"] == true { out.extend(children); } else if !children.is_empty() { out.push(Entry::Submenu { label: entry["label"].as_str().unwrap_or_default().to_owned(), children }); }
        } else if let Some(id) = entry["id"].as_str() {
            let listed = answer.commands.get(id).cloned().unwrap_or_default();
            let label = entry["label"].as_str().map_or(listed.label, str::to_owned);
            out.push(Entry::Command { id: id.to_owned(), label, hint: listed.hint, current: listed.current || entry["current"] == true, reason: entry["reason"].as_str().map(str::to_owned), icon: entry["icon"].as_str().map(str::to_owned).or(listed.icon) });
        }
    }
    out
}

/// The native menu for some entries: checks for current commands and choices, and each command's first key from the shared
/// table as its key equivalent where the menu can show it (a chord, or one key; not a sequence such as `tt`).
pub fn popup(entries: &[Entry]) -> PopupMenu {
    let mut menu = PopupMenu::new();
    let mut last_line = true;
    for (i, entry) in entries.iter().enumerate() {
        match entry {
            Entry::Separator => { if !last_line && i + 1 < entries.len() { menu = menu.separator(); last_line = true; } continue }
            Entry::Command { id, label, current, .. } => {
                let mut item = PopupItem::new(id.clone(), label.clone()).checked(*current);
                if let Some(shortcut) = crate::keys::keys(id).iter().find(|key| !crate::keys::is_sequence(key)).and_then(|key| key.parse::<rune::Shortcut>().ok()) { item = item.key_equivalent(shortcut); }
                menu = menu.item(item);
            }
            Entry::Choice { id, label, checked } => menu = menu.item(PopupItem::new(id.clone(), label.clone()).checked(*checked)),
            Entry::Submenu { label, children } => menu = menu.submenu(label.clone(), popup(children)),
        }
        last_line = false;
    }
    menu
}

/// The client record the rules read: this window's platform, what it runs and shows, and its state (the clipboard, history,
/// favourites, Back and Forward). The undo step is the worker's to read (`ask`).
pub fn client(tab: &Tab, keyboard: bool) -> Value {
    let destination = |name: &str| tab.conn.destination(name).is_some();
    let anchor = tab.anchor.and_then(|uid| tab.index_of_uid(uid)).map(|i| tab.lines[i].row.key.clone());
    json!({
        "platform": "desktop", "input": if keyboard { "keyboard" } else { "pointer" }, "handles": HANDLES, "forms": FORMS,
        "editsSettings": false, "reachesLocalServers": true, "clipboard": *tab.conn.clipboard.borrow(), "picksRows": true, "opensToSide": true, "pickAnchor": anchor,
        "history": { "open": true, "redo": tab.redo_label() },
        "config": { "favourites": *tab.conn.favourites.borrow(), "filter": tab.conn.config.borrow()["filter"].as_str().is_some_and(|filter| !filter.is_empty()),
            "todoParent": destination("todoParent"), "viewParent": destination("viewParent"), "notesParent": destination("notesParent") },
        "canStep": { "back": !tab.back.is_empty(), "forward": !tab.forward.is_empty() },
        "routeLevels": tab.target().route.len(),
    })
}

/// What `ori-view` offers `targets` on the page `spec`, first rebuilding the rows if the workspace changed since they were
/// built. `targets.keys` are row keys as the window knew them, which the worker resolves to the rows built now.
pub fn ask(worker: &mut Worker, spec: &Spec, targets: &Targets, client: &Value) -> Result<Answer> {
    if !page::current(worker, spec) { page::load(worker, spec)?; }
    let options = worker.options.clone().unwrap_or_default();
    let options = if targets.selection { crate::selection::with_selection(&options, &targets.keys) } else { crate::selection::with_selection(&options, &targets.picked) };
    let mut client = client.clone();
    let latest = worker.client.call("/history/latest", json!({})).unwrap_or_default();
    client["history"]["undo"] = latest["receipt"]["label"].clone();
    let request = json!({ "keys": targets.keys, "client": client, "selection": targets.selection, "drawer": spec.path });
    let answer: Value = serde_json::from_str(&worker.store.view().commands(&options, &request.to_string())?).map_err(|error| error.to_string())?;
    Ok(Answer::parse(answer))
}

/// A menu waiting for the window to open it, at the pointer or under a control, for some targets.
pub struct Opened { pub targets: Targets, pub at: At, pub entries: Vec<Entry>, pub answer: Answer }

pub enum At { Press(PointerPress), Anchor(String) }

/// The row menu's entries for an answer, as the window draws them.
pub fn shared_entries(answer: &Answer) -> Vec<Entry> { shared(&answer.entries, answer) }

pub fn entry_of(answer: &Answer, id: &str) -> Entry { answer.entry(id) }

/// What command search lists for the page itself (web's header menu's `own`): the opened item's commands, without the
/// history, view and workspace rows the Commands section lists, then the ones its menu leaves out (a todo's agent commands).
pub fn page_own(tab: &Tab, own: &Answer, page: &Answer) -> Vec<Entry> {
    const ELSEWHERE: &[&str] = &["history.undo", "history.redo", "view.markdown-display", "view.filter", "view.filter-clear", "view.hidden-toggle", "view.expand-all", "view.collapse-all", "view.filter-save", "view.expand-layer", "view.collapse-layer", "workspace.migrate", "settings.hidden", "settings.workspace", "trash.open", "help.open"];
    let mut out: Vec<Entry> = header_menu(tab, own, page).into_iter().filter(|entry| match entry {
        Entry::Submenu { label, .. } => !matches!(label.as_str(), "View as" | "Group by" | "View" | "Workspace" | "Expand by layer"),
        Entry::Command { id, .. } => !ELSEWHERE.contains(&id.as_str()),
        _ => true,
    }).collect();
    out.extend(own.unlisted.iter().filter(|id| own.available(id)).map(|id| own.entry(id)));
    out
}

/// The page's other commands, as web's `globalCommands`: the places Go to opens, View as and Group by, what the view shows,
/// the workspace's commands, Refresh, Undo and Redo, the opened query's definition, and the creation commands (the slash
/// menu's options).
pub fn global(tab: &Tab, page: &Answer) -> Vec<Entry> {
    let slash = crate::creation::rule(json!({ "event": "slash", "query": "" }));
    let creates: Vec<String> = slash.as_array().into_iter().flatten().filter_map(|option| option["id"].as_str().map(str::to_owned)).collect();
    [
        page.rows(&["nav.root", "nav.todos", "nav.views", "nav.notes"]),
        layout_choices(tab).into_iter().flat_map(|entry| match entry { Entry::Submenu { label, children } => children.into_iter().map(|child| match child {
            Entry::Choice { id, label: choice, checked } => Entry::Choice { id, label: format!("{label}: {choice}"), checked },
            other => other,
        }).collect::<Vec<_>>(), other => vec![other] }).collect(),
        view_rows(tab, page),
        page.rows(&["item.quick-note"]),
        page.rows(&["workspace.migrate", "settings.hidden", "settings.workspace", "trash.open", "help.open", "view.refresh", "index.refresh", "history.undo", "history.redo"]),
        page.rows(&["query.expression", "query.edit", "view.sort.add", "view.group.add", "query.order.clear"]),
        page.rows(&creates.iter().map(String::as_str).collect::<Vec<_>>()),
    ].concat()
}

/// The page's … menu (web's `headerMenu`), from the opened item's answer (`own`) and the page's (`page`, no targets).
fn header_menu(tab: &Tab, own: &Answer, page: &Answer) -> Vec<Entry> {
    let item = &tab.header.item;
    let todo = item["type"] == "todo";
    let paste = submenu("Paste", own.rows(&["item.paste-inside", "item.paste-symlink-inside"]));
    let copy_as = submenu("Copy as", own.rows(&["item.copy-rendered", "item.copy-links"]));
    let history = page.rows(&["history.undo", "history.redo"]);
    let layout = layout_choices(tab);
    let view = view_rows(tab, page);
    let app = page.rows(&["workspace.migrate", "settings.hidden", "settings.workspace", "trash.open", "help.open"]);
    if item["type"] == "comment" { return groups(vec![own.rows(&["comment.copy-link", "item.remove"]), page.rows(&["nav.parent"]), history]); }
    if tab.spec.path.is_empty() {
        let own_rows = [own.rows(&["item.add-inside"]), add_file(item), paste, copy_as, own.rows(&["item.symlink-in", "item.move-and-leave-links"]), page.rows(&["view.markdown-display"])].concat();
        return groups(vec![own_rows, layout, view, history, app]);
    }
    let (agent, fields) = if todo {
        let dates = groups(vec![own.rows(&["todo.schedule.today", "todo.schedule.tomorrow", "todo.schedule.later", "todo.schedule.this-weekend", "todo.schedule.next-week"]), own.rows(&["todo.schedule.set", "todo.schedule.clear"]), own.rows(&["todo.reminder.set", "todo.calendar.block", "todo.calendar.link"])]);
        let schedule = if dates.is_empty() { Vec::new() } else { vec![Entry::Submenu { label: "Schedule".into(), children: dates }] };
        ([own.rows(&["todo.assign", "item.message-assignee", "link.mark-read", "link.open"]), own.plugin_rows()].concat(), [schedule, own.rows(&["todo.block", "todo.unblock"])].concat())
    } else { (Vec::new(), Vec::new()) };
    let extra = if todo { own.rows(&["item.complete", "todo.status"]) } else { Vec::new() };
    let shared_rows = if todo { own.rows(&["item.add-inside", "item.copy", "item.cut"]) } else { [own.rows(&["item.add-inside", "item.copy", "item.cut", "item.message-assignee", "link.mark-read", "link.open"]), own.plugin_rows()].concat() };
    let item_rows = groups(vec![
        [agent, fields].concat(),
        [page.rows(&["query.expression", "query.edit", "view.sort.add", "view.group.add", "query.order.clear"]), own.rows(&["item.edit"]), extra].concat(),
        [shared_rows, add_file(item), copy_as, paste, own.rows(&["item.add-field", "item.move-to", "item.symlink-in", "item.move-and-leave-links", "item.show-as-content", "item.show-as-file", "view.markdown-display", "item.favourite", "query.add", "query.remove"]),
            if todo { own.rows(&["todo.open-url", "todo.copy-url"]) } else { Vec::new() }, own.rows(&["comment.add", "nav.reveal"])].concat(),
    ]);
    let tail = [layout, submenu("View", view), submenu("Workspace", app)].concat();
    groups(vec![item_rows, history, own.rows(&["item.remove"]), tail])
}

/// Add file… on a folder's page (web's `addFileActions`, a client row: the shared catalogue has no file add).
fn add_file(item: &Value) -> Vec<Entry> {
    if item["type"] == "error" || item["entryKind"] != "directory" { return Vec::new(); }
    vec![Entry::Command { id: "file.add".into(), label: "Add file…".into(), hint: None, current: false, reason: None, icon: Some("plus".into()) }]
}

/// What the view shows (web's `viewCommands`): the filter, hidden items, and where the page lists entries, the layers.
fn view_rows(tab: &Tab, page: &Answer) -> Vec<Entry> {
    let lists = page::is_directory(&tab.header.item) && tab.header.item["type"] != "error";
    let layers = if lists { [page.rows(&["view.expand-all", "view.collapse-all"]), submenu("Expand by layer", page.rows(LAYER_STEPS))].concat() } else { Vec::new() };
    [page.rows(&["view.filter", "view.filter-clear", "view.hidden-toggle"]), layers, page.rows(&["view.filter-save"])].concat()
}

const LAYER_STEPS: &[&str] = &["view.expand-layer", "view.collapse-layer", "view.expand-to-layers.1", "view.expand-to-layers.2", "view.expand-to-layers.3", "view.expand-to-layers.4", "view.expand-to-layers.5", "view.expand-to-layers.6", "view.expand-to-layers.7", "view.expand-to-layers.8", "view.expand-to-layers.9"];

/// View as and, where the page groups, Group by, each a submenu with the choice in use checked (web's `layoutCommands`).
fn layout_choices(tab: &Tab) -> Vec<Entry> {
    if !tab.header.content.is_none() || tab.runs_web() { return Vec::new(); }
    let layouts = page::LAYOUTS.iter().map(|(name, title)| Entry::Choice { id: format!("layout:{name}"), label: (*title).into(), checked: tab.spec.layout == *name }).collect();
    let mut out = vec![Entry::Submenu { label: "View as".into(), children: layouts }];
    let grouping = ori_view::grouping_label(Some(tab.spec.layout.clone()), false, tab.spec.grouping.clone(), &tab.header.item.to_string()).ok().and_then(|label| serde_json::from_str::<Option<String>>(&label).ok().flatten());
    if let Some(current) = grouping {
        let choices = page::GROUPINGS.iter().map(|(name, title)| Entry::Choice { id: format!("group:{name}"), label: (*title).into(), checked: *title == current }).collect();
        out.push(Entry::Submenu { label: "Group by".into(), children: choices });
    }
    out
}

impl Tab {
    /// The targets of a row: the selection when the row is in it, else the row.
    pub fn targets_of(&self, uid: u64) -> Targets {
        if self.selected.len() > 1 && self.selected.contains(&uid) { return self.selection_targets(); }
        let key = self.index_of_uid(uid).map(|i| self.lines[i].row.key.clone()).unwrap_or_default();
        Targets { keys: vec![key], uids: vec![uid], selection: false, picked: self.picked_keys() }
    }

    pub fn selection_targets(&self) -> Targets {
        let keys = self.picked_keys();
        Targets { uids: self.lines.iter().filter(|line| self.selected.contains(&line.uid)).map(|line| line.uid).collect(), keys: keys.clone(), selection: true, picked: keys }
    }

    fn picked_keys(&self) -> Vec<String> { self.lines.iter().filter(|line| self.selected.contains(&line.uid)).map(|line| line.row.key.clone()).collect() }

    /// The opened item, as its page's commands target it.
    pub fn header_targets(&self) -> Targets { Targets { keys: vec![format!("header:{}", self.spec.path)], uids: Vec::new(), selection: false, picked: Vec::new() } }

    /// What the row cursor's commands act on: the selection, else the cursor's row, else the opened item.
    pub fn cursor_targets(&self) -> Targets {
        if self.selected.len() > 1 { return self.selection_targets(); }
        if let Some(i) = self.selected.first().and_then(|uid| self.index_of_uid(*uid)) { return self.targets_of(self.lines[i].uid); }
        match self.cursor.and_then(|i| self.lines.get(i)) { Some(line) => self.targets_of(line.uid), None => self.header_targets() }
    }

    /// Asks `ori-view` about `targets` on the worker, keyed as the rows are named now, then hands the answer to `then`.
    pub fn ask_commands(&mut self, targets: Targets, keyboard: bool, then: impl FnOnce(&mut Tab, Targets, Answer) + Send + 'static) {
        let names: Vec<(String, String)> = targets.uids.iter().filter_map(|uid| self.index_of_uid(*uid)).map(|i| (self.lines[i].row.key.clone(), self.lines[i].id())).collect();
        let (spec, client) = (self.spec.clone(), client(self, keyboard));
        self.run("commands", move |worker| {
            let mut asked = targets.clone();
            if !names.is_empty() { asked.keys = names.iter().map(|(key, name)| crate::placement::current_key(worker, key, name)).collect(); }
            ask(worker, &spec, &asked, &client).map(|answer| (asked, answer))
        }, move |tab, answer, _| match answer {
            Ok((targets, answer)) => then(tab, targets, answer),
            Err(error) => tab.status = Status::error(error),
        });
    }

    /// Right-click or the menu key on a row: its menu, or the selection's when the row is selected; the window opens it when
    /// the answer lands.
    pub fn open_menu(&mut self, uid: u64, at: At) {
        let targets = self.targets_of(uid);
        self.open_menu_for(targets, at);
    }

    /// Right-click on a todo's glyph: the status menu on that row's todo, anchored at the glyph.
    pub fn open_status_menu(&mut self, uid: u64) {
        let Some(line) = self.index_of_uid(uid).and_then(|i| self.lines.get(i)) else { return };
        let Some(item) = line.row.todo().and(line.row.item()) else { return };
        let current = item["frontmatter"]["status"].as_str().unwrap_or("ready").to_owned();
        self.effects.push(Effect::Status { paths: vec![line.id()], current, anchor: Some(format!("check:{uid}")) });
    }

    /// Right-click on the page's title: the opened item's own menu, as a row's.
    pub fn open_header_menu(&mut self, at: At) { self.open_menu_for(self.header_targets(), at); }

    fn open_menu_for(&mut self, targets: Targets, at: At) {
        self.ask_commands(targets, matches!(at, At::Anchor(_)), move |tab, targets, answer| {
            let entries = shared(&answer.entries, &answer);
            if entries.is_empty() { return; }
            tab.menu = Some(Opened { targets, at, entries, answer });
        });
    }

    /// The … button: the opened item's commands and the page's, composed as web's header menu.
    pub fn open_page_menu(&mut self) {
        let own = self.header_targets();
        let (spec, client) = (self.spec.clone(), client(self, false));
        let anchor = format!("page-menu:{}", self.id);
        self.run("commands", move |worker| Ok::<_, String>((ask(worker, &spec, &own, &client)?, ask(worker, &spec, &Targets::default(), &client)?)), move |tab, answers, _| match answers {
            Ok((own, page)) => {
                let entries = header_menu(tab, &own, &page);
                let mut answer = page;
                answer.commands.extend(own.commands.into_iter().filter(|(_, listed)| listed.available));
                tab.menu = Some(Opened { targets: tab.header_targets(), at: At::Anchor(anchor), entries, answer });
            }
            Err(error) => tab.status = Status::error(error),
        });
    }

    /// A key from the shared table on the row cursor: runs its command on the cursor's targets if it applies, else says why.
    pub fn run_key(&mut self, id: &'static str) {
        if id == "row.menu" {
            if let Some(line) = self.cursor.and_then(|i| self.lines.get(i)) { let uid = line.uid; self.open_menu(uid, At::Anchor(format!("row:{uid}"))); }
            return;
        }
        match id {
            "selection.extend-next" => return drop(self.extend_selection(1)),
            "selection.extend-previous" => return drop(self.extend_selection(-1)),
            "selection.all" => return self.select_all(),
            "selection.clear" => return self.clear_selection(),
            "item.create" => return self.new_item(),
            "view.layout-toggle" => return self.set_layout(if self.spec.layout == "document" { "list" } else { "document" }),
            _ => {}
        }
        if !HANDLES.contains(&id) { return; }
        let targets = self.cursor_targets();
        self.ask_commands(targets, true, move |tab, targets, answer| match answer.commands.get(id) {
            Some(listed) if listed.available => tab.run_command(&targets, id, &answer),
            Some(Listed { reason: Some(reason), .. }) => tab.status = Status::error(reason.clone()),
            _ => {}
        });
    }

    /// Runs a command picked from a menu, a key or command search on `targets`, which `answer` said it applies to.
    pub fn run_command(&mut self, targets: &Targets, id: &str, answer: &Answer) {
        crate::timing::label(id);
        let lines: Vec<usize> = targets.uids.iter().filter_map(|uid| self.index_of_uid(*uid)).collect();
        let first = lines.first().copied();
        let header = targets.keys.first().is_some_and(|key| key.starts_with("header:"));
        let paths: Vec<String> = if header { vec![self.spec.path.clone()] } else { lines.iter().map(|i| self.lines[*i].id()).collect() };
        if let Some(key) = targets.keys.first() && lines.len() <= 1 && self.run_field_command(key, id) { return; }
        if let Some(name) = id.strip_prefix("layout:") { self.set_layout(name); return; }
        if let Some(name) = id.strip_prefix("group:") { self.set_grouping(name); return; }
        if let Some(op) = crate::layers::Layers::of(id) { self.layers(op); return; }
        match id {
            "item.open" | "item.open-file" => if let Some(i) = first { self.activate(i) },
            "item.open-to-right" => if let Some(i) = first { self.activate_with(i, Open::Side) },
            "nav.reveal" => if let Some(i) = first {
                let line = &self.lines[i];
                let place = if line.row.directory.is_empty() { line.row.path.rsplit_once('/').map_or(String::new(), |(parent, _)| parent.to_owned()) } else { line.row.directory.clone() };
                self.open(&place);
            } else if header { self.go_up() },
            "item.complete" => {
                if header { self.toggle_page_todo(); return; }
                let todos: Vec<(u64, bool)> = lines.iter().filter_map(|i| Some((self.lines[*i].uid, self.lines[*i].row.todo()?.done()))).collect();
                if todos.len() == 1 { self.toggle(todos[0].0); return; }
                let complete = !todos.iter().all(|(_, done)| *done);
                let picked: Vec<String> = lines.iter().filter(|i| self.lines[**i].row.todo().is_some_and(|todo| todo.done() != complete)).map(|i| self.lines[*i].id()).collect();
                self.write("complete", move |worker| { let paths: Vec<String> = picked.iter().map(|name| worker.resolve(name)).collect(); worker.client.call("/todo/complete-many", json!({ "paths": paths, "completed": complete })) });
            }
            "item.remove" | "item.delete" => {
                if header { let path = self.spec.path.clone(); self.go_up(); self.write("remove", move |worker| worker.client.call("/remove", json!({ "paths": [path] }))); return; }
                self.clear_selection();
                let rows = if id == "item.remove" { answer.remove["rows"].clone() } else { answer.delete["rows"].clone() };
                if rows.as_array().is_some_and(|rows| rows.iter().all(|row| row["unmatch"].is_null())) {
                    if lines.len() == 1 { self.remove_line(lines[0]); return; }
                    self.write("remove", move |worker| { let paths: Vec<String> = paths.iter().map(|name| worker.resolve(name)).collect(); worker.client.call("/remove", json!({ "paths": paths })) });
                    return;
                }
                self.run("remove", move |worker| worker.client.call("/view/remove", json!({ "rows": rows })), |tab, removed, _| {
                    match removed {
                        Ok(removed) => tab.status = Status { text: removed["message"].as_str().unwrap_or_default().to_owned(), error: false },
                        Err(error) => tab.status = Status::error(error),
                    }
                    tab.reload();
                });
            }
            "item.reorder-up" => if let Some(i) = first { self.place(i, "up") },
            "item.reorder-down" => if let Some(i) = first { self.place(i, "down") },
            "item.indent" => if let Some(i) = first { self.place(i, "indent") },
            "item.outdent" => if let Some(i) = first { self.place(i, "outdent") },
            "item.turn-into-heading" => if let Some(i) = first { self.turn_into_heading(i) },
            "item.convert-text-to-todo" => if let Some(i) = first { self.turn_into_todo(i) },
            "item.insert-below" | "item.insert-above" => if let Some(i) = first { let uid = self.lines[i].uid; self.gutter_add(uid, id == "item.insert-above", false) },
            "item.expand" | "item.collapse" | "item.toggle-contents" | "item.fold-section" => if let Some(i) = first { self.toggle_expanded(i) },
            "view.zoom-in" => if let Some(i) = first { self.zoom_into(i) },
            "view.hidden-toggle" => self.toggle_hidden(),
            "view.filter" => self.effects.push(Effect::Facets(crate::queries::Facets::Filter)),
            "settings.hidden" => self.effects.push(Effect::Facets(crate::queries::Facets::Hidden)),
            "query.edit" => self.effects.push(Effect::Facets(crate::queries::Facets::Query(self.spec.path.clone()))),
            "view.filter-clear" => self.save_visibility("filter", String::new()),
            "query.expression" | "view.sort.add" | "view.group.add" => {
                let field = match id { "query.expression" => "query", "view.sort.add" => "sort", _ => "group" };
                self.effects.push(Effect::Query { path: self.spec.path.clone(), field, item: self.header.item.clone() });
            }
            "query.add" => {
                let item = if header { Some(self.header.item.clone()) } else { first.and_then(|i| self.lines[i].row.item().cloned()) };
                if let Some(item) = item && let Some(path) = item["path"].as_str().map(str::to_owned) { self.effects.push(Effect::Query { path, field: "query", item }); }
            }
            "query.remove" => {
                let path = if header { Some(self.spec.path.clone()) } else { first.and_then(|i| self.lines[i].row.target()) };
                if let Some(path) = path { self.write("write", move |worker| worker.client.call("/query/remove", json!({ "path": path }))); }
            }
            "query.order.clear" => { let path = self.spec.path.clone(); self.write("write", move |worker| worker.client.call("/query/order/clear", json!({ "path": path }))); }
            "item.edit" | "item.edit-text" => match first {
                Some(i) if self.lines[i].row.editable() => { let (field, caret) = (self.lines[i].field(), self.lines[i].edit.text.len()); self.focus_field(&field, caret) }
                Some(i) => { if let Some(path) = self.lines[i].row.target() { self.open(&path); self.focus_title = true; } }
                None => { self.title.focused = true; }
            },
            "item.favourite" => {
                let Some(path) = (if header { Some(self.spec.path.clone()) } else { first.and_then(|i| self.lines[i].row.target()) }) else { return };
                let mut next = self.conn.favourites.borrow().clone();
                if next.contains(&path) { next.retain(|candidate| candidate != &path); } else { next.push(path); }
                self.save_favourites(next);
            }
            "nav.parent" => self.go_up(),
            "nav.back" => self.go_back(),
            "nav.forward" => self.go_forward(),
            "nav.root" => self.open(""),
            "view.refresh" => self.reload(),
            "history.undo" => self.undo(),
            "history.redo" => self.redo(),
            "help.open" => self.effects.push(Effect::Help),
            "settings.workspace" => self.effects.push(Effect::Settings),
            "command.open" => self.effects.push(Effect::Palette),
            "item.move-to" | "item.move-and-leave-links" | "item.symlink-in" => {
                let operation = match id { "item.move-to" => "move", "item.symlink-in" => "link-into", _ => "move-and-leave-link" };
                let (paths, title) = if header { (vec![self.spec.path.clone()], self.title()) } else {
                    let paths = lines.iter().map(|i| if operation == "link-into" { self.lines[*i].row.target().unwrap_or_default() } else { self.lines[*i].row.path.clone() }).collect();
                    let title = if lines.len() == 1 { self.lines[lines[0]].edit.text.clone() } else { format!("{} items", lines.len()) };
                    (paths, title)
                };
                let verb = match operation { "move" => "Move", "link-into" => "Add to", _ => "Move and leave links for" };
                let linking = operation == "move" && answer.moving.as_array().is_some_and(|rows| rows.iter().any(|row| row["move"].is_null()));
                let action = if linking { crate::palette::Choice::MoveRows { rows: answer.moving.clone() } } else { crate::palette::Choice::Place { operation, paths } };
                self.effects.push(Effect::Choose(crate::palette::Chooser { caption: format!("{verb} “{title}”"), placeholder: "Search containers".into(), action }));
            }
            "todo.status" => self.effects.push(Effect::Status { paths, current: self.todo_of(header, first).map(|item| item["frontmatter"]["status"].as_str().unwrap_or_default().to_owned()).unwrap_or_default(), anchor: None }),
            "todo.schedule.today" | "todo.schedule.tomorrow" | "todo.schedule.this-weekend" | "todo.schedule.next-week" | "todo.schedule.later" => {
                let action = id.trim_start_matches("todo.schedule.").to_owned();
                let today = self.spec.today.clone();
                self.write("write", move |worker| { let paths: Vec<String> = paths.iter().map(|name| worker.resolve(name)).collect(); worker.client.call("/todo/schedule-many", json!({ "paths": paths, "action": action, "asOf": today })) });
            }
            "todo.schedule.clear" => self.write("write", move |worker| { let paths: Vec<String> = paths.iter().map(|name| worker.resolve(name)).collect(); worker.client.call("/todo/update-many", json!({ "paths": paths, "patch": { "schedule": null } })) }),
            "todo.unblock" => if let Some(path) = paths.first().cloned() { self.write("write", move |worker| { let path = worker.resolve(&path); worker.client.call("/todo/update", json!({ "path": path, "patch": { "blockedBy": null, "blockedReason": null } })) }) },
            "todo.schedule.set" => {
                let items: Vec<Value> = if header { vec![self.header.item.clone()] } else { lines.iter().filter_map(|i| self.lines[*i].row.todo().and(self.lines[*i].row.item()).cloned()).collect() };
                let paths: Vec<String> = if header { paths } else { lines.iter().filter(|i| self.lines[**i].row.todo().is_some()).map(|i| self.lines[*i].id()).collect() };
                self.effects.push(Effect::Schedule { paths, items });
            }
            "todo.block" | "todo.reminder.set" | "todo.description" | "todo.next.set" | "todo.url.set" | "todo.links.set" | "todo.review.set" => {
                let name = match id { "todo.block" => "blocked", "todo.reminder.set" => "reminder", "todo.description" => "description", "todo.next.set" => "next", "todo.url.set" => "url", "todo.links.set" => "links", _ => "review" };
                self.edit_todo_field(header, first, name);
            }
            "todo.assign" => if let Some(path) = paths.first().cloned() {
                self.effects.push(Effect::Choose(crate::palette::Chooser { caption: "Assign".into(), placeholder: "Search".into(), action: crate::palette::Choice::Assign { path } }));
            },
            "todo.calendar.block" | "todo.calendar.link" => if let Some(path) = paths.first().cloned() { self.effects.push(Effect::Calendar { path, block: id == "todo.calendar.block" }) },
            "item.message-assignee" => if let Some(item) = if header { Some(self.header.item.clone()) } else { first.and_then(|i| self.lines[i].row.item().cloned()) } { self.effects.push(Effect::Message(item)) },
            "item.copy" | "item.copy-links" | "item.copy-rendered" => self.copy_rows(targets, id),
            "item.cut" => self.cut_rows(answer.cut["rows"].clone()),
            "item.paste" | "item.paste-below" | "item.paste-above" | "item.paste-inside" | "item.paste-symlink-below" | "item.paste-symlink-above" | "item.paste-symlink-inside" => self.paste(targets, id),
            "trash.open" => self.open_trash(),
            "file.add" => { let parent = self.spec.path.clone(); self.effects.push(Effect::AddFiles(parent)) }
            "comment.add" => {
                let item = if header { Some(self.header.item.clone()) } else { first.and_then(|i| self.lines[i].row.item().cloned()) };
                let (path, directory) = match &item {
                    Some(item) if item["entryKind"] == "symlink" => (item["path"].as_str().unwrap_or_default().to_owned(), page::is_directory(item)),
                    Some(item) => (if header { self.spec.path.clone() } else { first.map(|i| self.lines[i].row.path.clone()).unwrap_or_default() }, page::is_directory(item)),
                    None => (first.map(|i| self.lines[i].row.path.clone()).unwrap_or_default(), false),
                };
                if let Some((path, about)) = crate::comments::target(&path, directory) { self.effects.push(Effect::Comment { path, about }) }
            }
            "todo.open-url" => if let Some(url) = self.todo_of(header, first).and_then(|item| item["frontmatter"]["url"].as_str().map(str::to_owned)) { self.effects.push(Effect::OpenUrl(url)) },
            "todo.copy-url" => if let Some(url) = self.todo_of(header, first).and_then(|item| item["frontmatter"]["url"].as_str().map(str::to_owned)) { self.effects.push(Effect::Copy(url)) },
            "nav.reveal-target" => if let Some(path) = first.and_then(|i| self.lines[i].row.target()) { self.open(&path.rsplit_once('/').map_or(String::new(), |(parent, _)| parent.to_owned())) },
            "nav.todos" | "nav.views" | "nav.notes" => {
                let name = match id { "nav.todos" => "todoParent", "nav.views" => "viewParent", _ => "notesParent" };
                if let Some(path) = self.conn.destination(name) { self.open(&path); }
            }
            "item.show-as-content" | "item.show-as-file" => {
                let display = if id == "item.show-as-content" { "content" } else { "file" };
                self.write("write", move |worker| { let paths: Vec<String> = paths.iter().map(|name| worker.resolve(name)).collect(); worker.client.call("/display/set", json!({ "paths": paths, "display": display })) });
            }
            "view.markdown-display" => {
                let display = if answer.label(id) == "Show Markdown as content here" { "content" } else { "file" };
                let path = self.spec.path.clone();
                self.write("write", move |worker| worker.client.call("/display/set-default", json!({ "path": path, "display": display })));
            }
            "item.add-field" => self.choose_field(header, first),
            "item.add-inside" => {
                if let Some(i) = first && !self.lines[i].row.expanded { self.toggle_expanded(i); }
                self.create_with(id, targets);
            }
            "item.add-to-section" => self.create_with(id, targets),
            "item.create-text" | "item.create-heading" | "item.create-todo" | "item.create-folder" | "item.create-file" | "item.create-note" | "query.create" | "directory.item-picker" | "directory.link-from" =>
                self.create_with(id, targets),
            "item.quick-note" => self.quick_note(),
            "item.rename-file" => if let Some(i) = first { let path = self.lines[i].row.path.clone(); self.open(&path); self.focus_title = true; },
            "selection.row" => if let Some(i) = first { self.toggle_picked(i) },
            "selection.through" => if let Some(i) = first { self.select_through(i) },
            "selection.section" => if let Some(i) = first { self.select_section(i) },
            "index.refresh" => self.write("refresh", |worker| worker.client.call("/index/refresh", json!({}))),
            "workspace.migrate" => self.effects.push(Effect::Migrations),
            "comment.copy-link" => self.run_subject(targets, id),
            "link.open" => if let Some(url) = self.linked_item(header, first).and_then(|item| ["link", "assignee"].iter().find_map(|key| item[*key]["details"]["open"].as_str().map(str::to_owned))) { self.effects.push(Effect::OpenUrl(url)) },
            "link.mark-read" => {
                let reads: Vec<(String, Value)> = if header { vec![self.header.item.clone()] } else { lines.iter().filter_map(|i| self.lines[*i].row.item().cloned()).collect() }.iter()
                    .filter_map(|item| ["assignee", "link"].iter().map(|key| &item[*key]["details"]).find(|details| details["unread"].is_object()).map(|details| (details["uri"].as_str().unwrap_or_default().to_owned(), details["unread"]["at"].clone()))).collect();
                self.write("write", move |worker| {
                    for (uri, at) in &reads { worker.client.call("/link/mark-read", json!({ "uri": uri, "at": at }))?; }
                    Ok(json!({}))
                });
            }
            other => if answer.commands.get(other).is_some_and(|command| command.plugin.is_some()) { self.effects.push(Effect::Plugin { command: other.to_owned(), paths }) },
        }
    }

    /// What an agent or comment command opens or copies, from `ori-view` (`subject`): the URL goes to the browser or the app
    /// that owns it; the agent's main action runs as itself.
    fn run_subject(&mut self, targets: &Targets, id: &str) {
        let (spec, keys, command) = (self.spec.clone(), targets.keys.clone(), id.to_owned());
        let targets = targets.clone();
        self.run("commands", move |worker| crate::creation::ask(worker, &spec, json!({ "kind": "subject", "command": command, "keys": keys })), move |tab, subject, _| {
            let subject = match subject { Ok(subject) => subject, Err(error) => { tab.status = Status::error(error); return } };
            if let Some(main) = subject["command"].as_str() {
                let main = main.to_owned();
                return tab.ask_commands(targets, false, move |tab, targets, answer| if answer.available(&main) { tab.run_command(&targets, &main, &answer) });
            }
            if let Some(text) = subject["text"].as_str() { tab.effects.push(Effect::Copy(text.to_owned())); }
            if let Some(url) = subject["url"].as_str() { tab.effects.push(Effect::OpenUrl(url.to_owned())); }
        });
    }

    /// Add field…: the fields the opened item or an expanded todo has no value for, in a menu (web's `chooseField`); on a row,
    /// the todo opens with the picked field's editor.
    fn choose_field(&mut self, header: bool, first: Option<usize>) {
        if header { let names = self.header.unset.clone(); self.effects.push(Effect::AddField { names, row: None }); return; }
        let Some(i) = first else { return };
        let (Some(item), uid) = (self.lines[i].row.item().cloned(), self.lines[i].uid) else { return };
        let (base, depth) = (format!("field:{}", self.lines[i].row.key), self.lines[i].row.depth + 1);
        self.run("commands", move |worker| {
            let options = worker.options.clone().unwrap_or_default();
            let block: Value = serde_json::from_str(&worker.store.view().field_block(&item.to_string(), &options, &base, depth, false)?).map_err(|error| error.to_string())?;
            Ok::<_, String>(block["unset"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect::<Vec<_>>())
        }, move |tab, names, _| match names {
            Ok(names) => tab.effects.push(Effect::AddField { names, row: Some(uid) }),
            Err(error) => tab.status = Status::error(error),
        });
    }

    /// The field picked from Add field…'s menu, on the opened item or the row it was asked on.
    pub fn add_picked_field(&mut self, row: Option<u64>, name: &str) {
        if self.place_picked_field(name) { return; }
        match row.and_then(|uid| self.index_of_uid(uid)) {
            Some(i) => self.edit_todo_field(false, Some(i), name),
            None => self.edit_todo_field(true, None, name),
        }
    }

    /// Quick note (NEW-10): an empty Markdown note named for now at the end of the notes destination, opened.
    fn quick_note(&mut self) {
        let parent = self.conn.destination("notesParent").unwrap_or_default();
        let name = chrono::Local::now().format("%Y-%m-%d-%H-%M-%S%z.md").to_string();
        self.run("create", move |worker| worker.client.call("/file/create", json!({ "parentPath": parent, "name": name, "body": "", "position": "end" })).and_then(|answer| crate::client::path_of(&answer)), |tab, created, _| match created {
            Ok(path) => tab.open(&path),
            Err(error) => tab.status = Status::error(error),
        });
    }

    /// The todo a command on the header or a row acts on.
    fn linked_item(&self, header: bool, first: Option<usize>) -> Option<Value> {
        if header { return Some(self.header.item.clone()); }
        first.and_then(|i| self.lines[i].row.item().cloned())
    }

    fn todo_of(&self, header: bool, first: Option<usize>) -> Option<Value> {
        if header { return (self.header.item["type"] == "todo").then(|| self.header.item.clone()); }
        first.and_then(|i| self.lines[i].row.todo().and(self.lines[i].row.item()).cloned())
    }

    /// Opens a todo field's editor: the header's drawer on the opened todo, or the field rows of an expanded row.
    pub(crate) fn edit_todo_field(&mut self, header: bool, first: Option<usize>, name: &str) {
        if header {
            if !self.metadata_open() { self.toggle_metadata(); }
            let item = self.header.item.clone();
            let key = self.header.fields.iter().find(|row| matches!(&row.kind, page::Kind::Field { name: field, .. } if field == name)).map(|row| row.key.clone());
            match key { Some(key) => self.edit_field(&key, name, &item), None => self.add_field(name) }
        } else if let Some(i) = first && let Some(path) = self.lines[i].row.target() {
            self.open(&path);
            self.pending_field = Some(name.to_owned());
        }
    }

    /// Move to, Move and leave link, or Add to (`link-into`) a chosen folder or todo, at its end (Add to at its top), as web's
    /// `MoveSheet` does; the destination opens if it is folded on the page.
    /// Move to… on rows that do not all live in the page (ORI-213): `ori-view`'s plan, as one `/view/move`.
    pub fn move_rows_into(&mut self, rows: Value, destination: String) {
        self.clear_selection();
        self.run("place", move |worker| worker.client.call("/view/move", json!({ "rows": rows, "parentPath": destination, "position": "end" })), |tab, answer, _| {
            match answer {
                Ok(answer) => tab.status = answer["message"].as_str().unwrap_or_default().to_owned().into(),
                Err(error) => tab.status = Status::error(error),
            }
            tab.reload();
        });
    }

    pub fn place_into(&mut self, operation: &'static str, paths: Vec<String>, destination: String) {
        self.clear_selection();
        self.write("place", move |worker| match operation {
            "link-into" => paths.iter().try_fold(json!(null), |_, target| worker.client.call("/symlink/create", json!({ "parentPath": destination, "targetPath": target, "name": target.rsplit('/').next(), "position": "top" }))),
            "move-and-leave-link" => { let paths: Vec<String> = paths.iter().map(|path| worker.resolve(path)).collect(); worker.client.call("/move-and-leave-links", json!({ "paths": paths, "parentPath": destination, "position": "end" })) }
            _ => { let paths: Vec<String> = paths.iter().map(|path| worker.resolve(path)).collect(); worker.client.call("/move-many", json!({ "paths": paths, "parentPath": destination, "position": "end" })) }
        });
    }

    /// Sets or clears the todo that `path` waits on, keeping its reason, as web's `setTodoBlockedBy`.
    pub fn set_blocker(&mut self, path: String, blocker: Option<String>) {
        self.write("write", move |worker| {
            let path = worker.resolve(&path);
            let todo = worker.client.call("/get", json!({ "path": path }))?;
            let mut blocked = json!({});
            if let Some(reason) = todo["frontmatter"]["blocked"]["reason"].as_str().filter(|reason| !reason.is_empty()) { blocked["reason"] = json!(reason); }
            if let Some(blocker) = blocker { blocked["by"] = json!(blocker); }
            let blocked = if blocked.as_object().is_some_and(|blocked| blocked.is_empty()) { Value::Null } else { blocked };
            worker.client.call("/todo/update", json!({ "path": path, "patch": { "blocked": blocked } }))
        });
    }

    /// The blocker chooser on a todo (web's `BlockerChooser`), from its Blocked field.
    pub fn choose_blocker(&mut self, item: &Value) {
        let path = item["path"].as_str().unwrap_or_default().to_owned();
        let current = item["frontmatter"]["blocked"]["by"].as_str().map(str::to_owned);
        self.effects.push(Effect::Choose(crate::palette::Chooser { caption: "Choose the todo this one waits on.".into(), placeholder: "Search todos".into(), action: crate::palette::Choice::Blocker { path, current } }));
    }

    /// A write a command makes, then a rebuild; a failure shows in the toast.
    pub fn write(&mut self, label: &'static str, work: impl FnOnce(&mut Worker) -> Result<Value> + Send + 'static) {
        self.run(label, work, |tab, written, _| {
            if let Err(error) = written { tab.status = Status::error(error); }
            tab.reload();
        });
    }
}

/// What a command asks of the window, which a tab cannot do itself: the clipboard, the browser, a sheet or a menu.
pub enum Effect { Comment { path: String, about: Option<String> }, TrashPreview(crate::trash::Preview), DeleteFailed { error: String, ids: Vec<String> }, CloseSheet, SheetError(String), AddFiles(String), Copy(String), OpenUrl(String), Help, Settings, Palette, Choose(crate::palette::Chooser), Status { paths: Vec<String>, current: String, anchor: Option<String> }, Schedule { paths: Vec<String>, items: Vec<Value> }, Message(Value), Plugin { command: String, paths: Vec<String> }, Calendar { path: String, block: bool }, Query { path: String, field: &'static str, item: Value }, Facets(crate::queries::Facets), AddField { names: Vec<String>, row: Option<u64> }, Migrations, MigrationStatus(Result<Value>) }
