//! Every call to a workspace runs on its one worker thread, in the order its tabs asked, so the frame never waits on the
//! service and a write never overtakes the one before it. An answer comes back as a closure the window applies, in `poll`, to
//! the tab that asked. The worker also keeps what the workspace's tabs loaded (`Worker::store`, `ori-store`), whose drafts and
//! edits the window changes in the frame its keys arrive (`Service::composer`), and the aliases that let a queued call name an
//! entry by what the window knew when it asked: a path before a rename or move.

use crate::panes::TabId;
use crate::tab::Tab;
use crate::client::{OriClient, Placement};
use crate::live::Live;
use rune::Waker;
use std::collections::HashMap;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

pub struct Worker {
    pub client: Arc<dyn OriClient>,
    /// What `/live` last said about the items' sessions, which every page build puts into the items it holds.
    pub live: Arc<Live>,
    /// What the tabs loaded, which a build reads only where it is missing or stale, and the write the running job makes.
    pub store: ori_store::Store,
    pub write: Option<ori_store::WriteId>,
    /// How many times another client changed the workspace, as the change watcher counts, and as the store last heard.
    pub outside: Arc<AtomicUsize>,
    pub(crate) seen_outside: usize,
    pub(crate) seen_live: usize,
    /// Whether the plugins' commands were asked for, once, so `ori-view` offers them.
    pub(crate) plugins_asked: bool,
    aliases: HashMap<String, String>,
    /// The options the view's rows were last built with, which placement asks against.
    pub options: Option<String>,
    /// The spec those rows were built for: tabs share the worker, so placement rebuilds when another page was built since.
    pub built: Option<String>,
    /// The rows of the last build that show a file's content, by row key with the file's path, which the store reads along with the page.
    pub contents: std::collections::BTreeMap<String, String>,
    early: Option<(Sender<(TabId, Apply)>, Arc<Mutex<Option<Waker>>>)>,
}

impl Worker {
    pub fn new(client: Arc<dyn OriClient>, live: Arc<Live>, outside: Arc<AtomicUsize>) -> Worker {
        Worker { client, live, store: ori_store::Store::new(), write: None, outside, seen_outside: 0, seen_live: 0, plugins_asked: false, aliases: HashMap::new(), options: None, built: None, contents: Default::default(), early: None }
    }

    /// Hands the window an answer before the job ends, such as a predicted build ahead of the write it predicts.
    pub fn show(&self, tab: TabId, apply: impl FnOnce(&mut Tab) + Send + 'static) {
        let Some((sender, waker)) = &self.early else { return };
        if sender.send((tab, Box::new(apply))).is_ok() && let Some(waker) = waker.lock().unwrap().as_ref() { waker(); }
    }

    /// The path an entry has now, given what it was called when the call was queued.
    pub fn resolve(&self, name: &str) -> String {
        let mut name = name;
        while let Some(next) = self.aliases.get(name) { name = next; }
        name.to_owned()
    }

    pub fn resolve_placement(&self, at: &Placement) -> Placement {
        Placement { parent: self.resolve(&at.parent), relative_to: at.relative_to.as_deref().map(|name| self.resolve(name)), position: at.position }
    }

    /// Records that what was called `from` is now at `to`.
    pub fn alias(&mut self, from: &str, to: &str) {
        if from != to { self.aliases.insert(from.to_owned(), to.to_owned()); }
    }
}

type Apply = Box<dyn FnOnce(&mut Tab) + Send>;
type Job = Box<dyn FnOnce(&mut Worker) -> (TabId, Apply) + Send>;

pub struct Service {
    jobs: Sender<Job>,
    done: Receiver<(TabId, Apply)>,
    /// Calls queued whose work has not finished.
    working: Arc<AtomicUsize>,
    waker: Arc<Mutex<Option<Waker>>>,
    /// The worker's drafts and edits (`ori-view`'s compose), which the window's keys change in the frame they happen, and how
    /// many changes to them have asked for a build, so a build that read them before the last such change is dropped.
    pub composer: ori_view::Composer,
    pub composed: Arc<AtomicU64>,
}

impl Service {
    /// Starts the worker; `waker` (set once the window runs) wakes the window when an answer lands.
    pub fn start(client: Arc<dyn OriClient>, live: Arc<Live>, outside: Arc<AtomicUsize>, waker: Arc<Mutex<Option<Waker>>>) -> Service {
        let (jobs, queue) = channel::<Job>();
        let (finished, done) = channel::<(TabId, Apply)>();
        let working = Arc::new(AtomicUsize::new(0));
        let left = working.clone();
        let wake = waker.clone();
        let (handle, composer) = std::sync::mpsc::sync_channel(1);
        std::thread::spawn(move || {
            let mut worker = Worker::new(client, live, outside);
            worker.early = Some((finished.clone(), waker.clone()));
            let _ = handle.send(worker.store.view().composer());
            for job in queue {
                let apply = job(&mut worker);
                if finished.send(apply).is_err() { return; }
                left.fetch_sub(1, Ordering::Relaxed);
                if let Some(waker) = waker.lock().unwrap().as_ref() { waker(); }
            }
        });
        let composer = composer.recv().expect("the worker gives its composer");
        Service { jobs, done, working, waker: wake, composer, composed: Arc::default() }
    }

    /// Wakes the window after `ms`, so a frame can show what only appears once a call has taken that long.
    pub fn wake_after(&self, ms: u64) {
        let waker = self.waker.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(ms));
            if let Some(waker) = waker.lock().unwrap().as_ref() { waker(); }
        });
    }

    /// Whether every queued call has finished on the worker; their answers may still wait for `take`.
    pub fn idle(&self) -> bool { self.working.load(Ordering::Relaxed) == 0 }

    /// Queues `work` behind every earlier call; `apply` gets its answer, and how long the work took in ms, on the window's thread,
    /// if the tab `tab` is still open.
    pub fn run<T: Send + 'static>(&self, tab: TabId, work: impl FnOnce(&mut Worker) -> T + Send + 'static, apply: impl FnOnce(&mut Tab, T, f64) + Send + 'static) {
        let job: Job = Box::new(move |worker| {
            let start = std::time::Instant::now();
            let answer = work(worker);
            let ms = start.elapsed().as_secs_f64() * 1000.0;
            (tab, Box::new(move |t: &mut Tab| apply(t, answer, ms)))
        });
        self.working.fetch_add(1, Ordering::Relaxed);
        let _ = self.jobs.send(job);
    }

    /// The answers that arrived since the last call, in the order their calls were queued, with the tab each is for.
    pub fn take(&self) -> Vec<(TabId, Apply)> { self.done.try_iter().collect() }
}
