//! A workspace on this machine, served by the Rust engine in this process (`ori-host`, the same host the iOS app links).
//! Other writers (Tide, agents, the TUI) reach the index and `/changes/poll` through Tide's change feed, which a thread reads
//! every second when the workspace is the one Tide syncs, as the iOS app does.

use crate::client::{OriClient, Result, Served, client_id};
use crate::telemetry::Outcome;
use ori_host::Host;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// What the thread that reads Tide's change feed tells the window: when its last successful round began, and whether the
/// window wants a round now.
#[derive(Default)]
struct Feed { caught_up: Mutex<Option<Instant>>, nudged: AtomicBool }

pub struct Local { host: Arc<Host>, client_id: String, feed: Option<Arc<Feed>>, tide: Option<PathBuf> }

impl Local {
    pub fn open(root: &Path) -> Result<Local> {
        if !root.join(".ori").is_dir() { return Err(format!("{} is not an Ori workspace (it has no .ori folder)", root.display())); }
        let host = Arc::new(Host::open(root).map_err(|error| error.to_string())?);
        let tide = tide_for(root);
        let feed = tide.clone().map(|tide| {
            let (host, feed) = (host.clone(), Arc::new(Feed::default()));
            let followed = feed.clone();
            std::thread::spawn(move || follow_feed(&host, &tide, &followed));
            feed
        });
        Ok(Local { host, client_id: client_id(), feed, tide })
    }
}

impl OriClient for Local {
    fn call(&self, route: &str, body: Value) -> Result<Value> {
        let flight = crate::telemetry::begin(crate::telemetry::LOCAL_HOST, route);
        match self.host.route(route, &body, Some(&self.client_id)) {
            Some(Ok(reply)) => { flight.finish(0, 0, Outcome::Status(200)); Ok(reply.body) }
            Some(Err(failure)) => { flight.finish(0, 0, Outcome::Status(failure.status())); Err(format!("{route} {}: {}", failure.status(), failure.error)) }
            None => { flight.finish(0, 0, Outcome::Status(501)); Err(format!("{route} is not served by the local engine yet")) }
        }
    }

    /// The index is current as of the last feed round that began after the poll's own moment, if the workspace follows Tide's feed.
    fn current_as_of(&self, polled: Instant) -> Option<Instant> {
        match &self.feed { Some(feed) => *feed.caught_up.lock().unwrap(), None => Some(polled) }
    }

    fn nudge(&self) { if let Some(feed) = &self.feed { feed.nudged.store(true, Ordering::Relaxed); } }

    /// The engine has no `/fs/add` (it is the Bun server's, which also places databases and writes binary files), so this
    /// adds text files only, as `/file/create` makes them.
    fn add_file(&self, parent: &str, name: &str, bytes: &[u8]) -> Result<Value> {
        let text = std::str::from_utf8(bytes).map_err(|_| format!("{name}: only text files can be added on This Mac; open the workspace through its server to add other files"))?;
        self.call("/file/create", serde_json::json!({ "parentPath": parent, "name": name, "body": text, "position": "end" }))
    }

    /// Reads the file under the workspace root, as the server's `/fs/raw/<path>` does.
    fn raw(&self, path: &str) -> Result<Served> {
        if path.is_empty() || path.starts_with('/') || path.split('/').any(|part| part.is_empty() || part == "." || part == "..") { return Err(format!("Invalid item path: {path}")); }
        let file = self.host.engine().root().join(path);
        if !file.is_file() {
            if let Some(tide) = &self.tide { fetch_held_back(tide, path)?; }
            if !file.is_file() { return Err(format!("Not a file: {path}")); }
        }
        let body = std::fs::read(&file).map_err(|error| error.to_string())?;
        Ok(Served { status: 200, media_type: ori_view::file_kind(path).served_type.into(), body })
    }
}

/// The `tide` binary, when `root` is the workspace Tide syncs on this machine (`~/my`, `~/.config/tide/my.json`).
fn tide_for(root: &Path) -> Option<PathBuf> {
    let home = PathBuf::from(std::env::var_os("HOME")?);
    let synced = home.join("my").canonicalize().ok()? == root.canonicalize().ok()?;
    let tide = home.join(".local/bin/tide");
    (synced && tide.exists() && home.join(".config/tide/my.json").exists()).then_some(tide)
}

/// Downloads `path` through Tide when Tide holds it back on this machine (`tide ls` calls it `deferred`: a new file over the
/// device's size limit), so a read finds it. Any other path is left alone.
fn fetch_held_back(tide: &Path, path: &str) -> Result<()> {
    let listed = std::process::Command::new(tide).args(["ls", path, "--json"]).output().map_err(|error| format!("tide ls: {error}"))?;
    if !listed.status.success() { return Ok(()); }
    let entries: Value = serde_json::from_slice(&listed.stdout).unwrap_or(Value::Null);
    let deferred = entries.as_array().is_some_and(|entries| entries.iter().any(|entry| entry["path"] == path && entry["kind"] == "file" && entry["status"] == "deferred"));
    if !deferred { return Ok(()); }
    let fetched = std::process::Command::new(tide).args(["fetch", path]).output().map_err(|error| format!("tide fetch: {error}"))?;
    if fetched.status.success() { Ok(()) } else { Err(format!("Could not fetch {path} from Tide: {}", String::from_utf8_lossy(&fetched.stderr).trim())) }
}

/// Brings the index up to Tide's change feed once a second; the host tells `/changes/poll` clients when anything changed.
/// The first round with no index checkpoint walks the workspace and builds the index.
fn follow_feed(host: &Host, tide: &Path, feed: &Feed) {
    loop {
        let began = Instant::now();
        let cursor = host.engine().index_checkpoint().ok().and_then(|checkpoint| checkpoint.feed_cursor).unwrap_or(0);
        let output = std::process::Command::new(tide).args(["changes", "--since", &cursor.to_string(), "--json"]).output();
        match output {
            Ok(output) if output.status.success() => match serde_json::from_slice::<Value>(&output.stdout) {
                Ok(changes) => match host.catch_up(&changes) {
                    Ok(_) => *feed.caught_up.lock().unwrap() = Some(began),
                    Err(error) => eprintln!("ori-desktop: index catch-up failed: {error}"),
                },
                Err(error) => eprintln!("ori-desktop: tide changes: {error}"),
            },
            Ok(output) => eprintln!("ori-desktop: tide changes: {}", String::from_utf8_lossy(&output.stderr).trim()),
            Err(error) => eprintln!("ori-desktop: tide changes: {error}"),
        }
        let until = Instant::now() + Duration::from_secs(1);
        while Instant::now() < until && !feed.nudged.swap(false, Ordering::Relaxed) { std::thread::sleep(Duration::from_millis(20)); }
    }
}
