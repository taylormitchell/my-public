//! A workspace on this machine, served by the Rust engine in this process (`ori-host`, the same host the iOS app links).
//! Other writers (Tide, agents, the TUI) reach the index and `/changes/poll` through Tide's change feed, which a thread reads
//! every second when the workspace is the one Tide syncs, as the iOS app does.

use crate::client::{OriClient, Result, Served, client_id};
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

pub struct Local { host: Arc<Host>, client_id: String, feed: Option<Arc<Feed>> }

impl Local {
    pub fn open(root: &Path) -> Result<Local> {
        if !root.join(".ori").is_dir() { return Err(format!("{} is not an Ori workspace (it has no .ori folder)", root.display())); }
        let host = Arc::new(Host::open(root).map_err(|error| error.to_string())?);
        let feed = tide_for(root).map(|tide| {
            let (host, feed) = (host.clone(), Arc::new(Feed::default()));
            let followed = feed.clone();
            std::thread::spawn(move || follow_feed(&host, &tide, &followed));
            feed
        });
        Ok(Local { host, client_id: client_id(), feed })
    }
}

impl OriClient for Local {
    fn call(&self, route: &str, body: Value) -> Result<Value> {
        match self.host.route(route, &body, Some(&self.client_id)) {
            Some(Ok(reply)) => Ok(reply.body),
            Some(Err(failure)) => Err(format!("{route} {}: {}", failure.status(), failure.error)),
            None => Err(format!("{route} is not served by the local engine yet")),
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
        if !file.is_file() { return Err(format!("Not a file: {path}")); }
        let body = std::fs::read(&file).map_err(|error| error.to_string())?;
        Ok(Served { status: 200, media_type: raw_media_type(path).into(), body })
    }
}

/// The media type a file is served with, from its name: the server's table (`src/server/media-types.ts`, `rawMediaType`).
fn raw_media_type(name: &str) -> &'static str {
    let extension = name.rsplit_once('.').map_or(String::new(), |(_, extension)| extension.to_lowercase());
    match extension.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "txt" | "md" | "yaml" | "yml" => "text/plain; charset=utf-8",
        "csv" => "text/csv; charset=utf-8",
        "wasm" => "application/wasm",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "heic" => "image/heic",
        "heif" => "image/heif",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}

/// The `tide` binary, when `root` is the workspace Tide syncs on this machine (`~/my`, `~/.config/tide/my.json`).
fn tide_for(root: &Path) -> Option<PathBuf> {
    let home = PathBuf::from(std::env::var_os("HOME")?);
    let synced = home.join("my").canonicalize().ok()? == root.canonicalize().ok()?;
    let tide = home.join(".local/bin/tide");
    (synced && tide.exists() && home.join(".config/tide/my.json").exists()).then_some(tide)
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
