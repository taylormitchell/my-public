//! The route table: which of the server's HTTP routes the Rust engine answers and how a route's body becomes engine calls. A
//! route that returns `None` is one the host does not serve (the TypeScript server answers it, and gives its own error for a
//! body it rejects); everything else answers the server's wire format. Hydration with live agent sessions stays with the
//! host's client, which lays them over the items as the server does.

use crate::{Failure, Host, APP_SESSION};
use ori_data as data;
use serde_json::{json, Map, Value};

/// The routes `Host::route` can answer. The Bun server's `RUST_ONLY_ROUTES` (`src/server/routes.ts`) lists the same set, and a test there keeps the two equal.
pub const ROUTES: &[&str] = &[
    "/list", "/get", "/search", "/query/evaluate", "/query/get", "/todo/statuses",
    "/index/status", "/index/refresh", "/index/rebuild",
    "/changes/poll", "/config", "/view-state",
    "/history/open", "/history/close", "/history/latest", "/history/undo", "/history/redo", "/history/release",
    "/todo/create", "/todo/update", "/todo/update-many", "/todo/complete", "/todo/complete-many", "/todo/schedule-later", "/todo/schedule-many",
    "/comments/add", "/comments/update",
    "/file/create", "/file/create-many", "/directory/create", "/symlink/create", "/query/create",
    "/move", "/move-many", "/copy", "/paste", "/rename", "/remove", "/reorder", "/reorder-many",
    "/display/set", "/display/set-default",
    "/trash/list", "/trash/restore", "/trash/delete-permanently", "/trash/paste-cut", "/trash/paste-cut-many",
    "/fs/write", "/fs/read", "/todo/get",
    "/move-and-leave-links", "/move-and-link", "/file/shift-many", "/facets", "/trash/preview",
    "/comments/list", "/comments/get",
    "/settings/update", "/view-state/update", "/opened", "/listing/update", "/field-order/set", "/query/remove", "/query/order/clear",
    "/document/read", "/document/write", "/document/patch", "/file/replace-blank", "/file/convert-to-todos", "/view/drop", "/view/remove", "/view/move",
    "/decision/create", "/decision/update",
];

/// What a served route answered, and the workspace paths it wrote (for the host's change journal).
pub struct Reply {
    pub body: Value,
    pub changed_paths: Vec<String>,
}

type Served = Result<Option<Value>, Failure>;

struct Request<'a> {
    host: &'a Host,
    client: Option<&'a str>,
    changed: Vec<String>,
}

macro_rules! need {
    ($value:expr) => {
        match $value {
            Some(value) => value,
            None => return Ok(None),
        }
    };
}

fn invalid(message: impl Into<String>) -> Failure {
    Failure::from(data::Error::Invalid(message.into()))
}

fn string(body: &Value, key: &str) -> Option<String> {
    body.get(key).and_then(Value::as_str).map(str::to_string)
}

fn strings(body: &Value, key: &str) -> Option<Vec<String>> {
    body.get(key).and_then(Value::as_array).map(|values| values.iter().filter_map(Value::as_str).map(str::to_string).collect())
}

fn unique(paths: Vec<String>) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    paths.into_iter().filter(|path| seen.insert(path.clone())).collect()
}

fn pick(body: &Value, keys: &[&str]) -> Map<String, Value> {
    keys.iter().filter_map(|key| body.get(*key).map(|value| (key.to_string(), value.clone()))).collect()
}

fn parent_of(path: &str) -> &str {
    path.rfind('/').map_or("", |index| &path[..index])
}

fn todo_wire(item: &Value) -> Value {
    let fields = item.get("frontmatter").cloned().unwrap_or(Value::Null);
    let text = |key: &str| fields.get(key).filter(|value| value.is_string()).cloned().unwrap_or(Value::Null);
    let object = |key: &str| fields.get(key).filter(|value| value.is_object()).cloned().unwrap_or(Value::Null);
    let path = item["path"].as_str().unwrap_or_default();
    json!({
        "path": path,
        "name": item["name"],
        "parentPath": if path.contains('/') { json!(parent_of(path)) } else { Value::Null },
        "id": text("id"),
        "title": text("title"),
        "description": text("description"),
        "status": fields.get("status").filter(|value| value.is_string()).cloned().unwrap_or(json!("ready")),
        "createdAt": text("createdAt"),
        "completedAt": text("completedAt"),
        "upvotes": fields.get("upvotes").and_then(Value::as_u64).unwrap_or(0),
        "schedule": object("schedule"),
        "reminder": object("reminder"),
        "events": fields.get("events").filter(|value| value.is_array()).cloned().unwrap_or(json!([])),
        "blocked": object("blocked"),
        "review": object("review"),
        "assignee": item["assignee"]["uri"].clone(),
        "owner": text("owner"),
        "next": text("next"),
        "url": text("url"),
        "links": strings(&fields, "links").unwrap_or_default(),
    })
}

/// The workspace path of `path` with each symlinked folder above it replaced by the folder it points to, and `path` itself too when `follow` is set and it is a folder. A path that does not exist or leaves the workspace stays as given.
fn physical(root: &std::path::Path, path: &str, follow: bool) -> String {
    let absolute = root.join(path);
    let real = if follow {
        std::fs::canonicalize(&absolute).ok().filter(|real| real.is_dir())
    } else {
        absolute.parent().zip(absolute.file_name()).and_then(|(parent, name)| Some(std::fs::canonicalize(parent).ok()?.join(name)))
    };
    real.and_then(|real| real.strip_prefix(root).ok().map(|relative| relative.to_string_lossy().into_owned())).unwrap_or_else(|| path.to_string())
}

/// A write names its targets by the paths the client holds, which cross a symlinked folder when the page was reached through the link. The write lands in the folder itself, so every path is made physical first.
fn make_physical(root: &std::path::Path, value: &mut Value) {
    const ENTRIES: [&str; 3] = ["path", "paths", "relativeTo"];
    const FOLDERS: [&str; 2] = ["parentPath", "directoryPath"];
    let Value::Object(map) = value else { return };
    for (key, child) in map.iter_mut() {
        let follow = FOLDERS.contains(&key.as_str());
        match child {
            Value::String(path) if follow || ENTRIES.contains(&key.as_str()) => *path = physical(root, path, follow),
            Value::Array(paths) if key == "paths" => paths.iter_mut().for_each(|path| if let Value::String(text) = path { *text = physical(root, text, false) }),
            Value::Array(entries) if key == "entries" => entries.iter_mut().for_each(|entry| make_physical(root, entry)),
            _ => {}
        }
    }
}

impl Request<'_> {
    fn mutation(&mut self, mut mutation: Value) -> Result<Value, Failure> {
        make_physical(self.host.engine().root(), &mut mutation);
        let outcome = self.host.call("mutate", &json!({ "mutation": mutation, "session": APP_SESSION }))?;
        self.host.history_discard_redo(APP_SESSION);
        for path in outcome["changedPaths"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            self.changed.push(path.to_string());
        }
        Ok(outcome)
    }

    fn with_op(op: &str, mut fields: Map<String, Value>) -> Value {
        fields.insert("op".into(), json!(op));
        Value::Object(fields)
    }

    fn check_blocker(&self, blocked: Option<&Value>, current: Option<&str>) -> Result<(), Failure> {
        let Some(by) = blocked.and_then(|blocked| blocked.get("by")).and_then(Value::as_str) else { return Ok(()) };
        let found = self.host.engine().todo_references(&[by.to_string()])?;
        let Some(blocker) = found.first() else { return Err(Failure::from(data::Error::Invalid(format!("Blocking todo not found: {by}")))) };
        if current.is_some_and(|current| blocker["path"] == current) {
            return Err(invalid("A todo cannot block itself"));
        }
        Ok(())
    }

    /// The route inputs' placement: `position` defaults to the top, or below the anchor when there is one; a `heading` is placed directly below that heading, at the top of its section.
    fn place(&self, body: &Value, mutation: &mut Map<String, Value>) -> Result<(), Failure> {
        let mut anchor = string(body, "relativeTo");
        let mut position = string(body, "position");
        if let Some(heading) = string(body, "heading") {
            if anchor.is_some() {
                return Err(invalid("Pass heading or relativeTo, not both"));
            }
            if position.as_deref().is_some_and(|position| position != "top") {
                return Err(invalid("heading places at the top of its section; use relativeTo with above or below to place elsewhere"));
            }
            anchor = Some(self.host.engine().resolve_heading(&string(body, "parentPath").unwrap_or_default(), &heading)?);
            position = Some("below".into());
        }
        let position = position.unwrap_or_else(|| if anchor.is_some() { "below".into() } else { "top".into() });
        if matches!(position.as_str(), "above" | "below") && anchor.is_none() {
            return Err(invalid(format!("position \"{position}\" needs relativeTo; use \"top\" or \"end\" to place without an anchor")));
        }
        mutation.insert("position".into(), json!(position));
        if let Some(anchor) = anchor {
            mutation.insert("relativeTo".into(), json!(anchor));
        }
        Ok(())
    }

    fn create(&mut self, body: &Value, kind: &str) -> Served {
        let parent = string(body, "parentPath").unwrap_or_default();
        let name = string(body, "name");
        let title = match kind {
            "symlink" => {
                let target = need!(string(body, "targetPath"));
                let target_name = target.trim_end_matches('/').rsplit('/').next().filter(|name| !name.is_empty()).unwrap_or("workspace").to_string();
                match (&name, string(body, "title")) {
                    (Some(name), _) => name.clone(),
                    (None, None) => target_name,
                    (None, Some(title)) => Some(data::mutations::slugify(&title)).filter(|slug| !slug.is_empty()).unwrap_or(target_name),
                }
            }
            "file" | "folder" => name.clone().or_else(|| string(body, "title")).ok_or_else(|| invalid("A name or title is required"))?,
            _ => need!(string(body, "title")),
        };
        let mut mutation = pick(body, &["body", "description", "fields", "asOf", "targetPath", "name"]);
        mutation.insert("parentPath".into(), json!(parent));
        mutation.insert("title".into(), json!(title));
        mutation.insert("type".into(), json!(match kind {
            "file" if name.is_none() => "md",
            other => other,
        }));
        if kind == "folder" {
            mutation.insert("exactName".into(), json!(name.is_some()));
        }
        if kind == "query" {
            if let Some(fields) = body.get("fields") {
                for (key, value) in fields.as_object().into_iter().flatten() {
                    let Some(value) = value.as_str().filter(|value| !value.is_empty()) else { continue };
                    match key.as_str() {
                        "query" => drop(data::query::Query::parse(value)?),
                        "sort" => drop(data::query::validate_field(value.trim_start_matches('-'))?),
                        "group" => data::query::validate_group(value)?,
                        _ => {}
                    }
                }
            }
        }
        self.place(body, &mut mutation)?;
        let outcome = self.mutation(Self::with_op("create", mutation))?;
        Ok(Some(outcome["item"].clone()))
    }

    fn create_todo(&mut self, body: &Value) -> Served {
        let parent = string(body, "parentPath").unwrap_or_else(|| config(self.host)["todoParent"].as_str().unwrap_or_default().to_string());
        let title = need!(string(body, "title"));
        let fields = pick(body, &["status", "schedule", "blocked", "review", "assignee", "owner", "next", "url", "links", "reminder"]);
        self.check_blocker(fields.get("blocked"), None)?;
        let mut mutation = pick(body, &["description", "asOf"]);
        mutation.insert("parentPath".into(), json!(parent));
        mutation.insert("title".into(), json!(title));
        mutation.insert("type".into(), json!("todo"));
        mutation.insert("fields".into(), Value::Object(fields));
        self.place(body, &mut mutation)?;
        let view = body.get("view").filter(|view| !view.is_null());
        if let Some(view) = view {
            mutation.insert("view".into(), view.clone());
            mutation.insert("todoParent".into(), config(self.host)["todoParent"].clone());
            mutation.insert("timeZone".into(), body.get("timeZone").cloned().unwrap_or(Value::Null));
        }
        let outcome = self.mutation(Self::with_op(if view.is_some() { "create-in-view" } else { "create" }, mutation))?;
        Ok(Some(todo_wire(&outcome["item"])))
    }

    fn update_todo(&mut self, path: &str, patch: &Value, body: &Value) -> Result<Value, Failure> {
        self.check_blocker(patch.get("blocked"), Some(path))?;
        let mut mutation = pick(body, &["asOf", "timeZone"]);
        mutation.insert("path".into(), json!(path));
        mutation.insert("patch".into(), patch.clone());
        Ok(self.mutation(Self::with_op("update-todo", mutation))?["item"].clone())
    }

    fn complete(&mut self, path: &str, body: &Value) -> Result<Value, Failure> {
        let mut mutation = pick(body, &["completed", "asOf", "timeZone"]);
        mutation.insert("path".into(), json!(path));
        let outcome = self.mutation(Self::with_op("complete", mutation))?;
        Ok(json!({ "todo": todo_wire(&outcome["item"]), "item": outcome["item"], "advanced": outcome["trash"]["advanced"] == true }))
    }

    fn schedule_later(&mut self, path: &str, as_of: Option<String>) -> Result<Value, Failure> {
        let outcome = self.mutation(json!({ "op": "schedule-later", "path": path, "asOf": as_of }))?;
        Ok(json!({ "todo": todo_wire(&outcome["item"]), "days": outcome["trash"]["days"] }))
    }

    fn batch(&mut self, op: &str, body: &Value, keys: &[&str]) -> Result<Value, Failure> {
        let parent = string(body, "parentPath").unwrap_or_default();
        let mut mutation = pick(body, keys);
        mutation.insert("parentPath".into(), json!(parent));
        self.place(body, &mut mutation)?;
        self.mutation(Self::with_op(op, mutation))
    }

    fn paste_cut(&mut self, entry: &Value, placement: &Value) -> Result<Value, Failure> {
        let before = string(placement, "beforePath");
        let after = string(placement, "afterPath");
        let mut mutation = Map::new();
        mutation.insert("id".into(), entry["id"].clone());
        mutation.insert("parentPath".into(), json!(string(placement, "parentPath").unwrap_or_default()));
        if let Some(current) = entry.get("currentPath").filter(|current| current.is_string()) {
            mutation.insert("currentPath".into(), current.clone());
        }
        if let Some(anchor) = before.as_ref().or(after.as_ref()) {
            mutation.insert("relativeTo".into(), json!(anchor));
        }
        mutation.insert("position".into(), json!(if before.is_some() { "above" } else if after.is_some() { "below" } else { "end" }));
        let outcome = self.mutation(Self::with_op("paste-cut", mutation))?;
        Ok(json!({ "id": entry["id"], "path": outcome["oldPath"], "mode": outcome["trash"]["mode"] }))
    }

    /// The document routes' shared input: the path (the root by default), what the view shows, and the dates, plus the route's own `keys`.
    fn document_input(&self, body: &Value, keys: &[&str]) -> Map<String, Value> {
        let mut input = pick(body, &[&["includeHidden", "includeFiltered", "asOf", "timeZone"][..], keys].concat());
        input.insert("path".into(), json!(string(body, "path").unwrap_or_default()));
        input
    }

    fn document(&self, body: &Value) -> Result<Value, Failure> {
        let view: data::mutations::DocumentView = serde_json::from_value(body.clone()).map_err(|error| invalid(error.to_string()))?;
        let document = self.host.engine().document_read(&string(body, "path").unwrap_or_default(), &view)?;
        serde_json::to_value(document).map_err(|error| invalid(error.to_string()))
    }

    fn serve(&mut self, path: &str, body: &Value) -> Served {
        let host = self.host;
        let engine = host.engine();
        let list_options = |body: &Value| data::ListOptions {
            include_hidden: body["includeHidden"] == true,
            as_of: string(body, "asOf"),
            time_zone: string(body, "timeZone"),
            entry_paths: strings(body, "entryPaths"),
            visibility: None,
        };
        match path {
            "/list" => {
                let listing = engine.list_with(&need!(string(body, "path")), &list_options(body))?;
                let mut wire = serde_json::to_value(listing).map_err(|error| invalid(error.to_string()))?;
                wire["truncated"] = json!(false);
                Ok(Some(wire))
            }
            "/get" => {
                let item = engine.get(&need!(string(body, "path")))?;
                let _ = engine.record_access(item.target_path.as_deref().unwrap_or(&item.path));
                Ok(Some(serde_json::to_value(item).map_err(|error| invalid(error.to_string()))?))
            }
            "/search" => host.call("search", &json!({ "text": need!(string(body, "query")), "limit": body["limit"] })).map(Some),
            "/query/evaluate" => host.call("evaluate", body).map(Some),
            "/query/get" => {
                let query_path = need!(string(body, "path"));
                let query = engine.get(&query_path)?;
                if query.frontmatter.get("query").is_none() {
                    return Err(invalid(format!("Item is not a query: {query_path}")));
                }
                let mut options = list_options(body);
                options.include_hidden = true;
                let listing = serde_json::to_value(engine.list_with(&query_path, &options)?).map_err(|error| invalid(error.to_string()))?;
                let entries = listing["entries"].as_array().cloned().unwrap_or_default();
                let (results, own): (Vec<Value>, Vec<Value>) = entries.into_iter().partition(|entry| entry["isResult"] == true);
                let field = |name: &str| query.frontmatter.get(name).and_then(Value::as_str).filter(|value| !value.is_empty()).map_or(Value::Null, |value| json!(value));
                let strip = |mut entry: Value| {
                    if let Some(object) = entry.as_object_mut() {
                        for key in ["target", "rawText", "renderedText", "isResult", "presentationKind"] {
                            object.remove(key);
                        }
                    }
                    entry
                };
                Ok(Some(json!({
                    "query": listing["directory"],
                    "generation": engine.index_status()?.generation,
                    "expression": query.frontmatter.get("query").and_then(Value::as_str).unwrap_or(""),
                    "sort": field("sort"),
                    "group": field("group"),
                    "children": own.into_iter().map(|mut entry| { entry.as_object_mut().map(|object| object.remove("isResult")); entry }).collect::<Vec<_>>(),
                    "display": listing["display"],
                    "items": results.into_iter().map(strip).collect::<Vec<_>>(),
                    "hiddenPaths": listing["hiddenPaths"],
                    "filteredPaths": listing["filteredPaths"],
                    "notices": listing["notices"],
                })))
            }
            "/todo/statuses" => host.call("todo-statuses", &json!({})).map(Some),
            "/index/status" | "/index/refresh" | "/index/rebuild" => {
                let status = match path {
                    "/index/rebuild" => engine.index_rebuild()?,
                    _ => engine.index_status()?,
                };
                if path != "/index/status" {
                    host.publish_change(None);
                }
                let mut wire = serde_json::to_value(status).map_err(|error| invalid(error.to_string()))?;
                wire["references"] = json!({
                    "state": wire["state"], "schemaVersion": wire["schemaVersion"], "generation": wire["generation"], "indexedAt": wire["indexedAt"],
                    "lastDurationMs": wire["lastDurationMs"], "sourceCount": wire["itemCount"], "referenceCount": wire["referenceCount"], "changedCount": wire["changedCount"],
                });
                wire["reconciliation"] = json!({ "running": host.index_building(), "building": host.index_building(), "dirty": false, "lastError": null, "lastRuns": [] });
                Ok(Some(wire))
            }
            "/changes/poll" => Ok(Some(host.changes_poll(body["after"].as_i64(), self.client))),
            "/config" => Ok(Some(config(host))),
            "/view-state" => Ok(Some(view_state(host))),

            "/history/open" => Ok(Some(json!({ "open": true }))),
            "/history/close" => Ok(Some(json!({ "open": false }))),
            "/history/latest" => {
                let list = host.call("history-list", &json!({ "session": APP_SESSION }))?;
                let receipt = list["undo"].get(0).map_or(Value::Null, |step| receipt(step, "undo"));
                Ok(Some(json!({ "receipt": receipt, "error": null, "uncapturedEffects": [] })))
            }
            "/history/undo" | "/history/redo" => {
                let direction = if path == "/history/undo" { "undo" } else { "redo" };
                let step = need!(string(body, "receiptId").and_then(|id| step_of(&id)));
                let result = host.call(direction, &json!({ "session": APP_SESSION, "step": step }))?;
                for changed in result["changedPaths"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                    self.changed.push(changed.to_string());
                }
                let opposite = if direction == "undo" { "redo" } else { "undo" };
                let label = result["label"].clone();
                Ok(Some(json!({
                    "receipt": { "id": receipt_id(step), "label": label, "direction": direction },
                    "applied": result["applied"],
                    "conflicts": result["conflicts"],
                    "residualEffects": result["residualEffects"],
                    "retryable": false,
                    "nextReceipt": result["next"].as_u64().map_or(Value::Null, |next| json!({ "id": receipt_id(next), "label": label, "direction": opposite })),
                })))
            }
            "/history/release" => {
                let steps: Vec<u64> = strings(body, "receiptIds").unwrap_or_default().iter().filter_map(|id| step_of(id)).collect();
                host.call("history-release", &json!({ "session": APP_SESSION, "steps": steps }))?;
                Ok(Some(json!({ "open": true })))
            }

            "/todo/create" => self.create_todo(body),
            "/todo/update" => {
                let path = need!(string(body, "path"));
                let patch = need!(body.get("patch"));
                Ok(Some(todo_wire(&self.update_todo(&path, patch, body)?)))
            }
            "/todo/update-many" => {
                let paths = unique(need!(strings(body, "paths")));
                let patch = need!(body.get("patch"));
                let (mut results, mut failures) = (vec![], vec![]);
                for path in paths {
                    match self.update_todo(&path, patch, body) {
                        Ok(item) => results.push(todo_wire(&item)),
                        Err(failure) => failures.push(json!({ "path": path, "error": failure.error.to_string() })),
                    }
                }
                Ok(Some(json!({ "results": results, "failures": failures })))
            }
            "/todo/complete" => {
                let path = need!(string(body, "path"));
                need!(body["completed"].as_bool());
                Ok(Some(self.complete(&path, body)?))
            }
            "/todo/complete-many" => {
                let paths = unique(need!(strings(body, "paths")));
                need!(body["completed"].as_bool());
                let mut results = vec![];
                for path in paths {
                    results.push(self.complete(&path, body)?);
                }
                Ok(Some(json!({ "results": results })))
            }
            "/todo/schedule-later" => {
                let path = need!(string(body, "path"));
                Ok(Some(self.schedule_later(&path, string(body, "asOf"))?))
            }
            "/todo/schedule-many" => {
                let paths = unique(need!(strings(body, "paths")));
                let action = need!(string(body, "action"));
                let as_of = need!(string(body, "asOf"));
                if !matches!(action.as_str(), "today" | "tomorrow" | "this-weekend" | "next-week" | "later") {
                    return Ok(None);
                }
                let (mut results, mut failures) = (vec![], vec![]);
                for path in paths {
                    let outcome = if action == "later" {
                        self.schedule_later(&path, Some(as_of.clone())).map(|done| json!({ "todo": done["todo"], "days": done["days"] }))
                    } else {
                        let schedule = engine.get(&path).map(|item| item.frontmatter.get("schedule").cloned().unwrap_or(Value::Null));
                        match schedule {
                            Err(error) => Err(Failure::from(error)),
                            Ok(schedule) => {
                                let patch = json!({ "schedule": need!(ori_view::quick_schedule(&schedule, &action, &as_of)) });
                                self.update_todo(&path, &patch, body).map(|item| json!({ "todo": todo_wire(&item), "days": null }))
                            }
                        }
                    };
                    match outcome {
                        Ok(done) => results.push(done),
                        Err(failure) => failures.push(json!({ "path": path, "error": failure.error.to_string() })),
                    }
                }
                Ok(Some(json!({ "results": results, "failures": failures })))
            }

            "/comments/add" => {
                let mut mutation = pick(body, &["path", "body", "summary", "tag", "about", "author", "name"]);
                need!(mutation.get("path"));
                need!(mutation.get("body"));
                let outcome = self.mutation(Self::with_op("add-comment", std::mem::take(&mut mutation)))?;
                Ok(Some(engine.comment(outcome["oldPath"].as_str().unwrap_or_default())?))
            }
            "/comments/update" => {
                let comment = need!(string(body, "path"));
                self.mutation(Self::with_op("update-comment", pick(body, &["path", "summary", "body"])))?;
                Ok(Some(engine.comment(&comment)?))
            }

            "/file/create" => self.create(body, "file"),
            "/directory/create" => self.create(body, "folder"),
            "/symlink/create" => self.create(body, "symlink"),
            "/query/create" => self.create(body, "query"),
            "/file/create-many" => {
                need!(strings(body, "texts"));
                let outcome = self.batch("create-many", body, &["texts"])?;
                Ok(Some(json!({ "items": outcome["items"] })))
            }
            "/move" => {
                need!(string(body, "path"));
                need!(string(body, "parentPath"));
                let outcome = self.batch("move", body, &["path"])?;
                Ok(Some(json!({ "oldPath": outcome["oldPath"].as_str().or(body["path"].as_str()), "item": outcome["item"] })))
            }
            "/move-many" => {
                let paths = need!(strings(body, "paths"));
                need!(string(body, "parentPath"));
                let outcome = self.batch("move-many", body, &["paths"])?;
                let items = outcome["items"].as_array().cloned().unwrap_or_default();
                Ok(Some(json!({ "results": items.into_iter().zip(paths).map(|(item, old)| json!({ "oldPath": old, "item": item })).collect::<Vec<_>>() })))
            }
            "/copy" => {
                need!(string(body, "path"));
                need!(string(body, "parentPath"));
                Ok(Some(self.batch("copy", body, &["path"])?["item"].clone()))
            }
            "/paste" => {
                need!(body["items"].as_array());
                let outcome = self.batch("paste", body, &["items"])?;
                Ok(Some(json!({ "items": outcome["items"] })))
            }
            "/rename" => {
                need!(string(body, "path"));
                need!(string(body, "title"));
                let outcome = self.mutation(Self::with_op("rename", pick(body, &["path", "title", "field"])))?;
                Ok(Some(json!({ "oldPath": outcome["oldPath"].as_str().or(body["path"].as_str()), "item": outcome["item"] })))
            }
            "/remove" => {
                let paths = unique(need!(strings(body, "paths")));
                if paths.is_empty() {
                    return Ok(Some(json!({ "results": [], "failures": [], "records": [] })));
                }
                let command = string(body, "command").unwrap_or_else(|| "Remove".into());
                Ok(Some(self.mutation(json!({ "op": "remove", "paths": paths, "command": command, "targets": body.get("targets") }))?["trash"].clone()))
            }
            "/reorder" | "/reorder-many" => {
                let many = path == "/reorder-many";
                let paths = if many { need!(strings(body, "paths")) } else { vec![need!(string(body, "path"))] };
                let query_host = body["hostKind"] == "query";
                let mut mutation = pick(body, &["hostKind", "hostPath", "relativeTo", "position", "asOf", "timeZone"]);
                mutation.insert("paths".into(), json!(paths));
                let outcome = self.mutation(Self::with_op("reorder", mutation))?;
                Ok(Some(if many {
                    json!({ "items": outcome["items"] })
                } else if query_host {
                    serde_json::to_value(engine.get(&need!(string(body, "hostPath")))?).map_err(|error| invalid(error.to_string()))?
                } else {
                    outcome["items"][0].clone()
                }))
            }
            "/display/set" => {
                let paths = need!(strings(body, "paths"));
                self.mutation(Self::with_op("set-display", pick(body, &["paths", "display"])))?;
                Ok(Some(json!({ "paths": paths })))
            }
            "/display/set-default" => {
                let directory = need!(string(body, "path"));
                self.mutation(Self::with_op("set-directory-display", pick(body, &["path", "display"])))?;
                Ok(Some(json!({ "path": directory })))
            }
            "/fs/write" => {
                let file = need!(string(body, "path"));
                let content = need!(string(body, "content"));
                if !matches!(engine.get(&file).map(|item| item.entry_kind), Ok(data::EntryKind::File)) {
                    return Ok(None);
                }
                let mut input = pick(body, &["path", "expectedHash", "continues"]);
                input.insert("body".into(), json!(content));
                Ok(Some(self.mutation(Self::with_op("write-file", input))?["item"].clone()))
            }

            "/decision/create" => {
                need!(string(body, "title"));
                need!(body.get("questions"));
                let mut mutation = pick(body, &["parentPath", "author", "asOf"]);
                mutation.entry("parentPath").or_insert(json!(""));
                mutation.insert("decision".into(), Value::Object(pick(body, &["title", "context", "questions", "links", "about"])));
                self.place(body, &mut mutation)?;
                Ok(Some(self.mutation(Self::with_op("create-decision", mutation))?["item"].clone()))
            }
            "/decision/update" => {
                need!(string(body, "path"));
                need!(body.get("change"));
                Ok(Some(self.mutation(Self::with_op("decide", pick(body, &["path", "change"])))?["item"].clone()))
            }
            "/fs/read" => Ok(Some(engine.file_read(&need!(string(body, "path")))?)),
            "/todo/get" => {
                let todo = engine.todo_at(&need!(string(body, "path")));
                let item = serde_json::to_value(engine.get(&todo)?).map_err(|error| invalid(error.to_string()))?;
                if item["type"] != "todo" {
                    return Err(invalid(format!("Item is not a todo: {todo}")));
                }
                Ok(Some(todo_wire(&item)))
            }
            "/comments/list" => {
                let path = string(body, "path").unwrap_or_default();
                let positive = |key: &str| body.get(key).and_then(Value::as_u64).map(|value| value as usize);
                Ok(Some(engine.comments_list(&path, positive("offset").unwrap_or(0), positive("limit"))?))
            }
            "/comments/get" => Ok(Some(engine.comment(&need!(string(body, "path")))?)),
            "/settings/update" => {
                let patch = need!(body.get("patch").and_then(Value::as_object)).clone();
                let expected = body.get("expected").and_then(Value::as_object).cloned().unwrap_or_default();
                self.mutation(json!({ "op": "update-settings", "patch": patch, "expected": expected }))?;
                Ok(Some(config(host)))
            }
            "/view-state/update" => {
                let state = engine.update_view_state(body)?;
                self.changed.push(".ori/view-state.json".into());
                Ok(Some(state))
            }
            "/opened" => {
                let path = need!(string(body, "path"));
                engine.record_open(&path, &need!(string(body, "device")))?;
                Ok(Some(json!({ "path": path })))
            }
            "/listing/update" => {
                let field = need!(string(body, "field"));
                let value = need!(body.get("value"));
                let value = if value.is_null() { Value::Null } else { json!(need!(value.as_str())) };
                Ok(Some(self.mutation(json!({ "op": "update-listing-field", "path": need!(string(body, "path")), "field": field, "value": value }))?["item"].clone()))
            }
            "/field-order/set" => {
                let names = need!(strings(body, "names"));
                Ok(Some(self.mutation(json!({ "op": "set-field-order", "path": need!(string(body, "path")), "names": names }))?["item"].clone()))
            }
            "/query/remove" => Ok(Some(self.mutation(json!({ "op": "remove-query", "path": need!(string(body, "path")) }))?["item"].clone())),
            "/query/order/clear" => Ok(Some(self.mutation(json!({ "op": "clear-query-result-order", "path": need!(string(body, "path")) }))?["item"].clone())),

            "/move-and-leave-links" => {
                need!(strings(body, "paths"));
                need!(string(body, "parentPath"));
                let outcome = self.batch("move-and-leave-links", body, &["paths"])?;
                let moved = outcome["trash"].as_array().cloned().unwrap_or_default();
                Ok(Some(json!({ "results": moved.iter().map(|entry| json!({ "oldPath": entry["oldPath"], "item": entry["item"] })).collect::<Vec<_>>() })))
            }
            "/move-and-link" => {
                need!(body["items"].as_array());
                need!(string(body, "parentPath"));
                Ok(Some(self.batch("move-and-link", body, &["items"])?["trash"].clone()))
            }
            "/file/shift-many" => {
                need!(body["entries"].as_array());
                need!(string(body, "direction"));
                Ok(Some(self.mutation(Self::with_op("shift-many", pick(body, &["entries", "direction"])))?["trash"].clone()))
            }

            "/document/read" => Ok(Some(self.document(body)?)),
            "/document/write" => {
                need!(string(body, "content"));
                self.mutation(Self::with_op("document-write", self.document_input(body, &["content"])))?;
                Ok(Some(self.document(body)?))
            }
            "/document/patch" => {
                let changes = need!(body["changes"].as_array());
                if changes.is_empty() || changes.iter().any(|change| !change["oldText"].is_string() || !change["newText"].is_string()) {
                    return Ok(None);
                }
                self.mutation(Self::with_op("document-patch", self.document_input(body, &["changes"])))?;
                Ok(Some(self.document(body)?))
            }
            "/file/replace-blank" => {
                for key in ["path", "baseVersion", "directoryPath", "type"] {
                    need!(string(body, key));
                }
                let mut mutation = pick(body, &["path", "baseVersion", "directoryPath", "type", "title", "name", "targetPath", "uri", "asOf", "timeZone", "view"]);
                mutation.insert("todoParent".into(), config(host)["todoParent"].clone());
                Ok(Some(self.mutation(Self::with_op("replace-blank", mutation))?["item"].clone()))
            }
            "/view/drop" => {
                need!(strings(body, "paths").filter(|paths| !paths.is_empty()));
                need!(body["group"]["field"].as_str().filter(|field| !field.is_empty()));
                need!(body["group"]["key"].as_str());
                need!(string(body, "hostPath"));
                need!(string(body, "hostKind"));
                need!(string(body, "position"));
                let outcome = self.mutation(Self::with_op("view-drop", pick(body, &["paths", "group", "hostKind", "hostPath", "relativeTo", "position", "asOf", "timeZone"])))?;
                Ok(Some(outcome["trash"].clone()))
            }
            "/view/remove" => {
                need!(body["rows"].as_array().filter(|rows| !rows.is_empty()));
                Ok(Some(self.mutation(Self::with_op("view-remove", pick(body, &["rows", "command", "targets", "asOf", "timeZone"])))?["trash"].clone()))
            }
            "/view/move" => {
                need!(body["rows"].as_array().filter(|rows| !rows.is_empty()));
                need!(body["parentPath"].as_str());
                Ok(Some(self.mutation(Self::with_op("view-move", pick(body, &["rows", "parentPath", "relativeTo", "position", "asOf", "timeZone"])))?["trash"].clone()))
            }
            "/file/convert-to-todos" => {
                let entries = need!(body["entries"].as_array());
                if entries.is_empty() {
                    return Ok(None);
                }
                let mut mutation = pick(body, &["entries", "view", "asOf", "timeZone"]);
                mutation.insert("todoParent".into(), config(host)["todoParent"].clone());
                Ok(Some(self.mutation(Self::with_op("convert-to-todos", mutation))?["trash"].clone()))
            }

            "/facets" => {
                let dates = data::query::DateContext { as_of: string(body, "asOf"), time_zone: string(body, "timeZone") };
                Ok(Some(json!({ "fields": engine.facets(string(body, "queryPath").as_deref(), dates)? })))
            }
            "/trash/preview" => Ok(Some(engine.preview(&need!(string(body, "id")))?)),
            "/trash/list" => Ok(Some(json!({ "entries": host.call("trash-list", &json!({}))?, "unavailable": [] }))),
            "/trash/restore" => {
                let ids = unique(need!(strings(body, "ids")));
                Ok(Some(self.mutation(json!({ "op": "restore", "ids": ids }))?["trash"].clone()))
            }
            "/trash/delete-permanently" => {
                let ids = unique(need!(strings(body, "ids")));
                Ok(Some(self.mutation(json!({ "op": "delete-permanently", "ids": ids }))?["trash"].clone()))
            }
            "/trash/paste-cut" => {
                let id = need!(string(body, "id"));
                let entry = json!({ "id": id, "currentPath": body["currentPath"] });
                Ok(Some(self.paste_cut(&entry, need!(body.get("placement")))?))
            }
            "/trash/paste-cut-many" => {
                let entries = need!(body["entries"].as_array());
                let placement = need!(body.get("placement")).clone();
                let (mut results, mut failures) = (vec![], vec![]);
                let mut next = placement.clone();
                for entry in entries {
                    match self.paste_cut(entry, &next) {
                        Ok(result) => {
                            next = json!({ "parentPath": placement["parentPath"], "afterPath": result["path"], "positionAvailable": true });
                            results.push(result);
                        }
                        Err(failure) => failures.push(json!({ "id": entry["id"], "path": entry["id"], "error": failure.error.to_string() })),
                    }
                }
                Ok(Some(json!({ "results": results, "failures": failures })))
            }
            _ => Ok(None),
        }
    }
}

fn workspace_json(host: &Host, path: &str) -> Value {
    std::fs::read_to_string(host.engine().root().join(path)).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or(Value::Null)
}

/// `/config` (`baseConfig` in `src/server/routes.ts`): the settings with their defaults.
fn config(host: &Host) -> Value {
    let settings = workspace_json(host, ".ori/settings.json");
    let (hidden, filter) = host.engine().visibility_expressions();
    let text = |key: &str| settings.get(key).and_then(Value::as_str).map(str::to_string);
    let default_parent = text("defaultParent").unwrap_or_default();
    let favourites = unique(strings(&settings, "favourites").unwrap_or_default());
    json!({
        "workspaceRoot": host.engine().root().to_string_lossy(),
        "trashParent": ".ori/trash",
        "hidden": hidden,
        "filter": filter,
        "defaultParent": default_parent,
        "todoParent": text("todoParent").unwrap_or_else(|| default_parent.clone()),
        "viewParent": text("viewParent").unwrap_or_else(|| default_parent.clone()),
        "notesParent": text("notesParent").unwrap_or_else(|| default_parent.clone()),
        "favourites": favourites,
        "opencodeServers": strings(&settings["integrations"]["opencode"], "servers").unwrap_or_default(),
        "ignore": strings(&settings, "ignore").unwrap_or_default(),
        "gitignore": settings.get("gitignore").and_then(Value::as_bool).unwrap_or(true),
        "display": ori_view::DisplaySettings::read(&settings["display"]),
        "integrations": settings.get("integrations").filter(|integrations| integrations.is_object()).cloned().unwrap_or_else(|| json!({})),
    })
}

/// `/view-state`: the shared disclosure preferences (`src/server/view-state.ts`).
fn view_state(host: &Host) -> Value {
    host.engine().view_state()
}

const RECEIPT_PREFIX: &str = "00000000-0000-4000-8000-";

/// A step as a receipt id, shaped as the UUIDs the server's receipts are.
fn receipt_id(step: u64) -> String {
    format!("{RECEIPT_PREFIX}{step:012x}")
}

fn step_of(receipt: &str) -> Option<u64> {
    u64::from_str_radix(receipt.strip_prefix(RECEIPT_PREFIX)?, 16).ok()
}

fn receipt(step: &Value, direction: &str) -> Value {
    json!({ "id": receipt_id(step["id"].as_u64().unwrap_or_default()), "label": step["label"], "direction": direction })
}

const HYDRATED: &[&str] = &["/list", "/get", "/fs/read", "/search", "/query/evaluate", "/query/get"];
const NESTED: &[&str] = &["directory", "entries", "items", "children", "target", "item", "query"];

fn blocker_ids(value: &Value, ids: &mut std::collections::BTreeSet<String>) {
    match value {
        Value::Array(items) => items.iter().for_each(|item| blocker_ids(item, ids)),
        Value::Object(object) => {
            if object.get("type").is_some_and(|kind| kind == "todo") {
                if let Some(by) = object["frontmatter"]["blocked"]["by"].as_str() {
                    ids.insert(by.to_string());
                }
            }
            object.iter().filter(|(key, _)| NESTED.contains(&key.as_str())).for_each(|(_, child)| blocker_ids(child, ids));
        }
        _ => {}
    }
}

fn set_blockers(value: &mut Value, found: &std::collections::HashMap<String, Value>) {
    match value {
        Value::Array(items) => items.iter_mut().for_each(|item| set_blockers(item, found)),
        Value::Object(object) => {
            if object.get("type").is_some_and(|kind| kind == "todo") {
                if let Some(by) = object["frontmatter"]["blocked"]["by"].as_str().map(str::to_string) {
                    let blocker = found.get(&by).map_or(Value::Null, |blocker| {
                        let status = blocker["status"].as_str().unwrap_or_default().trim().to_lowercase();
                        let terminal = ["done", "closed", "completed", "cancelled", "canceled"].contains(&status.as_str());
                        json!({ "id": by, "path": blocker["path"], "title": blocker["title"], "terminal": terminal })
                    });
                    object.insert("blocker".into(), blocker);
                }
            }
            object.iter_mut().filter(|(key, _)| NESTED.contains(&key.as_str())).for_each(|(_, child)| set_blockers(child, found));
        }
        _ => {}
    }
}

impl Host {
    /// Lays the title and state of each todo's blocker over the items an answer holds, as the server's hydration does.
    fn hydrate(&self, body: &mut Value) -> Result<(), Failure> {
        let mut ids = std::collections::BTreeSet::new();
        blocker_ids(body, &mut ids);
        if ids.is_empty() {
            return Ok(());
        }
        let found = self.engine().todo_references(&ids.into_iter().collect::<Vec<_>>())?;
        let by_id = found.into_iter().filter_map(|blocker| Some((blocker["id"].as_str()?.to_string(), blocker))).collect();
        set_blockers(body, &by_id);
        Ok(())
    }

    /// Answers an HTTP route of the server, or `None` when this host does not serve it. `client` is the id the request's client sends (`x-ori-client`), which `/changes/poll` leaves out of what it reports.
    pub fn route(&self, path: &str, body: &Value, client: Option<&str>) -> Option<Result<Reply, Failure>> {
        if !ROUTES.contains(&path) {
            return None;
        }
        let mut request = Request { host: self, client, changed: vec![] };
        let served = request.serve(path, body);
        if !request.changed.is_empty() {
            self.publish_change(client);
        }
        match served {
            Ok(Some(mut body)) => {
                if HYDRATED.contains(&path) {
                    if let Err(failure) = self.hydrate(&mut body) {
                        return Some(Err(failure));
                    }
                }
                Some(Ok(Reply { body, changed_paths: request.changed }))
            }
            Ok(None) => None,
            Err(failure) => Some(Err(failure)),
        }
    }
}
