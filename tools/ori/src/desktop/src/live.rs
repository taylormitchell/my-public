//! Live agent state (ASY-04): `/live` re-reads items with their OpenCode session details asked afresh, which the web and the
//! iOS app do every 5 seconds while a shown item names a session. The answers are kept here, by item path, and every page
//! build puts them into the items the store holds (`page::apply_live`), so a row's glyph shows its agent's state.

use crate::client::OriClient;
use crate::page;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

pub const EVERY: Duration = Duration::from_secs(5);
const SILENCE: Duration = Duration::from_secs(30);

pub struct Live {
    /// Where `/live` is asked, in order, the first to answer winning: the workspace's own server, or for a folder on this machine
    /// (which has no OpenCode) the Ori servers that have it, whose OpenCode integration reaches each session's service.
    clients: Vec<Arc<dyn OriClient>>,
    sessions: Mutex<HashMap<String, Value>>,
    /// Counts the answers kept, so a build puts a new one into what the store holds once.
    revision: AtomicUsize,
    silent_until: Mutex<Option<Instant>>,
    asking: AtomicBool,
}

impl Live {
    pub fn new(clients: Vec<Arc<dyn OriClient>>) -> Live {
        Live { clients, sessions: Mutex::default(), revision: AtomicUsize::new(0), silent_until: Mutex::default(), asking: AtomicBool::new(false) }
    }

    pub fn asking(&self) -> bool { self.asking.load(Ordering::Relaxed) }

    pub fn sessions(&self) -> MutexGuard<'_, HashMap<String, Value>> { self.sessions.lock().unwrap() }

    pub fn revision(&self) -> usize { self.revision.load(Ordering::Relaxed) }

    /// Asks `/live` about the shown items (path and the sessions they show), on a thread of its own so a slow answer holds up
    /// no call, and keeps the answer. `moved` runs when a session differs from what was shown. A failure silences it for 30
    /// seconds, and a second ask while one is out does nothing.
    pub fn ask(self: &Arc<Self>, shown: Vec<(String, Value)>, moved: impl FnOnce() + Send + 'static) {
        if self.silent_until.lock().unwrap().is_some_and(|until| Instant::now() < until) { return; }
        if self.asking.swap(true, Ordering::Relaxed) { return; }
        let live = self.clone();
        std::thread::spawn(move || {
            let paths: Vec<&String> = shown.iter().map(|(path, _)| path).collect();
            match live.clients.iter().find_map(|client| client.call("/live", json!({ "paths": paths })).ok()) {
                Some(answer) => {
                    let mut moved_any = false;
                    let mut sessions = live.sessions();
                    for item in answer["items"].as_array().into_iter().flatten() {
                        let Some(path) = item["path"].as_str() else { continue };
                        if shown.iter().any(|(shown, now)| shown == path && *now != page::live_links(item)) { moved_any = true; }
                        sessions.insert(path.to_owned(), item.clone());
                    }
                    drop(sessions);
                    live.revision.fetch_add(1, Ordering::Relaxed);
                    if moved_any { moved(); }
                }
                None => *live.silent_until.lock().unwrap() = Some(Instant::now() + SILENCE),
            }
            live.asking.store(false, Ordering::Relaxed);
        });
    }
}
