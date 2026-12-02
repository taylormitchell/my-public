//! The web's store, through the same WebAssembly module as `ori-view`'s bindings: a detached `Store` whose reads the web
//! fetches and whose answers it draws from its own copy. Reads are handed out by id, since the web answers them out of order.

use crate::{Page, Read, Resource, WriteId, Written};
use serde_json::{json, Value};
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Store {
    inner: crate::Store,
    reads: HashMap<u32, Read>,
    next: u32,
}

fn error(message: impl ToString) -> JsError {
    JsError::new(&message.to_string())
}

fn resource(kind: &str, path: &str) -> Result<Resource, JsError> {
    let path = path.to_owned();
    Ok(match kind {
        "item" => Resource::Item(path),
        "listing" => Resource::Listing(path),
        "query" => Resource::Query(path),
        "content" => Resource::Content(path),
        "comments" => Resource::Comments(path),
        "viewState" => Resource::ViewState,
        _ => return Err(error(format!("not a store resource: {kind}"))),
    })
}

fn describe(resource: &Resource) -> Value {
    let kind = match resource {
        Resource::Item(_) => "item",
        Resource::Listing(_) => "listing",
        Resource::Query(_) => "query",
        Resource::Content(_) => "content",
        Resource::Comments(_) => "comments",
        Resource::ViewState => "viewState",
    };
    json!({ "kind": kind, "path": resource.path() })
}

/// `{path, expanded: {rowKey: path}, comments: limit | null}`.
fn page(json: &str) -> Result<Page, JsError> {
    let value: Value = serde_json::from_str(json).map_err(error)?;
    Ok(Page {
        path: value["path"].as_str().unwrap_or_default().to_owned(),
        expanded: value["expanded"].as_object().into_iter().flatten().filter_map(|(key, path)| Some((key.clone(), path.as_str()?.to_owned()))).collect(),
        comments: value["comments"].as_u64().map(|limit| limit as usize),
    })
}

fn written(json: Option<String>) -> Result<Option<Written>, JsError> {
    json.map(|json| serde_json::from_str::<Value>(&json).map(|value| Written::from_json(&value)).map_err(error)).transpose()
}

#[wasm_bindgen]
impl Store {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Store {
        Store { inner: crate::Store::detached(), reads: HashMap::new(), next: 0 }
    }

    /// The reads the page waits on, as `[{id, kind, path, route, body}]`; answer each with `receive`.
    pub fn reads(&mut self, page_json: &str) -> Result<String, JsError> {
        let page = page(page_json)?;
        let mut out = Vec::new();
        for read in self.inner.reads(&page) {
            self.next += 1;
            let mut described = describe(&read.resource);
            described["id"] = json!(self.next);
            described["route"] = json!(read.route);
            described["body"] = read.body.clone();
            out.push(described);
            self.reads.insert(self.next, read);
        }
        Ok(Value::Array(out).to_string())
    }

    /// A read's answer (its JSON) or its error; answers what the store took as `[{kind, path, merged}]`. A merged one's
    /// answer is `held`'s, the others' the one the client sent.
    pub fn receive(&mut self, id: u32, answer: Option<String>, failure: Option<String>) -> Result<String, JsError> {
        let Some(read) = self.reads.remove(&id) else { return Ok("[]".into()) };
        let answer = match (answer, failure) {
            (_, Some(failure)) => Err(failure),
            (Some(answer), None) => serde_json::from_str(&answer).map_err(|error| error.to_string()),
            (None, None) => Err("no answer".into()),
        };
        let taken = self.inner.receive(read, answer);
        Ok(Value::Array(taken.iter().map(|taken| {
            let mut described = describe(&taken.resource);
            described["merged"] = json!(taken.merged);
            described
        }).collect()).to_string())
    }

    pub fn held(&self, kind: &str, path: &str) -> Result<Option<String>, JsError> {
        Ok(self.inner.held(&resource(kind, path)?).map(Value::to_string))
    }

    pub fn ready(&self, page_json: &str) -> Result<bool, JsError> {
        Ok(self.inner.ready(&page(page_json)?))
    }

    pub fn hint(&mut self, path: &str, kind: &str) {
        self.inner.hint(path, kind);
    }

    pub fn changed(&mut self) {
        self.inner.changed();
    }

    pub fn forget(&mut self, kind: &str, path: &str) -> Result<(), JsError> {
        self.inner.forget(&resource(kind, path)?);
        Ok(())
    }

    #[wasm_bindgen(js_name = beginWrite)]
    pub fn begin_write(&mut self) -> u32 {
        self.inner.begin_write().0 as u32
    }

    pub fn predicted(&mut self, write: u32, prediction: &str) -> Result<(), JsError> {
        let prediction: Value = serde_json::from_str(prediction).map_err(error)?;
        self.inner.predicted(WriteId(write as u64), &prediction).map_err(error)
    }

    pub fn guard(&mut self, write: u32, kind: &str, path: &str) -> Result<(), JsError> {
        self.inner.guard(WriteId(write as u64), resource(kind, path)?);
        Ok(())
    }

    /// Ends a write; `written` is `{paths, replaces?, placement?}` (`Written`) when the client knows what it wrote.
    pub fn finish(&mut self, write: u32, ok: bool, written_json: Option<String>) -> Result<(), JsError> {
        self.inner.finish_written(WriteId(write as u64), ok, written(written_json)?);
        Ok(())
    }

    pub fn wrote(&mut self, written_json: Option<String>) -> Result<(), JsError> {
        self.inner.wrote(written(written_json)?);
        Ok(())
    }

    #[wasm_bindgen(js_name = settleFresh)]
    pub fn settle_fresh(&mut self, page_json: &str) -> Result<(), JsError> {
        self.inner.settle_fresh(&page(page_json)?);
        Ok(())
    }
}
