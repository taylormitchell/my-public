//! Where Move up, Move down, Indent, Outdent, Move to top and bottom, and a dragged row land, over the rows the clients show (PLC-03, PLC-05, PLC-06, PLC-11, LAY-23).
//! Each call takes the page's row options and one request, and answers with the request the client makes, so no client keeps its own copy of the rule.

use crate::json::{self, get, is_directory, item_type};
use crate::rows::{self, display_title, entry_row_key, heading_level, section_sequence, Mode, Options, Row, Zoom};
use crate::store::{Entry, Store};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::cell::{OnceCell, RefCell};
use std::rc::Rc;
use std::sync::Mutex;
use std::sync::Arc;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Position {
    Top,
    Above,
    Below,
    End,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum HostKind {
    Listing,
    Query,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Up,
    Down,
    Indent,
    Outdent,
    Top,
    Bottom,
}

impl Kind {
    fn name(self) -> &'static str {
        match self {
            Kind::Up => "Move up",
            Kind::Down => "Move down",
            Kind::Indent => "Indent",
            Kind::Outdent => "Outdent",
            Kind::Top => "Move to top",
            Kind::Bottom => "Move to bottom",
        }
    }
}

#[derive(Serialize)]
struct Group {
    field: String,
    key: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GroupDrop {
    paths: Vec<String>,
    group: Group,
    host_kind: HostKind,
    host_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    relative_to: Option<String>,
    position: Position,
}

/// The container an Indent opens, so the client expands it once the rows land.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Expand {
    key: String,
    directory_path: String,
    entry_path: String,
    path: String,
    expanded: bool,
    title: String,
}

/// A structural change: where the rows go, or why they cannot; `none` is a drop that changes nothing.
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "lowercase", rename_all_fields = "camelCase")]
enum Structure {
    Reorder { host_kind: HostKind, host_path: String, paths: Vec<String>, #[serde(skip_serializing_if = "Option::is_none")] relative_to: Option<String>, position: Position },
    Group { drop: GroupDrop },
    Move { paths: Vec<String>, parent_path: String, #[serde(skip_serializing_if = "Option::is_none")] relative_to: Option<String>, position: Position, #[serde(skip_serializing_if = "Option::is_none")] expand: Option<Expand> },
    /// Rows that do not all live in the page dropped on a place (ORI-213): moved, or linked there and taken off their query.
    #[serde(rename = "view-move")]
    ViewMove { rows: Vec<crate::remove::Moving>, parent_path: String, #[serde(skip_serializing_if = "Option::is_none")] relative_to: Option<String>, position: Position },
    Refused { reason: String },
    None,
}

const SCATTERED: &str = "A scattered selection moves with Move to… from the selection bar";
/// Query results keep their place in the query; dropped into a container they are linked there (QRY-07), which a drop among its children does not do.
const RESULT_STAYS: &str = "A query result keeps its place in its query; drop it into a folder to link it there";

fn refused(reason: impl Into<String>) -> Structure {
    Structure::Refused { reason: reason.into() }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Destination {
    parent_path: String,
    relative_to: Option<String>,
    position: Position,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case", rename_all_fields = "camelCase")]
enum Request {
    Structure { kind: Kind, keys: Vec<String> },
    Hosts { keys: Vec<String> },
    Carried { keys: Vec<String>, #[serde(default)] with_results: bool },
    DragCandidates { key: String },
    Drop { key: String, target: Destination },
    Dragged { key: String },
    DropPaths { paths: Vec<String>, target: Destination },
    FlatDrag { key: String },
    FlatDrop { key: String, above: Option<String>, below: Option<String> },
}

pub type Built = Mutex<HashMap<String, Arc<Vec<Row>>>>;

/// `key` names the options the rows are built with; `built` keeps the rows built for each until the data changes, so asking about every row of a page costs one build.
pub fn run(store: &Store, built: &Built, key: &str, options: Options, request: &str) -> Result<String, String> {
    let request: Request = serde_json::from_str(request).map_err(|error| error.to_string())?;
    let placement = Placement::new(store, built, key, options);
    match request {
        Request::Structure { kind, keys } => to_json(&placement.structure(kind, &keys)),
        Request::Hosts { keys } => to_json(&keys.iter().map(|key| placement.host_info(key)).collect::<Vec<_>>()),
        Request::Carried { keys, with_results } => {
            let rows = keys.iter().filter_map(|key| placement.row(key)).collect::<Vec<_>>();
            to_json(&placement.carried_paths(&rows, with_results))
        }
        Request::DragCandidates { key } => to_json(&placement.drag_candidates(&key, false)),
        Request::Drop { key, target } => to_json(&placement.drop(&key, &target)),
        Request::Dragged { key } => to_json(&placement.dragged(&key)),
        Request::DropPaths { paths, target } => to_json(&placement.drop_paths(paths, &target)),
        Request::FlatDrag { key } => to_json(&placement.flat_drag(&key)),
        Request::FlatDrop { key, above, below } => to_json(&placement.flat_drop(&key, above.as_deref(), below.as_deref())),
    }
}

fn to_json<T: Serialize>(value: &T) -> Result<String, String> {
    serde_json::to_string(value).map_err(|error| error.to_string())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum SelectionKind {
    Directory,
    Query,
    Section,
    Comments,
}

#[derive(Clone, PartialEq, Eq)]
struct SelectionHost {
    kind: SelectionKind,
    path: String,
    scope: Option<String>,
}

fn same_selection_host(left: &SelectionHost, right: &SelectionHost) -> bool {
    if left.path != right.path {
        return false;
    }
    let list = |host: &SelectionHost| matches!(host.kind, SelectionKind::Query | SelectionKind::Directory | SelectionKind::Section);
    if left.kind == SelectionKind::Query || right.kind == SelectionKind::Query {
        return list(left) && list(right);
    }
    left.kind == right.kind && left.scope == right.scope
}

fn selection_host_of(row: &Row, section: Option<&Zoom>) -> Option<SelectionHost> {
    let scoped = |directory_path: &str| section.filter(|section| section.directory_path == directory_path && !section.entry_path.is_empty()).map(|section| section.entry_path.clone());
    match row {
        Row::TextItem { directory_path, .. } => {
            let scope = scoped(directory_path);
            Some(SelectionHost { kind: if scope.is_some() { SelectionKind::Section } else { SelectionKind::Directory }, path: directory_path.clone(), scope })
        }
        Row::Item { comments_of: Some(path), .. } => Some(SelectionHost { kind: SelectionKind::Comments, path: path.clone(), scope: None }),
        Row::Item { directory_path: None, key, .. } => {
            let start = "query:".len();
            let end = key.rfind(":item:").unwrap_or(key.len());
            Some(SelectionHost { kind: SelectionKind::Query, path: key.get(start..end).unwrap_or("").to_string(), scope: None })
        }
        Row::Item { directory_path: Some(directory_path), .. } => {
            let scope = scoped(directory_path);
            Some(SelectionHost { kind: if scope.is_some() { SelectionKind::Section } else { SelectionKind::Directory }, path: directory_path.clone(), scope })
        }
        _ => None,
    }
}

fn is_placed(row: &Row) -> bool {
    matches!(row, Row::TextItem { .. } | Row::Item { .. })
}

fn directory_of(row: &Row) -> Option<&str> {
    match row {
        Row::TextItem { directory_path, .. } => Some(directory_path),
        Row::Item { directory_path, .. } => directory_path.as_deref(),
        _ => None,
    }
}

fn is_result(row: &Row) -> bool {
    matches!(row, Row::Item { directory_path: None, comments_of: None, .. })
}

/// A row that is a physical entry of a listing, so it can be moved.
fn is_entry(row: &Row) -> bool {
    is_placed(row) && directory_of(row).is_some() && !is_result(row)
}

/// The listing an entry or result row is placed in: its directory, or the query that lists a result, whose entries and results share one order.
fn listing_of(row: &Row) -> Option<&str> {
    match row {
        Row::TextItem { directory_path, .. } => Some(directory_path),
        Row::Item { result_of, directory_path, .. } => result_of.as_deref().or(directory_path.as_deref()),
        _ => None,
    }
}

/// Where a row is placed: its entry, or for a query's result the item itself, which is the row's entry path either way.
fn placement_path(row: &Row) -> &str {
    match row {
        Row::TextItem { entry_path, .. } | Row::Item { entry_path, .. } => entry_path,
        _ => "",
    }
}

fn item_of(row: &Row) -> Option<&Value> {
    match row {
        Row::Item { value, .. } => Some(value),
        _ => None,
    }
}

fn is_container(item: &Value) -> bool {
    is_directory(item) && item_type(item) != "error"
}

fn is_container_row(row: &Row) -> bool {
    item_of(row).is_some_and(is_container)
}

fn is_todo_with_query(item: Option<&Value>) -> bool {
    item.is_some_and(|item| item_type(item) == "todo" && json::has_query_source(item))
}

fn is_date(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 10 && bytes.iter().enumerate().all(|(index, byte)| if index == 4 || index == 7 { *byte == b'-' } else { byte.is_ascii_digit() })
}

/// Whether dropping on or creating in a group can write its value (QRY-13).
fn group_writable(field: &str, key: &str) -> bool {
    match field {
        "status" => ["ready", "active", "backlog", "done", "closed"].contains(&key),
        "schedule.next" | "schedule.by" | "schedule.from" => is_date(key),
        "assignee" | "owner" => !key.is_empty() && key != "(none)",
        "parent" => true,
        _ => false,
    }
}

#[derive(Clone)]
struct Candidate {
    row: Row,
    group: Option<String>,
}

/// The rows a row moves among: its listing's entries, or a query's one list of entries and results, each with the group it shows in.
struct Host {
    path: String,
    kind: HostKind,
    rows: Vec<Candidate>,
    merged: bool,
}

pub(crate) struct Placement<'a> {
    store: &'a Store,
    built: &'a Built,
    key: &'a str,
    options: Options,
    pub(crate) rows: Arc<Vec<Row>>,
    selections: OnceCell<Vec<(String, SelectionHost)>>,
    hosts: RefCell<HashMap<String, Option<Rc<Host>>>>,
}

impl<'a> Placement<'a> {
    pub(crate) fn new(store: &'a Store, built: &'a Built, key: &'a str, mut options: Options) -> Self {
        options.todo_properties = false;
        options.mode = Mode::Page;
        options.scoped = true;
        options.scopes = None;
        let mut placement = Placement { store, built, key, rows: Arc::new(vec![]), options, selections: OnceCell::new(), hosts: RefCell::new(HashMap::new()) };
        placement.rows = placement.built(Mode::Page, &placement.options.path.clone(), None);
        placement
    }

    fn built(&self, mode: Mode, path: &str, scopes: Option<Vec<Zoom>>) -> Arc<Vec<Row>> {
        let name = format!("{}|{mode:?}|{path}|{:?}", self.key, scopes.as_ref().map(|scopes| scopes.iter().map(|scope| (&scope.directory_path, &scope.entry_path, scope.level)).collect::<Vec<_>>()));
        if let Some(known) = self.built.lock().unwrap().get(&name) {
            return known.clone();
        }
        let mut options = self.options.clone();
        options.mode = mode;
        options.path = path.to_string();
        options.scoped = scopes.is_some() || mode == Mode::Page;
        options.scopes = scopes;
        let rows = Arc::new(rows::build_scoped(self.store, &options));
        self.built.lock().unwrap().insert(name, rows.clone());
        rows
    }

    /// A row of the page, or one of its host's listing rows a collapsed group hides.
    pub(crate) fn row(&self, key: &str) -> Option<Row> {
        if let Some(row) = self.rows.iter().find(|row| row.key() == key) {
            return Some(row.clone());
        }
        let path = self.options.path.as_str();
        let mode = if self.store.queries.contains_key(path) { Mode::Query } else { Mode::Directory };
        self.built(mode, path, Some(vec![])).iter().find(|row| row.key() == key).cloned()
    }

    pub(crate) fn page_group(&self, path: &str) -> Option<String> {
        rows::page_group_of(self.options.layout.as_deref(), !self.options.zoom_stack.is_empty(), self.options.groupings.get(path).and_then(|grouping| grouping.by.as_deref()), self.store.items.get(path).map(|item| &**item))
    }

    /// Which group each row of a page sits in under its grouping, in display order; the filtered rows at the end are a group of their own.
    fn shown_groups(&self, page_path: &str) -> Vec<(String, String)> {
        if self.page_group(page_path).is_none() {
            return vec![];
        }
        let mut groups = vec![];
        let mut group: Option<String> = None;
        for row in self.built(Mode::Grouped, page_path, None).iter() {
            match &row {
                Row::Group { key, depth: 0, .. } | Row::Filtered { key, depth: 0, .. } => group = Some(key.clone()),
                _ => {
                    if let Some(group) = &group {
                        groups.push((row.key().to_string(), group.clone()));
                    }
                }
            }
        }
        groups
    }

    fn candidates(&self, rows: Vec<Row>, groups: &[(String, String)]) -> Vec<Candidate> {
        let mut order: Vec<Candidate> = rows.into_iter().map(|row| Candidate { group: groups.iter().find(|(key, _)| key == row.key()).map(|(_, group)| group.clone()), row }).collect();
        if !groups.is_empty() {
            let rank = |key: &str| groups.iter().position(|(shown, _)| shown == key).unwrap_or(usize::MAX);
            order.sort_by_key(|candidate| rank(candidate.row.key()));
        }
        order
    }

    fn selection(&self, row: &Row) -> Option<SelectionHost> {
        selection_host_of(row, self.options.zoom_stack.last())
    }

    fn selections(&self) -> &[(String, SelectionHost)] {
        self.selections.get_or_init(|| {
            let section = self.options.zoom_stack.last();
            self.rows.iter().filter_map(|row| selection_host_of(row, section).map(|host| (row.key().to_string(), host))).collect()
        })
    }

    fn reorder_host(&self, row: &Row) -> Option<Rc<Host>> {
        let selection = self.selection(row)?;
        let name = format!("{:?}|{}|{:?}|{:?}", selection.kind as u8, selection.path, selection.scope, directory_of(row));
        if let Some(known) = self.hosts.borrow().get(&name) {
            return known.clone();
        }
        let host = self.host_of(row, selection).map(Rc::new);
        self.hosts.borrow_mut().insert(name, host.clone());
        host
    }

    fn host_of(&self, row: &Row, selection: SelectionHost) -> Option<Host> {
        if self.store.queries.contains_key(&selection.path) {
            let rows = self.built(Mode::Query, &selection.path, None);
            let rows: Vec<Row> = rows.iter().cloned().collect();
            let groups = self.shown_groups(&selection.path);
            let placed: Vec<Row> = rows.into_iter().filter(|candidate| is_placed(candidate) && listing_of(candidate) == Some(selection.path.as_str())).collect();
            return Some(Host { path: selection.path, kind: HostKind::Query, rows: self.candidates(placed, &groups), merged: true });
        }
        if selection.kind == SelectionKind::Query {
            return None;
        }
        let scopes: Vec<Zoom> = if selection.kind == SelectionKind::Section { self.options.zoom_stack.iter().filter(|scope| scope.directory_path == selection.path).cloned().collect() } else { vec![] };
        let rows: Vec<Row> = self.built(Mode::Directory, &selection.path, Some(scopes)).iter().cloned().collect();
        let groups = self.shown_groups(&selection.path);
        let own = directory_of(row);
        let placed: Vec<Row> = rows.into_iter().filter(|candidate| is_placed(candidate) && directory_of(candidate) == own).collect();
        Some(Host { path: selection.path, kind: HostKind::Listing, rows: self.candidates(placed, &groups), merged: false })
    }

    fn host_info(&self, key: &str) -> Option<serde_json::Value> {
        let row = self.row(key).filter(is_placed)?;
        let host = self.reorder_host(&row)?;
        let group = host.rows.iter().find(|candidate| candidate.row.key() == key).and_then(|candidate| candidate.group.clone());
        Some(serde_json::json!({ "merged": host.merged, "group": group }))
    }

    /// The rest of a folded heading's section, which the heading stands for (PLC-11), as a Kanban column's heading stands for its column (LAY-27). `with_results` includes the result references of a query's list.
    fn folded_section(&self, directory_path: &str, entry_path: &str, with_results: bool) -> Option<(usize, Vec<String>)> {
        if !self.options.collapsed_headings.contains(&entry_row_key(directory_path, entry_path)) {
            return None;
        }
        if self.options.zoom_stack.iter().any(|scope| scope.directory_path == directory_path && scope.entry_path == entry_path) {
            return None;
        }
        let query = self.store.queries.get(directory_path);
        let entries: &[Arc<Entry>] = match self.store.listings.get(directory_path) {
            Some(listing) => &listing.entries,
            None => query.map_or(&[], |query| &query.children),
        };
        let level = entries.iter().find(|entry| entry.path == entry_path)?.raw_text.as_deref().and_then(heading_level)?;
        let merged = with_results.then_some(query).flatten();
        let results: Vec<&str> = merged.map_or(vec![], |query| query.items.iter().map(|item| json::path(item)).collect());
        let order: &[String] = merged.map_or(&[], |query| &query.order);
        let paths = section_sequence(entries, entry_path, level, &results, order).into_iter().skip(1).collect();
        Some((level, paths))
    }

    /// Where placing `moving` below `anchor_path` anchors. Below a folded heading, a heading that would end that section lands after it instead of splitting it.
    fn below_anchor(&self, directory_path: &str, anchor_path: &str, moving: Option<&Row>, with_results: bool) -> String {
        let level = match moving {
            Some(Row::TextItem { heading_level, .. }) => *heading_level,
            _ => None,
        };
        let section = level.and_then(|_| self.folded_section(directory_path, anchor_path, with_results));
        match (level, section) {
            (Some(level), Some((open, paths))) if level <= open => paths.last().cloned().unwrap_or_else(|| anchor_path.to_string()),
            _ => anchor_path.to_string(),
        }
    }

    fn row_below_anchor(&self, anchor: &Row, moving: Option<&Row>, with_results: bool) -> String {
        let path = placement_path(anchor);
        match directory_of(anchor) {
            Some(directory_path) => self.below_anchor(directory_path, path, moving, with_results),
            None => path.to_string(),
        }
    }

    /// The paths that placing `rows` moves, in order: each row with any folded section it stands for.
    fn carried_paths(&self, rows: &[Row], with_results: bool) -> Vec<String> {
        let mut paths: Vec<String> = vec![];
        for row in rows.iter().filter(|row| is_placed(row)) {
            let mut next = vec![placement_path(row).to_string()];
            if let Row::TextItem { collapsed, directory_path, entry_path, .. } = row {
                if *collapsed {
                    next.extend(self.folded_section(directory_path, entry_path, with_results).map(|(_, paths)| paths).unwrap_or_default());
                }
            }
            for path in next {
                if !paths.contains(&path) {
                    paths.push(path);
                }
            }
        }
        paths
    }

    /// The rows a dragged row carries: the selected run it belongs to, or itself; None for a scattered selection.
    fn dragged_rows(&self, row: &Row) -> Option<Vec<Row>> {
        let selected = &self.options.selection_row_keys;
        if !self.options.selection_active || !selected.iter().any(|key| key == row.key()) {
            return Some(vec![row.clone()]);
        }
        let rows: Vec<Row> = match self.reorder_host(row) {
            Some(host) => host.rows.iter().map(|candidate| candidate.row.clone()).filter(|candidate| host.kind == HostKind::Query || is_entry(candidate)).collect(),
            None => vec![],
        };
        let indexes: Vec<usize> = rows.iter().enumerate().filter(|(_, candidate)| selected.iter().any(|key| key == candidate.key())).map(|(index, _)| index).collect();
        if indexes.len() != selected.len() {
            return Some(vec![row.clone()]);
        }
        (indexes.last()? - indexes[0] + 1 == indexes.len()).then(|| indexes.into_iter().map(|index| rows[index].clone()).collect())
    }

    /// Placing rows on another group writes that group's value on them, where it can be written (LAY-23); otherwise why it cannot.
    fn group_drop(&self, paths: Vec<String>, host: &Host, group_row_key: Option<&str>, anchor: Option<&Row>, position: Position, moving: Option<&Row>) -> Result<GroupDrop, String> {
        if is_todo_with_query(self.store.items.get(&host.path).map(|item| &**item)) {
            return Err("A todo's groups only arrange its listing, so rows cannot be dropped on them".into());
        }
        let by = self.page_group(&host.path);
        let group = by.as_deref().and_then(|by| {
            let prefix = format!("group:{}:{by}:", host.path);
            group_row_key?.strip_prefix(&prefix).map(|key| Group { field: by.to_string(), key: key.to_string() })
        });
        let Some(group) = group.filter(|group| group_writable(&group.field, &group.key)) else {
            return Err(if moving.is_some() {
                "That group's value cannot be written, so rows cannot be dropped on it".into()
            } else {
                let below = position == Position::Below;
                format!("Move {} has no row {}", if below { "up" } else { "down" }, if below { "above" } else { "below" })
            });
        };
        let relative_to = anchor.map(|anchor| if position == Position::Above { placement_path(anchor).to_string() } else { self.row_below_anchor(anchor, moving, true) });
        Ok(GroupDrop { paths, group, host_kind: host.kind, host_path: host.path.clone(), position: if anchor.is_some() { position } else { Position::End }, relative_to })
    }

    /// A drop on a heading's group moves the rows into that section, placed by the directory's order (LAY-23, LAY-27): beside the row the gap is by, else under the heading itself. A query's results have no section to join.
    fn section_drop(&self, paths: Vec<String>, moving: &Row, host: &Host, anchor: Option<&Row>, position: Position, heading: Option<&str>) -> Structure {
        if host.kind == HostKind::Query {
            return refused("Rows cannot be dropped on a heading's group in a query");
        }
        let parent_path = host.path.clone();
        let destination = match (anchor, position, heading) {
            (Some(anchor), Position::Above, _) => Destination { parent_path, relative_to: Some(placement_path(anchor).to_string()), position: Position::Above },
            (Some(anchor), _, _) => Destination { parent_path, relative_to: Some(self.row_below_anchor(anchor, Some(moving), false)), position: Position::Below },
            (None, _, Some(heading)) => Destination { parent_path, relative_to: Some(heading.to_string()), position: Position::Below },
            (None, _, None) => Destination { parent_path, relative_to: None, position: Position::End },
        };
        self.place(paths, Some(moving), directory_of(moving), &destination)
    }

    /// The entry directly above `index` in the same listing.
    fn previous_sibling(&self, index: usize) -> Option<&Row> {
        let depth = self.rows[index].depth();
        for row in self.rows[..index].iter().rev() {
            if row.depth() < depth || matches!(row, Row::Group { .. }) {
                return None;
            }
            if row.depth() == depth && is_entry(row) {
                return Some(row);
            }
        }
        None
    }

    /// The expanded container row that `index` is nested under.
    fn parent_row(&self, index: usize) -> Option<usize> {
        let depth = self.rows[index].depth();
        let parent = (0..index).rev().find(|candidate| self.rows[*candidate].depth() < depth)?;
        matches!(self.rows[parent], Row::Item { .. }).then_some(parent)
    }

    fn index_of(&self, key: &str) -> Option<usize> {
        self.rows.iter().position(|row| row.key() == key)
    }

    /// How the rows of `keys`, a run in one host in display order, would be arranged: None when the command does not apply to them at all (PLC-08).
    fn structure(&self, kind: Kind, keys: &[String]) -> Option<Structure> {
        let targets: Vec<usize> = keys.iter().map(|key| self.index_of(key).filter(|index| is_placed(&self.rows[*index]))).collect::<Option<_>>()?;
        let first = *targets.first()?;
        let rows: Vec<Row> = targets.iter().map(|index| self.rows[*index].clone()).collect();
        if !rows.iter().all(|row| is_entry(row) || is_result(row)) {
            return None;
        }
        if matches!(kind, Kind::Indent | Kind::Outdent) && !rows.iter().all(is_entry) {
            return None;
        }
        let selections = self.selections();
        let host = selections.iter().find(|(key, _)| key == self.rows[first].key()).map(|(_, host)| host.clone());
        if rows.len() > 1 && !selection_is_run(selections, keys, host.as_ref()) {
            return Some(refused(format!("{} needs adjacent rows", kind.name())));
        }
        match kind {
            Kind::Indent => {
                let Some(sibling) = self.previous_sibling(first).filter(|sibling| is_container_row(sibling)) else { return Some(refused("Indent needs a folder or todo directly above")) };
                let Row::Item { key, value, expanded, directory_path: Some(directory_path), entry_path, .. } = sibling else { return Some(refused("Indent needs a folder or todo directly above")) };
                Some(Structure::Move { paths: self.carried_paths(&rows, false), parent_path: json::path(value).to_string(), relative_to: None, position: Position::End, expand: Some(Expand { key: key.clone(), directory_path: directory_path.clone(), entry_path: entry_path.clone(), path: json::path(value).to_string(), expanded: *expanded, title: display_title(value) }) })
            }
            Kind::Outdent => {
                let parent = if rows[0].depth() > 0 { self.parent_row(first) } else { None };
                let parent_directory = parent.and_then(|parent| directory_of(&self.rows[parent]));
                let Some((parent, parent_directory)) = parent.zip(parent_directory) else { return Some(refused("Outdent needs an entry inside an expanded folder or todo")) };
                Some(Structure::Move { paths: self.carried_paths(&rows, false), parent_path: parent_directory.to_string(), relative_to: Some(placement_path(&self.rows[parent]).to_string()), position: Position::Below, expand: None })
            }
            Kind::Up | Kind::Down => self.reorder(&rows, first, if kind == Kind::Up { Position::Above } else { Position::Below }, false),
            Kind::Top | Kind::Bottom => self.reorder(&rows, first, if kind == Kind::Top { Position::Above } else { Position::Below }, true),
        }
    }

    fn reorder(&self, targets: &[Row], first_index: usize, direction: Position, to_edge: bool) -> Option<Structure> {
        let first = &targets[0];
        let last = targets.last()?;
        let host = self.reorder_host(first)?;
        let query_host = host.kind == HostKind::Query;
        if !host.merged && (is_result(first) != query_host || is_result(last) != query_host || (!query_host && directory_of(first) != directory_of(last))) {
            return None;
        }
        let above = direction == Position::Above;
        let group_of = |key: &str| host.rows.iter().find(|candidate| candidate.row.key() == key).and_then(|candidate| candidate.group.clone());
        let group = group_of(first.key());
        if group != group_of(last.key()) {
            return Some(refused("Rows can only be reordered within one group"));
        }
        let in_group: Vec<&Candidate> = host.rows.iter().filter(|candidate| candidate.group == group).collect();
        let edge_key = if above { first.key() } else { last.key() };
        let at = in_group.iter().position(|candidate| candidate.row.key() == edge_key);
        let neighbor = if to_edge {
            let edge = if above { in_group.first() } else { in_group.last() };
            edge.filter(|edge| !targets.iter().any(|target| target.key() == edge.row.key())).map(|edge| &edge.row)
        } else {
            at.and_then(|at| if above { at.checked_sub(1) } else { Some(at + 1) }).and_then(|index| in_group.get(index)).map(|candidate| &candidate.row)
        };
        if let Some(neighbor) = neighbor {
            let relative_to = if above { placement_path(neighbor).to_string() } else { self.row_below_anchor(neighbor, Some(first), query_host) };
            return Some(Structure::Reorder { host_kind: host.kind, host_path: host.path.clone(), paths: self.carried_paths(targets, query_host), relative_to: Some(relative_to), position: direction });
        }
        if to_edge {
            return Some(refused(format!("Move to {} has no row {}", if above { "top" } else { "bottom" }, if above { "above" } else { "below" })));
        }
        let name = if above { "up" } else { "down" };
        let edge = host.rows.iter().position(|candidate| candidate.row.key() == edge_key);
        let across = edge.and_then(|edge| if above { edge.checked_sub(1) } else { Some(edge + 1) }).and_then(|index| host.rows.get(index));
        if let (Some(group), Some(across)) = (group.as_ref(), across) {
            if let Some(other) = across.group.as_ref().filter(|other| *other != group) {
                let position = if above { Position::Below } else { Position::Above };
                if self.page_group(&host.path).as_deref() == Some(rows::HEADING) {
                    return Some(self.section_drop(self.carried_paths(targets, true), first, &host, Some(&across.row), position, None));
                }
                return Some(match self.group_drop(self.carried_paths(targets, true), &host, Some(other), Some(&across.row), if above { Position::Below } else { Position::Above }, None) {
                    Ok(drop) => Structure::Group { drop },
                    Err(reason) => refused(reason),
                });
            }
        }
        Some(self.step_out(targets, first_index, direction).unwrap_or_else(|| refused(format!("Move {name} has no row {}", if above { "above" } else { "below" }))))
    }

    /// At the edge of an inline-expanded folder, Move up and Move down step out into its parent, directly above or below the folder (PLC-03); never inside a symlinked or linked folder or a query.
    fn step_out(&self, targets: &[Row], first_index: usize, direction: Position) -> Option<Structure> {
        let first = &targets[0];
        if !is_entry(first) || first.depth() == 0 || self.options.crossed_symlink {
            return None;
        }
        let parent = self.parent_row(first_index)?;
        let (Row::Item { directory_path: Some(parent_directory), entry_path: parent_entry, value, .. }, Some(directory)) = (&self.rows[parent], directory_of(first)) else { return None };
        if json::path(value) != directory {
            return None;
        }
        let mut ancestor = Some(parent);
        while let Some(index) = ancestor {
            let Row::Item { directory_path, symlink, value, .. } = &self.rows[index] else { return None };
            if directory_path.as_ref().is_none_or(|path| self.store.queries.contains_key(path)) || *symlink || !get(value, "link").is_null() {
                return None;
            }
            ancestor = if self.rows[index].depth() > 0 { self.parent_row(index) } else { None };
        }
        let listing = self.store.listings.get(directory).filter(|listing| !listing.truncated)?;
        let order: Vec<&str> = listing.entries.iter().map(|entry| entry.path.as_str()).filter(|path| self.options.show_hidden || !listing.hidden.contains(*path)).collect();
        let paths = self.carried_paths(targets, false);
        let shown = order.iter().filter(|path| paths.iter().any(|carried| carried == *path)).count();
        let edge = if direction == Position::Above { &order[..shown] } else { &order[order.len() - shown..] };
        (shown > 0 && edge.iter().all(|path| paths.iter().any(|carried| carried == *path))).then(|| Structure::Move { paths, parent_path: parent_directory.clone(), relative_to: Some(parent_entry.clone()), position: direction, expand: None })
    }

    /// The rows a dragged row may land between, with what the drop needs to know of each: entries outside its own subtree, and
    /// with `nest` the expanded query results whose children a flat drag can reach. A row from another page lands between any of them.
    fn drag_candidates(&self, key: &str, nest: bool) -> Vec<DropRow> {
        let (start, end) = match self.index_of(key) {
            Some(start) => {
                let depth = self.rows[start].depth();
                let mut end = start + 1;
                while end < self.rows.len() && self.rows[end].depth() > depth {
                    end += 1;
                }
                (start, end)
            }
            None => (self.rows.len(), self.rows.len()),
        };
        self.rows[..start].iter().chain(&self.rows[end..]).filter_map(|row| match row {
            Row::TextItem { key, directory_path, entry_path, depth, .. } => Some(DropRow { key: key.clone(), depth: *depth, directory_path: directory_path.clone(), entry_path: entry_path.clone(), container: false, expanded: false, path: entry_path.clone() }),
            Row::Item { key, directory_path: Some(directory_path), entry_path, depth, value, expanded, .. } => Some(DropRow { key: key.clone(), depth: *depth, directory_path: directory_path.clone(), entry_path: entry_path.clone(), container: is_container(value), expanded: *expanded, path: json::path(value).to_string() }),
            Row::Item { key, directory_path: None, result_of: Some(query), comments_of: None, entry_path, depth, value, expanded: true, .. } if nest && is_container(value) => Some(DropRow { key: key.clone(), depth: *depth, directory_path: query.clone(), entry_path: entry_path.clone(), container: true, expanded: true, path: json::path(value).to_string() }),
            _ => None,
        }).collect()
    }

    /// The heading a group key on this page names, where the group is a heading's (LAY-20); none for the No heading group.
    fn heading_of_group(&self, key: &str) -> Option<String> {
        key.strip_prefix(&format!("group:{}:{}:", self.options.path, rows::HEADING)).filter(|heading| *heading != "(none)").map(str::to_string)
    }

    /// The heading of a column this page's board draws by heading (LAY-27): dragging it carries its whole section.
    fn column_heading(&self, key: &str) -> Option<String> {
        let row = self.row(key)?;
        if !rows::is_kanban(&self.options) || !matches!(row, Row::Group { depth: 0, .. }) || self.page_group(&self.options.path).as_deref() != Some(rows::HEADING) {
            return None;
        }
        self.heading_of_group(key)
    }

    /// The paths of a heading's section, the heading first, which dragging its column carries (LAY-27).
    fn section_paths(&self, heading: &str) -> Vec<String> {
        let Some(listing) = self.store.listings.get(&self.options.path) else { return vec![] };
        let Some(level) = listing.entries.iter().find(|entry| entry.path == heading).and_then(|entry| entry.raw_text.as_deref()).and_then(rows::heading_level) else { return vec![] };
        rows::section_sequence(&listing.entries, heading, level, &[], &[])
    }

    /// Moves a heading's section before the column `next` names, or to the end of the page when there is none (LAY-27).
    fn column_drop(&self, heading: &str, relative_to: Option<String>, position: Position) -> Structure {
        let page = self.options.path.clone();
        let paths = self.section_paths(heading);
        let anchored = relative_to.as_ref().is_none_or(|relative_to| self.store.listings.get(&page).is_some_and(|listing| listing.entries.iter().any(|entry| entry.path == *relative_to)));
        if paths.is_empty() || !anchored {
            return Structure::None;
        }
        self.place(paths, None, Some(page.as_str()), &Destination { parent_path: page.clone(), relative_to, position })
    }

    /// The request a drop of the row at `key` makes: the dragged row, or its selected run, placed at `target`.
    fn drop(&self, key: &str, target: &Destination) -> Structure {
        if let Some(heading) = self.column_heading(key) {
            return self.column_drop(&heading, target.relative_to.clone(), target.position);
        }
        let Some(row) = self.row(key) else { return Structure::None };
        let rows = match self.dragged_rows(&row) {
            Some(rows) => rows,
            None => return refused(SCATTERED),
        };
        let page = self.options.path.as_str();
        let moving: Option<Vec<crate::remove::Moving>> = rows.iter().map(|row| crate::remove::move_of_row(self.store, row, page)).collect();
        if let Some(moving) = moving.filter(|moving| moving.iter().any(|row| !row.moves_only())) {
            if rows.iter().any(|row| matches!(row, Row::Item { result_of: Some(query), directory_path: None, .. } if *query == target.parent_path)) {
                return refused(RESULT_STAYS);
            }
            return Structure::ViewMove { rows: moving, parent_path: target.parent_path.clone(), relative_to: target.relative_to.clone(), position: target.position };
        }
        if rows.iter().any(is_result) {
            return refused(RESULT_STAYS);
        }
        let paths = self.carried_paths(&rows, false);
        self.place(paths, rows.first(), directory_of(&row), target)
    }

    /// The paths a drag of the row at `key` carries to another page, or why it cannot go.
    fn dragged(&self, key: &str) -> Result<Vec<String>, String> {
        let row = self.row(key).ok_or("That row is gone")?;
        let rows = self.dragged_rows(&row).ok_or(SCATTERED)?;
        if rows.iter().any(is_result) {
            return Err(RESULT_STAYS.into());
        }
        Ok(self.carried_paths(&rows, false))
    }

    /// The request rows another page carried, by their paths, make when dropped at `target`: a reorder when they are already its container's entries.
    fn drop_paths(&self, paths: Vec<String>, target: &Destination) -> Structure {
        let parent = |path: &str| path.rsplit_once('/').map_or("", |(parent, _)| parent).to_string();
        let directory = paths.iter().all(|path| parent(path) == target.parent_path).then_some(target.parent_path.as_str());
        self.place(paths, None, directory, target)
    }

    /// `paths`, from the listing `directory` (`moving` the first row when the page shows it), placed at `target`.
    fn place(&self, paths: Vec<String>, moving: Option<&Row>, directory: Option<&str>, target: &Destination) -> Structure {
        let relative_to = match (&target.relative_to, target.position) {
            (Some(relative_to), Position::Below) => Some(self.below_anchor(&target.parent_path, relative_to, moving, false)),
            (relative_to, _) => relative_to.clone(),
        };
        if relative_to.as_ref().is_some_and(|relative_to| paths.contains(relative_to)) {
            return Structure::None;
        }
        let Some(directory) = directory.filter(|directory| *directory == target.parent_path) else {
            return Structure::Move { paths, parent_path: target.parent_path.clone(), relative_to, position: target.position, expand: None };
        };
        let entries: Vec<&str> = self.store.listings.get(directory).map_or(vec![], |listing| listing.entries.iter().map(|entry| entry.path.as_str()).collect());
        let mut remaining: Vec<&str> = entries.iter().copied().filter(|path| !paths.iter().any(|carried| carried == path)).collect();
        let anchor = relative_to.as_deref().and_then(|relative_to| remaining.iter().position(|path| *path == relative_to));
        let at = match (target.position, anchor) {
            (Position::End, _) | (_, None) => remaining.len(),
            (Position::Above | Position::Top, Some(anchor)) => anchor,
            (Position::Below, Some(anchor)) => anchor + 1,
        };
        let carried: Vec<&str> = entries.iter().copied().filter(|path| paths.iter().any(|carried| carried == path)).collect();
        remaining.splice(at..at, carried);
        if remaining == entries {
            return Structure::None;
        }
        Structure::Reorder { host_kind: HostKind::Listing, host_path: directory.to_string(), paths, relative_to, position: target.position }
    }

    /// The keys a flat drag moves among: the host's rows, each group's rows led by the group's heading, so the gap above a heading ends the group before it and the gap below starts that group.
    fn flat_keys(host: &Host) -> Vec<&str> {
        let mut keys = vec![];
        let mut group: Option<&str> = None;
        for candidate in &host.rows {
            if let Some(heading) = candidate.group.as_deref().filter(|heading| Some(*heading) != group) {
                keys.push(heading);
                group = Some(heading);
            }
            keys.push(candidate.row.key());
        }
        keys
    }

    /// What a drag of a query's list or a grouped page's row moves among: its host's row and group heading keys, and whether it stays inside its group.
    fn flat_drag(&self, key: &str) -> Option<serde_json::Value> {
        if self.column_heading(key).is_some() {
            let keys: Vec<&str> = self.rows.iter().filter(|row| matches!(row, Row::Group { depth: 0, .. })).map(Row::key).collect();
            return Some(serde_json::json!({ "keys": keys, "confined": true, "nest": [] }));
        }
        let row = self.row(key).filter(is_placed)?;
        let host = self.reorder_host(&row)?;
        let current = host.rows.iter().find(|candidate| candidate.row.key() == key)?;
        if host.kind != HostKind::Query && current.group.is_none() {
            return None;
        }
        Some(serde_json::json!({ "keys": Self::flat_keys(&host), "confined": !host.merged || current.group.is_some(), "nest": self.drag_candidates(key, true) }))
    }

    /// The request dropping the row, or its selected run, between `above` and `below` makes: a move within its group, or a write of another group's value. What is above the gap decides the group: a row's own group, or the group a heading leads (LAY-23).
    fn flat_drop(&self, key: &str, above: Option<&str>, below: Option<&str>) -> Structure {
        if let Some(heading) = self.column_heading(key) {
            return match below {
                Some(below) => match self.heading_of_group(below) {
                    Some(next) => self.column_drop(&heading, Some(next), Position::Above),
                    None => Structure::None,
                },
                None => self.column_drop(&heading, None, Position::End),
            };
        }
        let Some((row, host)) = self.row(key).filter(is_placed).and_then(|row| self.reorder_host(&row).map(|host| (row, host))) else { return Structure::None };
        let Some(moving) = self.dragged_rows(&row) else { return refused(SCATTERED) };
        let candidate_of = |key: &str| host.rows.iter().find(|candidate| candidate.row.key() == key);
        let group_of = |key: &str| match candidate_of(key) {
            Some(candidate) => candidate.group.clone(),
            None => host.rows.iter().find_map(|candidate| candidate.group.clone().filter(|group| group == key)),
        };
        let current = group_of(key);
        if moving.iter().any(|candidate| group_of(candidate.key()) != current) {
            return refused("Rows can only be reordered within one group");
        }
        // A gap beside a carried row is the gap beside the run.
        let carried = |key: &&str| moving.iter().any(|candidate| candidate.key() == *key);
        let keys = Self::flat_keys(&host);
        let above = above.and_then(|above| keys.iter().position(|key| *key == above)).and_then(|at| keys[..=at].iter().rev().find(|key| !carried(key))).copied();
        let below = below.and_then(|below| keys.iter().position(|key| *key == below)).and_then(|at| keys[at..].iter().find(|key| !carried(key))).copied();
        let target = match (above, below) {
            (Some(above), _) => group_of(above),
            (None, Some(below)) => group_of(below),
            (None, None) => current.clone(),
        };
        let above_row = above.and_then(candidate_of).map(|candidate| &candidate.row);
        let below_row = below.and_then(candidate_of).filter(|candidate| candidate.group == target).map(|candidate| &candidate.row);
        let (anchor, position) = match (above_row, below_row) {
            (Some(row), _) => (Some(row), Position::Below),
            (None, Some(row)) => (Some(row), Position::Above),
            (None, None) => (None, Position::End),
        };
        let paths = self.carried_paths(&moving, true);
        if target != current {
            if self.page_group(&host.path).as_deref() == Some(rows::HEADING) {
                let heading = target.as_deref().and_then(|key| key.strip_prefix(&format!("group:{}:{}:", host.path, rows::HEADING)));
                return self.section_drop(paths, &moving[0], &host, anchor, position, heading);
            }
            return match self.group_drop(paths, &host, target.as_deref(), anchor, position, Some(&moving[0])) {
                Ok(drop) => Structure::Group { drop },
                Err(reason) => refused(reason),
            };
        }
        let Some(anchor) = anchor else { return Structure::None };
        let rows: Vec<&Row> = host.rows.iter().filter(|candidate| candidate.group == current).map(|candidate| &candidate.row).collect();
        let index_of = |row: &Row| rows.iter().position(|candidate| candidate.key() == row.key());
        let (Some(first), Some(last)) = (index_of(&moving[0]), moving.last().and_then(index_of)) else { return Structure::None };
        let neighbor = if position == Position::Above { rows.get(last + 1) } else { first.checked_sub(1).and_then(|index| rows.get(index)) };
        if neighbor.map(|neighbor| neighbor.key()) == Some(anchor.key()) {
            return Structure::None;
        }
        Structure::Reorder {
            host_kind: host.kind,
            host_path: host.path.clone(),
            paths,
            relative_to: Some(if position == Position::Above { placement_path(anchor).to_string() } else { self.row_below_anchor(anchor, Some(&moving[0]), true) }),
            position,
        }
    }
}

fn selection_is_run(rows: &[(String, SelectionHost)], keys: &[String], host: Option<&SelectionHost>) -> bool {
    let Some(host) = host.filter(|_| !keys.is_empty()) else { return false };
    let selected: HashSet<&str> = keys.iter().map(String::as_str).collect();
    let visible: Vec<&(String, SelectionHost)> = rows.iter().filter(|(_, candidate)| same_selection_host(candidate, host)).collect();
    let indexes: Vec<usize> = visible.iter().enumerate().filter(|(_, (key, _))| selected.contains(key.as_str())).map(|(index, _)| index).collect();
    indexes.len() == selected.len() && indexes.last().is_some_and(|last| last - indexes[0] + 1 == indexes.len())
}


/// What Move up, Move down, Indent or Outdent does to some rows, as the commands read it.
pub(crate) enum Arrangement {
    Unavailable,
    Refused(String),
    Open { indent_into: Option<String> },
}

impl Placement<'_> {
    pub(crate) fn arrangement(&self, kind: &str, keys: &[String]) -> Arrangement {
        let kind = match kind {
            "up" => Kind::Up,
            "down" => Kind::Down,
            "indent" => Kind::Indent,
            _ => Kind::Outdent,
        };
        if keys.is_empty() {
            return Arrangement::Unavailable;
        }
        match self.structure(kind, keys) {
            None | Some(Structure::None) => Arrangement::Unavailable,
            Some(Structure::Refused { reason }) => Arrangement::Refused(reason),
            Some(Structure::Move { expand, .. }) => Arrangement::Open { indent_into: expand.map(|expand| expand.title) },
            Some(_) => Arrangement::Open { indent_into: None },
        }
    }

    /// Whether the query list or listing the row sits in is one list with its results (`merged`), and the group it shows in.
    pub(crate) fn host_state(&self, key: &str) -> Option<(bool, Option<String>)> {
        let info = self.host_info(key)?;
        Some((info["merged"].as_bool().unwrap_or(false), info["group"].as_str().map(str::to_string)))
    }

    pub(crate) fn is_selectable(&self, key: &str) -> bool {
        self.selections().iter().any(|(candidate, _)| candidate == key)
    }

    /// How many selectable rows share a host with the row `key`.
    pub(crate) fn host_rows(&self, key: &str) -> usize {
        let selections = self.selections();
        let Some((_, host)) = selections.iter().find(|(candidate, _)| candidate == key) else { return 0 };
        selections.iter().filter(|(_, other)| same_selection_host(other, host)).count()
    }

    pub(crate) fn same_host(&self, key: &str, other: &str) -> bool {
        let selections = self.selections();
        match (selections.iter().find(|(candidate, _)| candidate == key), selections.iter().find(|(candidate, _)| candidate == other)) {
            (Some((_, left)), Some((_, right))) => same_selection_host(left, right),
            _ => false,
        }
    }

    /// Whether `keys` are a run of consecutive rows of the host of `host_key`.
    pub(crate) fn is_run(&self, keys: &[String], host_key: &str) -> bool {
        let selections = self.selections();
        let host = selections.iter().find(|(candidate, _)| candidate == host_key).map(|(_, host)| host.clone());
        selection_is_run(selections, keys, host.as_ref())
    }
}

/// A row a drop may land beside, as the gesture holds it between the start of a drag and the drop.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DropRow {
    key: String,
    depth: usize,
    directory_path: String,
    entry_path: String,
    container: bool,
    expanded: bool,
    path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DropInto {
    key: String,
    path: String,
    expanded: bool,
}

/// Where a drop lands: the container and anchor it makes its request with, the depth the indicator shows at, and the container row it goes into when nesting.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DropTarget {
    parent_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    relative_to: Option<String>,
    position: Position,
    depth: usize,
    into: Option<DropInto>,
}

/// Where a drop lands, given the gap between `candidates[gap - 1]` and `candidates[gap]` and the depth the pointer's horizontal offset asks for.
/// The depth is clamped to what the neighbours allow: one deeper than the row above only when that row can hold entries, and never shallower than the row below, so a drop never splits a parent from its visible children.
pub fn resolve_drop(candidates: &str, gap: usize, requested_depth: i32, page_path: &str) -> Result<String, String> {
    let candidates: Vec<DropRow> = serde_json::from_str(candidates).map_err(|error| error.to_string())?;
    let target = drop_target(&candidates, gap, requested_depth, page_path);
    serde_json::to_string(&target).map_err(|error| error.to_string())
}

fn drop_target(candidates: &[DropRow], gap: usize, requested_depth: i32, page_path: &str) -> DropTarget {
    let above = gap.checked_sub(1).and_then(|index| candidates.get(index));
    let below = candidates.get(gap);
    let Some(above) = above else {
        return match below {
            Some(below) => DropTarget { parent_path: page_path.into(), relative_to: Some(below.entry_path.clone()), position: Position::Above, depth: 0, into: None },
            None => DropTarget { parent_path: page_path.into(), relative_to: None, position: Position::End, depth: 0, into: None },
        };
    };
    let max_depth = above.depth + usize::from(above.container);
    let min_depth = below.map_or(0, |below| below.depth).min(max_depth);
    let depth = requested_depth.clamp(min_depth as i32, max_depth as i32) as usize;
    if above.container && depth == max_depth {
        let into = Some(DropInto { key: above.key.clone(), path: above.path.clone(), expanded: above.expanded });
        return match below.filter(|below| below.depth == depth && below.directory_path == above.path) {
            Some(below) => DropTarget { parent_path: above.path.clone(), relative_to: Some(below.entry_path.clone()), position: Position::Above, depth, into },
            None => DropTarget { parent_path: above.path.clone(), relative_to: None, position: Position::End, depth, into },
        };
    }
    let mut index = gap - 1;
    while index > 0 && candidates[index].depth > depth {
        index -= 1;
    }
    let sibling = &candidates[index];
    DropTarget { parent_path: sibling.directory_path.clone(), relative_to: Some(sibling.entry_path.clone()), position: Position::Below, depth, into: None }
}
