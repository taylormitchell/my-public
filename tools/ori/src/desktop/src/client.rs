//! The service seam: what the desktop client asks of a workspace. A workspace is reached through a service, either `Http`
//! (an Ori server, on this machine or over the tailnet) or `Local` (the Rust engine in this process, `local.rs`). Both answer
//! Ori's API routes with the same JSON, so everything above `call` is shared.

use crate::telemetry::Outcome;
use serde_json::{Value, json};

pub type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Position { Top, Above, Below, End }

impl Position {
    pub fn name(self) -> &'static str {
        match self { Position::Top => "top", Position::Above => "above", Position::Below => "below", Position::End => "end" }
    }
}

/// Where an entry goes: a directory and a slot in its order.
#[derive(Clone, Debug)]
pub struct Placement { pub parent: String, pub relative_to: Option<String>, pub position: Position }

fn placement_body(at: &Placement) -> Value {
    let mut body = json!({ "parentPath": at.parent, "position": at.position.name() });
    if let Some(relative_to) = &at.relative_to { body["relativeTo"] = json!(relative_to); }
    body
}

pub(crate) fn path_of(value: &Value) -> Result<String> {
    value["item"]["path"].as_str().or(value["path"].as_str()).map(str::to_owned).ok_or_else(|| format!("no path in {value}"))
}

pub trait OriClient: Send + Sync {
    /// Answers one of Ori's API routes (`/list`, `/move`, ...), JSON in and out.
    fn call(&self, route: &str, body: Value) -> Result<Value>;

    /// A directory's `/list` answer with hidden entries included and query results left out, as the web store keeps it.
    fn list(&self, path: &str) -> Result<Value> {
        let mut listing = self.call("/list", json!({ "path": path, "includeHidden": true }))?;
        if let Some(entries) = listing["entries"].as_array_mut() { entries.retain(|entry| entry["isResult"] != true); }
        Ok(listing)
    }

    /// Replaces a text item's text (its one line).
    fn write_text(&self, path: &str, text: &str) -> Result<()> {
        self.call("/fs/write", json!({ "path": path, "content": format!("{}\n", text.trim_end_matches('\n')) })).map(drop)
    }

    /// Sets a todo's title; returns the item's new path.
    fn rename_title(&self, path: &str, title: &str) -> Result<String> {
        path_of(&self.call("/rename", json!({ "path": path, "title": title }))?)
    }

    /// Creates text items at a placement; returns their paths.
    fn create_texts(&self, texts: &[String], at: &Placement) -> Result<Vec<String>> {
        let mut body = placement_body(at);
        body["texts"] = json!(texts);
        let answer = self.call("/file/create-many", body)?;
        answer["items"].as_array().into_iter().flatten().map(path_of).collect()
    }

    /// Creates a todo, folder, file, Markdown note or query named `title` at `at`; a todo with the `view` it is made in.
    fn create_item(&self, kind: &str, title: &str, at: &Placement, view: Value) -> Result<String> {
        let mut body = placement_body(at);
        let route = match kind {
            "todo" => { body["title"] = json!(title); if !view.is_null() { body["view"] = view; } "/todo/create" }
            "folder" => { body["title"] = json!(title); "/directory/create" }
            "query" => { body["title"] = json!(title); "/query/create" }
            "md" => { body["name"] = json!(if title.to_lowercase().ends_with(".md") { title.to_owned() } else { format!("{title}.md") }); body["body"] = json!(""); "/file/create" }
            _ => { body["name"] = json!(title); body["body"] = json!(""); "/file/create" }
        };
        path_of(&self.call(route, body)?)
    }

    fn complete(&self, path: &str, completed: bool) -> Result<()> {
        self.call("/todo/complete", json!({ "path": path, "completed": completed })).map(drop)
    }

    fn remove(&self, paths: &[String]) -> Result<()> {
        self.call("/remove", json!({ "paths": paths })).map(drop)
    }

    /// Moves an entry to a placement, in its directory or another; returns its new path.
    fn move_to(&self, path: &str, at: &Placement) -> Result<String> {
        let mut body = placement_body(at);
        body["path"] = json!(path);
        path_of(&self.call("/move", body)?)
    }

    /// Drops what a network that went away left behind (connections that look open but never answer), so the next call starts
    /// afresh. The laptop waking from sleep is when this matters.
    fn reconnect(&self) {}

    /// When an answer to a `/changes/poll` that began at `polled` was current: that moment, unless the workspace only learns of
    /// other writers through a feed of its own that has not caught up since.
    fn current_as_of(&self, polled: std::time::Instant) -> Option<std::time::Instant> { Some(polled) }

    /// Asks the workspace to look for other writers' changes now rather than at its usual pace.
    fn nudge(&self) {}

    /// The workspace's change revision after `after`, and whether another client changed anything since.
    fn changes(&self, after: Option<i64>) -> Result<(i64, bool)> {
        let answer = self.call("/changes/poll", after.map_or(json!({}), |after| json!({ "after": after })))?;
        Ok((answer["revision"].as_i64().unwrap_or(0), answer["changed"].as_bool().unwrap_or(false)))
    }

    /// Adds a file from its bytes to the folder at `parent`, as the server's `/fs/add` does (editable text becomes a workspace
    /// file, a SQLite database goes to Ori's database home, anything else a plain file); returns the item.
    fn add_file(&self, parent: &str, name: &str, bytes: &[u8]) -> Result<Value> {
        let served = self.serve("POST", &format!("/fs/add?parentPath={}&name={}", percent_encode(parent), percent_encode(name)), "application/octet-stream", bytes);
        let answer: Value = serde_json::from_slice(&served.body).unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&served.body).into_owned()));
        if served.status == 200 { return Ok(answer); }
        Err(format!("/fs/add {}: {}", served.status, answer["error"].as_str().or(answer.as_str()).unwrap_or_default()))
    }

    /// A workspace file's bytes as they are, and the media type it is served with (the server's `/fs/raw/<path>`).
    fn raw(&self, path: &str) -> Result<Served> {
        Err(format!("/fs/raw is not served here: {path}"))
    }

    /// Answers a request that an HTML page running in the app makes of `/api<path>` (with its query), as the server answers
    /// a page on the web (FIL-05): `/fs/raw/...` with the file, any other route as that route.
    fn serve(&self, method: &str, path: &str, _content_type: &str, body: &[u8]) -> Served {
        let route = path.split_once('?').map_or(path, |(route, _)| route);
        if let Some(file) = route.strip_prefix("/fs/raw/") {
            return self.raw(&percent_decode(file)).unwrap_or_else(|error| Served::text(404, error));
        }
        if method != "POST" && !GET_ROUTES.contains(&route) { return Served::text(405, format!("{method} {route} is not served here")); }
        let body = if body.is_empty() { Ok(json!({})) } else { serde_json::from_slice(body) };
        match body.map_err(|error| error.to_string()).and_then(|body| self.call(route, body)) {
            Ok(answer) => Served { status: 200, media_type: "application/json".into(), body: answer.to_string().into_bytes() },
            Err(error) => Served { status: 400, media_type: "application/json".into(), body: json!({ "error": error }).to_string().into_bytes() },
        }
    }
}

/// An answer to a page's request.
pub struct Served { pub status: u16, pub media_type: String, pub body: Vec<u8> }

impl Served {
    pub fn text(status: u16, text: String) -> Served { Served { status, media_type: "text/plain; charset=utf-8".into(), body: text.into_bytes() } }
}

pub fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = |at: usize| bytes.get(at).and_then(|byte| (*byte as char).to_digit(16));
        if bytes[i] == b'%' && let (Some(high), Some(low)) = (hex(i + 1), hex(i + 2)) {
            out.push((high * 16 + low) as u8);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn percent_encode(text: &str) -> String {
    text.bytes().map(|byte| if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) { (byte as char).to_string() } else { format!("%{byte:02X}") }).collect()
}

/// The routes that only read, which `Elsewhere` lets through without counting a change.
fn reads(route: &str) -> bool {
    const READS: &[&str] = &["/get", "/list", "/search", "/config", "/query/get", "/query/evaluate", "/fs/read", "/comments/list", "/comments/get", "/view-state", "/opened", "/live", "/changes/poll", "/health", "/history/latest", "/todo/get"];
    READS.contains(&route) || route.starts_with("/link/") || route == "/plugins/commands" || route == "/plugins/command/options" || route.starts_with("/fs/raw/")
}

/// The workspace's client as the window uses it outside its worker (an HTML page's requests, searches, tests): a write made
/// through it counts as a change the worker's store did not make, as another client's does, so the next build reads afresh.
pub struct Elsewhere { pub client: std::sync::Arc<dyn OriClient>, pub outside: std::sync::Arc<std::sync::atomic::AtomicUsize> }

impl Elsewhere {
    fn wrote(&self) { self.outside.fetch_add(1, std::sync::atomic::Ordering::Relaxed); }
}

impl OriClient for Elsewhere {
    fn call(&self, route: &str, body: Value) -> Result<Value> {
        let answer = self.client.call(route, body);
        if !reads(route) { self.wrote(); }
        answer
    }

    fn raw(&self, path: &str) -> Result<Served> { self.client.raw(path) }

    fn reconnect(&self) { self.client.reconnect() }

    fn current_as_of(&self, polled: std::time::Instant) -> Option<std::time::Instant> { self.client.current_as_of(polled) }

    fn nudge(&self) { self.client.nudge() }

    fn serve(&self, method: &str, path: &str, content_type: &str, body: &[u8]) -> Served {
        let served = self.client.serve(method, path, content_type, body);
        if method != "GET" && !reads(path.split_once('?').map_or(path, |(route, _)| route)) { self.wrote(); }
        served
    }
}

/// An Ori server's API at `base` (ending in `/api`).
pub struct Http { base: String, host: String, agent: std::sync::Mutex<ureq::Agent>, client_id: String }

/// How long `/changes/poll` waits for an answer: it is a short read, so a slower one means the connection died (a laptop that
/// slept leaves pooled connections that never answer), and the next ask opens a new one.
const POLL_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(2);

/// The routes the server serves as GET; every other route is a POST with a JSON body.
const GET_ROUTES: &[&str] = &["/config", "/view-state", "/health"];

impl Http {
    pub fn new(base: impl Into<String>) -> Self {
        let base = base.into().trim_end_matches('/').to_owned();
        crate::telemetry::watch_host(&base);
        Http { host: crate::telemetry::host_name(&base), base, agent: std::sync::Mutex::new(Self::agent()), client_id: client_id() }
    }

    fn agent() -> ureq::Agent {
        ureq::AgentBuilder::new().timeout_connect(std::time::Duration::from_secs(5)).timeout(std::time::Duration::from_secs(30)).build()
    }

    fn agent_now(&self) -> ureq::Agent { self.agent.lock().unwrap().clone() }
}

/// The id this window sends with every call, so `/changes/poll` leaves its own changes out.
pub fn client_id() -> String {
    static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("ori-desktop-{}-{n}", std::process::id())
}

impl OriClient for Http {
    fn call(&self, route: &str, body: Value) -> Result<Value> {
        let url = format!("{}{route}", self.base);
        let agent = self.agent_now();
        let flight = crate::telemetry::begin(&self.host, route);
        let mut sent = 0;
        let response = if GET_ROUTES.contains(&route) {
            agent.get(&url).set("x-ori-client", &self.client_id).call()
        } else {
            let request = agent.post(&url).set("x-ori-client", &self.client_id).set("content-type", "application/json");
            let request = if route == "/changes/poll" { request.timeout(POLL_TIMEOUT) } else { request };
            let payload = body.to_string();
            sent = payload.len();
            request.send_string(&payload)
        };
        if matches!(response, Err(ureq::Error::Transport(_))) { self.reconnect(); }
        match response {
            Ok(response) => {
                let status = response.status();
                let mut bytes = Vec::new();
                let read = std::io::Read::read_to_end(&mut response.into_reader(), &mut bytes);
                flight.finish(sent, bytes.len(), match &read { Ok(_) => Outcome::Status(status), Err(_) => Outcome::Failed("transport:Io".into()) });
                read.map_err(|error| error.to_string())?;
                serde_json::from_slice::<Value>(&bytes).map_err(|error| error.to_string())
            }
            Err(ureq::Error::Status(code, response)) => {
                let text = response.into_string().unwrap_or_default();
                flight.finish(sent, text.len(), Outcome::Status(code));
                let message = serde_json::from_str::<Value>(&text).ok().and_then(|body| body["error"].as_str().or(body["message"].as_str()).map(str::to_owned)).unwrap_or(text);
                Err(format!("{route} {code}: {message}"))
            }
            Err(ureq::Error::Transport(error)) => {
                flight.finish(sent, 0, Outcome::Failed(format!("transport:{:?}", error.kind())));
                Err(format!("{route}: {}", ureq::Error::Transport(error)))
            }
        }
    }

    fn reconnect(&self) { *self.agent.lock().unwrap() = Self::agent(); }

    /// Passes the page's request on to the server as it is, so every route, `/fs/raw` and its `?link` behave as on the web.
    fn serve(&self, method: &str, path: &str, content_type: &str, body: &[u8]) -> Served {
        let flight = crate::telemetry::begin(&self.host, path);
        let mut response = self.agent_now().request(method, &format!("{}{path}", self.base)).set("x-ori-client", &self.client_id);
        if !content_type.is_empty() { response = response.set("content-type", content_type); }
        let response = if body.is_empty() && method == "GET" { response.call() } else { response.send_bytes(body) };
        let response = match response {
            Ok(response) | Err(ureq::Error::Status(_, response)) => response,
            Err(ureq::Error::Transport(error)) => {
                self.reconnect();
                flight.finish(body.len(), 0, Outcome::Failed(format!("transport:{:?}", error.kind())));
                return Served::text(502, ureq::Error::Transport(error).to_string());
            }
        };
        let (status, media_type) = (response.status(), response.header("content-type").unwrap_or("application/octet-stream").to_owned());
        let mut body_in = Vec::new();
        match std::io::Read::read_to_end(&mut response.into_reader(), &mut body_in) {
            Ok(_) => { flight.finish(body.len(), body_in.len(), Outcome::Status(status)); Served { status, media_type, body: body_in } }
            Err(error) => { flight.finish(body.len(), body_in.len(), Outcome::Failed("transport:Io".into())); Served::text(502, error.to_string()) }
        }
    }
}
