//! Central telemetry: what the app asks of each workspace and how long it takes, so lag can be explained later from data.
//! Every request to a workspace (`client.rs`, for an Ori server and for the in-process engine alike) is one `Sample`, summed
//! per route per window (`request.summary`) and, over a second, sent alone (`request.slow`). A probe asks each server's
//! `/health` every 45 seconds (`probe.summary`), and `timing.rs` adds its per-action summaries (`interaction.summary`) and
//! stalls (`interaction.stall`, with the requests in flight around them). Events are batched on a thread of their own and
//! posted to the central telemetry store (app `ori`, runtime `desktop`); an unreachable store leaves them in a capped queue
//! on disk. This Mac's follow of Tide's change feed (`local.rs`) is the sync here: `Feed` keeps its state and recent steps, which
//! the Sync and diagnostics sheet draws and `sync.*` events report. Nothing here blocks the caller or fails it. Outside an `Ori.app` bundle nothing is sent unless
//! `ORI_DESKTOP_TELEMETRY_URL` names an endpoint.

use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const URL: &str = "https://ori.taylors.tech/api/telemetry/events";
const SLOW_MS: f64 = 1000.0;
const WINDOW: Duration = Duration::from_secs(60);
const BACKGROUND_WINDOW: Duration = Duration::from_secs(600);
const BACKGROUND: &[&str] = &["/changes/poll", "/health"];
const TICK: Duration = Duration::from_secs(5);
const SEND_EVERY: Duration = Duration::from_secs(60);
const PROBE_EVERY: Duration = Duration::from_secs(45);
const QUEUE_CAP: usize = 2000;
const BATCH: usize = 200;
const DETAIL_PER_HOUR: u32 = 120;
const TRIGGER_AGE: Duration = Duration::from_secs(10);
const RECENT_CAP: usize = 256;
const RECENT_AGE: Duration = Duration::from_secs(30);
const SLOW_SYNC: Duration = Duration::from_secs(10);
const FEED_WINDOW: Duration = Duration::from_secs(600);
const ACTIVITY_CAP: usize = 50;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outcome { Status(u16), Failed(String) }

impl Outcome {
    fn is_error(&self) -> bool { !matches!(self, Outcome::Status(status) if *status < 400) }

    fn label(&self) -> String {
        match self { Outcome::Status(status) => status.to_string(), Outcome::Failed(kind) => kind.clone() }
    }
}

/// One finished request, or one probe.
#[derive(Clone, Debug)]
pub struct Sample {
    pub probe: bool,
    pub host: String,
    pub route: String,
    pub ms: f64,
    pub bytes_out: u64,
    pub bytes_in: u64,
    pub outcome: Outcome,
}

/// The route without ids: its query is dropped, a file's path is not part of `/fs/raw`, and nothing is kept past two levels.
pub fn route_of(path: &str) -> String {
    let route = path.split_once('?').map_or(path, |(route, _)| route);
    if route.starts_with("/fs/raw/") { return "/fs/raw".into(); }
    let segments: Vec<&str> = route.split('/').filter(|segment| !segment.is_empty()).collect();
    format!("/{}", segments[..segments.len().min(2)].join("/"))
}

/// What to call the host behind a workspace's URL: the always-on machines by name, anything else by its hostname.
pub fn host_name(url: &str) -> String {
    let host = url.split("//").nth(1).and_then(|rest| rest.split(['/', ':']).next()).unwrap_or(url);
    match host {
        "ori.taylors.tech" => "my-server".into(),
        host if host.starts_with("my-pc.") => "my-pc".into(),
        host => host.into(),
    }
}

pub const LOCAL_HOST: &str = "this-mac";

fn percentile(sorted: &[f64], fraction: f64) -> f64 {
    sorted[((sorted.len() as f64 * fraction) as usize).min(sorted.len() - 1)]
}

#[derive(PartialEq, Eq, Hash, Clone)]
struct Key { probe: bool, host: String, route: String }

struct Series { opened: Instant, opened_at: chrono::DateTime<chrono::Utc>, window: Duration, ms: Vec<f64>, bytes_out: u64, bytes_in: u64, errors: BTreeMap<String, u32> }

/// A closed window of one route's requests (or of one host's probes).
#[derive(Debug)]
pub struct Summary {
    pub probe: bool,
    pub host: String,
    pub route: String,
    pub window_start: chrono::DateTime<chrono::Utc>,
    pub window_secs: u64,
    pub count: usize,
    pub errors: u32,
    pub error_kinds: BTreeMap<String, u32>,
    pub min_ms: f64,
    pub p50_ms: f64,
    pub p95_ms: f64,
    pub max_ms: f64,
    pub total_ms: f64,
    pub bytes_out: u64,
    pub bytes_in: u64,
}

impl Summary {
    fn context(&self) -> Value {
        let round = |ms: f64| (ms * 10.0).round() / 10.0;
        let mut context = json!({
            "host": self.host, "windowStart": self.window_start.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(), "windowSec": self.window_secs,
            "count": self.count, "errors": self.errors, "minMs": round(self.min_ms), "p50Ms": round(self.p50_ms), "p95Ms": round(self.p95_ms),
            "maxMs": round(self.max_ms), "totalMs": round(self.total_ms), "bytesOut": self.bytes_out, "bytesIn": self.bytes_in,
        });
        if !self.error_kinds.is_empty() { context["errorKinds"] = json!(self.error_kinds); }
        if !self.probe { context["route"] = json!(self.route); }
        context
    }
}

/// Sums samples per (host, route) until a window closes: a minute for what the user's actions ask, ten for what the app asks
/// by itself (`/changes/poll` and the probe), so an idle app adds a handful of events an hour.
#[derive(Default)]
pub struct Aggregator { series: HashMap<Key, Series> }

impl Aggregator {
    pub fn add(&mut self, sample: &Sample, now: Instant, wall: chrono::DateTime<chrono::Utc>) {
        let background = sample.probe || BACKGROUND.contains(&sample.route.as_str());
        let key = Key { probe: sample.probe, host: sample.host.clone(), route: if sample.probe { "/health".into() } else { sample.route.clone() } };
        let series = self.series.entry(key).or_insert_with(|| Series {
            opened: now, opened_at: wall, window: if background { BACKGROUND_WINDOW } else { WINDOW }, ms: Vec::new(), bytes_out: 0, bytes_in: 0, errors: BTreeMap::new(),
        });
        series.ms.push(sample.ms);
        series.bytes_out += sample.bytes_out;
        series.bytes_in += sample.bytes_in;
        if sample.outcome.is_error() { *series.errors.entry(sample.outcome.label()).or_default() += 1; }
    }

    /// The windows that have run their length by `now` (all of them when `all`).
    pub fn due(&mut self, now: Instant, all: bool) -> Vec<Summary> {
        let closing: Vec<Key> = self.series.iter().filter(|(_, series)| all || now.saturating_duration_since(series.opened) >= series.window).map(|(key, _)| key.clone()).collect();
        closing.into_iter().filter_map(|key| {
            let mut series = self.series.remove(&key)?;
            series.ms.sort_by(f64::total_cmp);
            Some(Summary {
                probe: key.probe, host: key.host, route: key.route, window_start: series.opened_at, window_secs: series.window.as_secs(),
                count: series.ms.len(), errors: series.errors.values().sum(), error_kinds: series.errors,
                min_ms: series.ms[0], p50_ms: percentile(&series.ms, 0.5), p95_ms: percentile(&series.ms, 0.95), max_ms: *series.ms.last()?,
                total_ms: series.ms.iter().sum(), bytes_out: series.bytes_out, bytes_in: series.bytes_in,
            })
        }).collect()
    }
}

/// One line of what sync or the app did lately, for the sheet.
#[derive(Clone)]
pub struct Activity { pub at: chrono::DateTime<chrono::Utc>, pub kind: &'static str, pub text: String, pub ms: Option<f64> }

#[derive(Default)]
struct FeedWindow { opened: Option<Instant>, opened_at: Option<chrono::DateTime<chrono::Utc>>, rounds: u32, errors: u32, poll_ms: Vec<f64>, catch_up_ms: Vec<f64>, paths: u64, reloads: u32, slow: u32, from: Option<u64>, to: Option<u64> }

/// This Mac's follow of Tide's change feed: the state it is in, since when, and what it did lately.
struct Feed {
    state: &'static str,
    since: Instant,
    since_at: chrono::DateTime<chrono::Utc>,
    step: Option<(&'static str, Instant)>,
    slow_sent: u32,
    last_ok: Option<chrono::DateTime<chrono::Utc>>,
    cursor: Option<u64>,
    errors: VecDeque<Activity>,
    activity: VecDeque<Activity>,
    requests: VecDeque<Activity>,
    window: FeedWindow,
    workspace: String,
    tide: String,
}

impl Feed {
    fn new() -> Feed {
        Feed { state: "idle", since: Instant::now(), since_at: chrono::Utc::now(), step: None, slow_sent: 0, last_ok: None, cursor: None, errors: VecDeque::new(), activity: VecDeque::new(), requests: VecDeque::new(), window: FeedWindow::default(), workspace: String::new(), tide: String::new() }
    }
}

fn keep(list: &mut VecDeque<Activity>, cap: usize, entry: Activity) {
    list.push_front(entry);
    list.truncate(cap);
}

fn summarize(ms: &[f64]) -> Value {
    if ms.is_empty() { return Value::Null; }
    let mut sorted = ms.to_vec();
    sorted.sort_by(f64::total_cmp);
    json!({ "p50Ms": (percentile(&sorted, 0.5) * 10.0).round() / 10.0, "p95Ms": (percentile(&sorted, 0.95) * 10.0).round() / 10.0, "maxMs": (sorted[sorted.len() - 1] * 10.0).round() / 10.0 })
}

struct Done { host: String, route: String, started: Instant, ended: Instant }

struct Hub {
    enabled: bool,
    url: String,
    env: String,
    release: String,
    machine: String,
    session: String,
    queue_file: PathBuf,
    counter: u64,
    next_flight: u64,
    agg: Aggregator,
    pending: Vec<Value>,
    offline: bool,
    detail: (Instant, u32),
    inflight: HashMap<u64, (String, String, Instant)>,
    recent: VecDeque<Done>,
    trigger: Option<(String, Instant)>,
    hosts: BTreeSet<String>,
    probing: bool,
    feed: Feed,
}

fn hub() -> &'static Mutex<Hub> {
    static HUB: OnceLock<Mutex<Hub>> = OnceLock::new();
    HUB.get_or_init(|| {
        let url = std::env::var("ORI_DESKTOP_TELEMETRY_URL").ok().filter(|url| !url.is_empty());
        let exe = std::env::current_exe().unwrap_or_default();
        let bundled = exe.to_string_lossy().contains(".app/Contents/MacOS");
        let enabled = url.is_some() || (bundled && std::env::var("ORI_DESKTOP_TELEMETRY").as_deref() != Ok("0"));
        let home = PathBuf::from(std::env::var_os("HOME").unwrap_or_default());
        let started = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |since| since.as_millis());
        let mut hub = Hub {
            enabled,
            url: url.unwrap_or_else(|| URL.into()),
            env: std::env::var("ORI_DESKTOP_TELEMETRY_ENV").unwrap_or_else(|_| "production".into()),
            release: crate::update::Build::of(&exe).map_or_else(|| "unknown".into(), |build| build.0),
            machine: std::process::Command::new("hostname").output().map(|out| String::from_utf8_lossy(&out.stdout).trim().to_owned()).unwrap_or_default(),
            session: format!("{}-{started}", std::process::id()),
            queue_file: std::env::var_os("ORI_DESKTOP_TELEMETRY_QUEUE").map(PathBuf::from).unwrap_or_else(|| home.join("Library/Logs/ori-desktop/telemetry-queue.jsonl")),
            counter: 0, next_flight: 0, agg: Aggregator::default(), pending: Vec::new(), offline: false, detail: (Instant::now(), 0),
            inflight: HashMap::new(), recent: VecDeque::new(), trigger: None, hosts: BTreeSet::new(), probing: false, feed: Feed::new(),
        };
        if enabled {
            hub.pending = std::fs::read_to_string(&hub.queue_file).map(|text| text.lines().filter_map(|line| serde_json::from_str(line).ok()).collect()).unwrap_or_default();
            std::thread::spawn(worker);
        }
        Mutex::new(hub)
    })
}

fn lock() -> std::sync::MutexGuard<'static, Hub> {
    hub().lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl Hub {
    fn event(&mut self, message: &str, context: Value, request: Option<Value>) -> Value {
        self.counter += 1;
        let mut event = json!({
            "id": format!("desktop-{}-{}", self.session, self.counter),
            "occurredAt": chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(),
            "level": "info", "kind": "log", "message": message, "logger": "desktop", "context": context,
            "actor": { "sessionId": self.session }, "device": { "machine": self.machine },
        });
        if let Some(request) = request { event["request"] = request; }
        event
    }

    fn push(&mut self, event: Value) {
        if !self.enabled { return; }
        self.pending.push(event);
        if self.pending.len() > QUEUE_CAP { self.pending.drain(..self.pending.len() - QUEUE_CAP); }
    }

    /// Detail events (a slow request, a stall) stop after a budget an hour, so a bad hour stays a few hundred events.
    fn detail_allowed(&mut self) -> bool {
        if self.detail.0.elapsed() >= Duration::from_secs(3600) { self.detail = (Instant::now(), 0); }
        self.detail.1 += 1;
        self.detail.1 <= DETAIL_PER_HOUR
    }

    fn close(&mut self, all: bool) {
        for summary in self.agg.due(Instant::now(), all) {
            let message = if summary.probe { "probe.summary" } else { "request.summary" };
            let event = self.event(message, summary.context(), None);
            self.push(event);
        }
        if self.feed.window.rounds > 0 && (all || self.feed.window.opened.is_some_and(|opened| opened.elapsed() >= FEED_WINDOW)) { self.feed_summary(); }
        self.feed_slow();
    }

    fn feed_summary(&mut self) {
        let window = std::mem::take(&mut self.feed.window);
        let context = json!({
            "host": LOCAL_HOST, "workspace": self.feed.workspace, "windowStart": window.opened_at.map(|at| at.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()), "windowSec": window.opened.map_or(0, |opened| opened.elapsed().as_secs()),
            "rounds": window.rounds, "errors": window.errors, "poll": summarize(&window.poll_ms), "catchUp": summarize(&window.catch_up_ms), "paths": window.paths, "reloads": window.reloads, "slowEvents": window.slow,
            "cursorFrom": window.from, "cursorTo": window.to, "state": self.feed.state, "offline": self.offline,
        });
        let event = self.event("sync.summary", context, None);
        self.push(event);
    }

    /// A step that has run over 10 seconds is reported while it is still running, then again after 30 and every 60 more.
    fn feed_slow(&mut self) {
        let Some((step, began)) = self.feed.step else { return };
        let busy = began.elapsed();
        let due = if self.feed.slow_sent == 0 { SLOW_SYNC } else { SLOW_SYNC + Duration::from_secs(20 + 60 * (self.feed.slow_sent as u64 - 1)) };
        if busy < due || self.feed.slow_sent >= 5 { return; }
        self.feed.slow_sent += 1;
        self.feed.window.slow += 1;
        let requests: Vec<Value> = self.inflight.values().map(|(host, route, started)| json!({ "host": host, "route": route, "ageMs": started.elapsed().as_millis() as u64 })).take(8).collect();
        let context = json!({ "host": LOCAL_HOST, "workspace": self.feed.workspace, "state": self.feed.state, "step": step, "busyMs": busy.as_millis() as u64, "stateMs": self.feed.since.elapsed().as_millis() as u64, "cursor": self.feed.cursor, "requests": requests });
        let mut event = self.event("sync.slow", context, None);
        event["level"] = json!("warn");
        self.push(event);
    }

    /// Moves the feed to `state`; entering or leaving `error` is an event, the routine polling and applying are not (a slow round is a `sync.round`).
    fn feed_state(&mut self, state: &'static str, detail: Option<String>, emit: bool) {
        if self.feed.state == state { return; }
        let from = self.feed.state;
        let from_ms = self.feed.since.elapsed().as_millis() as u64;
        self.feed.state = state;
        self.feed.since = Instant::now();
        self.feed.since_at = chrono::Utc::now();
        if emit && (from == "error" || state == "error") {
            let context = json!({ "host": LOCAL_HOST, "workspace": self.feed.workspace, "from": from, "to": state, "fromMs": from_ms, "detail": detail, "cursor": self.feed.cursor });
            let event = self.event("sync.state", context, None);
            self.push(event);
        }
    }
}

/// A request that has started. `finish` it with its sizes and outcome; one dropped unfinished leaves no sample.
pub struct Flight { id: u64, started: Instant, host: String, route: String, action: Option<(String, u64)> }

pub fn begin(host: &str, route: &str) -> Flight {
    let started = Instant::now();
    let route = route_of(route);
    let mut hub = lock();
    if !hub.enabled { return Flight { id: 0, started, host: String::new(), route, action: None }; }
    hub.next_flight += 1;
    let id = hub.next_flight;
    hub.inflight.insert(id, (host.to_owned(), route.clone(), started));
    let action = if BACKGROUND.contains(&route.as_str()) { None } else {
        hub.trigger.as_ref().filter(|(_, at)| started.saturating_duration_since(*at) <= TRIGGER_AGE).map(|(action, at)| (action.clone(), started.saturating_duration_since(*at).as_millis() as u64))
    };
    Flight { id, started, host: host.to_owned(), route, action }
}

impl Flight {
    pub fn finish(self, bytes_out: usize, bytes_in: usize, outcome: Outcome) {
        if self.id == 0 { return; }
        let ended = Instant::now();
        let sample = Sample { probe: false, host: self.host.clone(), route: self.route.clone(), ms: ended.duration_since(self.started).as_secs_f64() * 1000.0, bytes_out: bytes_out as u64, bytes_in: bytes_in as u64, outcome };
        let mut hub = lock();
        hub.inflight.remove(&self.id);
        hub.recent.push_back(Done { host: self.host.clone(), route: self.route.clone(), started: self.started, ended });
        while hub.recent.len() > RECENT_CAP || hub.recent.front().is_some_and(|done| ended.saturating_duration_since(done.ended) > RECENT_AGE) { hub.recent.pop_front(); }
        record(&mut hub, &sample, self.action.clone());
    }
}

impl Drop for Flight {
    fn drop(&mut self) {
        if self.id != 0 { if let Ok(mut hub) = hub().lock() { hub.inflight.remove(&self.id); } }
    }
}

fn record(hub: &mut Hub, sample: &Sample, action: Option<(String, u64)>) {
    hub.agg.add(sample, Instant::now(), chrono::Utc::now());
    if !sample.probe && !BACKGROUND.contains(&sample.route.as_str()) {
        let text = format!("{} {} {}{}", sample.host, sample.route, sample.outcome.label(), if sample.bytes_in + sample.bytes_out > 0 { format!(", {} bytes", sample.bytes_in + sample.bytes_out) } else { String::new() });
        keep(&mut hub.feed.requests, ACTIVITY_CAP, Activity { at: chrono::Utc::now(), kind: "request", text, ms: Some(sample.ms) });
    }
    if sample.ms <= SLOW_MS || !hub.detail_allowed() { return; }
    let context = json!({
        "host": sample.host, "route": sample.route, "bytesOut": sample.bytes_out, "bytesIn": sample.bytes_in, "error": sample.outcome.is_error().then(|| sample.outcome.label()),
        "action": action.as_ref().map(|(action, _)| action), "actionAgeMs": action.as_ref().map(|(_, age)| age),
        "startedAt": (chrono::Utc::now() - chrono::Duration::milliseconds(sample.ms as i64)).format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(),
    });
    let request = json!({ "route": sample.route, "durationMs": (sample.ms * 10.0).round() / 10.0, "status": match sample.outcome { Outcome::Status(status) => Some(status), Outcome::Failed(_) => None } });
    let event = hub.event(if sample.probe { "probe.slow" } else { "request.slow" }, context, Some(request));
    hub.push(event);
}

/// The workspace this Mac follows through Tide, for the sheet and the events.
pub fn feed_open(workspace: &str, tide: &str) {
    let mut hub = lock();
    hub.feed.workspace = workspace.to_owned();
    hub.feed.tide = tide.to_owned();
}

/// The feed thread begins `step` (`poll` asks Tide for the changes since the cursor, `catch-up` applies them to the index), or ends the round with `idle`.
pub fn feed_step(step: &'static str) {
    let mut hub = lock();
    match step {
        "poll" => { if hub.feed.state == "idle" { hub.feed_state("polling", None, false); } hub.feed.step = Some((step, Instant::now())); hub.feed.slow_sent = 0; }
        "catch-up" => { hub.feed_state("applying", None, false); hub.feed.step = Some((step, Instant::now())); hub.feed.slow_sent = 0; }
        _ => hub.feed.step = None,
    }
}

/// One round of the feed thread.
pub struct Round { pub poll_ms: f64, pub catch_up_ms: Option<f64>, pub cursor_before: u64, pub cursor_after: Option<u64>, pub paths: usize, pub walk: bool, pub error: Option<String> }

pub fn feed_round(round: Round) {
    let mut hub = lock();
    let now = chrono::Utc::now();
    hub.feed.step = None;
    let slow = round.walk || round.poll_ms >= SLOW_MS || round.catch_up_ms.is_some_and(|ms| ms >= SLOW_MS);
    if let Some(cursor) = round.cursor_after { hub.feed.cursor = Some(cursor); }
    let window = &mut hub.feed.window;
    if window.opened.is_none() { window.opened = Some(Instant::now()); window.opened_at = Some(now); window.from = Some(round.cursor_before); }
    window.rounds += 1;
    window.poll_ms.push(round.poll_ms);
    if let Some(ms) = round.catch_up_ms { window.catch_up_ms.push(ms); }
    window.paths += round.paths as u64;
    window.to = round.cursor_after.or(window.to);
    if round.error.is_some() { window.errors += 1; }
    let total = round.poll_ms + round.catch_up_ms.unwrap_or(0.0);
    if let Some(error) = &round.error {
        keep(&mut hub.feed.errors, 5, Activity { at: now, kind: "error", text: error.clone(), ms: Some(total) });
        keep(&mut hub.feed.activity, ACTIVITY_CAP, Activity { at: now, kind: "error", text: format!("feed round failed: {error}"), ms: Some(total) });
        hub.feed_state("error", Some(error.clone()), true);
    } else {
        hub.feed.last_ok = Some(now);
        hub.feed_state("idle", None, true);
    }
    if round.paths > 0 || round.error.is_some() || slow {
        let text = match &round.error {
            Some(error) => format!("feed failed: {error}"),
            None => format!("{}feed cursor {} to {}, {} paths, poll {:.0} ms, catch-up {:.0} ms", if round.walk { "index walk, " } else { "" }, round.cursor_before, round.cursor_after.unwrap_or(round.cursor_before), round.paths, round.poll_ms, round.catch_up_ms.unwrap_or(0.0)),
        };
        if round.error.is_none() { keep(&mut hub.feed.activity, ACTIVITY_CAP, Activity { at: now, kind: "round", text, ms: Some(total) }); }
        let context = json!({ "host": LOCAL_HOST, "workspace": hub.feed.workspace, "pollMs": (round.poll_ms * 10.0).round() / 10.0, "catchUpMs": round.catch_up_ms.map(|ms| (ms * 10.0).round() / 10.0), "cursorBefore": round.cursor_before, "cursorAfter": round.cursor_after, "paths": round.paths, "walk": round.walk, "error": round.error });
        if (round.error.is_some() || slow) && hub.detail_allowed() {
            let mut event = hub.event("sync.round", context, None);
            if round.error.is_some() { event["level"] = json!("warn"); }
            hub.push(event);
        }
    }
}

/// The window reloaded its tabs because the workspace changed.
pub fn feed_reload(tabs: usize) {
    let mut hub = lock();
    hub.feed.window.reloads += 1;
    keep(&mut hub.feed.activity, ACTIVITY_CAP, Activity { at: chrono::Utc::now(), kind: "reload", text: format!("reloaded {tabs} tabs after another writer changed the workspace"), ms: None });
}

/// What the Sync and diagnostics sheet shows and Copy all prints: sections of label and value.
pub fn inspect() -> Vec<(String, Vec<(String, String)>)> {
    let tide = tide_version(&lock().feed.tide);
    let hub = lock();
    let now = chrono::Utc::now();
    let clock = |at: chrono::DateTime<chrono::Utc>| at.with_timezone(&chrono::Local).format("%H:%M:%S").to_string();
    let ago = |at: chrono::DateTime<chrono::Utc>| format!("{} s ago", (now - at).num_seconds().max(0));
    let feed = &hub.feed;
    let step = feed.step.map(|(step, began)| format!("{step} for {:.1} s", began.elapsed().as_secs_f64()));
    let mut here = vec![
        ("State".to_owned(), format!("{}{}, for {:.0} s", feed.state, step.map_or(String::new(), |step| format!(" ({step})")), feed.since.elapsed().as_secs_f64())),
        ("Last success".to_owned(), feed.last_ok.map_or("never".to_owned(), ago)),
        ("Pending local changes".to_owned(), "none: Tide publishes this Mac's writes itself".to_owned()),
        ("Change feed cursor".to_owned(), feed.cursor.map_or("unknown".to_owned(), |cursor| cursor.to_string())),
        ("Telemetry".to_owned(), format!("{}, {} buffered", if hub.enabled { if hub.offline { "store unreachable" } else { "sending" } } else { "off" }, hub.pending.len())),
    ];
    let mut flights: Vec<String> = hub.inflight.values().map(|(host, route, started)| format!("{host} {route} {:.1} s", started.elapsed().as_secs_f64())).collect();
    flights.sort();
    here.push(("In flight".to_owned(), if flights.is_empty() { "none".to_owned() } else { flights.join("; ") }));
    here.push(("Last errors".to_owned(), if feed.errors.is_empty() { "none".to_owned() } else { feed.errors.iter().map(|error| format!("{} {}", clock(error.at), error.text)).collect::<Vec<_>>().join("\n") }));
    let line = |activity: &Activity| (format!("{} {}{}", clock(activity.at), activity.kind, activity.ms.map_or(String::new(), |ms| format!(" {ms:.0} ms"))), activity.text.clone());
    let hosts: Vec<String> = hub.hosts.iter().map(|base| host_name(base)).collect();
    vec![
        ("Sync now".to_owned(), here),
        ("Where".to_owned(), vec![
            ("Workspace this Mac follows".to_owned(), if feed.workspace.is_empty() { "none (a server workspace)".to_owned() } else { feed.workspace.clone() }),
            ("Tide".to_owned(), if feed.tide.is_empty() { "not used".to_owned() } else { feed.tide.clone() }),
            ("Servers watched".to_owned(), if hosts.is_empty() { "none".to_owned() } else { hosts.join(", ") }),
            ("Machine".to_owned(), hub.machine.clone()),
            ("Session".to_owned(), hub.session.clone()),
        ]),
        ("Versions".to_owned(), vec![
            ("App build".to_owned(), hub.release.clone()),
            ("ori-desktop".to_owned(), env!("CARGO_PKG_VERSION").to_owned()),
            ("Tide".to_owned(), tide),
        ]),
        ("Sync steps, newest first".to_owned(), feed.activity.iter().map(line).collect()),
        ("Recent requests, newest first".to_owned(), feed.requests.iter().map(line).collect()),
    ]
}

fn tide_version(tide: &str) -> String {
    static VERSION: OnceLock<String> = OnceLock::new();
    VERSION.get_or_init(|| {
        if tide.is_empty() { return "not used".to_owned(); }
        std::process::Command::new(tide).arg("--version").output().ok().map(|out| String::from_utf8_lossy(&out.stdout).trim().to_owned()).filter(|text| !text.is_empty()).unwrap_or_else(|| "unknown".to_owned())
    }).clone()
}

/// The sheet's text, one line per row, for the clipboard.
pub fn inspect_text() -> String {
    let mut text = format!("Ori desktop sync report, {}\n", chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ"));
    for (title, rows) in inspect() {
        text.push_str(&format!("\n{title}\n"));
        for (label, value) in rows { text.push_str(&format!("- {label}: {value}\n")); }
    }
    text
}

/// Names the action the user just ran, so the requests it starts in the next ten seconds carry it.
pub fn trigger(action: &str) {
    let mut hub = lock();
    if hub.enabled { hub.trigger = Some((action.to_owned(), Instant::now())); }
}

/// One minute of one action's input-to-frame samples (`timing.rs`).
pub fn interaction(host: &str, workspace: &str, action: &str, count: usize, over_budget: usize, p50: f64, p95: f64, max: f64) {
    let mut hub = lock();
    if !hub.enabled { return; }
    let event = hub.event("interaction.summary", json!({ "host": host, "workspace": workspace, "action": action, "count": count, "overBudget": over_budget, "p50Ms": p50, "p95Ms": p95, "maxMs": max, "windowSec": 60 }), None);
    hub.push(event);
}

/// A frame drawn over a second after the input at `input`, with the requests that were running at any point between the two.
pub fn stall(host: &str, workspace: &str, action: &str, ms: f64, input: Instant, now: Instant) {
    let mut hub = lock();
    if !hub.enabled || !hub.detail_allowed() { return; }
    let offset = |at: Instant| if at >= input { at.duration_since(input).as_millis() as i64 } else { -(input.duration_since(at).as_millis() as i64) };
    let mut requests: Vec<Value> = hub.recent.iter().filter(|done| done.started < now && done.ended > input)
        .map(|done| json!({ "host": done.host, "route": done.route, "startMs": offset(done.started), "endMs": offset(done.ended), "inFlight": false })).collect();
    requests.extend(hub.inflight.values().filter(|(_, _, started)| *started < now)
        .map(|(host, route, started)| json!({ "host": host, "route": route, "startMs": offset(*started), "inFlight": true })));
    requests.truncate(30);
    let event = hub.event("interaction.stall", json!({ "host": host, "workspace": workspace, "action": action, "ms": ms.round(), "requests": requests }), None);
    hub.push(event);
}

/// A server to probe: its `/health` is asked every 45 seconds while the app runs. `base` ends in `/api`.
pub fn watch_host(base: &str) {
    let mut hub = lock();
    if !hub.enabled { return; }
    hub.hosts.insert(base.to_owned());
    if !hub.probing {
        hub.probing = true;
        std::thread::spawn(probe_loop);
    }
}

fn probe_loop() {
    let mut agents: HashMap<String, ureq::Agent> = HashMap::new();
    loop {
        std::thread::sleep(PROBE_EVERY);
        let hosts: Vec<String> = lock().hosts.iter().cloned().collect();
        for base in hosts {
            let agent = agents.entry(base.clone()).or_insert_with(|| ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(5)).timeout(Duration::from_secs(10)).build()).clone();
            let started = Instant::now();
            let response = agent.get(&format!("{base}/health")).call();
            let ms = started.elapsed().as_secs_f64() * 1000.0;
            let (bytes_in, outcome) = match response {
                Ok(response) => {
                    let status = response.status();
                    let mut body = Vec::new();
                    let _ = std::io::Read::read_to_end(&mut response.into_reader(), &mut body);
                    (body.len(), Outcome::Status(status))
                }
                Err(ureq::Error::Status(status, _)) => (0, Outcome::Status(status)),
                Err(ureq::Error::Transport(transport)) => { agents.remove(&base); (0, Outcome::Failed(format!("transport:{:?}", transport.kind()))) }
            };
            let sample = Sample { probe: true, host: host_name(&base), route: "/health".into(), ms, bytes_out: 0, bytes_in: bytes_in as u64, outcome };
            record(&mut lock(), &sample, None);
        }
    }
}

fn worker() {
    let mut last_send = Instant::now();
    loop {
        std::thread::sleep(TICK);
        let due = { let mut hub = lock(); hub.close(false); last_send.elapsed() >= SEND_EVERY || hub.pending.len() >= BATCH };
        if due { send(); last_send = Instant::now(); }
    }
}

/// Posts what is pending, a batch at a time, until the store refuses or everything is gone. A failed post (store unreachable,
/// or answering with a server error) keeps the events for the next round and in the queue file; a batch the store rejects
/// as malformed is dropped.
fn send() {
    loop {
        let (batch, url, source) = {
            let hub = lock();
            if hub.pending.is_empty() { break; }
            (hub.pending.iter().take(BATCH).cloned().collect::<Vec<_>>(), hub.url.clone(), json!({ "app": "ori", "env": hub.env, "runtime": "desktop", "release": hub.release }))
        };
        let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(5)).timeout(Duration::from_secs(10)).build();
        let result = agent.post(&url).send_json(json!({ "source": source, "events": batch }));
        let delivered = match result {
            Ok(_) => true,
            Err(ureq::Error::Status(code, _)) => code < 500,
            Err(ureq::Error::Transport(_)) => false,
        };
        let mut hub = lock();
        let was_offline = hub.offline;
        hub.offline = !delivered;
        if delivered && was_offline { let buffered = hub.pending.len(); let event = hub.event("sync.online", json!({ "buffered": buffered }), None); hub.pending.push(event); }
        if !delivered && !was_offline { let buffered = hub.pending.len(); let event = hub.event("sync.offline", json!({ "buffered": buffered }), None); hub.pending.push(event); }
        if delivered { let sent = batch.len().min(hub.pending.len()); hub.pending.drain(..sent); } else { break; }
    }
    let hub = lock();
    if hub.offline && !hub.pending.is_empty() {
        let text: String = hub.pending.iter().map(|event| format!("{event}\n")).collect();
        if let Some(parent) = hub.queue_file.parent() { let _ = std::fs::create_dir_all(parent); }
        let _ = std::fs::write(&hub.queue_file, text);
    } else {
        let _ = std::fs::remove_file(&hub.queue_file);
    }
}

/// Closes every open window and sends everything at once, on this thread.
pub fn flush() {
    lock().close(true);
    send();
}
