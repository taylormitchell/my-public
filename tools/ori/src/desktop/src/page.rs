//! A page: what the window asks `ori-view` to build (`Spec`), the loading that feeds it on the worker (`load`, through
//! `ori-store`, which reads only what it does not hold fresh), and the rows it returns, resolved to the items they name and cut
//! to what the window draws (`Row`). Which rows a page has, in what order, grouped, folded or expanded, is all `ori-view`'s;
//! what a page reads and when it reads it again is `ori-store`'s.

use crate::client::{OriClient, Result};
use crate::live::Live;
use crate::service::Worker;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;
use std::sync::atomic::Ordering;

pub const LAYOUTS: &[(&str, &str)] = &[("document", "Document"), ("list", "List"), ("cards", "Cards"), ("icons", "Icons"), ("kanban", "Kanban")];
pub const GROUPINGS: &[(&str, &str)] = &[("none", "None"), ("heading", "Heading"), ("attention", "Attention"), ("agent", "Agent"), ("status", "Status"), ("type", "Type"), ("parent", "Parent")];

/// Everything a page build reads besides the workspace: the page and the disclosure the user chose on it.
#[derive(Clone, Debug, Default)]
pub struct Spec {
    pub path: String,
    pub today: String,
    pub layout: String,
    /// Expanded rows, by row key, with the path whose contents each reveals.
    pub expanded: BTreeMap<String, String>,
    /// The page's grouping on this device; `None` keeps the folder's own.
    pub grouping: Option<String>,
    pub collapsed_groups: BTreeSet<String>,
    pub revealed: BTreeSet<String>,
    pub collapsed_headings: BTreeSet<String>,
    pub comments_open: bool,
    /// The field block (its key prefix) and the field Add field is adding there, which `ori-view` shows with its editor open.
    pub adding_field: Option<(String, String)>,
    /// Whether the header's metadata drawer is flipped from its default: open on a todo, closed on a folder (web's seam).
    pub metadata_flipped: bool,
    /// The fields opened out of their one line, by field row key (web's `expandedMetadataFields`).
    pub open_fields: BTreeSet<String>,
    /// Show hidden items (`H`), which carries over to the pages the tab opens next, as web's `showHidden`.
    pub show_hidden: bool,
    /// The headings zoomed into, outermost first (NAV-07): the page shows the innermost one's section.
    pub zoom: Vec<Zoom>,
    /// The way the page was reached when that crossed a symlink (NAV-03): the link's placement, one level per folder, ending at the link
    /// with the target's path. Empty when the route is the page's own path.
    pub route: Vec<Level>,
}

/// One step of a route: the name the crumb shows, the path it opens, and whether it is a symlink the route crossed.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Level { pub label: String, pub path: String, pub crossed: bool }

/// A route is kept only when it crossed a symlink; otherwise it is the page's own path.
pub fn crossed(route: Vec<Level>) -> Vec<Level> {
    if route.iter().any(|level| level.crossed) { route } else { Vec::new() }
}

fn physical_levels(path: &str) -> Vec<Level> {
    let parts: Vec<&str> = path.split('/').filter(|part| !part.is_empty()).collect();
    (0..parts.len()).map(|i| Level { label: parts[i].to_owned(), path: parts[..=i].join("/"), crossed: false }).collect()
}

/// A zoomed heading's section, as `ori-view`'s `Zoom` and web's `DirectoryZoom`.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Zoom { pub directory_path: String, pub entry_path: String, pub level: usize, pub text: String }

impl Spec {
    /// The levels of the route to the page, the path's own when it never crossed a symlink.
    pub fn levels(&self) -> Vec<Level> {
        if self.route.is_empty() { physical_levels(&self.path) } else { self.route.clone() }
    }

    /// The route to `path` opened from this page, through the symlink at `link` when it was opened from one (NAV-03).
    pub fn route_to(&self, path: &str, link: Option<&str>) -> Vec<Level> {
        let mut levels = self.levels();
        let route = match link {
            Some(link) => {
                let placement: Vec<&str> = link.split('/').filter(|part| !part.is_empty()).collect();
                let current: Vec<&str> = self.path.split('/').filter(|part| !part.is_empty()).collect();
                if placement.starts_with(&current) {
                    for i in current.len()..placement.len() - 1 { levels.push(Level { label: placement[i].to_owned(), path: placement[..=i].join("/"), crossed: false }); }
                    levels.push(Level { label: placement[placement.len() - 1].to_owned(), path: path.to_owned(), crossed: true });
                    levels
                } else {
                    let mut levels = physical_levels(link);
                    if let Some(last) = levels.last_mut() { last.path = path.to_owned(); last.crossed = true; }
                    levels
                }
            }
            None => {
                let prefix = if self.path.is_empty() { String::new() } else { format!("{}/", self.path) };
                match path.strip_prefix(&prefix) {
                    Some(rest) => {
                        for (i, label) in rest.split('/').filter(|part| !part.is_empty()).enumerate() { levels.push(Level { label: label.to_owned(), path: format!("{prefix}{}", rest.split('/').take(i + 1).collect::<Vec<_>>().join("/")), crossed: false }); }
                        levels
                    }
                    None => physical_levels(path),
                }
            }
        };
        crossed(route)
    }

    /// What the page loads: its item and contents, each expanded row's, and its newest 20 comments.
    pub fn page(&self, contents: &BTreeMap<String, String>) -> ori_store::Page {
        let expanded = self.expanded.iter().chain(contents).map(|(key, path)| (key.clone(), path.clone())).collect();
        ori_store::Page { path: self.path.clone(), expanded, comments: Some(20) }
    }

    /// The row options; the store adds the expanded rows' load errors and the shared closed metadata.
    fn options(&self) -> Value {
        let mut expanded: Vec<String> = self.expanded.keys().cloned().collect();
        if self.comments_open { expanded.push(comments_fold_key(&self.path)); }
        let mut groupings = json!({});
        if self.grouping.is_some() || !self.collapsed_groups.is_empty() {
            groupings[&self.path] = json!({ "by": self.grouping, "collapsed": self.collapsed_groups });
        }
        json!({
            "mode": "page", "path": self.path, "today": self.today, "layout": self.layout,
            "expandedRows": expanded, "expandedMetadataFields": self.open_fields, "revealedCollections": self.revealed, "collapsedHeadings": self.collapsed_headings,
            "groupings": groupings, "todoProperties": true,
            "addingField": self.adding_field.as_ref().map(|(base, name)| json!({ "base": base, "name": name })),
            "scoped": true, "crossedSymlink": self.route.iter().any(|level| level.crossed), "selectionActive": false, "selectionRowKeys": [], "showHidden": self.show_hidden, "zoomStack": self.zoom,
            "screen": { "client": { "platform": "desktop", "input": "pointer" }, "ui": { "metadataFlipped": self.metadata_flipped } },
        })
    }
}

pub fn row_key_for(path: &str) -> String {
    let parent = path.rsplit_once('/').map_or("", |(parent, _)| parent);
    format!("directory:{parent}:entry:{path}")
}

fn comments_fold_key(directory: &str) -> String {
    format!("directory:{directory}:entry:{}.ori/comments", if directory.is_empty() { String::new() } else { format!("{directory}/") })
}

/// A todo's state as `ori-view` gives it: what its glyph draws, with `agent` (working, watching, permission, question or
/// failed) when the assigned agent's state shows in place of the todo's own, `mark` when its provider draws a mark in place of
/// the agent state's shape, and `title` as the glyph's tooltip.
#[derive(Clone, Debug, PartialEq)]
pub struct Todo { pub display: String, pub label: String, pub agent: Option<String>, pub mark: Option<String>, pub title: String, pub deferred: bool }

impl Todo {
    pub fn done(&self) -> bool { self.display == "done" || self.display == "closed" }

    fn read(state: &Value) -> Todo {
        let string = |key: &str| state[key].as_str().unwrap_or_default().to_owned();
        Todo { display: string("display"), label: string("label"), agent: state["agent"].as_str().map(str::to_owned), mark: state["mark"].as_str().map(str::to_owned), title: string("title"), deferred: state["deferred"].as_bool().unwrap_or(false) }
    }

    /// What the tree's todo glyph node says to draw (TDO-02): its `state` is the display state, or `agent-<state>` while an agent's shows in its place, with its `mark` and its `text` as the tooltip. Nothing else is drawn from.
    pub fn drawn(glyph: &ori_view::Node) -> Todo {
        let state = glyph.variants.get("state").map_or("ready", String::as_str);
        let agent = state.strip_prefix("agent-");
        Todo { display: if agent.is_some() { "ready" } else { state }.to_owned(), label: String::new(), agent: agent.map(str::to_owned), mark: glyph.variants.get("mark").cloned(), title: glyph.text.clone().unwrap_or_default(), deferred: false }
    }

    /// The state of one todo item, for a glyph drawn outside the page's rows.
    pub fn of(item: &Value, today: &str) -> Todo {
        let states = ori_view::item_states(&Value::Array(vec![item.clone()]).to_string(), today).unwrap_or_default();
        let states: Value = serde_json::from_str(&states).unwrap_or_default();
        Todo::read(&states[0]["todo"])
    }
}

/// A file that Document shows as its content: `markdown` or `text`, and its text once the store has read it.
#[derive(Clone, Debug, PartialEq)]
pub struct Content { pub markdown: bool, pub body: Option<String> }

#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    /// A text item: a one-line Markdown file whose text is the row; `as_file` when Document shows it as its file instead.
    Text { heading: Option<usize>, as_file: bool },
    /// An entry, a query result or a comment; a todo's title is its text.
    Item { item: Value, todo: Option<Todo>, symlink: bool, comment: bool, content: Option<Content>, result_of: Option<String> },
    /// A creation draft `ori-view` places among the rows (`compose`): what it becomes (`text`, `todo`, `folder`, …) and how far
    /// it is, `editing`, `saving` or `failed`. Its key is its id, which its entry's row keeps as `node.id`.
    Draft { kind: String, state: String },
    Group,
    Filtered { collection: String },
    CommentsHeading,
    CommentAdd,
    CommentsOlder,
    /// A field of a todo or folder (`item`), with its value as the row shows it.
    Field { name: String, label: String, value: String, item: Value },
    FieldValue { label: String, value: String, open: String },
    Detail { label: String, value: String },
    Ghost,
    Preview,
    /// An expanded decision's form, read-only (DCN-05).
    DecisionPreview { item: Value },
    ShowMore { count: usize },
    Loading,
    Error { message: String },
    /// The foot of an expanded todo's field block: web's drawer seam, which opens or closes the todo's metadata.
    Properties { path: String },
    Other,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub key: String,
    pub kind: Kind,
    /// The entry's path (a symlink's own), empty for rows that are not an entry.
    pub path: String,
    /// The directory the row is an entry of; empty for query results, comments and the rest.
    pub directory: String,
    pub depth: usize,
    pub text: String,
    pub expandable: bool,
    pub expanded: bool,
    /// A Kanban card's preview: a todo's description or next action, or a file's first lines, set by `build`.
    pub preview: Option<String>,
}

impl Row {
    pub fn todo(&self) -> Option<&Todo> {
        match &self.kind { Kind::Item { todo, comment: false, .. } => todo.as_ref(), _ => None }
    }

    pub fn item(&self) -> Option<&Value> {
        match &self.kind { Kind::Item { item, .. } => Some(item), _ => None }
    }

    /// Whether the row's text edits in place: a text item's text, or an item's title, which renames it (web's `canRenameRow`).
    pub fn editable(&self) -> bool {
        match &self.kind {
            Kind::Text { as_file, .. } => !as_file,
            Kind::Item { comment: false, symlink: false, item, .. } => item["type"] != "error",
            Kind::Draft { state, .. } => state == "editing",
            _ => false,
        }
    }

    /// Whether the row is a creation draft, which has no entry yet.
    pub fn is_draft(&self) -> bool { matches!(self.kind, Kind::Draft { .. }) }

    /// What a creation draft becomes.
    pub fn draft_kind(&self) -> Option<&str> { match &self.kind { Kind::Draft { kind, .. } => Some(kind), _ => None } }

    /// Whether editing the row's text renames its item rather than writing text.
    pub fn renames(&self) -> bool { matches!(self.kind, Kind::Item { .. }) && self.editable() }

    /// Whether the row's item is a folder or todo, which a row can move into and a page can open.
    pub fn is_container(&self) -> bool { self.item().is_some_and(is_directory) && !matches!(self.kind, Kind::Item { comment: true, .. }) }

    /// The path a row opens through, which the route to its page keeps (NAV-03): the symlink's own path, or a query match's path under its query.
    pub fn through(&self, target: &str) -> Option<String> {
        if let Kind::Item { result_of: Some(query), .. } = &self.kind {
            let name = target.rsplit('/').next().unwrap_or_default();
            return Some([query.as_str(), name].iter().filter(|part| !part.is_empty()).copied().collect::<Vec<_>>().join("/"));
        }
        Some(self.path.clone()).filter(|path| path != target)
    }

    /// The path the row opens as a page: its item's path, through a symlink.
    pub fn target(&self) -> Option<String> {
        if let Kind::Text { as_file: true, .. } = self.kind { return Some(self.path.clone()); }
        let item = self.item()?;
        let path = item["targetPath"].as_str().or(item["path"].as_str())?;
        Some(path.to_owned())
    }
}

pub fn is_directory(item: &Value) -> bool { item["entryKind"] == "directory" || item["target"]["entryKind"] == "directory" }


/// What one build of a page produced.
#[derive(Clone, Debug, Default)]
pub struct Built {
    pub spec_path: String,
    pub spec_zoom: Vec<Zoom>,
    pub item: Value,
    pub rows: Vec<Row>,
    /// The opened item's field rows (`field_block`), shown in its header.
    pub fields: Vec<Row>,
    /// The fields the opened item has no value for, which Add field offers.
    pub unset: Vec<String>,
    /// A file page's text, its hash for the stale-write guard, and whether it is editable text.
    pub content: Option<(String, Option<String>, bool)>,
    /// The items whose metadata the user closed and those whose metadata the user opened, as the workspace's shared view state has them (DIS-09, DIS-13).
    pub collapsed_metadata: BTreeSet<String>,
    pub expanded_metadata: BTreeSet<String>,
    /// The tree of the page's regions from `ori-view`, which the page's header and rows draw from.
    pub screen: Option<ori_view::Node>,
}

const SESSION_FIELDS: [&str; 4] = ["link", "assignee", "reviewLink", "linkItems"];

/// What a provider's details say that a viewer sees: its state, labels and unread update, not when it was fetched.
fn signal(details: &Value) -> Value {
    json!([details["state"], details["stateLabel"], details["title"], details["unavailable"], details["unread"]["at"]])
}

/// Whether an item names a link a provider may describe, which `/live` is worth asking about: one with details already, or a
/// URI that is not a heading of an Ori workspace (a folder on this machine has no providers, so its items carry no details
/// until `/live` answers), or a todo's link items (web's `hasLiveSession`).
pub fn has_live_link(item: &Value) -> bool {
    let names = |link: &Value| link["details"].is_object() || link["uri"].as_str().is_some_and(|uri| !uri.is_empty() && !uri.starts_with("ori:"));
    ["link", "assignee", "reviewLink"].iter().any(|key| names(&item[*key])) || item["linkItems"].as_array().is_some_and(|links| !links.is_empty())
}

/// The details an item shows, which a `/live` answer may change.
pub fn live_links(item: &Value) -> Value {
    Value::Array(SESSION_FIELDS.iter().map(|key| if *key == "linkItems" { Value::Array(item[*key].as_array().into_iter().flatten().map(|link| signal(&link["details"])).collect()) } else { signal(&item[*key]["details"]) }).collect())
}

/// Puts a `/live` answer's details into an item: those of each link, and the session links whole; true when it changed.
fn merge_live(item: &mut Value, fresh: &Value) -> bool {
    let mut changed = false;
    for key in SESSION_FIELDS {
        if fresh[key].is_null() { continue; }
        if key != "linkItems" && item[key].is_object() {
            let from = fresh[key]["details"].clone();
            if item[key]["details"] != from { item[key]["details"] = from; changed = true; }
        } else if item[key] != fresh[key] {
            item[key] = fresh[key].clone();
            changed = true;
        }
    }
    changed
}

/// Puts what `/live` last said into every item an answer holds: a listing's directory and entries (and their targets), a
/// query's items and children, an item; true when it changed any.
pub fn apply_live(live: &HashMap<String, Value>, value: &mut Value) -> bool {
    if live.is_empty() { return false; }
    if let Value::Array(values) = value {
        return values.iter_mut().fold(false, |changed, value| apply_live(live, value) || changed);
    }
    let mut changed = false;
    if let Some(fresh) = value["path"].as_str().and_then(|path| live.get(path)) {
        let fresh = fresh.clone();
        changed |= merge_live(value, &fresh);
    }
    for key in ["directory", "entries", "items", "children", "target", "item"] {
        if let Some(inner) = value.get_mut(key) { changed |= apply_live(live, inner); }
    }
    changed
}

/// The workspace client as the store reads through it, with what `/live` last said put into each answer.
struct Reader { client: Arc<dyn OriClient>, live: Arc<Live> }

impl ori_store::Client for Reader {
    fn call(&self, route: &str, body: Value) -> Result<Value> {
        let mut answer = self.client.call(route, body)?;
        apply_live(&self.live.sessions(), &mut answer);
        Ok(answer)
    }
}

/// Brings the page up to date in the store (another client's change makes what it holds stale; a `/live` answer goes into
/// it) and returns the rows `ori-view` builds. Runs on the worker.
pub fn load(worker: &mut Worker, spec: &Spec) -> Result<Built> {
    let outside = worker.outside.load(Ordering::Relaxed);
    if outside != worker.seen_outside {
        worker.seen_outside = outside;
        worker.store.changed();
    }
    if !worker.plugins_asked {
        worker.plugins_asked = true;
        if let Ok(answer) = worker.client.call("/plugins/commands", json!({})) { let _ = worker.store.set_plugins(&answer.to_string()); }
    }
    let live = worker.live.revision();
    if live != worker.seen_live {
        worker.seen_live = live;
        let sessions = worker.live.sessions().clone();
        worker.store.patch(|value| apply_live(&sessions, value));
    }
    let reader = Reader { client: worker.client.clone(), live: worker.live.clone() };
    let shown = worker.contents.clone();
    ori_store::load(&mut worker.store, &reader, &spec.page(&shown));
    let built = build(worker, spec)?;
    if worker.contents == shown { return Ok(built); }
    ori_store::load(&mut worker.store, &reader, &spec.page(&worker.contents));
    build(worker, spec)
}

/// Shows tab `tab` the page from what the store holds, stale or not, ahead of `load`'s reads: a page the tab visited (Back,
/// Forward, a crumb) draws at once, and the build after the reads changes only what changed.
pub fn show_held(worker: &mut Worker, tab: crate::panes::TabId, spec: &Spec) {
    let page = spec.page(&BTreeMap::new());
    if worker.outside.load(Ordering::Relaxed) == worker.seen_outside && worker.store.ready(&page) { return; }
    if !worker.store.holds_page(&page) { return; }
    if let Ok(built) = build(worker, spec) { worker.show(tab, move |t| t.apply_built(built)); }
}

/// Tells the drafts and edits that `spec`'s page reloaded (`compose`'s `reloaded`), and builds it again when that changed what
/// they show, as when a created draft's entry is not on the page.
pub fn reloaded(worker: &mut Worker, spec: &Spec, built: Built) -> Result<Built> {
    let view = worker.store.view();
    let state = || view.compose(r#"{"event":"state"}"#);
    let before = state();
    let _ = view.compose(&json!({ "event": "reloaded", "page": spec.path }).to_string());
    if state() == before { return Ok(built); }
    build(worker, spec)
}

/// Whether the rows the worker built last are `spec`'s, from what the workspace holds now, so placement and commands can ask
/// against them without loading.
pub fn current(worker: &Worker, spec: &Spec) -> bool {
    worker.built.as_deref() == Some(format!("{spec:?}").as_str()) && worker.store.ready(&spec.page(&worker.contents))
}

/// The rows, field rows and unset fields of a page from what the store holds.
fn build(worker: &mut Worker, spec: &Spec) -> Result<Built> {
    let built = worker.store.build(&spec.page(&worker.contents), spec.options())?;
    worker.options = Some(built.options.clone());
    worker.built = Some(format!("{spec:?}"));
    let resolver = worker.store.resolver();
    let mut rows: Vec<Row> = built.rows.iter().filter_map(|row| convert(&resolver, row, &Value::Null)).collect();
    let mut contents: BTreeMap<String, String> = built.rows.iter().filter(|row| matches!(row["content"].as_str(), Some("markdown" | "text"))).filter_map(|row| Some((row["key"].as_str()?.to_owned(), row["entryPath"].as_str()?.to_owned()))).collect();
    if spec.layout == "kanban" {
        for row in &mut rows {
            row.preview = card_preview(&resolver, row);
            if card_file(row) { contents.insert(row.key.clone(), row.path.clone()); }
        }
    }
    worker.contents = contents;
    let fields: Vec<Row> = built.fields["rows"].as_array().into_iter().flatten().filter_map(|row| convert(&resolver, row, &built.item)).collect();
    let unset = built.fields["unset"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect();
    let content = built.content.as_ref().and_then(|read| {
        let text = read["content"].as_str()?.to_owned();
        let editable = built.item["editableSource"] == true && read["truncated"] != true;
        Some((text, read["contentHash"].as_str().map(str::to_owned), editable))
    });
    let metadata = |key: &str| built.view_state[key].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect();
    let (collapsed_metadata, expanded_metadata) = (metadata("collapsedMetadata"), metadata("expandedMetadata"));
    Ok(Built { spec_path: spec.path.clone(), spec_zoom: spec.zoom.clone(), item: built.item, rows, fields, unset, content, collapsed_metadata, expanded_metadata, screen: built.screen })
}

/// Shows tab `tab` what `ori-view` predicts `request` makes of the page it last built (ASY-01), at once and without fetching,
/// ahead of the running job's write; the store guards it until the write is done and settles it after. Nothing shows when
/// another page was built since.
pub fn predict(worker: &mut Worker, tab: crate::panes::TabId, spec: &Spec, request: Value) {
    if worker.built.as_deref() != Some(format!("{spec:?}").as_str()) { return; }
    let Some(write) = worker.write else { return };
    // A move into a container the page has not loaded (Indent into a closed todo) would take the row off the page until the
    // build after the write opens it, so the row and its focus wait for that build.
    if request["kind"] == "move" && request["parentPath"].as_str().is_none_or(|parent| !worker.store.holds(&ori_store::Resource::Listing(parent.to_owned()))) { return; }
    if worker.store.predict(write, &request).is_err() { return; }
    if let Ok(built) = build(worker, spec) { worker.show(tab, move |t| t.apply_built(built)); }
}

/// The prediction request of a structure `ori-view` answered: a reorder or a move.
pub fn structure_request(structure: &Value) -> Option<Value> {
    match structure["kind"].as_str()? {
        "reorder" => Some(json!({ "kind": "reorder", "hostKind": structure["hostKind"], "hostPath": structure["hostPath"], "paths": structure["paths"], "relativeTo": structure["relativeTo"], "position": structure["position"] })),
        "move" => Some(json!({ "kind": "move", "paths": structure["paths"], "parentPath": structure["parentPath"], "relativeTo": structure["relativeTo"], "position": structure["position"] })),
        _ => None,
    }
}

/// A heading's Markdown marker for its level, which its text is written with.
pub fn heading_marker(level: usize) -> String { format!("{} ", "#".repeat(level.max(1))) }

/// What a row shows as its text: a todo's title, an item's title or name, a comment's first line.
pub fn item_text(item: &Value) -> String {
    let title = item["title"].as_str().filter(|title| !title.is_empty());
    let name = item["name"].as_str().unwrap_or_default();
    title.unwrap_or(name).to_owned()
}

fn comment_text(comment: &Value) -> String {
    let text = comment["summary"].as_str().or(comment["title"].as_str()).or(comment["body"].as_str()).unwrap_or_default();
    text.lines().find(|line| !line.trim().is_empty()).unwrap_or_default().to_owned()
}

/// A field's value as one line of text.
pub fn field_text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(text) => text.clone(),
        Value::Array(values) => values.iter().map(field_text).filter(|text| !text.is_empty()).collect::<Vec<_>>().join(", "),
        Value::Object(map) => map.iter().filter(|(_, value)| !value.is_null()).map(|(key, value)| format!("{key} {}", field_text(value))).collect::<Vec<_>>().join(" · "),
        other => other.to_string(),
    }
}

const PREVIEW_LENGTH: usize = 400;

/// Whether a Kanban card is a file, whose first lines it previews, so its text is read; a todo or folder is not.
fn card_file(row: &Row) -> bool {
    match &row.kind {
        Kind::Text { as_file: true, .. } => true,
        Kind::Item { item, .. } => row.todo().is_none() && !is_directory(item) && item["entryKind"] == "file",
        _ => false,
    }
}

/// A Kanban card's preview, as web's `tilePreview` gives it: a todo's description or next action, else a file's first lines.
fn card_preview(store: &ori_store::Resolver, row: &Row) -> Option<String> {
    if let Some(item) = row.item().filter(|_| row.todo().is_some()) {
        let field = ["description", "next"].into_iter().find_map(|name| item["frontmatter"][name].as_str().map(str::trim).filter(|text| !text.is_empty()))?;
        return Some(plain_markdown(field));
    }
    if !card_file(row) { return None; }
    let body = store.text(&row.path)?;
    Some(if row.path.ends_with(".md") { plain_markdown(without_frontmatter(&body)) } else { body.trim().chars().take(PREVIEW_LENGTH).collect() })
}

/// Markdown as the words a reader sees, on one line of at most `PREVIEW_LENGTH` characters.
fn plain_markdown(markdown: &str) -> String {
    let lines: Vec<&str> = markdown.lines().map(|line| line.trim().trim_start_matches(['#', '>', '-', '*', '+']).trim()).filter(|line| !line.is_empty()).collect();
    lines.join(" ").replace("**", "").replace(['*', '`'], "").chars().take(PREVIEW_LENGTH).collect()
}

fn without_frontmatter(body: &str) -> &str {
    body.strip_prefix("---").and_then(|rest| rest.split_once("\n---")).map_or(body, |(_, after)| after.trim_start_matches(['\r', '\n']))
}

fn convert(store: &ori_store::Resolver, raw: &Value, given: &Value) -> Option<Row> {
    let string = |key: &str| raw[key].as_str().unwrap_or_default().to_owned();
    let count = |key: &str| raw[key].as_u64().unwrap_or(0) as usize;
    let mut row = Row {
        key: string("key"), kind: Kind::Other, path: string("entryPath"), directory: string("directoryPath"), depth: count("depth"),
        text: String::new(), expandable: raw["expandable"].as_bool().unwrap_or(false), expanded: raw["expanded"].as_bool().unwrap_or(false), preview: None,
    };
    row.kind = match raw["kind"].as_str()? {
        "text-item" => {
            let as_file = raw["asFile"].as_bool().unwrap_or(false);
            let heading = raw["headingLevel"].as_u64().map(|level| level as usize);
            row.text = if as_file { row.path.rsplit('/').next().unwrap_or_default().to_owned() } else { string("rawText").trim_end_matches('\n').to_owned() };
            // A heading's marker draws in the glyph column, so the field edits only its text (`heading_marker` puts it back).
            if heading.is_some() && !as_file { row.text = row.text.trim_start_matches('#').trim_start().to_owned(); }
            Kind::Text { heading, as_file }
        }
        "item" => {
            let item = store.resolve(&raw["item"], given)?;
            let comment = raw["commentsOf"].is_string();
            let todo = raw["todo"].is_object().then(|| Todo::read(&raw["todo"]));
            row.text = if comment { comment_text(&item) } else { item_text(&item) };
            if comment { row.directory = String::new(); }
            let content = raw["content"].as_str().filter(|kind| matches!(*kind, "markdown" | "text")).map(|kind| Content { markdown: kind == "markdown", body: store.text(&row.path) });
            Kind::Item { item, todo, symlink: raw["symlink"].as_bool().unwrap_or(false), comment, content, result_of: raw["resultOf"].as_str().map(str::to_owned) }
        }
        "draft" => {
            let state = string("state");
            row.text = string("text");
            if raw["headingLevel"].is_u64() { row.text = row.text.trim_start_matches('#').trim_start().to_owned(); }
            Kind::Draft { kind: string("type"), state }
        }
        "group" => Kind::Group,
        "filtered" => Kind::Filtered { collection: string("collectionPath") },
        "comments-heading" => Kind::CommentsHeading,
        "comment-add" => Kind::CommentAdd,
        "comments-older" => Kind::CommentsOlder,
        "field" => {
            let name = string("name");
            let item = store.resolve(&raw["item"], given).unwrap_or_default();
            Kind::Field { label: string("label"), value: crate::fields::display(&name, &item), name, item }
        }
        "field-value" if raw["name"] == "links" => {
            let item = store.resolve(&raw["item"], given).unwrap_or_default();
            let link = ori_view::field_link(&string("value"), &item["linkItems"].as_array().into_iter().flatten().filter_map(|link| Some((link["uri"].as_str()?, link["title"].as_str().unwrap_or_default()))).collect::<Vec<_>>());
            Kind::FieldValue { label: string("label"), value: link.label, open: link.open }
        }
        "field-value" => Kind::FieldValue { label: string("label"), value: string("value"), open: String::new() },
        "detail" => Kind::Detail { label: string("label"), value: string("value") },
        "ghost" => { row.directory = string("directoryPath"); Kind::Ghost }
        "preview" => Kind::Preview,
        "decision-preview" => Kind::DecisionPreview { item: store.resolve(&raw["item"], given)? },
        "show-more" => Kind::ShowMore { count: count("count") },
        "loading" => Kind::Loading,
        "expansion-error" => Kind::Error { message: string("message") },
        "properties" => Kind::Properties { path: raw["item"]["path"].as_str().unwrap_or_default().to_owned() },
        _ => Kind::Other,
    };
    Some(row)
}
