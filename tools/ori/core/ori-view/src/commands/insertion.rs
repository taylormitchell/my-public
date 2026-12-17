//! Where a new item goes (PLC-02, NEW-02) and what it starts as (NEW-04, QRY-13): the insertion each creation command makes for its targets, and the view a creation happens in.
//! Paste shares the placements; the creation commands' availability is whether they find an insertion.

use super::{is_container, target_of, Client, Cx};
use crate::placement::{Built, Placement};
use crate::store::Store;
use serde::Deserialize;
use serde_json::{json, Value};
use std::cell::OnceCell;
use crate::json::{frontmatter, get, has_query_source, item_type, path as item_path};
use crate::rows::{self, Mode, Row};
use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Spot {
    pub directory_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relative_to: Option<String>,
    pub position: &'static str,
}

impl Spot {
    fn new(directory_path: &str, relative_to: Option<&str>, position: &'static str) -> Spot {
        Spot { directory_path: directory_path.to_string(), relative_to: relative_to.map(str::to_string), position }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Insertion {
    #[serde(flatten)]
    pub spot: Spot,
    pub depth: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row_key: Option<String>,
}

fn at(spot: Spot, depth: usize) -> Insertion {
    Insertion { spot, depth, row_key: None }
}

/// The end of a container target, or of the opened item when there is no target.
pub(crate) fn inside_placement(cx: &Cx) -> Option<Spot> {
    let item = if cx.targets.is_empty() { cx.current_item().cloned() } else { cx.single_item().map(|view| view.value.clone()) };
    item.filter(|item| is_container(item)).map(|item| Spot::new(item_path(&item), None, "end"))
}

/// Next to the first target for above and the last for below, in its host or in the query whose ungrouped results list it (CLP-06), or with `grouped` any results. On the opened item's header, or with no target, the end of the opened item.
pub(crate) fn beside_placement(cx: &Cx, below: bool, grouped: bool) -> Option<Spot> {
    let position = if below { "below" } else { "above" };
    let target = if below { cx.targets.last() } else { cx.targets.first() };
    let Some(target) = target else { return inside_placement(cx) };
    if target.item_view().is_some_and(|view| item_path(view.value) == cx.current()) {
        return inside_placement(cx);
    }
    if !Cx::is_placed(target) {
        return None;
    }
    if let Some(text) = target.text_view() {
        return Some(Spot::new(text.directory_path, Some(text.entry_path), position));
    }
    let view = target.item_view()?;
    if let Some(directory_path) = view.directory_path {
        return Some(Spot::new(directory_path, Some(view.entry_path), position));
    }
    let result_of = view.result_of?;
    let query = cx.store.queries.get(result_of)?;
    (grouped || !query.grouped).then(|| Spot::new(result_of, Some(item_path(view.value)), position))
}

/// `p`: inside an expanded container, otherwise below the row (PLC-02).
pub(crate) fn cursor_placement(cx: &Cx) -> Option<Spot> {
    match cx.single_item() {
        Some(view) if view.expanded && is_container(view.value) => inside_placement(cx),
        _ => beside_placement(cx, true, false),
    }
}

/// The top of the opened item's listing, or of the section it is zoomed into.
pub(crate) fn top_insertion(cx: &Cx) -> Option<Insertion> {
    let current = cx.current_item().filter(|item| is_container(item))?;
    Some(at(section_top(cx, item_path(current)), 0))
}

fn section_top(cx: &Cx, directory_path: &str) -> Spot {
    match cx.options.zoom_stack.iter().rfind(|scope| scope.directory_path == directory_path) {
        Some(scope) => Spot::new(directory_path, Some(&scope.entry_path), "below"),
        None => Spot::new(directory_path, None, "top"),
    }
}

/// Beside the first target for above and the last for below, at its indent; never beside a comment. On the opened item, or with no row, the top of the view.
pub(crate) fn beside_insertion(cx: &Cx, below: bool) -> Option<Insertion> {
    let target = if below { cx.targets.last() } else { cx.targets.first() };
    let Some(target) = target else { return top_insertion(cx) };
    if target.item_view().is_some_and(|view| item_path(view.value) == cx.current()) {
        return top_insertion(cx);
    }
    if Cx::is_comment(target) {
        return None;
    }
    // A draft beside a result of a grouped query starts in the result's group, which Paste has no way to choose (CLP-06).
    let spot = beside_placement(cx, below, true)?;
    Some(Insertion { spot, depth: target.row.depth(), row_key: Some(target.key().to_string()) })
}

/// Where a new item of a chosen type goes, like the palette's: below the target, else at the top of the opened item.
pub(crate) fn new_insertion(cx: &Cx) -> Option<Insertion> {
    let top = top_insertion(cx)?;
    Some(beside_insertion(cx, true).unwrap_or(top))
}

/// The end of a container target, a level in; on the opened item, the top of its listing.
pub(crate) fn inside_insertion(cx: &Cx) -> Option<Insertion> {
    let target = cx.single()?;
    let view = target.item_view()?;
    if Cx::is_comment(target) || !is_container(view.value) {
        return None;
    }
    if item_path(view.value) == cx.current() {
        return top_insertion(cx);
    }
    Some(at(Spot::new(item_path(view.value), None, "end"), target.row.depth() + 1))
}

/// The end of a heading's section: after its last entry, or the end of the listing when it has none.
pub(crate) fn section_insertion(cx: &Cx) -> Option<Insertion> {
    let target = cx.single()?;
    let text = target.text_view()?;
    let level = text.heading_level?;
    let entries = cx.store.listings.get(text.directory_path).map(|listing| listing.entries.as_slice()).unwrap_or(&[]);
    let query = cx.store.queries.get(text.directory_path);
    let results: Vec<&str> = query.map(|query| query.items.iter().map(|item| item_path(item)).collect()).unwrap_or_default();
    let order: &[String] = query.map(|query| query.order.as_slice()).unwrap_or(&[]);
    let sequence = rows::section_sequence(entries, text.entry_path, level, &results, order);
    let spot = match sequence.last() {
        Some(last) => Spot::new(text.directory_path, Some(last), "below"),
        None => Spot::new(text.directory_path, None, "end"),
    };
    Some(at(spot, target.row.depth()))
}

/// The insertion a creation command makes for the targets, or none where it is unavailable.
pub(crate) fn command_insertion(cx: &Cx, command: &str) -> Option<Insertion> {
    match command {
        "item.create" => top_insertion(cx),
        "item.insert-below" => beside_insertion(cx, true),
        "item.insert-above" => beside_insertion(cx, false),
        "item.add-inside" => inside_insertion(cx),
        "item.add-to-section" => section_insertion(cx),
        _ if crate::creation::creates(command).is_some() => new_insertion(cx),
        _ => None,
    }
}

/// What Enter in the target's name or title editor continues from (NEW-04), for the draft rules' `rename`: the point Insert below starts at, which for a query result is the query's own order, and an expanded todo's first visible child.
fn rename_target(cx: &Cx) -> Value {
    let Some(target) = cx.single() else { return Value::Null };
    let point = beside_insertion(cx, true).map(|insertion| json!({ "placement": insertion.spot, "depth": insertion.depth }));
    let rows = &cx.placement.rows;
    let index = rows.iter().position(|row| row.key() == target.key());
    let first_child = index.and_then(|index| match (&rows[index], rows.get(index + 1)) {
        (Row::Item { value, expanded: true, depth, .. }, Some(Row::Item { directory_path: Some(directory_path), entry_path, depth: child, .. } | Row::TextItem { directory_path, entry_path, depth: child, .. }))
            if item_type(value) == "todo" && *child == depth + 1 => Some(Spot::new(directory_path, Some(entry_path), "above")),
        _ => None,
    });
    json!({ "point": point, "firstChild": first_child })
}

/// The type a new row starts as in `directory_path`: what its own query's `type:` predicate names, else Text. A row that starts with text, such as a heading or a list continuation, stays Text (NEW-04, BLK-03).
pub(crate) fn default_type(cx: &Cx, directory_path: &str, text: &str) -> &'static str {
    if !text.is_empty() {
        return "text";
    }
    let expression = cx.store.queries.get(directory_path).and_then(|query| get(frontmatter(&query.item), "query").as_str());
    view_default_type(expression).unwrap_or("text")
}

/// The type a view's `type:` predicate names, which new rows in it start as (QRY-13).
pub(crate) fn view_default_type(expression: Option<&str>) -> Option<&'static str> {
    let expression = expression?;
    let mut rest = expression;
    loop {
        let found = rest.find("type:")?;
        let start = expression.len() - rest.len() + found;
        if start == 0 || expression[..start].chars().next_back().is_some_and(crate::creation::js_space) {
            let value: String = expression[start + 5..].chars().take_while(|c| !crate::creation::js_space(*c)).collect();
            if !value.is_empty() {
                return match value.as_str() {
                    "todo" => Some("todo"),
                    "folder" => Some("folder"),
                    _ => None,
                };
            }
        }
        rest = &rest[found + 1..];
    }
}

#[derive(Debug, Serialize)]
pub(crate) struct Group {
    field: String,
    key: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ViewContext {
    #[serde(skip_serializing_if = "Option::is_none")]
    query_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    group: Option<Group>,
}

/// The view a creation in `directory_path` happens in: its query and, in a grouped page, the group next to `relative_to`, or the last group when it has no neighbour (QRY-13, LAY-24).
pub(crate) fn view_context(cx: &Cx, directory_path: &str, relative_to: Option<&str>) -> Option<ViewContext> {
    if cx.store.items.get(directory_path).is_some_and(|item| item_type(item) == "todo" && has_query_source(item)) {
        return None;
    }
    let query_path = cx.store.queries.contains_key(directory_path).then(|| directory_path.to_string());
    let group = group_at(cx, directory_path, relative_to);
    (query_path.is_some() || group.is_some()).then_some(ViewContext { query_path, group })
}

fn group_at(cx: &Cx, directory_path: &str, relative_to: Option<&str>) -> Option<Group> {
    if !cx.store.queries.contains_key(directory_path) && directory_path != cx.current() {
        return None;
    }
    let chosen = cx.options.groupings.get(directory_path).and_then(|grouping| grouping.by.as_deref());
    let by = rows::page_group_of(cx.options.layout.as_deref(), !cx.options.zoom_stack.is_empty(), chosen, cx.store.items.get(directory_path).map(|item| &**item))?;
    if by == rows::HEADING {
        return None;
    }
    let mut options = cx.options.clone();
    options.mode = Mode::Grouped;
    options.path = directory_path.to_string();
    options.scoped = false;
    options.scopes = None;
    options.todo_properties = false;
    let rows = rows::build_scoped(cx.store, &options);
    let anchor = relative_to.and_then(|relative_to| rows.iter().position(|row| match row {
        Row::TextItem { entry_path, .. } | Row::Item { entry_path, .. } => entry_path == relative_to,
        _ => false,
    }));
    let filtered = rows.iter().position(|row| matches!(row, Row::Filtered { depth: 0, .. }));
    let end = anchor.or(filtered).unwrap_or(rows.len());
    let prefix = format!("group:{directory_path}:{by}:");
    rows[..end].iter().rev().find_map(|row| match row {
        Row::Group { key, depth: 0, .. } => Some(Group { field: by.clone(), key: key.strip_prefix(&prefix).unwrap_or(key).to_string() }),
        _ => None,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case", rename_all_fields = "camelCase", tag = "kind")]
enum Request {
    /// Where the creation `command` starts its draft for the rows with `keys`, of what type and with what text; `follow_row` makes the draft a todo beside a todo row (the gutter's Add).
    Insertion { command: String, #[serde(default)] keys: Vec<String>, #[serde(default)] follow_row: bool },
    /// Where Enter in the title or name editor of the row with `keys` continues, as `{point, firstChild}` for the draft rules' `rename`.
    RenameTarget { #[serde(default)] keys: Vec<String> },
    DefaultType { directory_path: String, #[serde(default)] text: String },
    View { directory_path: String, relative_to: Option<String> },
    /// Where a paste command (`item.paste`, `item.paste-below`, `item.paste-symlink-inside`, …) puts the clipboard for the rows with `keys` (PLC-02, CLP-06).
    Paste { command: String, #[serde(default)] keys: Vec<String> },
    /// What `item.copy`, `item.copy-links` or `item.copy-rendered` stores for the rows with `keys` (CLP-02 to CLP-04).
    Clipboard { command: String, #[serde(default)] keys: Vec<String> },
    /// What an agent or comment command (`agent.open`, `comment.copy-link`, …) opens or copies for the row with `keys`.
    Subject { command: String, #[serde(default)] keys: Vec<String> },
}

/// A creation request on the page `options` describes, as JSON: `insertion`, `default-type` or `view`.
pub(crate) fn run(store: &Store, built: &Built, key: &str, options: crate::rows::Options, request: &str) -> Result<String, String> {
    let request: Request = serde_json::from_str(request).map_err(|error| error.to_string())?;
    let placement = Placement::new(store, built, key, options.clone());
    let client = Client::default();
    let keys = match &request {
        Request::Insertion { keys, .. } | Request::RenameTarget { keys } | Request::Paste { keys, .. } | Request::Clipboard { keys, .. } | Request::Subject { keys, .. } => keys.clone(),
        _ => vec![],
    };
    let full = OnceCell::new();
    let targets: Vec<_> = keys.iter().filter_map(|key| target_of(&placement, store, &options, &None, &full, key)).collect();
    let cx = Cx { store, options: &options, client: &client, placement: &placement, keys: targets.iter().map(|target| target.key().to_string()).collect(), targets };
    let answer = match request {
        Request::Insertion { command, follow_row, .. } => match command_insertion(&cx, &command) {
            None => Value::Null,
            Some(insertion) => {
                let todo_row = follow_row && cx.single_item().is_some_and(|view| item_type(view.value) == "todo");
                let draft = match crate::creation::creates(&command) {
                    Some(creates) => crate::creation::draft_of(creates),
                    None if todo_row => json!({ "type": "todo", "text": "", "caret": 0 }),
                    None => json!({ "type": default_type(&cx, &insertion.spot.directory_path, ""), "text": "", "caret": 0 }),
                };
                let mut answer = serde_json::to_value(&insertion).map_err(|error| error.to_string())?;
                answer.as_object_mut().unwrap().extend(draft.as_object().unwrap().clone());
                answer
            }
        },
        Request::RenameTarget { .. } => rename_target(&cx),
        Request::DefaultType { directory_path, text } => json!(default_type(&cx, &directory_path, &text)),
        Request::View { directory_path, relative_to } => json!(view_context(&cx, &directory_path, relative_to.as_deref())),
        Request::Paste { command, .. } => {
            let spot = match command.trim_start_matches("item.paste").trim_start_matches("-symlink") {
                "" => cursor_placement(&cx),
                "-below" => beside_placement(&cx, true, false),
                "-above" => beside_placement(&cx, false, false),
                "-inside" => inside_placement(&cx),
                _ => None,
            };
            serde_json::to_value(spot).map_err(|error| error.to_string())?
        }
        Request::Clipboard { command, .. } => json!(super::clipboard_entries(&cx, &command)),
        Request::Subject { command, .. } => super::subject(&cx, &command),
    };
    serde_json::to_string(&answer).map_err(|error| error.to_string())
}
