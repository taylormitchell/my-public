//! What the Node binding (the Bun server, CLI and TUI) and the UniFFI binding (the iOS app) both host: an `ori-data` engine with
//! its undo histories and change log, answering `call(method, json)` for the engine's own operations and `route(path, json)` for
//! the HTTP routes the Rust engine serves, so both hosts share one dispatch and one route table (`routes.rs`).

mod routes;

use ori_data as data;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;

pub use routes::{Reply, ROUTES};

/// The history session of a host with one client, such as the app.
pub const APP_SESSION: &str = "app";

const MAX_RETAINED_CHANGES: usize = 1_024;

/// A failed call. A mutation that failed part way may still have recorded an undo step (`step` is its id).
pub struct Failure {
    pub error: data::Error,
    pub step: Option<u64>,
}

impl From<data::Error> for Failure {
    fn from(error: data::Error) -> Self {
        Failure { error, step: None }
    }
}

impl Failure {
    /// The HTTP status the TypeScript server answers for the same failure.
    pub fn status(&self) -> u16 {
        match &self.error {
            data::Error::NotFound(_) => 404,
            data::Error::Invalid(_) => 400,
            data::Error::Io(message) if message == data::INDEX_BUILDING => 503,
            data::Error::Conflict(_) => 409,
            data::Error::Io(_) => 500,
        }
    }
}

pub fn error_value(error: &data::Error) -> Value {
    let kind = match error {
        data::Error::NotFound(_) => "not-found",
        data::Error::Invalid(_) => "invalid",
        data::Error::Conflict(_) => "conflict",
        data::Error::Io(_) => "io",
    };
    json!({ "error": error.to_string(), "kind": kind })
}

/// The workspace's invalidation cursor (`/changes/poll`): every change carries the client that made it, so a client is told only of other clients' changes.
#[derive(Default)]
struct Changes {
    revision: i64,
    log: Vec<(i64, Option<String>)>,
}

/// Where the index stands, for a client that shows it.
#[derive(Default, Clone)]
struct IndexState {
    building: bool,
    last_error: Option<String>,
}

pub struct Host {
    engine: data::Engine,
    histories: Mutex<HashMap<String, data::History>>,
    changes: Mutex<Changes>,
    index: Mutex<IndexState>,
}

fn text(input: &Value, key: &str) -> Option<String> {
    input.get(key).and_then(Value::as_str).map(str::to_string)
}

fn strings(input: &Value, key: &str) -> Vec<String> {
    input.get(key).and_then(Value::as_array).map(|values| values.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default()
}

fn to_value(value: impl serde::Serialize) -> data::Result<Value> {
    serde_json::to_value(value).map_err(|error| data::Error::Invalid(error.to_string()))
}

impl Host {
    pub fn open(root: impl AsRef<std::path::Path>) -> data::Result<Host> {
        let host = Host { engine: data::Engine::open(root)?, histories: Mutex::default(), changes: Mutex::default(), index: Mutex::default() };
        host.histories.lock().unwrap_or_else(|p| p.into_inner()).entry(APP_SESSION.to_string()).or_default();
        Ok(host)
    }

    pub fn engine(&self) -> &data::Engine {
        &self.engine
    }

    /// Records a change made by `client` (none for a change from outside, such as Tide's), for `changes_poll`.
    pub fn publish_change(&self, client: Option<&str>) {
        let mut changes = self.changes.lock().unwrap_or_else(|p| p.into_inner());
        changes.revision += 1;
        let revision = changes.revision;
        changes.log.push((revision, client.map(str::to_string)));
        if changes.log.len() > MAX_RETAINED_CHANGES {
            changes.log.remove(0);
        }
    }

    /// `{revision, changed}` as the server's `/changes/poll` answers it.
    pub fn changes_poll(&self, after: Option<i64>, client: Option<&str>) -> Value {
        let changes = self.changes.lock().unwrap_or_else(|p| p.into_inner());
        let revision = changes.revision;
        let Some(after) = after else { return json!({ "revision": revision, "changed": false }) };
        if after == revision {
            return json!({ "revision": revision, "changed": false });
        }
        let oldest = changes.log.first().map(|entry| entry.0);
        if after > revision || oldest.is_none_or(|oldest| after < oldest - 1) {
            return json!({ "revision": revision, "changed": true });
        }
        let other = changes.log.iter().any(|(at, by)| *at > after && (by.is_none() || by.as_deref() != client));
        json!({ "revision": revision, "changed": other })
    }

    /// Brings the index up to what Tide's change feed reports (`{deviceId, cursor, reset, paths}`), as the server's feed source does: a walk when there is no checkpoint or the feed cannot say what changed, else a refresh of the changed paths. The feed is read before the walk, so what changes during it is found next time. Tells `changes_poll` clients when it changed anything.
    pub fn catch_up(&self, feed: &Value) -> data::Result<Value> {
        self.index.lock().unwrap_or_else(|p| p.into_inner()).building = true;
        let outcome = self.catch_up_inner(feed);
        let mut state = self.index.lock().unwrap_or_else(|p| p.into_inner());
        state.building = false;
        state.last_error = outcome.as_ref().err().map(|error| error.to_string());
        drop(state);
        if matches!(outcome, Ok(true)) {
            self.publish_change(None);
        }
        outcome.map(|changed| json!({ "changed": changed }))
    }

    fn catch_up_inner(&self, feed: &Value) -> data::Result<bool> {
        let known = self.engine.index_checkpoint()?;
        let cursor = feed["cursor"].as_i64();
        let device = text(feed, "deviceId");
        let current = match (cursor, &device) {
            (Some(cursor), Some(device)) => Some(data::Checkpoint { feed_cursor: Some(cursor), feed_device_id: Some(device.clone()), ..Default::default() }),
            _ => None,
        };
        let recognized = known.feed_cursor.is_some() && known.feed_device_id.is_some();
        if recognized && (current.is_none() || (device == known.feed_device_id && cursor == known.feed_cursor)) {
            return Ok(false);
        }
        let walk = !recognized || feed["reset"] == true || device != known.feed_device_id || cursor < known.feed_cursor;
        if walk {
            if self.engine.index_building() {
                return Ok(false);
            }
            self.engine.index_rebuild()?;
            if let Some(current) = current {
                self.engine.set_index_checkpoint(&current)?;
            }
            return Ok(true);
        }
        let paths = strings(feed, "paths");
        let moved = cursor != known.feed_cursor;
        if !paths.is_empty() {
            self.engine.index_refresh(&paths)?;
        }
        if moved {
            self.engine.set_index_checkpoint(&current.unwrap())?;
        }
        Ok(!paths.is_empty())
    }

    pub fn index_building(&self) -> bool {
        self.index.lock().unwrap_or_else(|p| p.into_inner()).building || self.engine.index_building()
    }

    /// One engine operation by name, JSON in and out.
    pub fn call(&self, method: &str, input: &Value) -> Result<Value, Failure> {
        if method == "mutate" {
            return self.mutate(input);
        }
        self.call_plain(method, input).map_err(Failure::from)
    }

    fn call_plain(&self, method: &str, input: &Value) -> data::Result<Value> {
        let engine = &self.engine;
        let path = || text(input, "path").unwrap_or_default();
        match method {
            "get" => to_value(engine.get(&path())?),
            "list" => to_value(engine.list_with(
                &path(),
                &data::ListOptions {
                    include_hidden: input["includeHidden"] == true,
                    as_of: text(input, "asOf"),
                    time_zone: text(input, "timeZone"),
                    entry_paths: input.get("entryPaths").filter(|paths| paths.is_array()).map(|_| strings(input, "entryPaths")),
                    visibility: None,
                },
            )?),
            "content" => to_value(engine.content(&path())?),
            "document-read" => {
                let view: data::mutations::DocumentView = serde_json::from_value(input.clone()).map_err(|error| data::Error::Invalid(error.to_string()))?;
                to_value(engine.document_read(&path(), &view)?)
            }
            "evaluate" => to_value(json!({
                "items": engine.evaluate(
                    &text(input, "expression").unwrap_or_default(),
                    &data::QueryOptions { as_of: text(input, "asOf"), time_zone: text(input, "timeZone"), query_path: text(input, "queryPath") },
                )?
            })),
            "search" => to_value(json!({ "items": engine.search(&text(input, "text").unwrap_or_default(), input["limit"].as_u64().unwrap_or(50) as usize)? })),
            "todo-references" => Ok(Value::Array(engine.todo_references(&strings(input, "ids"))?)),
            "todo-statuses" => Ok(Value::Object(engine.todo_statuses()?)),
            "decision-prompt" => {
                let item = engine.get(&path())?;
                let decision = item.decision.as_ref().filter(|_| item.item_type == "decision").ok_or_else(|| data::Error::Invalid(format!("Item is not a readable decision: {}", item.path)))?;
                Ok(json!(ori_view::decision::prompt(item.title.as_deref().unwrap_or(&item.name), &item.path, decision)))
            }
            "index-status" => to_value(engine.index_status()?),
            "index-rebuild" => to_value(engine.index_rebuild()?),
            "index-refresh" => to_value(engine.index_refresh(&strings(input, "paths"))?),
            "index-catch-up" => self.catch_up(input),
            "checkpoint" => to_value(engine.index_checkpoint()?),
            "set-checkpoint" => {
                let checkpoint: data::Checkpoint = serde_json::from_value(input.clone()).map_err(|error| data::Error::Invalid(error.to_string()))?;
                engine.set_index_checkpoint(&checkpoint)?;
                Ok(Value::Null)
            }
            "view-state-update" => engine.update_view_state(input),
            "trash-list" => to_value(engine.trash_list()?),
            "trash-record" => to_value(engine.trash_record(&text(input, "id").unwrap_or_default())?),
            "history-open" => {
                self.histories.lock().unwrap_or_else(|p| p.into_inner()).entry(text(input, "session").unwrap_or_default()).or_default();
                Ok(Value::Null)
            }
            "history-close" => {
                self.histories.lock().unwrap_or_else(|p| p.into_inner()).remove(&text(input, "session").unwrap_or_default());
                Ok(Value::Null)
            }
            "history-list" => {
                let histories = self.histories.lock().unwrap_or_else(|p| p.into_inner());
                to_value(histories.get(&text(input, "session").unwrap_or_default()).map(|history| history.list()))
            }
            "undo" | "redo" => {
                let mut histories = self.histories.lock().unwrap_or_else(|p| p.into_inner());
                let history = histories.entry(text(input, "session").unwrap_or_default()).or_default();
                let step = input["step"].as_u64();
                to_value(match (method, step) {
                    ("undo", Some(step)) => Some(engine.undo_step(history, step)?),
                    ("undo", None) => engine.undo(history)?,
                    (_, Some(step)) => Some(engine.redo_step(history, step)?),
                    (_, None) => engine.redo(history)?,
                })
            }
            "history-release" => {
                let mut histories = self.histories.lock().unwrap_or_else(|p| p.into_inner());
                if let Some(history) = histories.get_mut(&text(input, "session").unwrap_or_default()) {
                    history.release(&input["steps"].as_array().map(|steps| steps.iter().filter_map(Value::as_u64).collect::<Vec<_>>()).unwrap_or_default());
                }
                Ok(Value::Null)
            }
            "changes-poll" => Ok(self.changes_poll(input["after"].as_i64(), text(input, "client").as_deref())),
            "routes" => Ok(json!(ROUTES)),
            // `{path, body, client}`: the route's answer, or null when the host does not serve it (for the host's checks of the route table).
            "route" => match self.route(&text(input, "path").unwrap_or_default(), &input["body"], text(input, "client").as_deref()) {
                Some(reply) => reply.map(|reply| reply.body).map_err(|failure| failure.error),
                None => Ok(Value::Null),
            },
            other => Err(data::Error::Invalid(format!("Unknown engine call: {other}"))),
        }
    }

    /// Applies one mutation. `step` is the id of the undo step it added to the session's history, if any, which a host keeps to undo an action made of several mutations.
    fn mutate(&self, input: &Value) -> Result<Value, Failure> {
        let mutation: data::mutations::Mutation = serde_json::from_value(input["mutation"].clone()).map_err(|error| data::Error::Invalid(error.to_string()))?;
        let lookup = data::IndexReferences(&self.engine);
        let session = text(input, "session");
        let mut histories = self.histories.lock().unwrap_or_else(|p| p.into_inner());
        let history = session.as_ref().and_then(|session| histories.get_mut(session));
        let (outcome, step) = match history {
            Some(history) => {
                let version = history.version();
                let outcome = self.engine.apply_in(history, mutation, &lookup);
                (outcome, Some(history.version()).filter(|now| *now != version))
            }
            None => (self.engine.apply(mutation, &lookup), None),
        };
        drop(histories);
        match outcome {
            Ok(outcome) => {
                let mut value = to_value(outcome)?;
                value["step"] = json!(step);
                Ok(value)
            }
            Err(error) => Err(Failure { error, step }),
        }
    }

    /// A host with one stack of steps (the app, UND-05) drops the redo steps after each new change.
    pub fn history_discard_redo(&self, session: &str) {
        if let Some(history) = self.histories.lock().unwrap_or_else(|p| p.into_inner()).get_mut(session) {
            history.discard_redo();
        }
    }
}
