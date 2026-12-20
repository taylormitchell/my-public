//! Interaction timings, logged as the web and the TUI do: per action, input to the next drawn frame, summarised once a minute as
//! one JSON line in `interactions.log`, and a frame over a second after its input as a line in `stalls.log`. The folders are
//! `<workspace>/.ori/cache/` for a workspace on this Mac and `~/Library/Logs/ori-desktop/` for a remote one, with a `workspace`
//! field (`local` or `remote`) in each interactions line. The files are written on a thread of their own, never in the frame.

use crate::app::State;
use crate::workspace::Choice;
use serde_json::{Value, json};
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::OnceLock;
use std::sync::mpsc::{Sender, channel};
use std::time::{Duration, Instant};

const BUDGET_MS: f64 = 100.0;
const STALL_MS: f64 = 1000.0;
const FLUSH: Duration = Duration::from_secs(60);

#[derive(PartialEq, Eq, Hash)]
struct Bucket { dir: PathBuf, workspace: &'static str, host: String, action: String }

enum Line { Interaction(PathBuf, Value), Stall(PathBuf, String) }

fn writer() -> &'static Sender<Line> {
    static WRITER: OnceLock<Sender<Line>> = OnceLock::new();
    WRITER.get_or_init(|| {
        let (tx, rx) = channel::<Line>();
        std::thread::spawn(move || {
            let host = std::process::Command::new("hostname").output().map(|out| String::from_utf8_lossy(&out.stdout).trim().to_owned()).unwrap_or_default();
            for line in rx {
                let at = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
                let (dir, file, text) = match line {
                    Line::Interaction(dir, mut fields) => {
                        let mut entry = json!({ "at": at, "host": host, "client": "desktop" });
                        entry.as_object_mut().unwrap().append(fields.as_object_mut().unwrap());
                        (dir, "interactions.log", entry.to_string())
                    }
                    Line::Stall(dir, message) => (dir, "stalls.log", format!("{at} {message}")),
                };
                append(&dir, file, &text);
            }
        });
        tx
    })
}

fn append(dir: &PathBuf, file: &str, text: &str) {
    use std::io::Write;
    let _ = std::fs::create_dir_all(dir);
    if let Ok(mut out) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join(file)) { let _ = writeln!(out, "{text}"); }
}

/// Where a workspace's logs go and what to call it: `.ori/cache` inside a folder on this Mac, else this Mac's own log folder.
fn place(choice: &Choice) -> (PathBuf, &'static str) {
    match choice {
        Choice::Local { root, .. } => (root.join(".ori/cache"), "local"),
        Choice::Remote { .. } => (PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join("Library/Logs/ori-desktop"), "remote"),
    }
}

struct Recorder { seen: Option<Instant>, label: Option<String>, samples: HashMap<Bucket, Vec<f64>>, flushed: Instant }

impl Recorder {
    fn frame(&mut self, input: Option<Instant>, now: Instant, dir: PathBuf, workspace: &'static str, host: &str) {
        let label = self.label.take();
        if input.is_some() && input != self.seen {
            self.seen = input;
            let ms = now.saturating_duration_since(input.unwrap()).as_secs_f64() * 1000.0;
            let action = label.unwrap_or_else(|| "input".to_owned());
            if ms > STALL_MS {
                let _ = writer().send(Line::Stall(dir.clone(), format!("desktop frame drawn {}ms after {action} ({workspace} workspace)", ms.round())));
                crate::telemetry::stall(host, workspace, &action, ms, input.unwrap(), now);
            }
            self.samples.entry(Bucket { dir, workspace, host: host.to_owned(), action }).or_default().push(ms);
        }
        if now.duration_since(self.flushed) >= FLUSH { self.flush(now); }
    }

    fn flush(&mut self, now: Instant) {
        self.flushed = now;
        for (bucket, mut list) in self.samples.drain() {
            list.sort_by(f64::total_cmp);
            let at = |fraction: f64| list[((list.len() as f64 * fraction) as usize).min(list.len() - 1)].round();
            let fields = json!({
                "workspace": bucket.workspace, "action": bucket.action, "count": list.len(),
                "overBudget": list.iter().filter(|ms| **ms > BUDGET_MS).count(),
                "p50Ms": at(0.5), "p95Ms": at(0.95), "maxMs": list.last().unwrap().round(),
            });
            crate::telemetry::interaction(&bucket.host, bucket.workspace, &bucket.action, list.len(), list.iter().filter(|ms| **ms > BUDGET_MS).count(), at(0.5), at(0.95), list.last().unwrap().round());
            let _ = writer().send(Line::Interaction(bucket.dir, fields));
        }
    }
}

thread_local! {
    static RECORDER: RefCell<Recorder> = RefCell::new(Recorder { seen: None, label: None, samples: HashMap::new(), flushed: Instant::now() });
}

/// Names the pending interaction after the command it ran; input nothing names is recorded as `input`.
pub fn label(action: &str) {
    crate::telemetry::trigger(action);
    RECORDER.with(|recorder| recorder.borrow_mut().label = Some(action.to_owned()));
}

/// A frame was drawn (`App::on_frame_drawn`): when input arrived since the last one, its wait for this frame is a sample.
pub fn frame_drawn(rt: &rune::Runtime<State>) {
    let Some(tab) = rt.state.active_tab() else { return };
    let (dir, workspace) = place(&tab.conn.choice);
    if let Some(input) = rune::last_input() { record(dir, workspace, &tab.conn.choice.host(), input, Instant::now()); }
}

/// One frame drawn at `now` for the input that arrived at `input`.
pub fn record(dir: PathBuf, workspace: &'static str, host: &str, input: Instant, now: Instant) {
    RECORDER.with(|recorder| recorder.borrow_mut().frame(Some(input), now, dir, workspace, host));
}

/// Writes what is held now.
pub fn flush() {
    RECORDER.with(|recorder| recorder.borrow_mut().flush(Instant::now()));
}
