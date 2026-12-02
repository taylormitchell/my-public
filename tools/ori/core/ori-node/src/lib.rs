//! Node-API binding (Bun and Node) over `ori-host`: an `Engine` per workspace that answers JSON requests on the libuv thread
//! pool, so a rebuild or a large write never blocks the event loop. Every call is `call(method, inputJson)` and resolves to
//! `{"ok": value}` or `{"error": message, "kind": "not-found" | "invalid" | "io"}`. Undo history lives in the host, one `History`
//! per host session id (the Bun server's client id).

use napi::bindgen_prelude::*;
use napi_derive::napi;
use ori_host::{error_value, Host};
use serde_json::{json, Value};
use std::sync::Arc;

#[napi]
pub struct Engine {
    host: Arc<Host>,
}

#[napi]
impl Engine {
    #[napi(constructor)]
    pub fn new(root: String) -> Result<Self> {
        let host = Host::open(root).map_err(|error| Error::from_reason(error.to_string()))?;
        Ok(Engine { host: Arc::new(host) })
    }

    #[napi]
    pub fn call(&self, method: String, input: String) -> AsyncTask<Call> {
        AsyncTask::new(Call { host: self.host.clone(), method, input })
    }
}

pub struct Call {
    host: Arc<Host>,
    method: String,
    input: String,
}

impl Task for Call {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> Result<String> {
        let answer = match serde_json::from_str::<Value>(&self.input) {
            Ok(input) => match self.host.call(&self.method, &input) {
                Ok(value) => json!({ "ok": value }),
                Err(failure) => {
                    let mut value = error_value(&failure.error);
                    if let Some(step) = failure.step {
                        value["step"] = json!(step);
                    }
                    value
                }
            },
            Err(error) => error_value(&ori_data::Error::Invalid(error.to_string())),
        };
        Ok(answer.to_string())
    }

    fn resolve(&mut self, _env: Env, output: String) -> Result<String> {
        Ok(output)
    }
}
