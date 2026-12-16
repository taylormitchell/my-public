//! Moving rows: Move up and down, to the top and bottom, Indent, Outdent and drops. Where rows go is `ori-view`'s rule
//! (`View::placement`, `resolve_drop`); this file asks it on the worker, against the rows it last built, and carries the
//! answer out through `/reorder-many`, `/move-many` or `/view/drop`.

use crate::client::Result;
use crate::page::{self, Spec};
use crate::service::Worker;
use serde::Deserialize;
use serde_json::{Value, json};

/// A row a drop may land beside, as `drag-candidates` answers and `resolve_drop` takes back.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate { pub key: String, pub depth: usize }

/// How a drag places its row: among the page's rows at any depth (`Tree`), or within one flat list of a query or grouped page,
/// whose expanded rows' children it reaches by depth as a tree does (`nest`, as `Tree`'s candidates).
#[derive(Clone, Debug)]
pub enum Drag {
    Tree { candidates: Vec<Candidate>, json: String },
    Flat { keys: Vec<String>, nest: Vec<Candidate>, json: String },
}

/// Where a drop lands: what `resolve_drop` answered for a tree, or the rows on either side in a flat list.
#[derive(Clone, Debug, PartialEq)]
pub enum Target {
    Tree { target: Value, gap: usize, depth: usize },
    Flat { above: Option<String>, below: Option<String>, gap: usize },
    /// A Kanban column's heading dropped beside another column (LAY-27): its `drop` takes the column's whole section.
    Section { target: Value },
}

/// What applying a placement changed, for the window: each moved path, and the container to expand.
#[derive(Debug, Default)]
pub struct Applied {
    pub moved: Vec<(String, String)>,
    pub expand: Option<(String, String)>,
    /// What a Move by row (ORI-213) did, for the status line.
    pub message: Option<String>,
}

/// The selection's keys as the worker names the rows now, from the keys and names the window knew (`Tab::selection_names`).
pub fn current_keys(worker: &Worker, names: &[(String, String)]) -> Vec<String> {
    names.iter().map(|(key, name)| current_key(worker, key, name)).collect()
}

/// The key `ori-view` gives the row now: `key` is what the window knew, `name` the entry's name when the call was queued.
pub fn current_key(worker: &Worker, key: &str, name: &str) -> String {
    let path = worker.resolve(name);
    if key.starts_with("directory:") { return page::row_key_for(&path); }
    if name.is_empty() || path == name { key.to_owned() } else { key.replace(name, &path) }
}

/// Asks `View::placement`, first rebuilding the rows if the workspace changed since they were built or they are another page's.
/// `selection` is the selection's keys as the rows are named now, which a dragged run and the selection's moves read.
pub fn ask(worker: &mut Worker, spec: &Spec, selection: &[String], request: Value) -> Result<Value> {
    if !page::current(worker, spec) { page::load(worker, spec)?; }
    let options = crate::selection::with_selection(&worker.options.clone().unwrap_or_default(), selection);
    serde_json::from_str(&worker.store.view().placement(&options, &request.to_string())?).map_err(|error| error.to_string())
}

/// How a drag of the row with `key` places it, asked once when the drag starts.
pub fn start_drag(worker: &mut Worker, spec: &Spec, selection: &[String], key: &str) -> Result<Option<Drag>> {
    let flat = ask(worker, spec, selection, json!({ "op": "flat-drag", "key": key }))?;
    if let Some(keys) = flat["keys"].as_array() {
        let nest = serde_json::from_value(flat["nest"].clone()).unwrap_or_default();
        return Ok(Some(Drag::Flat { keys: keys.iter().filter_map(Value::as_str).map(str::to_owned).collect(), nest, json: flat["nest"].to_string() }));
    }
    tree_drag(worker, spec, selection, key)
}

/// The rows of this tab's page a drag of the row with `key` may land between, by depth; the row may be another page's.
pub fn tree_drag(worker: &mut Worker, spec: &Spec, selection: &[String], key: &str) -> Result<Option<Drag>> {
    let candidates = ask(worker, spec, selection, json!({ "op": "drag-candidates", "key": key }))?;
    let parsed: Vec<Candidate> = serde_json::from_value(candidates.clone()).map_err(|error| error.to_string())?;
    if parsed.is_empty() { return Ok(None); }
    Ok(Some(Drag::Tree { candidates: parsed, json: candidates.to_string() }))
}

/// Puts a flat drag's `nest` rows in the order the page draws them, which a grouped page's groups change, leaving out any it does not draw.
pub fn in_display_order(plan: &mut Drag, shown: &[String]) {
    let Drag::Flat { nest, json, .. } = plan else { return };
    let mut rows: Vec<Value> = serde_json::from_str(json).unwrap_or_default();
    let at = |row: &Value| shown.iter().position(|key| row["key"].as_str() == Some(key));
    rows.retain(|row| at(row).is_some());
    rows.sort_by_key(|row| at(row));
    *nest = serde_json::from_value(Value::Array(rows.clone())).unwrap_or_default();
    *json = Value::Array(rows).to_string();
}

/// The paths a drag of the row with `key` on the page `spec` carries to another pane, or why they cannot go.
pub fn dragged(worker: &mut Worker, spec: &Spec, selection: &[String], key: &str) -> Result<Vec<String>> {
    let answer = ask(worker, spec, selection, json!({ "op": "dragged", "key": key }))?;
    if let Some(reason) = answer["Err"].as_str() { return Err(reason.to_owned()); }
    serde_json::from_value(answer["Ok"].clone()).map_err(|error| error.to_string())
}

/// Where a tree drop lands in the gap before `candidates[gap]` at the depth the pointer asks for (pure; runs on the window's thread).
pub fn resolve(json: &str, gap: usize, depth: i32, page_path: &str) -> Option<Value> {
    serde_json::from_str(&ori_view::resolve_drop(json, gap, depth, page_path).ok()?).ok()
}

/// The structure dropping `paths`, another page's rows, at the tree target `target` on this page makes.
pub fn drop_paths_request(paths: &[String], target: &Value) -> Value {
    json!({ "op": "drop-paths", "paths": paths, "target": { "parentPath": target["parentPath"], "relativeTo": target["relativeTo"], "position": target["position"] } })
}

/// The structure a drop at `target` makes.
pub fn drop_request(key: &str, target: &Target) -> Value {
    match target {
        Target::Tree { target, .. } | Target::Section { target } => json!({ "op": "drop", "key": key, "target": { "parentPath": target["parentPath"], "relativeTo": target["relativeTo"], "position": target["position"] } }),
        Target::Flat { above, below, .. } => json!({ "op": "flat-drop", "key": key, "above": above, "below": below }),
    }
}

/// Carries out a structure `ori-view` answered: a reorder, a move, or a drop on a group. A refusal is an error with its reason.
pub fn apply(worker: &mut Worker, structure: &Value) -> Result<Applied> {
    let mut applied = Applied::default();
    match structure["kind"].as_str().unwrap_or("none") {
        "reorder" => {
            let mut body = json!({ "hostKind": structure["hostKind"], "hostPath": structure["hostPath"], "paths": structure["paths"], "position": structure["position"] });
            if let Some(relative_to) = structure["relativeTo"].as_str() { body["relativeTo"] = json!(relative_to); }
            worker.client.call("/reorder-many", body)?;
        }
        "move" => {
            let mut body = json!({ "paths": structure["paths"], "parentPath": structure["parentPath"], "position": structure["position"] });
            if let Some(relative_to) = structure["relativeTo"].as_str() { body["relativeTo"] = json!(relative_to); }
            let answer = worker.client.call("/move-many", body)?;
            for result in answer["results"].as_array().into_iter().flatten() {
                let (old, new) = (result["oldPath"].as_str().unwrap_or_default(), result["item"]["path"].as_str().unwrap_or_default());
                if !old.is_empty() && !new.is_empty() {
                    worker.alias(old, new);
                    applied.moved.push((old.to_owned(), new.to_owned()));
                }
            }
            let expand = &structure["expand"];
            if let (Some(key), Some(path)) = (expand["key"].as_str(), expand["path"].as_str()) { applied.expand = Some((key.to_owned(), path.to_owned())); }
        }
        "group" => { worker.client.call("/view/drop", structure["drop"].clone())?; }
        "view-move" => {
            let mut body = json!({ "rows": structure["rows"], "parentPath": structure["parentPath"], "position": structure["position"] });
            if let Some(relative_to) = structure["relativeTo"].as_str() { body["relativeTo"] = json!(relative_to); }
            let answer = worker.client.call("/view/move", body)?;
            applied.message = answer["message"].as_str().map(str::to_owned);
        }
        "refused" => return Err(structure["reason"].as_str().unwrap_or("That row can't move there").to_owned()),
        _ => return Ok(applied),
    }
    Ok(applied)
}
