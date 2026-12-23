// The C interface the app calls: one sync of a device, as `tide sync` does, initialising the state on first use, and Tide's change feed for Ori's index.
// It also links Ori's Rust engine (`ori-ffi`, whose UniFFI functions Swift calls) into this one static library, so the app holds one copy of Rust's standard library.
pub use ori_ffi;
#[cfg(target_os = "ios")]
mod rune_page;
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::ffi::{c_char, CStr, CString};
use std::time::Instant;
use tide::commands::result_json;
use tide::config::*;
use tide::daemonfiles::acquire_lock;
use tide::device::*;
use tide::fmt::{file_info, Changeset};
use tide::state::State;

// Takes {"config": <tide config>, "env": {"TIDE_R2_...": "..."}, "scan": <bool>, "paths": [...]} and returns the sync summary or {"error": "..."}. Free the result with ori_free.
#[no_mangle]
pub extern "C" fn ori_sync(request: *const c_char) -> *mut c_char {
    let request = unsafe { CStr::from_ptr(request) }.to_string_lossy().into_owned();
    let reply = match std::panic::catch_unwind(|| sync(&request)) {
        Ok(Ok(value)) => value,
        Ok(Err(e)) => json!({"error": format!("{e:#}")}),
        Err(_) => json!({"error": "tide panicked"}),
    };
    CString::new(reply.to_string()).unwrap_or_default().into_raw()
}

// Takes {"config": <tide config>, "cursor": <number>} and returns what `tide changes --since <cursor> --json` prints, {"deviceId", "cursor", "reset", "paths"}, or {"error": "..."}. Reads the state without writing, so it answers while a sync runs.
#[no_mangle]
pub extern "C" fn ori_changes(request: *const c_char) -> *mut c_char {
    let request = unsafe { CStr::from_ptr(request) }.to_string_lossy().into_owned();
    let reply = match std::panic::catch_unwind(|| changes(&request)) {
        Ok(Ok(value)) => value,
        Ok(Err(e)) => json!({"error": format!("{e:#}")}),
        Err(_) => json!({"error": "tide panicked"}),
    };
    CString::new(reply.to_string()).unwrap_or_default().into_raw()
}

// Takes {"config": <tide config>, "env": {...}, "paths": ["relative/path", ...]} and records those paths in the change journal as a scan would, without syncing, so the feed tells Ori's index about writes made outside Ori's server. Returns {"scanned": <count>} or {"error": "..."}.
#[no_mangle]
pub extern "C" fn ori_scan(request: *const c_char) -> *mut c_char {
    let request = unsafe { CStr::from_ptr(request) }.to_string_lossy().into_owned();
    let reply = match std::panic::catch_unwind(|| scan(&request)) {
        Ok(Ok(value)) => value,
        Ok(Err(e)) => json!({"error": format!("{e:#}")}),
        Err(_) => json!({"error": "tide panicked"}),
    };
    CString::new(reply.to_string()).unwrap_or_default().into_raw()
}

// Cancels the sync running now (`tide::store::cancel_requests`): it returns an error once its request in flight times out. A sync started afterwards is not affected.
#[no_mangle]
pub extern "C" fn ori_cancel_sync() {
    tide::store::cancel_requests();
}

// When a sync's request last got an answer, in ms since the Unix epoch; 0 before the first.
#[no_mangle]
pub extern "C" fn ori_sync_answered() -> u64 {
    tide::store::last_answer_ms()
}

// The sync running now, as JSON: {"step", "sinceMs", "totals", "requests"} (`tide::progress`). Step is `idle` between syncs.
#[no_mangle]
pub extern "C" fn ori_sync_progress() -> *mut c_char {
    let mut progress = tide::progress::json();
    progress["core"] = json!(env!("CARGO_PKG_VERSION"));
    CString::new(progress.to_string()).unwrap_or_default().into_raw()
}

#[no_mangle]
pub extern "C" fn ori_free(text: *mut c_char) {
    if !text.is_null() {
        drop(unsafe { CString::from_raw(text) });
    }
}

fn read_config(request: &Value) -> Result<Config> {
    for (name, value) in request["env"].as_object().into_iter().flatten() {
        std::env::set_var(name, value.as_str().ok_or_else(|| anyhow!("env {name} is not a string"))?);
    }
    parse_config(&request["config"].to_string())
}

fn scan(request: &str) -> Result<Value> {
    let request: Value = serde_json::from_str(request)?;
    let config = read_config(&request)?;
    let paths: Vec<String> = request["paths"].as_array().into_iter().flatten().filter_map(|path| path.as_str().map(str::to_string)).collect();
    let store = open_store(&config)?;
    let lock = acquire_lock(&config.state, "scan")?;
    let _idle = Idle;
    let device = Device::open(config, store)?;
    device.scanner.paths(&paths, false)?;
    drop(lock);
    Ok(json!({"scanned": paths.len()}))
}

struct Idle;

impl Drop for Idle {
    fn drop(&mut self) {
        tide::progress::set_step("idle");
    }
}

fn sync(request: &str) -> Result<Value> {
    tide::progress::begin();
    let _idle = Idle;
    tide::progress::set_step("open");
    let request: Value = serde_json::from_str(request)?;
    let config = read_config(&request)?;
    if config.mode == Mode::Publish {
        return Err(anyhow!("the app does not run publish devices"));
    }
    std::fs::create_dir_all(&config.state)?;
    tide::store::share_connections();
    let started = Instant::now();
    let ms = |d: std::time::Duration| (d.as_secs_f64() * 1000.0).round();
    let store = open_store(&config)?;
    tide::progress::set_step("lock");
    let lock = acquire_lock(&config.state, "sync")?;
    tide::progress::set_step("open");
    // `stall` (seconds, the simulator's `-oriSyncStall`) holds the sync here as a frozen request would, to see the app's watchdog cancel it.
    if let Some(seconds) = request["stall"].as_u64() {
        std::thread::sleep(std::time::Duration::from_secs(seconds));
    }
    let fresh = !State::open(&config.state, &config.prefix)?.initialised();
    let device = if fresh { Device::init(config, store, false)? } else { Device::open(config, store)? };
    let opened = started.elapsed();
    let mut scan = Value::Null;
    if fresh || request["scan"].as_bool().unwrap_or(true) {
        let result = device.scanner.full(false)?;
        scan = json!({"kind": "full", "ms": ms(started.elapsed() - opened), "files": result.walked, "changed": result.changed.len(), "removed": result.removed.len()});
    } else {
        // The paths Ori wrote that no sync has published: a targeted scan made beside a running sync cannot take the lock, so the sync records them itself and publishes them before it applies anything.
        let paths: Vec<String> = request["paths"].as_array().into_iter().flatten().filter_map(|path| path.as_str().map(str::to_string)).collect();
        if !paths.is_empty() {
            let before = started.elapsed();
            let result = device.scanner.paths(&paths, false)?;
            scan = json!({"kind": "paths", "ms": ms(started.elapsed() - before), "files": paths.len(), "changed": result.changed.len(), "removed": result.removed.len()});
        }
    }
    let scanned = started.elapsed();
    let mut folded: Vec<Changeset> = vec![];
    let result = device.sync(&mut |changeset| folded.push(changeset.clone()))?;
    let synced = started.elapsed();
    tide::progress::set_step("idle");
    let problems: Vec<Value> = device.state.problems()?.into_iter().map(|problem| json!({"path": problem.path, "reason": problem.reason})).collect();
    let reply = json!({"fresh": fresh, "head": device.state.head()?, "sync": result_json(&result), "problems": problems, "store": device.store.stats().json(), "timings": {"open": ms(opened), "scan": ms(scanned - opened), "sync": ms(synced - scanned)}, "scan": scan, "phases": tide::progress::json()["totals"], "arrived": arrived(&device, &folded)?, "requests": device.store.objects.take_trace()});
    drop(lock);
    Ok(reply)
}

// What other devices published that this sync took in, newest last: who, when and which files, and the ones left in the bucket for being over the download limit, which nothing else reports. A first sync takes a snapshot, which names no files.
fn arrived(device: &Device, folded: &[Changeset]) -> Result<Value> {
    let mut told = vec![];
    for changeset in folded.iter().skip(folded.len().saturating_sub(20)) {
        let mut large = vec![];
        for change in &changeset.changes {
            let Some(entry) = &change.entry else { continue };
            let entry = entry.encode();
            if device.availability(&change.path, &entry)? == "deferred" {
                large.push(json!({"path": change.path, "bytes": file_info(&entry).map(|info| info.size)}));
            }
        }
        let paths: Vec<&String> = changeset.changes.iter().map(|change| &change.path).take(6).collect();
        told.push(json!({"seq": changeset.seq, "device": changeset.device, "time": changeset.time, "count": changeset.changes.len(), "paths": paths, "large": large}));
    }
    Ok(json!({"changesets": folded.len(), "last": told}))
}

fn changes(request: &str) -> Result<Value> {
    let request: Value = serde_json::from_str(request)?;
    let config = parse_config(&request["config"].to_string())?;
    let cursor = request["cursor"].as_u64().ok_or_else(|| anyhow!("cursor is not a number"))?;
    let changes = State::open_read_only(&config.state, &config.prefix)?.changes_since(cursor)?;
    Ok(json!({"deviceId": changes.device_id, "cursor": changes.cursor, "reset": changes.reset, "paths": changes.paths}))
}
