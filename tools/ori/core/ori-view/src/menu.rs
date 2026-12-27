//! The menu a row or selection opens, and the phone sheet that projects it (PA-02): which commands it lists, in which groups and submenus, and the tiles and rows a short sheet keeps.
//! PA-02: web desktop and the native desktop app open a compact menu; web phone and iOS a long-press sheet of at most nine commands, the rest under More. Why: ORI-23, ORI-55, ORI-66, ORI-67, ORI-115. Reason: touch has no hover or spare space.
//! Entries are command ids, or named submenus and client-filled slots; each client draws them with its own icons, keys and handlers.

use crate::catalogue;
use crate::commands::{Cx, Eval, Input, Target};
use crate::json::item_type;
use crate::rows::{display_kind, display_title, DisplayKind, Row};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;

/// A row of a menu: a command (`id`, with its label, hint and current flag resolved), or a named submenu, or a slot the client fills.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Entry {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub current: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub destructive: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub divider: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// A row the client fills, by name: it is no command.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slot: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<Entry>>,
    /// Folds `children` under this row, which stands for no submenu of its own.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub expand: bool,
    /// Set on a command the menu keeps though it does not apply, with the reason running it gives.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// Set on a row of More's list: its label with the path of the submenu it came from.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub family: Option<String>,
    /// A plugin command's group, which picks its section of a phone sheet's More list.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
}

pub struct Menu {
    pub title: Option<String>,
    pub entries: Vec<Entry>,
    pub phone_kind: Option<String>,
    pub unlisted: Vec<String>,
    phone: Option<Phone>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Phone {
    pub strip: Vec<Entry>,
    pub rows: Vec<Entry>,
    pub more: Vec<Section>,
    pub pinned: Vec<Entry>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Section {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub actions: Vec<Entry>,
}

impl Menu {
    pub fn menu_json(&self) -> Value {
        json!({ "title": self.title, "entries": self.entries.iter().map(compact).collect::<Vec<_>>() })
    }

    pub fn phone_json(&self) -> Value {
        serde_json::to_value(&self.phone).unwrap_or(Value::Null)
    }
}

/// A command's entry names only its id; anything else keeps what the client needs to draw it.
fn compact(entry: &Entry) -> Value {
    if entry.id.is_some() && entry.reason.is_none() {
        return if entry.divider { json!({ "id": entry.id, "divider": true }) } else { json!({ "id": entry.id }) };
    }
    let mut out = serde_json::Map::new();
    let mut put = |key: &str, value: Value| {
        out.insert(key.to_string(), value);
    };
    if let Some(id) = &entry.id {
        put("id", json!(id));
    }
    put("label", json!(entry.label));
    if let Some(hint) = &entry.hint {
        put("hint", json!(hint));
    }
    if let Some(icon) = &entry.icon {
        put("icon", json!(icon));
    }
    if let Some(slot) = &entry.slot {
        put("slot", json!(slot));
    }
    if let Some(reason) = &entry.reason {
        put("reason", json!(reason));
    }
    if entry.divider {
        put("divider", json!(true));
    }
    if entry.expand {
        put("expand", json!(true));
    }
    if let Some(children) = &entry.children {
        put("children", json!(children.iter().map(compact).collect::<Vec<_>>()));
    }
    Value::Object(out)
}

// ---- web's composition helpers, over entries

/// Joins non-empty groups, marking where each one starts.
pub fn groups(lists: Vec<Vec<Entry>>) -> Vec<Entry> {
    lists.into_iter().filter(|list| !list.is_empty()).enumerate().flat_map(|(index, list)| list.into_iter().enumerate().map(move |(position, mut entry)| {
        if position == 0 && index > 0 {
            entry.divider = true;
        }
        entry
    })).collect()
}

/// A nested list; a single entry is shown inline instead.
pub fn submenu(label: &str, children: Vec<Entry>, icon: &str) -> Vec<Entry> {
    if children.len() <= 1 {
        return children.into_iter().map(|mut child| {
            if child.id.is_none() && child.icon.is_none() {
                child.icon = Some(icon.to_string());
            }
            child
        }).collect();
    }
    vec![Entry { label: label.to_string(), icon: Some(icon.to_string()), children: Some(children), ..Entry::default() }]
}

/// Less-used commands, folded under one More row.
pub fn more(lists: Vec<Vec<Entry>>) -> Vec<Entry> {
    let children = groups(lists);
    if children.len() <= 1 {
        return children;
    }
    vec![Entry { label: "More".into(), icon: Some("more".into()), expand: true, children: Some(children), ..Entry::default() }]
}

const TODO_QUICK: [&str; 4] = ["todo.schedule.today", "todo.schedule.tomorrow", "todo.schedule.later", "item.complete"];
const TODO_WEEKS: [&str; 2] = ["todo.schedule.this-weekend", "todo.schedule.next-week"];
const TODO_DATES: [&str; 5] = ["todo.schedule.today", "todo.schedule.tomorrow", "todo.schedule.later", "todo.schedule.this-weekend", "todo.schedule.next-week"];
const TODO_SCHEDULE_FORMS: [&str; 3] = ["todo.reminder.set", "todo.calendar.block", "todo.calendar.link"];
const TODO_FIELDS: [&str; 8] = ["todo.schedule.set", "todo.schedule.clear", "todo.reminder.set", "todo.calendar.block", "todo.calendar.link", "todo.status", "todo.block", "todo.unblock"];
const TODO_LINKS: [&str; 2] = ["todo.open-url", "todo.copy-url"];
const TODO_AGENT: [&str; 5] = ["todo.assign", "todo.copy-agent-title", "todo.clear-assignee", "agent.open", "link.copy"];
const LINK_UNLISTED: [&str; 2] = ["link.open", "link.details"];
const DISPLAYS: [&str; 2] = ["item.show-as-content", "item.show-as-file"];
const ARRANGE: [&str; 4] = ["item.reorder-up", "item.reorder-down", "item.indent", "item.outdent"];
const SHIFTS: [&str; 2] = ["text.shift-right", "text.shift-left"];
const PASTES: [&str; 6] = ["item.paste-above", "item.paste-symlink-above", "item.paste-below", "item.paste-symlink-below", "item.paste-inside", "item.paste-symlink-inside"];

struct Make<'a, 'b> {
    cx: &'a Cx<'b>,
    evals: &'a [(String, Eval)],
}

impl Make<'_, '_> {
    fn eval(&self, id: &str) -> &Eval {
        &self.evals.iter().find(|(candidate, _)| candidate == id).expect("a catalogued command").1
    }

    /// PA-07: web desktop drags (also from the hover handle, Alt-drag to link) and has Move up, Move down, Indent, Outdent and Shift text in its menus; touch clients (web phone, iOS) only drag, and their menus leave those out, though the keys still run them. Why: ORI-48, ORI-55. Reason: touch reorders by drag and a long-press sheet has little room.
    fn offered(&self, id: &str) -> bool {
        self.cx.client.input != Input::Touch || !(ARRANGE.contains(&id) || SHIFTS.contains(&id))
    }

    /// The commands among `ids` that apply to the targets, in that order, as menu rows.
    fn act(&self, ids: &[&str]) -> Vec<Entry> {
        ids.iter().filter(|id| self.offered(id) && self.eval(id).available).map(|id| self.entry(id)).collect()
    }

    fn entry(&self, id: &str) -> Entry {
        let eval = self.eval(id);
        Entry { id: Some(id.to_string()), label: eval.label.clone(), hint: eval.hint.clone(), current: eval.current, destructive: eval.destructive.unwrap_or_else(|| catalogue::find(id).is_some_and(|command| command.destructive)), icon: eval.icon.clone(), group: eval.group.clone(), ..Entry::default() }
    }

    /// The plugin commands that apply to the targets, in the order the plugins registered them; those that name a submenu sit in it, where its first one would be.
    fn plugin(&self) -> Vec<Entry> {
        let applying: Vec<&(String, Eval)> = self.evals.iter().filter(|(_, eval)| eval.plugin.is_some() && eval.available).collect();
        let mut entries = vec![];
        let mut seen: HashSet<&str> = HashSet::new();
        for (id, eval) in &applying {
            let Some(label) = eval.submenu.as_deref() else {
                entries.push(self.entry(id));
                continue;
            };
            if !seen.insert(label) {
                continue;
            }
            let children: Vec<Entry> = applying.iter().filter(|(_, other)| other.submenu.as_deref() == Some(label)).map(|(id, _)| self.entry(id)).collect();
            if children.len() == 1 {
                entries.extend(children);
            } else {
                entries.push(Entry { label: label.to_string(), icon: children[0].icon.clone(), children: Some(children), ..Entry::default() });
            }
        }
        entries
    }

    fn slot(&self, slot: &str, label: &str) -> Entry {
        Entry { label: label.to_string(), slot: Some(slot.to_string()), ..Entry::default() }
    }
}

#[derive(Default)]
struct TypeCommands {
    lead: Vec<Entry>,
    agent: Option<Vec<Entry>>,
    fields: Vec<Entry>,
    extra: Vec<Entry>,
    main: Vec<Entry>,
    section: Vec<Entry>,
    links: Vec<Entry>,
    unlisted: Vec<String>,
}

fn ids(entries: &[Entry]) -> Vec<String> {
    entries.iter().filter_map(|entry| entry.id.clone()).collect()
}

fn item_type_commands(make: &Make, value: &Value) -> TypeCommands {
    if item_type(value) == "todo" {
        let schedule = make.act(&["todo.schedule.set"]).into_iter().next();
        let dates = groups(vec![make.act(&TODO_DATES), schedule.iter().cloned().map(|mut entry| { entry.hint = None; entry }).chain(make.act(&["todo.schedule.clear"])).collect(), make.act(&TODO_SCHEDULE_FORMS)]);
        let mut fields = vec![];
        if !dates.is_empty() {
            fields.push(Entry { label: "Schedule".into(), icon: Some("calendar".into()), hint: schedule.as_ref().and_then(|schedule| schedule.hint.clone()), children: Some(dates), ..Entry::default() });
        }
        fields.extend(make.act(&["todo.block", "todo.unblock"]));
        return TypeCommands { agent: Some(make.act(&["item.message-assignee", "link.mark-read"])), fields, extra: make.act(&["item.complete", "todo.status"]), links: make.act(&TODO_LINKS), unlisted: ids(&make.act(&TODO_AGENT)), ..TypeCommands::default() };
    }
    if crate::json::get(crate::json::get(value, "link"), "target").get("kind").and_then(Value::as_str) == Some("ori-heading") {
        return TypeCommands { main: make.act(&["view.zoom-in"]), ..TypeCommands::default() };
    }
    TypeCommands::default()
}

fn copy_as(make: &Make) -> Vec<Entry> {
    submenu("Copy as", make.act(&["item.copy-rendered", "item.copy-links"]), "copy")
}

fn paste(make: &Make) -> Vec<Entry> {
    submenu("Paste", make.act(&PASTES), "paste")
}

fn insert(make: &Make, entry_row: bool) -> Vec<Entry> {
    let mut children = make.act(&["item.insert-above", "item.insert-below"]);
    if entry_row {
        children.extend([
            make.slot("link-item-above", "Link to item above…"),
            make.slot("link-item-below", "Link to item below…"),
            make.slot("link-from-above", "Link from… above"),
            make.slot("link-from-below", "Link from… below"),
        ]);
    }
    submenu("Insert", children, "plus")
}

fn arrange(make: &Make) -> Vec<Entry> {
    let ids: Vec<&str> = ARRANGE.iter().chain(SHIFTS.iter()).copied().collect();
    submenu("Arrange", make.act(&ids), "arrange")
}

fn single_phone_kind(target: &Target) -> String {
    if let Some(text) = target.text_view() {
        return if text.heading_level.is_some() { "heading" } else { "text" }.into();
    }
    let view = target.item_view().expect("an item row");
    item_phone_kind(view.value, view.symlink).into()
}

pub fn item_phone_kind(item: &Value, symlink: bool) -> &'static str {
    let done = matches!(crate::json::text(crate::json::frontmatter(item), "status").map(str::to_lowercase).as_deref(), Some("done" | "closed"));
    if item_type(item) == "todo" {
        return if done { "todo-done" } else { "todo" };
    }
    if crate::json::get(crate::json::get(item, "link"), "details").is_object() {
        return "provider-link";
    }
    if symlink || matches!(item_type(item), "link" | "symlink") {
        return "link";
    }
    if crate::json::is_directory(item) && item_type(item) != "error" {
        return "folder";
    }
    if display_kind(item) == Some(DisplayKind::Image) { "image" } else { "file" }
}

/// Remove, and Delete beside it where it does something else, such as on a link whose target Remove also takes off the page.
fn removing(make: &Make) -> Vec<Entry> {
    let differs = crate::commands::delete_differs(make.cx);
    make.act(if differs { &["item.remove", "item.delete"] } else { &["item.remove"] })
}

fn comment_menu(make: &Make, target: &Target) -> Menu {
    let view = target.item_view().expect("an item row");
    let result = view.directory_path.is_none() && matches!(&target.row, Row::Item { comments_of: None, .. });
    let mut first = make.act(&["item.open", "comment.copy-link"]);
    if result {
        first.extend(make.act(&["item.copy"]));
    }
    let entries = groups(vec![first, make.act(&["selection.row", "selection.through"]), removing(make)]);
    finish(Some(display_title(view.value)), entries, Some("comment".into()), vec![])
}

fn single_menu(make: &Make, target: &Target) -> Menu {
    let item = target.item_view();
    let text = target.text_view();
    if item.as_ref().is_some_and(|view| item_type(view.value) == "comment" && !view.symlink) {
        return comment_menu(make, target);
    }
    let typed = match (&item, &text) {
        (Some(view), _) => item_type_commands(make, view.value),
        (_, Some(_)) => TypeCommands {
            lead: make.act(&["item.edit-text", "item.convert-text-to-todo", "item.turn-into-heading"]),
            section: if text.as_ref().is_some_and(|text| text.heading_level.is_some()) { make.act(&["view.zoom-in", "item.fold-section", "item.add-to-section", "selection.section"]) } else { vec![] },
            links: make.act(&["directory.open-inline-link"]),
            ..TypeCommands::default()
        },
        _ => TypeCommands::default(),
    };
    let rename = make.act(&[if text.is_some() { "item.rename-file" } else { "item.edit" }]);
    let toggle = if item.is_some() { make.act(&["item.expand", "item.collapse"]) } else { vec![] };
    let own: &[&str] = if typed.agent.is_some() { &["item.move-to", "item.symlink-in", "item.copy"] } else { &["item.move-to", "item.symlink-in", "item.copy", "item.message-assignee", "link.mark-read"] };
    let agent_fields: Vec<Entry> = typed.agent.iter().flatten().cloned().chain(typed.fields.iter().cloned()).collect();
    let entry_row = text.is_some() || item.as_ref().is_some_and(|view| view.directory_path.is_some());
    let more_entries = more(vec![
        [typed.extra.clone(), make.act(&["item.cut"]), toggle, make.act(&["item.add-inside"])].concat(),
        [if item.is_some() { make.act(&["item.expand-subtree", "item.collapse-subtree"]) } else { vec![] }, copy_as(make), paste(make)].concat(),
        [insert(make, entry_row), make.act(&["item.add-field"]), arrange(make), make.act(&["item.move-and-leave-links"]), make.act(&["item.favourite", "query.add", "query.remove"]), typed.links.clone(), make.act(&["comment.add"]), make.act(&["nav.reveal", "nav.reveal-target"])].concat(),
    ]);
    let entries = groups(vec![
        typed.lead.clone(),
        agent_fields,
        [make.act(&["item.open", "item.open-to-right"]), rename, make.act(own), typed.main.clone(), make.act(&DISPLAYS), make.act(&["selection.row", "selection.through"])].concat(),
        typed.section.clone(),
        make.plugin(),
        more_entries,
        removing(make),
    ]);
    if let Some(text) = &text {
        let title = crate::commands::presented_text(text.raw_text);
        return finish(Some(if title.is_empty() { "Blank text item".into() } else { title }), entries, Some(if text.heading_level.is_some() { "heading" } else { "text" }.into()), vec![]);
    }
    let view = item.expect("an item row");
    let unlisted = typed.unlisted.into_iter().chain(ids(&make.act(&LINK_UNLISTED))).collect();
    finish(Some(display_title(view.value)), entries, Some(single_phone_kind(target)), unlisted)
}

fn field_menu(make: &Make, target: &Target) -> Menu {
    let field = target.field_view().expect("a field row");
    let edit: &[&str] = if field.value.is_none() && field.name != "location" { &["item.edit"] } else { &["item.open", "item.edit"] };
    let entries = groups(vec![
        make.act(edit),
        make.act(&["item.copy", "item.cut"]),
        make.act(&["item.expand", "item.collapse"]),
        make.act(&["item.insert-above", "item.insert-below", "item.reorder-up", "item.reorder-down"]),
        make.act(&["item.remove"]),
    ]);
    let title = match field.value {
        None => Some(field.label.to_string()),
        Some((_, _, value)) if field.name == "links" => Some(value.to_string()),
        Some(_) => None,
    };
    let unlisted = ids(&make.act(&["item.add-field"]));
    Menu { title, entries, phone_kind: None, unlisted, phone: None }
}

fn selection_menu(make: &Make) -> Menu {
    let cx = make.cx;
    let targets_are_todos = cx.targets.iter().all(|target| target.item_view().is_some_and(|view| item_type(view.value) == "todo"));
    let keys = &cx.keys;
    let run = keys.first().is_some_and(|first| cx.placement.is_run(keys, first));
    let structural = cx.targets.iter().all(|target| {
        let placed = target.item_view().is_some_and(|view| view.directory_path.is_some() && matches!(&target.row, Row::Item { .. })) || target.text_view().is_some();
        placed
    });
    let result_selection = cx.targets.iter().all(|target| matches!(&target.row, Row::Item { directory_path: None, comments_of: None, .. }));
    let placed: Vec<&Target> = cx.targets.iter().filter(|target| target.item_view().is_some() || target.text_view().is_some()).collect();
    let hosts: Vec<Option<(bool, Option<String>)>> = placed.iter().map(|target| cx.placement.host_state(target.key())).collect();
    let query_list = placed.len() == cx.targets.len() && hosts.first().is_some_and(|host| host.as_ref().is_some_and(|(merged, _)| *merged));
    let reorderable = structural || result_selection || query_list;
    let groups_seen: HashSet<Option<String>> = hosts.iter().map(|host| host.as_ref().and_then(|(_, group)| group.clone())).collect();
    let one_group = !reorderable || groups_seen.len() <= 1;
    let mut arrange_entries: Vec<Entry> = vec![];
    for id in ARRANGE {
        let reorder = id == "item.reorder-up" || id == "item.reorder-down";
        let eligible = if reorder { reorderable } else { structural };
        if !eligible || !make.offered(id) {
            continue;
        }
        if run && (one_group || !reorder) {
            arrange_entries.extend(make.act(&[id]));
        } else {
            let eval = make.eval(id);
            arrange_entries.push(Entry { id: Some(id.to_string()), label: format!("{} ({})", catalogue::name(id, false), if run { "within one group" } else { "needs adjacent rows" }), reason: Some(eval.reason.clone().unwrap_or_else(|| format!("{} is unavailable here", eval.label.replacen('…', "", 1)))), ..Entry::default() });
        }
    }
    arrange_entries.extend(make.act(&SHIFTS));
    let entries = groups(vec![
        make.act(&TODO_QUICK),
        make.act(&TODO_FIELDS),
        make.act(&["item.move-to", "item.symlink-in", "item.copy", "item.cut", "item.show-as-content", "item.show-as-file", "item.convert-text-to-todo"]),
        make.plugin(),
        more(vec![[make.act(&TODO_WEEKS), copy_as(make), paste(make), submenu("Arrange", arrange_entries, "arrange"), make.act(&["item.move-and-leave-links"])].concat()]),
        removing(make),
    ]);
    finish(Some(format!("{} selected", cx.targets.len())), entries, Some(if targets_are_todos { "todo-selection" } else { "selection" }.into()), vec![])
}

fn finish(title: Option<String>, entries: Vec<Entry>, kind: Option<String>, unlisted: Vec<String>) -> Menu {
    let phone = kind.as_deref().map(|kind| phone_menu(kind, &entries));
    Menu { title, entries, phone_kind: kind, unlisted, phone }
}

/// The menu of the targets: a field row's own, a selection's when `selection` is set, else one row's; none when there is no such menu (a page, or a row of no menu).
pub fn build(cx: &Cx, evals: &[(String, Eval)], selection: bool) -> Option<Menu> {
    let make = Make { cx, evals };
    let first = cx.targets.first()?;
    if cx.targets.len() == 1 && first.field_view().is_some() {
        return Some(field_menu(&make, first));
    }
    if cx.targets.iter().any(|target| target.item_view().is_none() && target.text_view().is_none()) {
        return None;
    }
    let mut menu = if selection {
        selection_menu(&make)
    } else if cx.targets.len() == 1 {
        single_menu(&make, first)
    } else {
        return None;
    };
    if make.eval("item.delete").available && !menu.entries.iter().any(|entry| entry.id.as_deref() == Some("item.delete")) {
        menu.unlisted.push("item.delete".into());
    }
    Some(menu)
}

// ---- the phone sheet

const STRIP_LIMIT: usize = 4;
const ROW_LIMIT: usize = 5;

const DATES: [&str; 4] = ["todo.schedule.today", "todo.schedule.tomorrow", "todo.schedule.later", "todo.schedule.set"];
const ROW_ROWS: [&str; 6] = ["item.edit", "item.message-assignee", "selection.row", "item.rename-file", "item.copy", "item.move-to"];
const PAGE_ROWS: [&str; 6] = ["item.message-assignee", "item.edit", "item.rename-file", "Edit link…", "item.copy", "item.move-to"];
const ROW_ONLY: [&str; 3] = ["item.open", "item.show-as-content", "item.show-as-file"];
const PAGE_LEAD: [&str; 1] = ["query.edit"];
const PAGE_TAIL: [&str; 3] = ["history.undo", "View as", "Group by"];

/// An item type's tiles, the only part of its sheet that differs between types.
fn tiles(kind: &str) -> Vec<&'static str> {
    match kind {
        "todo" => DATES.to_vec(),
        "todo-done" => vec!["item.complete", "todo.schedule.set"],
        "text" => vec!["item.edit-text", "item.open", "item.convert-text-to-todo", "item.copy-rendered"],
        "heading" => vec!["item.edit-text", "item.fold-section", "view.zoom-in", "item.add-to-section"],
        "folder" => vec!["item.open", "item.add-inside", "item.favourite"],
        "file" => vec!["item.open", "item.show-as-content", "item.show-as-file", "item.copy-rendered"],
        "image" => vec!["item.open", "item.show-as-content", "item.show-as-file"],
        "provider-link" => vec!["item.open"],
        "link" => vec!["item.open", "nav.reveal-target"],
        _ => vec![],
    }
}

/// Sheets with no item type: comments, selections, trash, and pages that are not an item's.
fn own(kind: &str) -> Option<(Vec<&'static str>, Vec<&'static str>)> {
    Some(match kind {
        "comment" => (vec!["item.open", "comment.copy-link"], vec!["selection.row"]),
        "todo-selection" => (DATES.to_vec(), vec!["todo.status", "item.move-to"]),
        "selection" => (vec!["item.copy", "item.cut"], vec!["item.move-to"]),
        "trash" => (vec!["Restore", "Reveal original folder"], vec![]),
        "page-root" => (vec!["trash.open", "settings.workspace"], vec!["View as", "Group by", "history.undo"]),
        "page-comment" => (vec!["comment.copy-link"], vec!["nav.parent", "history.undo"]),
        "page-section" => (vec!["item.edit-text", "item.add-to-section"], PAGE_ROWS.to_vec()),
        _ => return None,
    })
}

fn slots_for(kind: &str) -> (Vec<&'static str>, Vec<&'static str>) {
    if let Some(slots) = own(kind) {
        return slots;
    }
    match kind.strip_prefix("page-") {
        None => (tiles(kind), ROW_ROWS.to_vec()),
        Some(item) => (PAGE_LEAD.iter().copied().chain(tiles(item).into_iter().filter(|entry| !ROW_ONLY.contains(entry))).chain(PAGE_TAIL.iter().copied()).collect(), PAGE_ROWS.to_vec()),
    }
}

struct Flat {
    entry: Entry,
    label: String,
    leaf: String,
}

fn flatten(entries: &[Entry], prefix: &str, keep: &dyn Fn(&Entry) -> bool, out: &mut Vec<Flat>) {
    for entry in entries {
        match &entry.children {
            Some(children) if !keep(entry) => flatten(children, &if entry.expand { prefix.to_string() } else { format!("{prefix}{}: ", entry.label) }, keep, out),
            _ => out.push(Flat { entry: Entry { divider: false, ..entry.clone() }, label: format!("{prefix}{}", entry.label), leaf: entry.label.clone() }),
        }
    }
}

fn is_entry(flat: &Flat, name: &str) -> bool {
    match &flat.entry.id {
        Some(id) => id == name,
        None => flat.leaf == name,
    }
}

/// A kept submenu's row names what it is set to.
fn with_current_choice(mut entry: Entry) -> Entry {
    if let Some(current) = entry.children.as_ref().and_then(|children| children.iter().find(|child| child.hint.as_deref() == Some("Current"))) {
        entry.hint = Some(current.label.clone());
    }
    entry
}

const SECTION_ORDER: [&str; 9] = ["Todos", "Organizing", "Selection", "Clipboard", "Creation", "Navigation", "Disclosure", "Editing", "Queries and view"];

fn section_of(entry: &Entry) -> String {
    if let Some(group) = entry.group.as_ref().filter(|group| SECTION_ORDER.contains(&group.as_str())) {
        return group.clone();
    }
    if let Some(id) = &entry.id {
        return catalogue::find(id).map_or("Other", |command| command.group).to_string();
    }
    let family = entry.family.clone().unwrap_or_default();
    match family.split(": ").next().unwrap_or("") {
        "Insert" | "Add file…" | "New database…" => "Creation",
        "Preview" => "Navigation",
        "View as" => "Disclosure",
        _ => "Other",
    }.to_string()
}

/// A phone sheet's slots for a menu of `kind`, and the rest of its commands in the order and sections More lists them; every runnable entry lands in exactly one. `entries` hold resolved labels, as the client or `commands` made them.
pub fn phone_menu(kind: &str, entries: &[Entry]) -> Phone {
    let (strip_names, row_names) = slots_for(kind);
    let wanted: HashSet<&str> = strip_names.iter().chain(row_names.iter()).copied().collect();
    let mut flat = vec![];
    flatten(entries, "", &|entry| wanted.contains(entry.label.as_str()), &mut flat);
    let mut used: Vec<usize> = vec![];
    let mut take = |names: &[&str], limit: usize| -> Vec<Entry> {
        let mut taken = vec![];
        for name in names {
            let found = flat.iter().enumerate().find(|(index, candidate)| !used.contains(index) && is_entry(candidate, name));
            match found {
                Some((index, candidate)) if used.len() < limit => {
                    used.push(index);
                    taken.push(with_current_choice(Entry { label: candidate.leaf.clone(), ..candidate.entry.clone() }));
                }
                _ => {}
            }
        }
        taken
    };
    let strip = take(&strip_names, STRIP_LIMIT);
    let first_limit = strip.len() + ROW_LIMIT;
    let mut rows = take(&row_names, first_limit);
    // A row's Rename edits its words where they are, so its sheet calls it Edit (ORI-246); a page's asks for a name.
    if !kind.starts_with("page-") {
        rows.iter_mut().filter(|entry| entry.id.as_deref() == Some("item.edit")).for_each(|entry| entry.label = "Edit".into());
    }
    rows.extend(take(&["item.remove"], usize::MAX));
    let rest: Vec<Entry> = flat.iter().enumerate().filter(|(index, _)| !used.contains(index)).map(|(_, candidate)| Entry { family: Some(candidate.label.clone()), label: candidate.leaf.clone(), ..candidate.entry.clone() }).collect();
    let listed: Vec<&Entry> = rest.iter().filter(|entry| !entry.destructive).collect();
    let lead: Vec<Entry> = listed.iter().filter(|entry| entry.id.as_deref() == Some("item.open")).map(|entry| (*entry).clone()).collect();
    let others: Vec<&Entry> = listed.iter().filter(|entry| entry.id.as_deref() != Some("item.open")).copied().collect();
    let mut more_sections: Vec<Section> = vec![];
    if !lead.is_empty() {
        more_sections.push(Section { title: None, actions: lead });
    }
    for title in SECTION_ORDER.iter().copied().chain(["Other"]) {
        let actions: Vec<Entry> = others.iter().filter(|entry| section_of(entry) == title).map(|entry| (*entry).clone()).collect();
        if !actions.is_empty() {
            more_sections.push(Section { title: Some(title.to_string()), actions });
        }
    }
    let pinned = rest.iter().filter(|entry| entry.destructive).cloned().collect();
    Phone { strip, rows, more: more_sections, pinned }
}

/// `phone_menu` for a client that composes the menu itself, such as a page's header: `entries_json` is an array of entries, as the menu of `commands` lists them with labels resolved.
pub fn phone_menu_json(kind: &str, entries_json: &str) -> Result<String, String> {
    let entries: Vec<Entry> = serde_json::from_str(entries_json).map_err(|error| error.to_string())?;
    serde_json::to_string(&phone_menu(kind, &entries)).map_err(|error| error.to_string())
}
