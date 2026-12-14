//! What each command offers for the rows it acts on: whether it is available, its label, hint, current flag and the reason it is not (CMD-09), and the menus and phone sheet those rows get.
//! The rules are `src/client/actions.ts`'s `available`, `label`, `hint`, `current` and `unavailable`, over the page's built rows and a `Client`, the platform facts and client state the rules read.

use crate::catalogue::{self, COMMANDS};
use crate::dates::{add_days, schedule_date_label, status_label};
use crate::fields::{self, instant_ms, string_fields, FieldCtx};
use crate::json::{self, filled, frontmatter, get, has_query_source, is_comment_path, is_directory, item_type, path as item_path, saved_listing_field, string, text};
use crate::placement::{Arrangement, Built, Placement};
use crate::plugins::PluginCommand;
use crate::remove::{self, Effect, Removal};
use crate::rows::{self, display_kind, display_title, heading_level, DisplayKind, ItemRef, Options, Row};
use crate::store::Store;
use crate::todo::{self, blocked_by, blocked_reason, review_ask};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::cell::OnceCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

pub(crate) mod insertion;
use insertion::{beside_insertion, beside_placement, cursor_placement, inside_insertion, inside_placement, new_insertion, section_insertion, top_insertion, Spot};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Input {
    #[default]
    Pointer,
    Touch,
    Keyboard,
}

/// How the client opens an agent session in OpenCode's own interface: `app` hands over an `opencode://` link, `terminal` attaches the terminal app, which needs the session's server and directory.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Sessions {
    #[default]
    App,
    Terminal,
    None,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct History {
    pub open: bool,
    pub undo: Option<String>,
    pub redo: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CanStep {
    pub back: bool,
    pub forward: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub favourites: Vec<String>,
    pub opencode_servers: usize,
    pub filter: bool,
    pub todo_parent: bool,
    pub view_parent: bool,
    pub notes_parent: bool,
}

/// What the platform can do and the client-side state the rules read; everything else comes from the page's row options.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Client {
    /// `web`, `tui`, `ios` or `desktop`; informational, no rule reads it.
    pub platform: String,
    pub input: Input,
    /// The forms and choosers the client shows (`ActionForm` kinds).
    pub forms: HashSet<String>,
    /// Whether the client picks single rows into a selection.
    pub picks_rows: bool,
    /// Runs on the user's machine, so it can reach a session server's web interface (EDT-10).
    pub reaches_local_servers: bool,
    pub opens_sessions: Sessions,
    pub edits_source: bool,
    /// Shows its pages in split panes, so a page can open in the pane beside.
    pub opens_to_side: bool,
    pub edits_settings: bool,
    pub quits: bool,
    pub inserts_item_link: bool,
    /// The field rows the client can disclose, by the key of the row that discloses them, with whether each is open.
    pub field_disclosure: HashMap<String, bool>,
    pub clipboard: Vec<Value>,
    pub history: History,
    pub config: Option<Config>,
    pub can_step: CanStep,
    /// How many symlinks and queries the route passed through; Up is available while there is one.
    pub route_levels: usize,
    pub pick_anchor: Option<String>,
    /// The command ids the client has a handler for; a client that does not set it runs them all. Any other command is unavailable, so its menus leave it out.
    pub handles: Option<HashSet<String>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Request {
    /// The action targets, as row keys in display order: the selection, else the row used. Empty for a page or global menu. `header:<path>` stands for the opened item's own row.
    keys: Vec<String>,
    client: Client,
    /// The opened item whose drawer's field rows `keys` may name.
    drawer: Option<String>,
    /// Whether `keys` are the page's selection, which gets the selection menu.
    selection: bool,
}

impl Default for Request {
    fn default() -> Self {
        Request { keys: vec![], client: Client::default(), drawer: None, selection: false }
    }
}

pub(crate) struct Target {
    pub row: Row,
    pub item: Option<Arc<Value>>,
}

pub(crate) struct ItemView<'a> {
    pub key: &'a str,
    pub directory_path: Option<&'a str>,
    pub entry_path: &'a str,
    pub value: &'a Arc<Value>,
    pub symlink: bool,
    pub expandable: bool,
    pub expanded: bool,
    pub result_of: Option<&'a str>,
}

pub(crate) struct TextView<'a> {
    pub directory_path: &'a str,
    pub entry_path: &'a str,
    pub raw_text: &'a str,
    pub heading_level: Option<usize>,
    pub collapsed: bool,
}

pub(crate) struct FieldView<'a> {
    pub key: &'a str,
    pub item: &'a Arc<Value>,
    pub name: &'a str,
    pub label: &'a str,
    pub away: bool,
    pub value: Option<(&'a str, usize, &'a str)>,
}

impl Target {
    pub fn item_view(&self) -> Option<ItemView<'_>> {
        match (&self.row, &self.item) {
            (Row::Item { key, directory_path, entry_path, value, symlink, expandable, expanded, result_of, .. }, _) => Some(ItemView { key, directory_path: directory_path.as_deref(), entry_path, value, symlink: *symlink, expandable: *expandable, expanded: *expanded, result_of: result_of.as_deref() }),
            _ => None,
        }
    }

    pub fn text_view(&self) -> Option<TextView<'_>> {
        match &self.row {
            Row::TextItem { directory_path, entry_path, raw_text, heading_level, collapsed, .. } => Some(TextView { directory_path, entry_path, raw_text, heading_level: *heading_level, collapsed: *collapsed }),
            _ => None,
        }
    }

    pub fn field_view(&self) -> Option<FieldView<'_>> {
        let item = self.item.as_ref()?;
        match &self.row {
            Row::Field { key, name, label, away, .. } => Some(FieldView { key, item, name, label, away: *away, value: None }),
            Row::FieldValue { key, name, label, field, index, value, .. } => Some(FieldView { key, item, name, label, away: false, value: Some((field, *index, value)) }),
            _ => None,
        }
    }

    pub fn key(&self) -> &str {
        self.row.key()
    }

}

pub(crate) struct Cx<'a> {
    pub store: &'a Store,
    pub options: &'a Options,
    pub client: &'a Client,
    pub placement: &'a Placement<'a>,
    pub targets: Vec<Target>,
    pub keys: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Eval {
    pub available: bool,
    pub label: String,
    pub hint: Option<String>,
    pub current: bool,
    pub reason: Option<String>,
    pub icon: Option<String>,
    /// Set where the command is drawn in the danger colour only when it deletes, as Remove is.
    pub destructive: Option<bool>,
    /// A plugin command's group, id of its plugin, and whether it asks for input before it runs; none for a built-in command.
    pub group: Option<String>,
    pub plugin: Option<String>,
    pub input: bool,
}

#[derive(Default)]
struct Rule {
    available: bool,
    label: Option<String>,
    hint: Option<String>,
    current: bool,
    reason: Option<String>,
    icon: Option<String>,
    destructive: Option<bool>,
}

impl Rule {
    fn when(available: bool) -> Rule {
        Rule { available, ..Rule::default() }
    }
    fn label(mut self, label: impl Into<String>) -> Rule {
        self.label = Some(label.into());
        self
    }
    fn hint(mut self, hint: impl FnOnce() -> String) -> Rule {
        if self.available {
            self.hint = Some(hint());
        }
        self
    }
    fn current(mut self, current: bool) -> Rule {
        self.current = current;
        self
    }
    fn reason(mut self, reason: impl Into<String>) -> Rule {
        self.reason = Some(reason.into());
        self
    }
    fn icon(mut self, icon: &str) -> Rule {
        self.icon = Some(icon.to_string());
        self
    }
    fn destructive(mut self, destructive: bool) -> Rule {
        self.destructive = Some(destructive);
        self
    }
}

fn nm(id: &str) -> String {
    catalogue::name(id, false).to_string()
}

fn nm_opp(id: &str, opposite: bool) -> String {
    catalogue::name(id, opposite).to_string()
}

fn is_error(item: &Value) -> bool {
    item_type(item) == "error"
}

pub(crate) fn is_container(item: &Value) -> bool {
    is_directory(item) && !is_error(item)
}

fn is_layer(item: &Value) -> bool {
    is_directory(item) && matches!(item_type(item), "folder" | "todo")
}

fn flat_layout(options: &Options) -> bool {
    options.layout.as_deref().is_some_and(|layout| layout != "document")
}

fn is_session_target(target: &Value) -> bool {
    matches!(text(target, "kind"), Some("opencode-session"))
}

/// The session a session link item points at, or the session a todo is assigned to.
fn item_session(item: &Value) -> Option<&Value> {
    let link = get(item, "link");
    if is_session_target(get(link, "target")) {
        return Some(link);
    }
    let assignee = get(item, "assignee");
    is_session_target(get(assignee, "target")).then_some(assignee)
}

fn item_session_title(item: &Value) -> Option<&str> {
    if is_session_target(get(get(item, "link"), "target")) { text(item, "title") } else { text(get(item, "assignee"), "title") }
}

fn todo_status(item: &Value) -> String {
    text(frontmatter(item), "status").map(str::to_lowercase).unwrap_or_else(|| "ready".into())
}

fn is_done(item: &Value) -> bool {
    matches!(todo_status(item).as_str(), "done" | "closed")
}

struct Sched {
    from: Option<String>,
    by: Option<String>,
    repeat: Option<String>,
    description: Option<String>,
}

fn schedule_of(item: &Value) -> Option<Sched> {
    let schedule = get(frontmatter(item), "schedule");
    if !schedule.is_object() {
        return None;
    }
    let field = |key: &str| text(schedule, key).filter(|value| !value.is_empty()).map(str::to_string);
    Some(Sched { from: field("from"), by: field("by"), repeat: field("repeat"), description: field("description") })
}

struct SchedState {
    label: String,
    on: bool,
    by: Option<String>,
}

fn schedule_state(schedule: Option<&Sched>, today: &str) -> SchedState {
    let by = schedule.and_then(|schedule| schedule.by.clone());
    let from = schedule.and_then(|schedule| schedule.from.clone()).map(|from| match &by {
        Some(by) if from > *by => by.clone(),
        _ => from,
    });
    let future = from.as_deref().is_some_and(|from| from > today);
    let on = from.is_some() && from == by;
    let label = if let (true, Some(by)) = (on, &by) {
        schedule_date_label(by, today)
    } else if let (Some(from), Some(by), true) = (&from, &by, future) {
        format!("{} to {}", schedule_date_label(from, today), schedule_date_label(by, today))
    } else if let Some(by) = &by {
        format!("by {}", schedule_date_label(by, today))
    } else if let (Some(from), true) = (&from, future) {
        format!("from {}", schedule_date_label(from, today))
    } else {
        String::new()
    };
    SchedState { label, on, by }
}

/// A reminder instant in local time, as "Nov 12, 9:00 AM".
fn reminder_label(at: &str) -> String {
    let Some(ms) = instant_ms(at) else { return at.to_string() };
    local_label(ms).unwrap_or_else(|| at.to_string())
}

#[cfg(target_arch = "wasm32")]
fn local_label(ms: i64) -> Option<String> {
    let date = js_sys::Date::new(&wasm_bindgen::JsValue::from_f64(ms as f64));
    if date.get_time().is_nan() {
        return None;
    }
    let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let hour = date.get_hours();
    Some(format!("{} {}, {}:{:02} {}", months[date.get_month() as usize], date.get_date(), if hour % 12 == 0 { 12 } else { hour % 12 }, date.get_minutes(), if hour < 12 { "AM" } else { "PM" }))
}

#[cfg(not(target_arch = "wasm32"))]
fn local_label(ms: i64) -> Option<String> {
    use chrono::{Local, TimeZone};
    let local = Local.timestamp_millis_opt(ms).single()?;
    Some(local.format("%b %-d, %-I:%M %p").to_string())
}

fn reminder_at(item: &Value) -> Option<String> {
    text(get(frontmatter(item), "reminder"), "at").map(str::trim).filter(|at| instant_ms(at).is_some()).map(str::to_string)
}

fn when_hint(cx: &Cx, item: &Value, with_reminder: bool) -> String {
    let schedule = schedule_of(item);
    let reminder = if with_reminder { reminder_at(item) } else { None };
    let parts: Vec<String> = [Some(schedule_state(schedule.as_ref(), &cx.options.today).label), schedule.and_then(|schedule| schedule.repeat), reminder.map(|at| reminder_label(&at))].into_iter().flatten().filter(|part| !part.is_empty()).collect();
    if parts.is_empty() { "None".into() } else { parts.join(" · ") }
}

fn on_date(items: &[Arc<Value>], date: &str, today: &str) -> bool {
    items.iter().all(|item| {
        let state = schedule_state(schedule_of(item).as_ref(), today);
        state.on && state.by.as_deref() == Some(date)
    })
}

fn shared_hint(items: &[Arc<Value>], value: impl Fn(&Value) -> String) -> String {
    let mut values: Vec<String> = items.iter().map(|item| value(item)).collect();
    values.dedup();
    let unique: HashSet<&String> = values.iter().collect();
    if unique.len() == 1 { values[0].clone() } else { "Mixed".into() }
}

impl Cx<'_> {
    fn current(&self) -> &str {
        &self.options.path
    }

    fn current_item(&self) -> Option<&Arc<Value>> {
        self.store.items.get(self.current())
    }

    fn single(&self) -> Option<&Target> {
        if self.targets.len() == 1 { self.targets.first() } else { None }
    }

    fn shows(&self, form: &str) -> bool {
        self.client.forms.contains(form)
    }

    fn today(&self) -> &str {
        &self.options.today
    }

    /// The todos a command acts on: every target, when every target is a todo.
    fn todos(&self) -> Option<Vec<Arc<Value>>> {
        let items: Vec<Arc<Value>> = self.targets.iter().filter_map(|target| target.item_view().filter(|view| item_type(view.value) == "todo").map(|view| view.value.clone())).collect();
        if items.is_empty() || items.len() != self.targets.len() {
            return None;
        }
        let mut seen = HashSet::new();
        Some(items.into_iter().filter(|item| seen.insert(item_path(item).to_string())).collect())
    }

    fn todo(&self) -> Option<Arc<Value>> {
        self.todos().filter(|items| items.len() == 1).map(|items| items[0].clone())
    }

    fn single_item(&self) -> Option<ItemView<'_>> {
        self.single().and_then(Target::item_view)
    }

    fn single_text(&self) -> Option<TextView<'_>> {
        self.single().and_then(Target::text_view)
    }

    fn field(&self) -> Option<FieldView<'_>> {
        self.single().and_then(Target::field_view)
    }

    fn any_field(&self) -> bool {
        self.targets.iter().any(|target| target.field_view().is_some())
    }

    fn link_field(&self) -> Option<FieldView<'_>> {
        self.field().filter(|field| field.value.is_some() && field.name == "links")
    }

    fn is_comment(target: &Target) -> bool {
        target.item_view().is_some_and(|view| item_type(view.value) == "comment" && !view.symlink)
    }

    fn is_placed(target: &Target) -> bool {
        matches!(target.row, Row::Item { .. } | Row::TextItem { .. })
    }

    /// Where a target is placed: its entry, or for a query's result the item itself.
    fn placed_path(target: &Target) -> Option<String> {
        if !Self::is_placed(target) || Self::is_comment(target) {
            return None;
        }
        let path = if let Some(text) = target.text_view() {
            text.entry_path.to_string()
        } else {
            let view = target.item_view()?;
            if view.directory_path.is_none() { item_path(view.value).to_string() } else { view.entry_path.to_string() }
        };
        Some(path).filter(|path| !path.is_empty())
    }

    fn texts(&self) -> bool {
        !self.targets.is_empty() && self.targets.iter().all(|target| target.text_view().is_some())
    }

    fn is_picked(&self, key: &str) -> bool {
        self.options.selection_active && self.options.selection_row_keys.first().is_some_and(|first| self.placement.same_host(key, first)) && self.options.selection_row_keys.iter().any(|picked| picked == key)
    }

    fn layer_rows(&self) -> Vec<&Row> {
        self.placement.rows.iter().filter(|row| matches!(row, Row::Item { .. } | Row::TextItem { .. })).collect()
    }
}

/// The row at `directory_path` listing `entry_path`, with its entry.
fn listing_entry<'a>(store: &'a Store, directory_path: &str, entry_path: &str) -> Option<&'a Arc<crate::store::Entry>> {
    store.listings.get(directory_path)?.entries.iter().find(|entry| entry.path == entry_path)
}

// ---- clipboard

fn is_heading_text(raw: &str) -> bool {
    heading_level(raw).is_some()
}

fn is_current_heading(cx: &Cx, entry: &Value) -> bool {
    let directory_path = string(entry, "directoryPath");
    let entry_path = string(entry, "entryPath");
    if let Some(found) = listing_entry(cx.store, directory_path, entry_path) {
        if let Some(raw) = found.raw_text.as_deref() {
            return is_heading_text(raw);
        }
    }
    if let Some(body) = cx.store.contents.get(entry_path).and_then(|content| content.body.as_deref()) {
        let normalized = body.replace("\r\n", "\n").replace('\r', "\n");
        return is_heading_text(normalized.strip_suffix('\n').unwrap_or(&normalized));
    }
    !string(entry, "text").trim().is_empty()
}

fn pasteable(cx: &Cx, as_link: bool) -> bool {
    let entries = &cx.client.clipboard;
    if entries.is_empty() {
        return false;
    }
    let kind = |entry: &Value| string(entry, "kind").to_string();
    if as_link {
        return entries.iter().all(|entry| match kind(entry).as_str() {
            "heading-link" => is_current_heading(cx, entry),
            "entry" => {
                let path = text(entry, "targetPath").unwrap_or_else(|| string(entry, "path"));
                cx.store.items.get(path).or_else(|| cx.store.items.get(string(entry, "path"))).is_some_and(|item| !is_error(item))
            }
            _ => false,
        });
    }
    if entries.iter().all(|entry| kind(entry) == "cut-entry") {
        return entries.iter().all(|entry| filled(get(entry, "recordId")).is_some() || text(entry, "recordId").is_some_and(|id| !id.is_empty()));
    }
    entries.iter().all(|entry| match kind(entry).as_str() {
        "entry" | "text" => true,
        "heading-link" => is_current_heading(cx, entry),
        _ => false,
    })
}

fn copied(cx: &Cx, target: &Target) -> bool {
    if let Some(field) = target.field_view() {
        return field_has_text(cx, &field);
    }
    if target.text_view().is_some() {
        return true;
    }
    if Cx::is_comment(target) {
        return false;
    }
    let Some(view) = target.item_view() else { return false };
    if view.directory_path.is_none() {
        return !(is_error(view.value) || item_path(view.value).is_empty());
    }
    true
}

fn referenced(target: &Target) -> bool {
    if target.text_view().is_some() {
        return true;
    }
    let Some(view) = target.item_view() else { return false };
    let link = get(get(view.value, "link"), "target");
    if text(link, "kind") == Some("ori-heading") {
        return true;
    }
    !is_error(view.value)
}

fn shown_text(target: &Target) -> String {
    if let Some(text) = target.text_view() {
        return if text.heading_level.is_some() { text.raw_text.trim_start_matches('#').trim().to_string() } else { text.raw_text.to_string() };
    }
    target.item_view().map(|view| display_title(view.value)).unwrap_or_default()
}

/// What Copy (CLP-02), Copy link (CLP-03) or Copy rendered text (CLP-04) stores for the targets, in display order and once each; none unless every target has an entry. A field row's text is the client's to read.
pub(super) fn clipboard_entries(cx: &Cx, command: &str) -> Option<Vec<Value>> {
    let entry = |target: &Target| -> Option<Value> {
        if command == "item.copy-rendered" {
            return Some(serde_json::json!({ "kind": "text", "text": shown_text(target) }));
        }
        if let Some(text) = target.text_view() {
            if command == "item.copy-links" && text.heading_level.is_some() {
                return Some(serde_json::json!({ "kind": "heading-link", "directoryPath": text.directory_path, "entryPath": text.entry_path, "text": shown_text(target) }));
            }
            let paste = if command == "item.copy-links" { "link" } else { "copy" };
            return Some(serde_json::json!({ "kind": "entry", "path": text.entry_path, "targetPath": text.entry_path, "paste": paste }));
        }
        let view = target.item_view()?;
        if command == "item.copy-links" {
            if !referenced(target) { return None; }
            let link = get(get(view.value, "link"), "target");
            if text(link, "kind") == Some("ori-heading") {
                return Some(serde_json::json!({ "kind": "heading-link", "directoryPath": string(link, "directoryPath"), "entryPath": string(link, "entryPath"), "text": display_title(view.value) }));
            }
            let path = item_path(view.value);
            return Some(serde_json::json!({ "kind": "entry", "path": path, "targetPath": path, "paste": "link" }));
        }
        if !copied(cx, target) || target.field_view().is_some() { return None; }
        let path = item_path(view.value);
        if view.directory_path.is_none() {
            return Some(serde_json::json!({ "kind": "entry", "path": path, "targetPath": path, "paste": "copy" }));
        }
        let target_path = if view.symlink { text(view.value, "targetPath").unwrap_or(path) } else { path };
        Some(serde_json::json!({ "kind": "entry", "path": view.entry_path, "targetPath": target_path, "paste": "copy" }))
    };
    let entries: Option<Vec<Value>> = cx.targets.iter().map(entry).collect();
    let mut out: Vec<Value> = Vec::new();
    for candidate in entries.filter(|entries| !entries.is_empty())? {
        if !out.contains(&candidate) { out.push(candidate); }
    }
    Some(out)
}

fn every(cx: &Cx, check: impl Fn(&Target) -> bool) -> bool {
    !cx.targets.is_empty() && cx.targets.iter().all(check)
}

fn moved_paths(cx: &Cx) -> bool {
    every(cx, |target| Cx::placed_path(target).is_some())
}

fn linked_paths(cx: &Cx) -> bool {
    every(cx, |target| {
        if target.text_view().is_some() {
            return true;
        }
        match target.item_view() {
            Some(view) => !(Cx::is_comment(target) || is_error(view.value)),
            None => false,
        }
    })
}

fn is_symlink(target: &Target) -> bool {
    target.item_view().is_some_and(|view| view.symlink || text(view.value, "entryKind") == Some("symlink"))
}

fn only_links(cx: &Cx) -> bool {
    every(cx, |target| target.item_view().is_some_and(|view| is_symlink(target) || item_type(view.value) == "link"))
}

/// What Remove, or Delete and Cut, do to each target, in order (`remove::of_row`); None unless every target can go.
pub(crate) fn removals(cx: &Cx, command: remove::Command) -> Option<Vec<(Removal, Vec<Effect>)>> {
    if cx.targets.is_empty() || cx.any_field() {
        return None;
    }
    cx.targets.iter().map(|target| remove::of_row(cx.store, &target.row, cx.current(), command)).collect()
}

/// What Move does to each target (ORI-213), in order; None unless every target can move.
pub(crate) fn moves(cx: &Cx) -> Option<Vec<remove::Moving>> {
    if cx.targets.is_empty() || cx.any_field() {
        return None;
    }
    cx.targets.iter().map(|target| remove::move_of_row(cx.store, &target.row, cx.current())).collect()
}

/// Whether Delete does something other than Remove on the targets, so menus offer it beside Remove.
pub(crate) fn delete_differs(cx: &Cx) -> bool {
    let effects = |command| removals(cx, command).map(|removals| removals.into_iter().map(|(_, effects)| effects).collect::<Vec<_>>());
    effects(remove::Command::Delete).is_some_and(|deleted| effects(remove::Command::Remove).is_some_and(|removed| removed != deleted))
}

/// Why Remove, Delete or Cut can't take the targets: the first that is on the page only through a query or another row.
fn refusal(cx: &Cx, id: &str) -> String {
    let verb = nm(id).to_lowercase();
    cx.targets.iter().find_map(|target| remove::refusal(&target.row, cx.current(), &verb)).unwrap_or_else(|| format!("{} is unavailable here", nm(id)))
}

/// The plan a client sends to `/view/remove`, with the effect each row gets for its swipe button.
fn removal_plan(removals: &[(Removal, Vec<Effect>)], differs: bool) -> Value {
    let rows: Vec<&Removal> = removals.iter().map(|(removal, _)| removal).collect();
    let effects: Vec<&Vec<Effect>> = removals.iter().map(|(_, effects)| effects).collect();
    let short = match removals {
        [(_, effects)] => remove::Swipe::of(effects, None).short,
        _ => "Remove".into(),
    };
    serde_json::json!({ "rows": rows, "effects": effects, "short": short, "deletes": effects.iter().flat_map(|effects| effects.iter()).any(|effect| effect.deletes()), "differs": differs })
}

/// What a text item shows: its text without a heading's marks.
pub(crate) fn presented_text(raw: &str) -> String {
    match heading_level(raw) {
        Some(level) => raw[level..].trim_start_matches(|c: char| c.is_whitespace() && c != '\n' && c != '\r').trim_end().to_string(),
        None => raw.to_string(),
    }
}

// ---- fields

const KEPT: [&str; 6] = ["location", "status", "upvotes", "expression", "order", "filters"];

fn can_clear(field: &FieldView) -> bool {
    field.value.is_some() || !KEPT.contains(&field.name)
}

fn can_edit(field: &FieldView) -> bool {
    field.value.is_some() || !matches!(field.name, "upvotes" | "order" | "location")
}

fn field_title(field: &FieldView) -> String {
    match field.value {
        None => field.label.to_string(),
        Some(_) => if field.name == "links" { "link".into() } else { "event".into() },
    }
}

fn unclearable(field: &FieldView) -> String {
    if field.value.is_none() && field.name == "location" {
        format!("Location can't be removed. Use {} on the title line.", nm("item.move-to"))
    } else {
        format!("{} cannot be cleared", field_title(field))
    }
}

fn listing_text(cx: &Cx, item: &Value, name: &str) -> String {
    if name == "expression" {
        return cx.store.queries.get(item_path(item)).and_then(|query| query.expression.clone()).unwrap_or_else(|| match get(frontmatter(item), "query") {
            Value::Null => String::new(),
            Value::String(query) => query.clone(),
            other => other.to_string(),
        });
    }
    saved_listing_field(item, name).unwrap_or("").to_string()
}

fn field_has_text(cx: &Cx, field: &FieldView) -> bool {
    let item: &Value = field.item;
    if let Some((_, index, value)) = field.value {
        return if field.name == "links" { !value.is_empty() } else { fields::todo_events(item).get(index).is_some() };
    }
    let fm = frontmatter(item);
    let plain = |name: &str| text(fm, name).is_some_and(|value| !value.trim().is_empty());
    match field.name {
        "location" => !json::parent_path(item_path(item)).is_empty(),
        "status" => !status_label(&todo_status(item)).is_empty(),
        "schedule" => schedule_of(item).is_some_and(|schedule| !schedule_state(Some(&schedule), cx.today()).label.is_empty() || schedule.repeat.is_some() || schedule.description.is_some()),
        "reminder" => reminder_at(item).is_some(),
        "calendar" => !fields::todo_events(item).is_empty(),
        "description" | "next" | "url" => plain(field.name),
        "links" => !string_fields(get(fm, "links")).is_empty(),
        "blocked" => blocked_reason(item).is_some() || blocked_by(item).is_some(),
        "review" => review_ask(item).is_some(),
        "assignee" => get(item, "assignee").as_object().is_some(),
        "upvotes" => get(fm, "upvotes").is_number(),
        "expression" | "filters" => !listing_text(cx, item, "expression").is_empty(),
        "sort" | "group" => !listing_text(cx, item, field.name).is_empty(),
        "order" => true,
        _ => false,
    }
}

/// The block a field row or an item's title line shows its fields in, read from the store as it is now: the names it shows and those it can still add.
fn field_block_of(cx: &Cx, item: &Arc<Value>, base: &str, away: bool) -> fields::FieldBlock {
    let current = cx.store.items.get(item_path(item)).unwrap_or(item).clone();
    let fc = FieldCtx { store: cx.store, options: cx.options, own_query: None };
    fields::field_block(&fc, &current, &ItemRef::given(), base, 0, away)
}

fn field_base(field: &FieldView) -> String {
    let key = field.value.map_or(field.key, |(owner, _, _)| owner);
    key[..key.len().saturating_sub(field.name.len() + 1)].to_string()
}

struct Site {
    item: Arc<Value>,
    base: String,
    away: bool,
    anchored: bool,
}

fn field_site(cx: &Cx) -> Option<Site> {
    let target = cx.single()?;
    if let Some(field) = target.field_view() {
        if field.value.is_some() {
            return None;
        }
        return Some(Site { item: field.item.clone(), base: field_base(&field), away: field.away, anchored: true });
    }
    let view = target.item_view()?;
    if !is_layer(view.value) {
        return None;
    }
    let opened = item_path(view.value) == cx.current();
    if !opened && !(item_type(view.value) == "todo" && view.expanded) {
        return None;
    }
    let away = if opened { cx.options.crossed_symlink } else { view.symlink || view.result_of.is_some() };
    Some(Site { item: view.value.clone(), base: if opened { format!("field:{}", item_path(view.value)) } else { format!("field:{}", view.key) }, away, anchored: false })
}

fn addable(cx: &Cx, site: &Site) -> usize {
    addable_fields(cx.store, cx.options, cx.client, &site.item, &site.base, site.away)
}

/// How many fields Add field offers beside a field of the block `base` of `item`.
pub(crate) fn addable_fields(store: &Store, options: &Options, client: &Client, item: &Arc<Value>, base: &str, away: bool) -> usize {
    let current = store.items.get(item_path(item)).unwrap_or(item).clone();
    let fc = FieldCtx { store, options, own_query: None };
    let block = fields::field_block(&fc, &current, &ItemRef::given(), base, 0, away);
    let agents = client.config.as_ref().is_some_and(|config| config.opencode_servers > 0);
    block.unset.iter().filter(|name| **name != "assignee" || agents).count()
}

fn unorderable(cx: &Cx, id: &str) -> Option<String> {
    let field = cx.field()?;
    (field.value.is_some() && field.name == "calendar").then(|| format!("{} is unavailable: events are ordered by time", nm(id)))
}

fn add_field_rule(cx: &Cx, below: bool) -> Rule {
    let id = if below { "item.insert-below" } else { "item.insert-above" };
    let link = cx.link_field().is_some();
    let rule = Rule::when(link || field_site(cx).is_some_and(|site| site.anchored && addable(cx, &site) > 0)).label(format!("Add {} {}", if link { "link" } else { "field" }, if below { "below" } else { "above" }));
    match cx.field() {
        Some(field) if field.value.is_none() => rule.reason("No fields to add"),
        _ => match unorderable(cx, id) {
            Some(reason) => rule.reason(reason),
            None => rule,
        },
    }
}

fn move_field_rule(cx: &Cx, id: &str, direction: i64) -> Rule {
    let order = cx.field().filter(|field| field.value.is_none()).map(|field| {
        let block = field_block_of(cx, field.item, &field_base(&field), field.away);
        let from = block.names.iter().position(|name| *name == field.name);
        from.is_some_and(|from| (0..block.names.len() as i64).contains(&(from as i64 + direction)))
    });
    let reorder = cx.link_field().map(|field| {
        let (_, index, _) = field.value.unwrap();
        let count = string_fields(get(frontmatter(cx.store.items.get(item_path(field.item)).unwrap_or(field.item)), "links")).len() as i64;
        (0..count).contains(&(index as i64 + direction))
    });
    let rule = Rule::when(order == Some(true) || reorder == Some(true)).label(nm(id));
    let field = cx.field();
    let name = match &field {
        Some(field) if field.value.is_none() => Some(field.label.to_string()),
        _ if cx.link_field().is_some() => Some("Link".to_string()),
        _ => None,
    };
    match name {
        Some(name) => rule.reason(format!("{name} can't move further {}", if direction < 0 { "up" } else { "down" })),
        None => match unorderable(cx, id) {
            Some(reason) => rule.reason(reason),
            None => rule,
        },
    }
}

fn edit_field_rule(cx: &Cx) -> Rule {
    let field = cx.field();
    let available = cx.link_field().is_some() || field.as_ref().is_some_and(|field| field.value.is_none() && can_edit(field));
    let rule = Rule::when(available).label("Edit");
    match &field {
        Some(field) if field.value.is_none() => rule.reason(if field.name == "location" { unclearable(field) } else { format!("{} is read-only", field.label) }),
        Some(field) => rule.reason(format!("Edit is unavailable on an {}", field_title(field))),
        None => rule.reason("Edit is unavailable on an undefined"),
    }
}

// ---- opening

fn opens_session(cx: &Cx, link: &Value) -> bool {
    match cx.client.opens_sessions {
        Sessions::App => true,
        Sessions::None => false,
        Sessions::Terminal => {
            let data = get(get(link, "details"), "data");
            filled(get(data, "serverUrl")).is_some() && filled(get(data, "directory")).is_some()
        }
    }
}

fn field_opens(field: &FieldView) -> bool {
    if field.value.is_some() {
        return true;
    }
    field.name == "location" || can_edit(field)
}

fn opens(cx: &Cx, physical: bool) -> bool {
    let Some(target) = cx.single() else { return false };
    if let Some(field) = target.field_view() {
        return physical && field_opens(&field);
    }
    if target.text_view().is_some() {
        return true;
    }
    let Some(view) = target.item_view() else { return false };
    if is_error(view.value) {
        return true;
    }
    if item_path(view.value) == cx.current() {
        return text(view.value, "entryKind") == Some("symlink");
    }
    true
}

fn opens_elsewhere(target: Option<&Target>) -> bool {
    target.and_then(Target::item_view).is_some_and(|view| view.symlink || text(view.value, "entryKind") == Some("symlink") || view.result_of.is_some())
}

fn revealed(cx: &Cx) -> bool {
    let target = cx.single();
    let entry: Option<String> = target.filter(|target| Cx::is_placed(target)).map(|target| match target.item_view() {
        Some(view) if view.directory_path.is_none() => item_path(view.value).to_string(),
        Some(view) => view.entry_path.to_string(),
        None => target.text_view().map(|text| text.entry_path.to_string()).unwrap_or_default(),
    });
    if let Some(entry) = entry.filter(|entry| !entry.is_empty()) {
        if entry != cx.current() && json::parent_path(&entry) != cx.current() {
            return true;
        }
    }
    !cx.current().is_empty()
}

// ---- sessions

fn session<'a>(cx: &'a Cx) -> Option<&'a Value> {
    cx.single_item().and_then(|view| item_session(view.value))
}

fn session_item<'a>(cx: &'a Cx) -> Option<&'a Arc<Value>> {
    cx.single_item().filter(|view| item_session(view.value).is_some()).map(|view| view.value)
}

fn agent_action_ids() -> Vec<&'static str> {
    let rest = ["item.message-agent", "opencode.mark-read", "session.copy-link"];
    ["session.open-opencode", "opencode.open-web"].iter().chain(rest.iter()).copied().collect()
}

/// What an agent or comment command opens or copies for its one target, as `src/client/actions.ts` runs it: `url` to open,
/// `text` to copy, and `command` for the agent's main action.
pub(super) fn subject(cx: &Cx, command: &str) -> Value {
    if command == "comment.copy-link" {
        let Some(view) = cx.single_item() else { return Value::Null };
        let link = get(get(view.value, "link"), "target");
        let path = if item_type(view.value) == "comment" { item_path(view.value) } else { string(link, "entryPath") };
        if !is_comment_path(path) { return Value::Null; }
        let directory = json::comment_directory_path(path).split('/').map(uri_component).collect::<Vec<_>>().join("/");
        return serde_json::json!({ "text": format!("ori:/{directory}#{}", uri_component(path)) });
    }
    let Some(link) = session(cx) else { return Value::Null };
    let uri = string(link, "uri");
    match command {
        "session.open" => serde_json::json!({ "command": main_agent_action(cx) }),
        "session.open-opencode" => serde_json::json!({ "url": uri }),
        "session.copy-link" => serde_json::json!({ "text": uri }),
        _ => Value::Null,
    }
}

/// JavaScript's `encodeURIComponent`.
fn uri_component(part: &str) -> String {
    part.bytes().map(|byte| if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) { (byte as char).to_string() } else { format!("%{byte:02X}") }).collect()
}

fn main_agent_action(cx: &Cx) -> Option<&'static str> {
    session(cx)?;
    agent_action_ids().into_iter().find(|id| available(cx, id))
}

fn replied(cx: &Cx) -> bool {
    cx.single_item().is_some_and(|view| todo::unread_reply(view.value, cx.today()))
}

/// The details a provider gave the one selected item's link, or a todo's assignee.
fn single_details<'a>(cx: &'a Cx) -> Option<&'a Value> {
    cx.single_item().and_then(|view| todo::detailed(view.value)).map(|(_, details)| details)
}

// ---- plugin commands

/// The providers of the links an item carries details from: its own link, a todo's assignee, and its `url` or `links` match.
fn providers_of(item: &Value) -> impl Iterator<Item = &str> {
    [get(get(item, "link"), "details"), get(get(item, "assignee"), "details"), get(item, "linkDetails")].into_iter().filter_map(|details| text(details, "provider"))
}

fn has_field(item: &Value, name: &str) -> bool {
    match get(frontmatter(item), name) {
        Value::Null => false,
        Value::String(value) => !value.trim().is_empty(),
        Value::Array(values) => !values.is_empty(),
        _ => true,
    }
}

fn plugin_selection(cx: &Cx, selection: &str) -> Option<Vec<Arc<Value>>> {
    match selection {
        "none" => cx.targets.is_empty().then(Vec::new),
        "todo" => cx.todo().map(|item| vec![item]),
        "optional-todo" => if cx.targets.is_empty() { Some(vec![]) } else { cx.todo().map(|item| vec![item]) },
        "item" => cx.single_item().map(|view| vec![view.value.clone()]),
        "items" => {
            let items: Vec<Arc<Value>> = cx.targets.iter().filter_map(|target| target.item_view().map(|view| view.value.clone())).collect();
            (!items.is_empty() && items.len() == cx.targets.len()).then_some(items)
        }
        _ => None,
    }
}

fn plugin_eval(cx: &Cx, command: &PluginCommand) -> Eval {
    let when = &command.when;
    let available = plugin_selection(cx, &when.selection).is_some_and(|items| {
        (when.provider.is_none() && when.field.is_none() || !items.is_empty())
            && items.iter().all(|item| when.provider.as_deref().is_none_or(|provider| providers_of(item).any(|candidate| candidate == provider)))
            && items.iter().all(|item| when.field.as_ref().is_none_or(|field| has_field(item, &field.name) == field.present))
    });
    let reason = (!available).then(|| format!("{} is unavailable here", command.name.replacen('…', "", 1)));
    Eval { available, label: command.name.clone(), reason, icon: command.icon.clone(), group: command.group.clone(), plugin: Some(command.plugin.clone()), input: !command.input.is_empty(), ..Eval::default() }
}

fn todo_urls(cx: &Cx) -> Vec<String> {
    let (Some(item), Some(target)) = (cx.todo(), cx.single()) else { return vec![] };
    if target.item_view().is_none() {
        return vec![];
    }
    let fm = frontmatter(&item);
    if let Some(url) = text(fm, "url").map(str::trim).filter(|url| !url.is_empty()) {
        return vec![url.to_string()];
    }
    let mut seen = HashSet::new();
    string_fields(get(fm, "links")).into_iter().map(str::trim).filter(|link| !link.is_empty()).filter(|link| seen.insert(link.to_string())).map(str::to_string).collect()
}

fn openable_url(cx: &Cx) -> bool {
    let urls = todo_urls(cx);
    urls.len() == 1 && (urls[0].to_lowercase().starts_with("http://") || urls[0].to_lowercase().starts_with("https://"))
}

fn blocked_hint(cx: &Cx, item: &Value) -> String {
    let blocker = blocked_by(item).and_then(|id| cx.store.items.values().find(|candidate| item_type(candidate) == "todo" && text(frontmatter(candidate), "id") == Some(id)));
    let by = blocked_by(item);
    let parts: Vec<String> = [blocked_reason(item).map(str::to_string), blocker.map(|blocker| display_title(blocker)).or_else(|| by.map(|_| "Another todo".to_string()))].into_iter().flatten().filter(|part| !part.is_empty()).collect();
    if parts.is_empty() { "None".into() } else { parts.join(" · ") }
}

fn comment_target(cx: &Cx) -> bool {
    let Some(target) = cx.single() else { return false };
    if !Cx::is_placed(target) {
        return false;
    }
    if let Some(text) = target.text_view() {
        return !text.entry_path.is_empty();
    }
    let Some(view) = target.item_view() else { return false };
    let item = view.value;
    if matches!(item_type(item), "comment" | "error") {
        return false;
    }
    let path = if view.symlink { item_path(item) } else { view.entry_path };
    is_directory(item) || !path.is_empty()
}

fn comment_path_of(cx: &Cx) -> bool {
    let Some(view) = cx.single_item() else { return false };
    if item_type(view.value) == "comment" {
        return true;
    }
    let link = get(get(view.value, "link"), "target");
    text(link, "kind") == Some("ori-heading") && is_comment_path(string(link, "entryPath"))
}

fn message_agent_path(cx: &Cx) -> bool {
    cx.todo().is_some() || cx.single().is_some_and(|target| Cx::placed_path(target).is_some())
}

fn rename_target(cx: &Cx) -> bool {
    let Some(view) = cx.single_item() else { return false };
    if is_error(view.value) || item_path(view.value).is_empty() {
        return false;
    }
    item_type(view.value) != "comment" || item_path(view.value) == cx.current()
}

fn favourite_path(cx: &Cx) -> Option<String> {
    let target = cx.single()?;
    let view = target.item_view()?;
    if is_error(view.value) {
        return None;
    }
    Cx::placed_path(target)
}

// ---- display

fn displays(cx: &Cx) -> Option<Vec<(String, &'static str)>> {
    if flat_layout(cx.options) {
        return None;
    }
    let shown: Vec<Option<(String, &'static str)>> = cx.targets.iter().map(|target| {
        if !Cx::is_placed(target) {
            return None;
        }
        let (directory_path, entry_path) = match (target.item_view(), target.text_view()) {
            (Some(view), _) => (view.directory_path?.to_string(), view.entry_path.to_string()),
            (_, Some(text)) => (text.directory_path.to_string(), text.entry_path.to_string()),
            _ => return None,
        };
        let listing = cx.store.listings.get(&directory_path)?;
        let entry = listing.entries.iter().find(|entry| entry.path == entry_path)?;
        let kind = display_kind(entry.target.as_deref().unwrap_or(&entry.value))?;
        let mode = listing.display.items.get(&entry.name).map(String::as_str).unwrap_or(match (kind, listing.display.default.as_deref()) {
            (DisplayKind::Markdown, Some("content")) => "content",
            _ => "file",
        });
        Some((entry.path.clone(), if mode == "content" { "content" } else { "file" }))
    }).collect();
    if shown.is_empty() || shown.iter().any(Option::is_none) { None } else { Some(shown.into_iter().flatten().collect()) }
}

fn display_rule(cx: &Cx, display: &str) -> Rule {
    Rule::when(displays(cx).is_some_and(|shown| shown.iter().any(|(_, current)| *current != display)))
}

fn markdown_display(cx: &Cx) -> Option<&'static str> {
    let current = cx.current_item()?;
    let listing = cx.store.listings.get(cx.current())?;
    if is_error(current) || !is_directory(current) || flat_layout(cx.options) {
        return None;
    }
    Some(if listing.display.default.as_deref() == Some("content") { "content" } else { "file" })
}

// ---- disclosure

/// The one target's disclosure: an item that reveals contents, or a heading's fold where its page is not grouped; `Some(open)`.
fn disclosure(cx: &Cx) -> Option<bool> {
    let target = cx.single()?;
    if flat_layout(cx.options) {
        return None;
    }
    if let Some(field) = target.field_view() {
        let owner = if field.value.is_none() { Some(field.key) } else if field.name == "links" { field.value.map(|(owner, _, _)| owner) } else { None };
        return owner.and_then(|owner| cx.client.field_disclosure.get(owner)).copied();
    }
    if let Some(view) = target.item_view() {
        return view.expandable.then_some(view.expanded);
    }
    let text = target.text_view()?;
    if text.heading_level.is_none() || cx.placement.page_group(text.directory_path).is_some() {
        return None;
    }
    Some(!text.collapsed)
}

fn depth_chain<'a>(cx: &'a Cx, rows: &[&'a Row]) -> Vec<&'a Row> {
    let current = cx.current();
    let mut outer: Vec<&Row> = vec![];
    let mut found = vec![];
    for row in rows {
        while outer.last().is_some_and(|last| last.depth() >= row.depth()) {
            outer.pop();
        }
        let inside: Vec<&str> = outer.iter().filter_map(|candidate| match candidate {
            Row::Item { value, .. } => Some(item_path(value)),
            _ => None,
        }).collect();
        outer.push(row);
        if let Row::Item { value, expanded, .. } = row {
            if is_layer(value) && get(value, "hasChildren").as_bool().unwrap_or(false) && !expanded && item_path(value) != current && !inside.contains(&item_path(value)) {
                found.push(*row);
            }
        }
    }
    found
}

fn has_collapsed_layers(cx: &Cx) -> bool {
    !depth_chain(cx, &cx.layer_rows()).is_empty()
}

fn has_expanded_layers(cx: &Cx) -> bool {
    cx.layer_rows().iter().any(|row| matches!(row, Row::Item { value, expanded: true, .. } if is_layer(value)))
}

fn layers_unavailable(cx: &Cx) -> Option<String> {
    (!(!flat_layout(cx.options))).then(|| "Layers show in Document".to_string())
}

// ---- queries and view

fn query_host(cx: &Cx) -> Option<Arc<Value>> {
    let view = cx.single_item()?;
    let item = view.value;
    (!item_path(item).is_empty() && !is_error(item) && is_directory(item)).then(|| item.clone())
}

fn opened_listing(cx: &Cx) -> Option<Arc<Value>> {
    cx.current_item().filter(|item| !item_path(item).is_empty() && !is_error(item) && is_directory(item)).cloned()
}

fn has_manual_order(cx: &Cx) -> bool {
    cx.store.queries.get(cx.current()).is_some_and(|query| query.order.iter().any(|slot| slot.starts_with('/')))
}

fn config_has(cx: &Cx, check: impl Fn(&Config) -> bool) -> bool {
    cx.client.config.as_ref().is_some_and(check)
}

// ---- the rules

fn form_rule(cx: &Cx, kind: &str) -> Rule {
    Rule::when(cx.shows(kind))
}

fn todo_form(cx: &Cx, kind: &str, available: bool) -> Rule {
    Rule::when(available && cx.shows(kind))
}

fn schedule_rule(cx: &Cx, when: &str) -> Rule {
    let rule = Rule::when(cx.todos().is_some());
    match when {
        "today" | "tomorrow" => {
            let date = if when == "today" { Some(cx.today().to_string()) } else { add_days(cx.today(), 1) };
            let items = cx.todos().unwrap_or_default();
            let current = date.is_some_and(|date| on_date(&items, &date, cx.today()));
            rule.current(current)
        }
        _ => rule,
    }
}

fn paste_rule(cx: &Cx, spot: Option<Spot>, as_link: bool) -> Rule {
    let rule = Rule::when(spot.is_some() && pasteable(cx, as_link));
    rule.reason(if cx.client.clipboard.is_empty() { "Clipboard is empty".to_string() } else { format!("{} is unavailable here", if as_link { "Paste as link" } else { "Paste" }) })
}

fn arrangement_rule(cx: &Cx, kind: &str, id: &str) -> Rule {
    let plan = cx.placement.arrangement(kind, &cx.keys);
    let (available, indent_into, reason) = match plan {
        Arrangement::Unavailable => (false, None, None),
        Arrangement::Refused(reason) => (false, None, Some(reason)),
        Arrangement::Open { indent_into } => (true, indent_into, None),
    };
    let label = match (kind, indent_into) {
        ("indent", Some(title)) => format!("Indent into {title}"),
        _ => nm(id),
    };
    let rule = Rule::when(available).label(label);
    match reason {
        Some(reason) => rule.reason(reason),
        None => rule,
    }
}

fn item_edit_rule(cx: &Cx) -> Rule {
    Rule::when(cx.single_text().is_some() || rename_target(cx)).label(nm(if cx.single_text().is_some() { "item.edit-text" } else { "item.edit" }))
}

fn go_to(cx: &Cx, id: &str) -> Rule {
    let config = cx.client.config.as_ref();
    Rule::when(match id {
        "nav.root" => true,
        "nav.todos" => config.is_some_and(|config| config.todo_parent),
        "nav.views" => config.is_some_and(|config| config.view_parent),
        _ => config.is_some_and(|config| config.notes_parent),
    })
}

fn rule(cx: &Cx, id: &str) -> Rule {
    let client = cx.client;
    match id {
        "item.complete" => {
            let items = cx.todos();
            Rule::when(items.is_some()).label(nm_opp(id, items.as_ref().is_some_and(|items| items.iter().all(|item| is_done(item)))))
        }
        "todo.status" => Rule::when(cx.todos().is_some()).hint(|| shared_hint(&cx.todos().unwrap_or_default(), |item| status_label(&todo_status(item)))),
        "todo.schedule.today" => schedule_rule(cx, "today"),
        "todo.schedule.tomorrow" => schedule_rule(cx, "tomorrow"),
        "todo.schedule.this-weekend" | "todo.schedule.next-week" | "todo.schedule.later" => Rule::when(cx.todos().is_some()),
        "todo.schedule.set" => Rule::when(cx.todos().is_some()).hint(|| {
            let items = cx.todos().unwrap_or_default();
            shared_hint(&items, |item| when_hint(cx, item, items.len() == 1))
        }),
        "todo.schedule.clear" => Rule::when(cx.todos().is_some_and(|items| items.iter().any(|item| schedule_of(item).is_some()))),
        "todo.reminder.set" | "todo.calendar.block" | "todo.calendar.link" => Rule::when(cx.todo().is_some()),
        "todo.block" => Rule::when(cx.todo().is_some()).hint(|| blocked_hint(cx, &cx.todo().unwrap())),
        "todo.unblock" => Rule::when(cx.todo().is_some_and(|item| blocked_reason(&item).is_some())),
        "todo.description" | "todo.next.set" | "todo.url.set" | "todo.links.set" | "todo.review.set" => Rule::when(cx.todo().is_some() && cx.shows("todo-text")),
        "todo.open-url" => Rule::when(openable_url(cx)),
        "todo.copy-url" => Rule::when(!todo_urls(cx).is_empty()),
        "item.message-agent" => Rule::when(message_agent_path(cx) && cx.shows("agent-message")).hint(|| {
            let item = cx.single_item().map(|view| view.value.clone());
            match item {
                Some(item) if item_session(&item).is_some() => item_session_title(&item).map(str::trim).filter(|title| !title.is_empty()).unwrap_or("Assigned session").to_string(),
                _ => "New session".into(),
            }
        }),
        "todo.assign" => Rule::when(cx.todo().is_some() && (cx.shows("assign-agent") || cx.store.plugins.searches())),
        "item.message-assignee" => Rule::when(single_details(cx).is_some_and(|details| cx.store.plugins.sends(text(details, "provider")))).hint(|| single_details(cx).and_then(|details| filled(get(details, "title"))).unwrap_or("Assignee").to_string()),
        "link.mark-read" => Rule::when(replied(cx)),
        "link.open" => Rule::when(single_details(cx).is_some_and(|details| filled(get(details, "open")).is_some() || get(details, "terminal").as_array().is_some_and(|argv| !argv.is_empty()))),
        "link.details" => Rule::when(single_details(cx).is_some() || cx.single_item().is_some_and(|view| get(view.value, "linkDetails").is_object())),
        "directory.link-from" => Rule::when(new_insertion(cx).is_some() && cx.store.plugins.searches()),
        "todo.start-agent" => todo_form(cx, "start-agent", cx.todo().is_some() && config_has(cx, |config| config.opencode_servers > 0)),
        "todo.link-session" => todo_form(cx, "link-session", cx.todo().is_some()),
        "todo.session-details" => todo_form(cx, "session-details", cx.todo().is_some_and(|item| !get(&item, "assignee").is_null())),
        "todo.copy-agent-title" => Rule::when(cx.todo().is_some_and(|item| filled(get(get(&item, "assignee"), "title")).is_some())),
        "todo.clear-assignee" => Rule::when(cx.todo().is_some_and(|item| !get(&item, "assignee").is_null())),
        "opencode.open-tui" => Rule::when(session(cx).is_some_and(|link| opens_session(cx, link))),
        "opencode.open-web" => Rule::when(session(cx).is_some_and(|link| filled(get(get(link, "details"), "open")).is_some() && client.reaches_local_servers)),
        "opencode.mark-read" => Rule::when(replied(cx)),
        "session.open" => {
            let main = main_agent_action(cx);
            Rule::when(main.is_some()).hint(|| main.map_or(String::new(), |main| evaluate(cx, main).label))
        }
        "session.open-opencode" => Rule::when(session(cx).is_some_and(|link| opens_session(cx, link))),
        "session.copy-link" | "opencode.copy-id" | "opencode.copy-url" => Rule::when(session(cx).is_some()),
        "opencode.copy-title" => Rule::when(session_item(cx).is_some_and(|item| item_session_title(item).is_some_and(|title| !title.is_empty()))),
        "comment.add" => Rule::when(comment_target(cx)),
        "comment.copy-link" => Rule::when(comment_path_of(cx)),
        "history.undo" | "history.redo" => {
            let undo = id == "history.undo";
            let step = if undo { &client.history.undo } else { &client.history.redo };
            Rule::when(client.history.open && step.is_some())
                .label(match step { Some(step) => format!("{} {}", nm(id), step), None => nm(id) })
                .reason(if client.history.open { format!("Nothing to {}", if undo { "undo" } else { "redo" }) } else { "Undo history is not available".to_string() })
        }
        "item.copy" => Rule::when(every(cx, |target| copied(cx, target))).reason(if cx.any_field() { "Nothing to copy" } else { "" }),
        "item.copy-rendered" => Rule::when(!cx.targets.is_empty()),
        "item.copy-links" => Rule::when(every(cx, referenced)),
        "item.cut" => {
            let field = cx.field();
            Rule::when(match &field { Some(field) => can_clear(field), None => removals(cx, remove::Command::Delete).is_some() })
                .reason(match &field { Some(field) => unclearable(field), None => refusal(cx, id) })
        }
        "item.paste" => paste_rule(cx, cursor_placement(cx), false),
        "item.paste-below" => paste_rule(cx, beside_placement(cx, true, false), false),
        "item.paste-above" => paste_rule(cx, beside_placement(cx, false, false), false),
        "item.paste-inside" => paste_rule(cx, inside_placement(cx), false),
        "item.paste-symlink-below" => paste_rule(cx, beside_placement(cx, true, false), true),
        "item.paste-symlink-above" => paste_rule(cx, beside_placement(cx, false, false), true),
        "item.paste-symlink-inside" => paste_rule(cx, inside_placement(cx), true),
        "item.move-to" => Rule::when(moves(cx).is_some()),
        "item.symlink-in" => Rule::when(linked_paths(cx)),
        "item.move-and-leave-links" => Rule::when(moved_paths(cx) && moves(cx).is_some_and(|moves| moves.iter().all(remove::Moving::moves_only)) && linked_paths(cx) && !cx.targets.iter().any(is_symlink)),
        "item.favourite" => {
            let path = favourite_path(cx);
            let favourite = path.as_ref().is_some_and(|path| config_has(cx, |config| config.favourites.contains(path)));
            Rule::when(path.is_some()).label(nm_opp(id, favourite))
        }
        "item.remove" => match cx.field() {
            Some(field) => Rule::when(can_clear(&field)).label(if field.value.is_some() { "Remove" } else { "Clear" }).reason(unclearable(&field)),
            None => match removals(cx, remove::Command::Remove) {
                Some(removals) => {
                    let effects: Vec<Vec<Effect>> = removals.iter().map(|(_, effects)| effects.clone()).collect();
                    let deletes = effects.iter().flatten().any(|effect| effect.deletes());
                    Rule::when(true).label(remove::label(&effects)).destructive(deletes).icon(if deletes { "trash" } else { "close" })
                }
                None => Rule::when(false).label(nm(id)).reason(refusal(cx, id)),
            },
        },
        "item.delete" => match removals(cx, remove::Command::Delete) {
            Some(removals) if removals.iter().all(|(_, effects)| effects.iter().all(|effect| effect.deletes())) => {
                let name = if only_links(cx) { "Delete link".to_string() } else { nm(id) };
                Rule::when(true).label(if cx.targets.len() > 1 { format!("{name} {} selected", cx.targets.len()) } else { name })
            }
            Some(removals) => Rule::when(true).label(remove::label(&removals.into_iter().map(|(_, effects)| effects).collect::<Vec<_>>())).destructive(false).icon("close"),
            None => Rule::when(false).reason(refusal(cx, id)),
        },
        "item.show-as-content" => display_rule(cx, "content"),
        "item.show-as-file" => display_rule(cx, "file"),
        "view.markdown-display" => Rule::when(markdown_display(cx).is_some()).label(nm_opp(id, markdown_display(cx) == Some("content"))),
        "item.convert-text-to-todo" | "text.shift-right" | "text.shift-left" | "item.edit-text" | "item.rename-file" | "item.open-file" => Rule::when(if id == "item.edit-text" || id == "item.rename-file" || id == "item.open-file" { cx.single_text().is_some() } else { cx.texts() }),
        "item.turn-into-heading" => Rule::when(cx.single_text().is_some()).label(nm_opp(id, cx.single_text().is_some_and(|text| text.heading_level.is_some()))),
        "item.reorder-up" => if cx.any_field() { move_field_rule(cx, id, -1) } else { arrangement_rule(cx, "up", id) },
        "item.reorder-down" => if cx.any_field() { move_field_rule(cx, id, 1) } else { arrangement_rule(cx, "down", id) },
        "item.indent" => arrangement_rule(cx, "indent", id),
        "item.outdent" => arrangement_rule(cx, "outdent", id),
        "item.create" => Rule::when(top_insertion(cx).is_some()),
        "item.insert-below" => if cx.any_field() { add_field_rule(cx, true) } else { Rule::when(beside_insertion(cx, true).is_some()) },
        "item.insert-above" => if cx.any_field() { add_field_rule(cx, false) } else { Rule::when(beside_insertion(cx, false).is_some()) },
        "item.add-field" => {
            let site = field_site(cx);
            let rule = Rule::when(site.as_ref().is_some_and(|site| addable(cx, site) > 0));
            if site.is_some() { rule.reason("No fields to add") } else { rule }
        }
        "item.add-inside" => Rule::when(inside_insertion(cx).is_some()),
        "item.add-to-section" => Rule::when(section_insertion(cx).is_some()),
        "item.create-text" | "item.create-heading" | "item.create-todo" | "item.create-folder" | "item.create-file" | "item.create-note" | "query.create" | "directory.item-picker" | "opencode.link-session" => Rule::when(new_insertion(cx).is_some()),
        "item.quick-note" | "view.refresh" | "index.refresh" | "workspace.migrate" => Rule::when(true),
        "item.edit" => if cx.any_field() { edit_field_rule(cx) } else { item_edit_rule(cx) },
        "item.edit-source" => Rule::when(client.edits_source && source_item(cx)),
        "directory.insert-inline-link" => Rule::when(client.inserts_item_link),
        "item.open-physical" => {
            let target = cx.single();
            let label = match target {
                Some(target) if target.field_view().is_some() => { let field = target.field_view().unwrap(); if field.value.is_some() || field.name == "location" { "Open".to_string() } else { "Edit".to_string() } }
                Some(target) if target.item_view().is_some_and(|view| is_error(view.value)) => "Retry".to_string(),
                _ => nm(if opens_elsewhere(target) { "item.open-physical" } else { "item.open" }),
            };
            let reason = match cx.field() {
                Some(field) => format!("{} cannot be edited", field.label),
                None => if cx.targets.len() > 1 { "Open needs a single target".to_string() } else { "Open is unavailable here".to_string() },
            };
            let icon = if target.and_then(Target::item_view).is_some_and(|view| is_error(view.value)) { "retry" } else { "open" };
            Rule::when(opens(cx, true)).label(label).reason(reason).icon(icon)
        }
        "item.open" => {
            let error = cx.single_item().is_some_and(|view| is_error(view.value));
            let icon = if error { "retry" } else { "open" };
            Rule::when(opens(cx, false)).label(if error { "Retry".to_string() } else { nm(id) }).reason(if cx.targets.len() > 1 { "Open needs a single target" } else { "Open is unavailable here" }).icon(icon)
        }
        "item.open-to-right" => Rule::when(client.opens_to_side && cx.single().is_some_and(|target| target.field_view().is_none() && !target.text_view().is_some_and(|text| text.heading_level.is_some())) && opens(cx, false) && !cx.single_item().is_some_and(|view| is_error(view.value))).reason("Open to the Right needs a single page to open"),
        "view.zoom-in" => Rule::when(opens(cx, false) && !cx.single_item().is_some_and(|view| is_error(view.value))),
        "nav.parent" => Rule::when(!cx.options.zoom_stack.is_empty() || !cx.current().is_empty() || client.route_levels > 0),
        "nav.back" => Rule::when(client.can_step.back),
        "nav.forward" => Rule::when(client.can_step.forward),
        "nav.reveal" => Rule::when(revealed(cx)),
        "nav.reveal-target" => Rule::when(cx.single_item().is_some_and(|view| view.symlink)),
        "nav.root" | "nav.todos" | "nav.views" | "nav.notes" => go_to(cx, id),
        "directory.open-inline-link" => Rule::when(cx.single_text().is_some_and(|text| text.raw_text.contains("[[") && inline_links(text.raw_text) > 0)),
        "help.open" => form_rule(cx, "help"),
        "app.quit" => Rule::when(client.quits),
        "trash.open" => form_rule(cx, "trash"),
        "settings.edit-workspace" => Rule::when(client.edits_settings && client.config.is_some()),
        "settings.workspace" => form_rule(cx, "settings"),
        "command.open" => form_rule(cx, "command-search"),
        "jump.open" => form_rule(cx, "item-search"),
        "search.open" => form_rule(cx, "find"),
        "item.expand" | "item.collapse" => {
            let open = id == "item.expand";
            Rule::when(disclosure(cx) == Some(!open)).label(if cx.single().is_some_and(|target| target.text_view().is_some()) { nm_opp("item.fold-section", open) } else { nm(id) })
        }
        "item.toggle-contents" => Rule::when(disclosure(cx).is_some()),
        "item.fold-section" => Rule::when(cx.single_text().is_some() && disclosure(cx).is_some()).label(nm_opp(id, disclosure(cx) == Some(false))),
        "item.expand-subtree" => Rule::when(cx.single_item().is_some_and(|view| is_layer(view.value)) && !flat_layout(cx.options)),
        "item.collapse-subtree" => Rule::when(cx.single_item().is_some_and(|view| view.expanded) && !flat_layout(cx.options)),
        "view.expand-layer" | "view.expand-all" => Rule::when(!flat_layout(cx.options) && has_collapsed_layers(cx)).reason(layers_unavailable(cx).unwrap_or_default()),
        "view.collapse-layer" | "view.collapse-all" => Rule::when(!flat_layout(cx.options) && has_expanded_layers(cx)).reason(layers_unavailable(cx).unwrap_or_default()),
        id if id.starts_with("view.expand-to-layers.") => Rule::when(!flat_layout(cx.options) && cx.layer_rows().iter().any(|row| matches!(row, Row::Item { .. }))).reason(layers_unavailable(cx).unwrap_or_default()),
        "view.layout-toggle" => Rule::when(true).label(nm_opp(id, cx.options.layout.as_deref().is_some_and(|layout| layout != "document"))),
        "query.add" => Rule::when(query_host(cx).is_some_and(|host| !has_query_source(&host))),
        "query.remove" => Rule::when(query_host(cx).is_some_and(|host| has_query_source(&host))),
        "query.expression" | "query.edit" => Rule::when(cx.store.queries.contains_key(cx.current())),
        "view.sort.add" | "view.group.add" => {
            let field = if id == "view.sort.add" { "sort" } else { "group" };
            let listing = opened_listing(cx);
            Rule::when(listing.is_some()).label(if listing.as_ref().is_some_and(|item| saved_listing_field(item, field).is_some()) { format!("Edit {field}…") } else { nm(id) })
        }
        "query.order.clear" => Rule::when(has_manual_order(cx)),
        "view.hidden-toggle" => Rule::when(true).label(nm_opp(id, cx.options.show_hidden)),
        "view.filter" | "settings.hidden" => Rule::when(client.config.is_some() && cx.shows("facets")),
        "view.filter-clear" => Rule::when(config_has(cx, |config| config.filter)),
        "view.filter-save" => Rule::when(cx.current_item().is_some_and(|item| !is_error(item) && is_directory(item))),
        "selection.all" => Rule::when(cx.keys.first().is_some_and(|key| cx.placement.host_rows(key) > 0)),
        "selection.section" => Rule::when(cx.single_text().is_some_and(|text| text.heading_level.is_some())),
        "selection.row" => {
            let key = cx.single().map(Target::key);
            let selectable = key.is_some_and(|key| cx.placement.is_selectable(key));
            Rule::when(client.picks_rows && selectable).label(nm_opp(id, key.is_some_and(|key| selectable && cx.is_picked(key))))
        }
        "selection.through" => {
            let key = cx.single().map(Target::key).filter(|key| cx.placement.is_selectable(key));
            let selection_first = cx.options.selection_row_keys.first();
            Rule::when(client.picks_rows && key.is_some() && client.pick_anchor.is_some() && cx.options.selection_active && matches!((key, selection_first), (Some(key), Some(first)) if cx.placement.same_host(key, first)))
        }
        "selection.clear" => Rule::when(cx.options.selection_active),
        _ => Rule::when(false),
    }
}

fn source_item(cx: &Cx) -> bool {
    let item: Option<Arc<Value>> = if cx.targets.is_empty() { cx.current_item().cloned() } else { cx.single_item().map(|view| view.value.clone()) };
    item.is_some_and(|item| get(&item, "editableSource").as_bool().unwrap_or(false))
}

fn inline_links(raw: &str) -> usize {
    let mut count = 0;
    let mut rest = raw;
    while let Some(start) = rest.find("[[") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("]]") else { break };
        let inner = &after[..end];
        if !inner.is_empty() && !inner.contains(['[', ']', '\n']) {
            count += 1;
            rest = &after[end + 2..];
        } else {
            rest = &rest[start + 1..];
        }
    }
    count
}

const FIELD_COMMANDS: [&str; 14] = [
    "item.open-physical", "item.edit", "item.copy", "item.copy-rendered", "item.cut", "item.remove", "item.expand", "item.collapse", "item.toggle-contents", "item.insert-above", "item.insert-below", "item.add-field", "item.reorder-up", "item.reorder-down",
];

fn is_item_command(id: &str) -> bool {
    let family = id.split('.').next().unwrap_or("");
    (matches!(family, "item" | "todo" | "comment" | "opencode" | "session" | "link" | "text" | "directory") || matches!(id, "view.zoom-in" | "query.add" | "query.remove")) && !matches!(id, "item.create" | "item.quick-note")
}

fn refused_on_field(cx: &Cx, id: &str) -> bool {
    cx.any_field() && is_item_command(id) && !FIELD_COMMANDS.contains(&id)
}

fn available(cx: &Cx, id: &str) -> bool {
    !refused_on_field(cx, id) && rule(cx, id).available
}

/// The commands that work on any link provider's details, which no client runs until it lists them in `handles`.
const GENERIC: [&str; 5] = ["item.message-assignee", "link.mark-read", "link.open", "link.details", "directory.link-from"];

fn evaluate(cx: &Cx, id: &str) -> Eval {
    let refused = refused_on_field(cx, id);
    let unhandled = match &cx.client.handles {
        Some(handles) => !handles.contains(id),
        None => GENERIC.contains(&id),
    };
    let rule = rule(cx, id);
    let label = rule.label.clone().unwrap_or_else(|| nm(id));
    let available = !refused && !unhandled && rule.available;
    let reason = if available {
        None
    } else if unhandled {
        Some(format!("{} is not in this app yet", nm(id).replacen('…', "", 1)))
    } else if refused {
        Some(format!("{} works on the title line", nm(id)))
    } else {
        Some(match rule.reason.filter(|reason| !reason.is_empty()) {
            Some(reason) => reason,
            None => format!("{} is unavailable here", label.replacen('…', "", 1)),
        })
    };
    let icon = rule.icon.or_else(|| icon_of(cx, id, &label)).or_else(|| catalogue::find(id).and_then(|command| command.icon).map(str::to_string));
    Eval { available, label, hint: if refused { None } else { rule.hint }, current: !refused && rule.current, reason, icon, destructive: rule.destructive, ..Eval::default() }
}

fn icon_of(cx: &Cx, id: &str, label: &str) -> Option<String> {
    match id {
        "item.complete" => Some(if label == "Reopen" { "reopen" } else { "complete" }.to_string()),
        "view.markdown-display" => Some(if cx.store.listings.get(cx.current()).is_some_and(|listing| listing.display.default.as_deref() == Some("content")) { "file" } else { "text" }.to_string()),
        _ => None,
    }
}

pub(crate) fn all(cx: &Cx) -> Vec<(String, Eval)> {
    let builtin = COMMANDS.iter().map(|command| (command.id.to_string(), evaluate(cx, command.id)));
    builtin.chain(cx.store.plugins.commands.iter().map(|command| (command.id.clone(), plugin_eval(cx, command)))).collect()
}

// ---- the call

/// The item a row's `ItemRef` names, from what the store holds.
pub(crate) fn item_of(store: &Store, item: &ItemRef) -> Option<Arc<Value>> {
    match item.src {
        "entry" => store.listings.get(&item.host)?.entries.iter().find(|entry| entry.path == item.path).map(|entry| entry.value.clone()),
        "child" => store.queries.get(&item.host)?.children.iter().find(|entry| entry.path == item.path).map(|entry| entry.value.clone()),
        "target" => {
            let entry = store.listings.get(&item.host).and_then(|listing| listing.entries.iter().find(|entry| entry.path == item.path)).or_else(|| store.queries.get(&item.host).and_then(|query| query.children.iter().find(|entry| entry.path == item.path)))?;
            entry.target.clone()
        }
        "result" => store.queries.get(&item.host)?.items.iter().find(|candidate| item_path(candidate) == item.path).cloned(),
        _ => store.items.get(&item.path).cloned(),
    }
}

fn target_of(placement: &Placement, store: &Store, options: &Options, drawer: &Option<Value>, full: &OnceCell<Vec<Row>>, key: &str) -> Option<Target> {
    if let Some(path) = key.strip_prefix("header:") {
        let value = store.items.get(path)?.clone();
        let row = Row::Item { key: key.to_string(), directory_path: Some(json::parent_path(path).to_string()), entry_path: path.to_string(), item: ItemRef::store(path), value: value.clone(), symlink: false, result_parent: None, result_of: None, comments_of: None, expandable: rows::is_expandable(&value), expanded: false, depth: 0, content: None, state: Default::default(), chips: vec![], remove: None };
        return Some(Target { row, item: Some(value) });
    }
    let row = placement.row(key).or_else(|| {
        let rows = full.get_or_init(|| {
            let mut options = options.clone();
            options.todo_properties = true;
            options.mode = rows::Mode::Page;
            options.scoped = true;
            options.scopes = None;
            rows::build_scoped(store, &options)
        });
        rows.iter().find(|row| row.key() == key).cloned()
    });
    if let Some(row) = row {
        let item = match &row {
            Row::Field { item, .. } | Row::FieldValue { item, .. } => item_of(store, item),
            _ => None,
        };
        return Some(Target { row, item });
    }
    let path = drawer.as_ref().and_then(Value::as_str)?;
    let item = store.items.get(path)?.clone();
    let fc = FieldCtx { store, options, own_query: None };
    let block = fields::field_block(&fc, &item, &ItemRef::given(), &format!("field:{path}"), 0, path == options.path && options.crossed_symlink);
    let row = block.rows.into_iter().find(|row| row.key() == key)?;
    Some(Target { row, item: Some(item) })
}

fn to_json<T: Serialize>(value: &T) -> Result<String, String> {
    serde_json::to_string(value).map_err(|error| error.to_string())
}

#[derive(Serialize)]
struct Listed {
    id: String,
    label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    hint: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    current: bool,
    available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    icon: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    destructive: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    group: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    plugin: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    input: bool,
}

pub fn catalogue_json() -> String {
    let list: Vec<Value> = COMMANDS.iter().map(|command| serde_json::json!({ "id": command.id, "name": command.name, "opposite": command.opposite, "group": command.group, "icon": command.icon, "destructive": command.destructive, "aliases": command.aliases })).collect();
    Value::Array(list).to_string()
}

pub fn run(store: &Store, built: &Built, key: &str, options: Options, request: &str) -> Result<String, String> {
    let request_value: Value = serde_json::from_str(request).map_err(|error| error.to_string())?;
    let drawer = request_value.get("drawer").cloned();
    let request: Request = serde_json::from_value(request_value).map_err(|error| error.to_string())?;
    let placement = Placement::new(store, built, key, options.clone());
    let full = OnceCell::new();
    let targets: Vec<Target> = request.keys.iter().filter_map(|key| target_of(&placement, store, &options, &drawer, &full, key)).collect();
    let cx = Cx { store, options: &options, client: &request.client, placement: &placement, keys: targets.iter().map(|target| target.key().to_string()).collect(), targets };
    let evals = all(&cx);
    let menu = crate::menu::build(&cx, &evals, request.selection);
    let commands: Vec<Listed> = evals.iter().map(|(id, eval)| Listed { id: id.clone(), label: eval.label.clone(), hint: eval.hint.clone(), current: eval.current, available: eval.available, reason: eval.reason.clone(), icon: eval.icon.clone(), destructive: eval.destructive, group: eval.group.clone(), plugin: eval.plugin.clone(), input: eval.input }).collect();
    let differs = delete_differs(&cx);
    let remove = removals(&cx, remove::Command::Remove).map(|removals| removal_plan(&removals, differs));
    let delete = removals(&cx, remove::Command::Delete).map(|removals| removal_plan(&removals, differs));
    let moving = moves(&cx);
    to_json(&serde_json::json!({ "move": moving, "commands": commands, "menu": menu.as_ref().map(|menu| menu.menu_json()), "phone": menu.as_ref().map(|menu| menu.phone_json()), "phoneKind": menu.as_ref().map(|menu| menu.phone_kind.clone()), "unlisted": menu.as_ref().map(|menu| menu.unlisted.clone()), "remove": remove, "delete": delete }))
}

#[cfg(test)]
mod tests {
    use crate::View;
    use serde_json::{json, Value};

    fn loaded(plugins: Value) -> (View, String) {
        let assignee = json!({ "uri": "opencode://session/ses_a", "target": { "kind": "opencode-session", "sessionId": "ses_a" }, "title": "Fix login", "details": { "provider": "opencode", "uri": "opencode://session/ses_a", "title": "Fix login", "state": "watching", "open": "http://stub/session/ses_a", "unread": { "at": 20, "label": "Replied" }, "data": { "sessionId": "ses_a" }, "updatedAt": null, "error": null } });
        let todo = json!({ "path": "home/t", "name": "t", "title": "T", "type": "todo", "entryKind": "directory", "frontmatter": { "status": "ready", "url": "https://x.test" }, "assignee": assignee });
        let page = json!({ "path": "home", "name": "home", "type": "folder", "entryKind": "directory", "frontmatter": {} });
        let mut view = View::new();
        view.put("item", "home", &page.to_string()).unwrap();
        view.put("item", "home/t", &todo.to_string()).unwrap();
        view.put("listing", "home", &json!({ "entries": [todo] }).to_string()).unwrap();
        view.put("plugins", "", &plugins.to_string()).unwrap();
        let options = json!({ "mode": "page", "path": "home", "today": "2026-12-14", "layout": "document", "scoped": true }).to_string();
        let rows: Value = serde_json::from_str(&view.rows(&options).unwrap()).unwrap();
        let key = rows["rows"].as_array().unwrap().iter().find(|row| row["kind"] == "item").unwrap()["key"].as_str().unwrap().to_string();
        (view, format!("{options}\u{0}{key}"))
    }

    fn ask(view: &View, packed: &str, client: Value, keys: bool) -> Value {
        let (options, key) = packed.split_once('\u{0}').unwrap();
        let request = json!({ "keys": if keys { vec![key] } else { vec![] }, "client": client });
        serde_json::from_str(&view.commands(options, &request.to_string()).unwrap()).unwrap()
    }

    fn command<'a>(answer: &'a Value, id: &str) -> &'a Value {
        answer["commands"].as_array().unwrap().iter().find(|command| command["id"] == id).unwrap_or_else(|| panic!("{id} listed"))
    }

    fn plugin_command(id: &str, when: Value) -> Value {
        json!({ "id": id, "plugin": "opencode", "name": "Do it…", "group": "Todos", "icon": "bot", "when": when, "input": [{ "name": "prompt", "label": "Prompt", "required": true, "kind": "text", "dynamic": false }] })
    }

    #[test]
    fn generic_commands_follow_the_details_and_the_providers() {
        let providers = json!([{ "id": "opencode", "plugin": "opencode", "search": true, "send": true, "markRead": true }]);
        let (view, packed) = loaded(json!({ "commands": [], "providers": providers }));
        let handled = json!({ "handles": ["item.message-assignee", "link.mark-read", "link.open", "link.details", "directory.link-from", "todo.assign"] });
        let answer = ask(&view, &packed, handled, true);
        for id in ["item.message-assignee", "link.mark-read", "link.open", "link.details", "todo.assign"] {
            assert_eq!(command(&answer, id)["available"], true, "{id}");
        }
        assert_eq!(command(&answer, "item.message-assignee")["hint"], "Fix login");
        let unhandled = ask(&view, &packed, json!({}), true);
        assert_eq!(command(&unhandled, "link.mark-read")["available"], false);
        let (silent, packed) = loaded(json!({ "commands": [], "providers": [{ "id": "opencode", "plugin": "opencode", "search": false, "send": false, "markRead": false }] }));
        let answer = ask(&silent, &packed, json!({ "handles": ["item.message-assignee", "link.mark-read", "todo.assign"] }), true);
        assert_eq!(command(&answer, "item.message-assignee")["available"], false);
        assert_eq!(command(&answer, "link.mark-read")["available"], true);
        assert_eq!(command(&answer, "todo.assign")["available"], false);
    }

    #[test]
    fn plugin_commands_follow_their_when() {
        let commands = json!([
            plugin_command("opencode.here", json!({ "selection": "todo", "provider": "opencode" })),
            plugin_command("github.elsewhere", json!({ "selection": "todo", "provider": "github" })),
            plugin_command("opencode.items", json!({ "selection": "items", "field": { "name": "url", "present": true } })),
            plugin_command("opencode.no-url", json!({ "selection": "item", "field": { "name": "url", "present": false } })),
            plugin_command("opencode.anywhere", json!({ "selection": "none" })),
            plugin_command("opencode.optional", json!({ "selection": "optional-todo" })),
        ]);
        let (view, packed) = loaded(json!({ "commands": commands, "providers": [] }));
        let on_row = ask(&view, &packed, json!({}), true);
        let available = |answer: &Value, id: &str| command(answer, id)["available"].as_bool().unwrap();
        assert!(available(&on_row, "opencode.here"));
        assert!(!available(&on_row, "github.elsewhere"));
        assert!(available(&on_row, "opencode.items"));
        assert!(!available(&on_row, "opencode.no-url"));
        assert!(!available(&on_row, "opencode.anywhere"));
        assert!(available(&on_row, "opencode.optional"));
        assert_eq!((command(&on_row, "opencode.here")["plugin"].as_str(), command(&on_row, "opencode.here")["input"].as_bool(), command(&on_row, "opencode.here")["group"].as_str()), (Some("opencode"), Some(true), Some("Todos")));
        assert!(on_row["menu"]["entries"].as_array().unwrap().iter().any(|entry| entry["id"] == "opencode.here"));
        assert!(!on_row["menu"]["entries"].as_array().unwrap().iter().any(|entry| entry["id"] == "github.elsewhere"));
        let on_page = ask(&view, &packed, json!({}), false);
        assert!(available(&on_page, "opencode.anywhere"));
        assert!(available(&on_page, "opencode.optional"));
        assert!(!available(&on_page, "opencode.here"));
    }
}
