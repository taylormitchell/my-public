//! What a client has loaded from a workspace, and when it loads it again (see "Store" in `core/README.md`). Sans-IO: `reads`
//! says what a page waits on, the client fetches it through its own transport and hands each answer to `receive`; `load` is
//! that loop over a synchronous `Client`. The store owns the client's `View`: it puts every answer there, applies a write's
//! prediction to it and to the held answers, guards what the prediction touched until the write is done, and settles it.

mod written;
#[cfg(target_arch = "wasm32")]
mod wasm;

use ori_view::View;
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, VecDeque};
pub use written::Written;
use written::Effect;

pub type Result<T> = std::result::Result<T, String>;

/// What the store reads through: one of Ori's API routes, JSON in and out, in this process or over HTTP.
pub trait Client {
    fn call(&self, route: &str, body: Value) -> Result<Value>;
}

/// One answer the store holds, by what it is of.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Resource {
    /// `/get`; also brought along by the path's listing, query or file read.
    Item(String),
    /// `/list` with hidden entries and without query results; a query folder's is its own entries, from its query.
    Listing(String),
    Query(String),
    /// `/fs/read`.
    Content(String),
    Comments(String),
    /// `/view-state`: the disclosure every client shares (DIS-09).
    ViewState,
}

impl Resource {
    pub fn path(&self) -> &str {
        match self {
            Resource::Item(path) | Resource::Listing(path) | Resource::Query(path) | Resource::Content(path) | Resource::Comments(path) => path,
            Resource::ViewState => "",
        }
    }
}

/// A read a page waits on: the resource, the route and body that fetch it, and when it started, which `receive` checks.
#[derive(Clone, Debug)]
pub struct Read {
    pub resource: Resource,
    pub route: &'static str,
    pub body: Value,
    epoch: u64,
    seq: u64,
    /// The entries a targeted read asks for, whose answer `receive` merges into the held one.
    partial: Option<Vec<String>>,
}

/// An answer `receive` took, and whether it merged a targeted read into what was held.
#[derive(Clone, Debug)]
pub struct Taken {
    pub resource: Resource,
    pub merged: bool,
}

/// A page and the disclosure that decides what it loads: its path, its expanded rows (row key to the path whose contents
/// each shows) and how many of its comments it shows, if it shows them.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Page {
    pub path: String,
    pub expanded: BTreeMap<String, String>,
    pub comments: Option<usize>,
}

/// One build of a page: its item, `ori-view`'s rows, the item's field block (a folder or todo), a file's `/fs/read` answer,
/// the shared view state, and the row options the rows were built with, which placement and commands ask against.
#[derive(Clone, Debug, Default)]
pub struct Built {
    pub item: Value,
    pub rows: Vec<Value>,
    /// The tree of the page's regions (`ori-view`'s `screen`), when the options asked for it with `screen`.
    pub screen: Option<ori_view::Node>,
    pub fields: Value,
    pub content: Option<Value>,
    pub view_state: Value,
    pub options: String,
}

#[derive(Clone)]
struct Held {
    answer: Result<Value>,
    /// The store's epoch when the read that brought it started: fresh while it is the store's.
    epoch: u64,
    stamp: u64,
    used: u64,
    limit: Option<usize>,
    /// A targeted read could not be merged, so the next read is a whole one.
    whole: bool,
}

#[derive(Default)]
struct Guard {
    open: usize,
    changed: u64,
}

/// The answers a prediction replaced, each with the stamp it left, so settling takes back only what nothing replaced since.
struct Applied {
    token: Option<u64>,
    replaced: Vec<(Resource, Option<Held>, u64)>,
}

#[derive(Default)]
struct Write {
    guarded: Vec<Resource>,
    applied: Vec<Applied>,
}

/// An epoch bump: another client's change, or this client's write with what it wrote when the client said.
enum Change {
    Other,
    Own(Option<Written>),
}

/// A write between `begin_write` and `finish`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct WriteId(pub u64);

/// Answers beyond this many are dropped, oldest used first, when no shown page needs them.
const CAP: usize = 600;
/// Epoch bumps remembered with what they wrote; an answer older than all of them reads again whole.
const CHANGES: usize = 64;

#[derive(Default)]
pub struct Store {
    view: View,
    held: HashMap<Resource, Held>,
    epoch: u64,
    in_flight: HashMap<Resource, u64>,
    guards: HashMap<Resource, Guard>,
    seq: u64,
    writes: HashMap<WriteId, Write>,
    next_write: u64,
    settling: Vec<(u64, Applied)>,
    clock: u64,
    /// Each epoch bump, newest last, with what the write wrote when the client said (`finish_written`, `wrote`).
    changes: VecDeque<(u64, Change)>,
    /// What a path's item is expected to be before it is read (`hint`), so its contents read beside it.
    hints: HashMap<String, &'static str>,
    /// A client that keeps its own copy and `View` (the web) has answers held here without them put in this one.
    detached: bool,
}

fn is_directory(item: &Value) -> bool {
    item["entryKind"] == "directory" || item["target"]["entryKind"] == "directory"
}

fn has_query(item: &Value) -> bool {
    item["type"] == "query" || item["frontmatter"]["query"].is_string()
}

fn by_path(entries: impl Iterator<Item = Value>) -> HashMap<String, Value> {
    entries.filter_map(|entry| Some((entry["path"].as_str()?.to_owned(), entry))).collect()
}

/// Puts `entries` (paths) in order from what `held` lists and `added`.
fn reordered(held: &Value, order: &Value, added: &Value) -> Value {
    let mut entries = by_path(held.as_array().into_iter().flatten().chain(added.as_array().into_iter().flatten()).cloned());
    order.as_array().into_iter().flatten().filter_map(|path| entries.remove(path.as_str()?)).collect()
}

impl Store {
    pub fn new() -> Store {
        Store::default()
    }

    /// A store that decides what to read and holds the answers for a client that draws from its own copy and `View`; it
    /// cannot `predict`, and takes the client's predictions through `predicted`.
    pub fn detached() -> Store {
        Store { detached: true, ..Store::default() }
    }

    /// The `View` the answers are in, for the `ori-view` calls a client makes against the page it built.
    pub fn view(&self) -> &View {
        &self.view
    }

    /// Holds what `/plugins/commands` answered, which `ori-view` merges into its commands.
    pub fn set_plugins(&mut self, answer: &str) -> Result<()> {
        self.view.put("plugins", "", answer)
    }

    /// Holds what `/config` answered, whose display settings decide how rows show some chips.
    pub fn set_config(&mut self, answer: &str) -> Result<()> {
        self.view.put("config", "", answer)
    }

    fn answer(&self, resource: &Resource) -> Option<&Value> {
        self.held.get(resource)?.answer.as_ref().ok()
    }

    fn values<'a>(&'a self, kind: fn(&Resource) -> bool) -> impl Iterator<Item = (&'a str, &'a Value)> {
        self.held.iter().filter(move |(resource, _)| kind(resource)).filter_map(|(resource, held)| Some((resource.path(), held.answer.as_ref().ok()?)))
    }

    /// What a path's contents need: its item, and once that is known a folder's listing or query (and comments, for a page
    /// that shows them), or a file's text.
    fn contents(&self, path: &str, comments: Option<usize>, wanted: &mut Vec<Resource>) {
        wanted.push(Resource::Item(path.to_owned()));
        let kind = match self.answer(&Resource::Item(path.to_owned())) {
            Some(item) if !is_directory(item) => "file",
            Some(item) if has_query(item) => "query",
            Some(_) => "directory",
            None => match self.hints.get(path) {
                Some(kind) => kind,
                None => return,
            },
        };
        if kind == "file" {
            wanted.push(Resource::Content(path.to_owned()));
            return;
        }
        wanted.push(if kind == "query" { Resource::Query(path.to_owned()) } else { Resource::Listing(path.to_owned()) });
        if comments.is_some() {
            wanted.push(Resource::Comments(path.to_owned()));
        }
    }

    fn wanted(&self, page: &Page) -> Vec<Resource> {
        let mut wanted = vec![Resource::ViewState];
        self.contents(&page.path, page.comments, &mut wanted);
        for path in page.expanded.values() {
            self.contents(path, None, &mut wanted);
        }
        wanted
    }

    fn fresh(&self, resource: &Resource, page: &Page) -> bool {
        self.held.get(resource).is_some_and(|held| matches!(self.effect(resource, held), Effect::None) && (!matches!(resource, Resource::Comments(_)) || held.limit == page.comments))
    }

    /// What the changes since `held` was read did to it: nothing, some of its entries, or all of it.
    fn effect(&self, resource: &Resource, held: &Held) -> Effect {
        if held.epoch == self.epoch {
            return Effect::None;
        }
        if held.whole || self.changes.front().is_none_or(|(epoch, _)| *epoch > held.epoch + 1) {
            return Effect::Whole;
        }
        let mut named = Vec::new();
        for (_, change) in self.changes.iter().filter(|(epoch, _)| *epoch > held.epoch) {
            let written = match change {
                // The view state changes only through its own writes, which forget it.
                Change::Own(_) if *resource == Resource::ViewState => continue,
                Change::Own(written) => written.as_ref(),
                Change::Other => None,
            };
            match written.map(|written| written.effect(resource, held.answer.as_ref().unwrap_or(&Value::Null))) {
                None | Some(Effect::Whole) => return Effect::Whole,
                Some(Effect::Entries(paths)) => named.extend(paths),
                Some(Effect::None) => {}
            }
        }
        named.sort();
        named.dedup();
        if named.is_empty() { Effect::None } else { Effect::Entries(named) }
    }

    fn bump(&mut self, change: Change) {
        self.epoch += 1;
        self.changes.push_back((self.epoch, change));
        if self.changes.len() > CHANGES {
            self.changes.pop_front();
        }
    }

    /// Expects `path`'s item to be `kind` (`directory`, `query` or `file`) until it is read, so a page's contents read
    /// beside it instead of after it.
    pub fn hint(&mut self, path: &str, kind: &str) {
        let kind = match kind {
            "query" => "query",
            "file" => "file",
            _ => "directory",
        };
        self.hints.insert(path.to_owned(), kind);
    }

    fn guarded(&self, resource: &Resource) -> bool {
        self.guards.get(resource).is_some_and(|guard| guard.open > 0)
    }

    /// Whether a read that started at `seq` may still hold `resource`: no write guarding it is open or began or finished since.
    fn current(&self, resource: &Resource, seq: u64) -> bool {
        self.guards.get(resource).is_none_or(|guard| guard.open == 0 && guard.changed <= seq)
    }

    /// Whether the store holds an answer for `resource`, fresh or not.
    pub fn holds(&self, resource: &Resource) -> bool {
        self.answer(resource).is_some()
    }

    /// Whether the store holds an answer for everything `page` needs, fresh or not, so it can be built before it is read again.
    pub fn holds_page(&self, page: &Page) -> bool {
        self.wanted(page).iter().all(|resource| self.holds(resource))
    }

    /// Whether every read the page needs has answered since the last change.
    pub fn ready(&self, page: &Page) -> bool {
        self.wanted(page).iter().all(|resource| self.fresh(resource, page))
    }

    /// The reads `page` waits on that are not held fresh, in flight or guarded by an open write, each marked in flight.
    /// Call again after their answers: what a page needs depends on what its item turns out to be.
    pub fn reads(&mut self, page: &Page) -> Vec<Read> {
        let wanted = self.wanted(page);
        let mut reads = Vec::new();
        for resource in &wanted {
            if self.fresh(resource, page) || self.guarded(resource) || self.in_flight.get(resource) == Some(&self.epoch) {
                continue;
            }
            if let Resource::Item(path) = resource {
                // A listing, query or file read brings its item along, so a known item is not read again on its own.
                let along = [Resource::Listing(path.clone()), Resource::Query(path.clone()), Resource::Content(path.clone())];
                let brought = along.iter().any(|other| wanted.contains(other) && !self.guarded(other) && self.held.get(other).is_none_or(|held| held.answer.is_ok()));
                if brought && (self.answer(resource).is_some() || self.hints.contains_key(path)) {
                    continue;
                }
            }
            let path = resource.path();
            // A listing or query only some of whose entries changed reads just those.
            let partial = match (resource, self.held.get(resource)) {
                (Resource::Listing(_) | Resource::Query(_), Some(held)) if held.answer.is_ok() => match self.effect(resource, held) {
                    Effect::Entries(paths) => Some(paths),
                    _ => None,
                },
                _ => None,
            };
            let (route, mut body) = match resource {
                Resource::Item(_) => ("/get", json!({ "path": path })),
                Resource::Listing(_) => ("/list", json!({ "path": path, "includeHidden": true })),
                Resource::Query(_) => ("/query/get", json!({ "path": path })),
                Resource::Content(_) => ("/fs/read", json!({ "path": path })),
                Resource::Comments(_) => ("/comments/list", json!({ "path": path, "limit": page.comments })),
                Resource::ViewState => ("/view-state", json!({})),
            };
            if let Some(paths) = &partial {
                body["entryPaths"] = json!(paths);
            }
            self.in_flight.insert(resource.clone(), self.epoch);
            reads.push(Read { resource: resource.clone(), route, body, epoch: self.epoch, seq: self.seq, partial });
        }
        reads
    }

    /// Takes a read's answer, unless a write guarding what it reads began since it started or is still open, or a
    /// newer read already answered. A targeted read's answer is merged into what is held, or when it cannot be, the next
    /// read is whole. Answers what it took.
    pub fn receive(&mut self, read: Read, answer: Result<Value>) -> Vec<Taken> {
        if self.in_flight.get(&read.resource) == Some(&read.epoch) {
            self.in_flight.remove(&read.resource);
        }
        let mut taken = Vec::new();
        let mut answer = answer;
        if let (Resource::Listing(_), Ok(listing)) = (&read.resource, &mut answer) {
            if let Some(entries) = listing["entries"].as_array_mut() {
                entries.retain(|entry| entry["isResult"] != true);
            }
        }
        let path = read.resource.path().to_owned();
        if let Ok(value) = &answer {
            let along = match read.resource {
                Resource::Listing(_) => Some(&value["directory"]),
                Resource::Query(_) => Some(&value["query"]),
                Resource::Content(_) => Some(&value["item"]),
                _ => None,
            };
            if let Some(item) = along.filter(|item| item.is_object()).cloned() {
                if self.hold(Resource::Item(path.clone()), Ok(item), read.epoch, read.seq, None) {
                    taken.push(Taken { resource: Resource::Item(path.clone()), merged: false });
                }
            }
        }
        if let (Some(paths), Ok(value)) = (&read.partial, &answer) {
            let held = self.held.get(&read.resource).and_then(|held| Some((held.answer.as_ref().ok()?, held.epoch)));
            let merged = held.and_then(|(held, since)| match read.resource {
                Resource::Listing(_) => written::merge_listing(held, value, paths, &self.written_since(since), &path),
                _ => written::merge_query(held, value, paths),
            });
            let Some(merged) = merged else {
                if let Some(held) = self.held.get_mut(&read.resource) {
                    held.whole = true;
                }
                return taken;
            };
            answer = Ok(merged);
        }
        if let Ok(value) = &answer {
            if let Resource::Query(_) = read.resource {
                let listing = json!({
                    "directory": value["query"], "entries": value["children"], "display": value["display"],
                    "hiddenPaths": value["hiddenPaths"], "filteredPaths": value["filteredPaths"], "truncated": false,
                });
                self.hold(Resource::Listing(path.clone()), Ok(listing), read.epoch, read.seq, None);
            }
        }
        let limit = read.body["limit"].as_u64().map(|limit| limit as usize);
        let listed: Vec<String> = match (&read.resource, &answer) {
            (Resource::Listing(_), Ok(value)) => value["entries"].as_array().into_iter().flatten().filter_map(|entry| entry["path"].as_str().map(str::to_owned)).collect(),
            (Resource::Query(_), Ok(value)) => ["children", "items"].iter().flat_map(|key| value[*key].as_array().into_iter().flatten()).filter_map(|item| item["path"].as_str().map(str::to_owned)).collect(),
            _ => vec![],
        };
        if self.hold(read.resource.clone(), answer, read.epoch, read.seq, limit) {
            taken.push(Taken { resource: read.resource, merged: read.partial.is_some() });
            // An item read before this answer would shadow the entry it lists, which rows prefer: a todo renamed since its
            // row was expanded showed its old title until something read it again. One a page still reads stays until its read lands.
            for path in listed {
                let resource = Resource::Item(path);
                if self.held.get(&resource).is_some_and(|held| held.epoch < read.epoch) && !self.guarded(&resource) && !self.in_flight.contains_key(&resource) {
                    self.held.remove(&resource);
                    self.view.remove("item", resource.path());
                }
            }
        }
        taken
    }

    /// What the writes since `epoch` wrote, for a listing taking their new entries where they placed them.
    fn written_since(&self, epoch: u64) -> Vec<&Written> {
        self.changes.iter().filter(|(at, _)| *at > epoch).filter_map(|(_, change)| match change {
            Change::Own(written) => written.as_ref(),
            Change::Other => None,
        }).collect()
    }

    fn hold(&mut self, resource: Resource, answer: Result<Value>, epoch: u64, seq: u64, limit: Option<usize>) -> bool {
        if !self.current(&resource, seq) || self.held.get(&resource).is_some_and(|held| held.epoch > epoch) {
            return false;
        }
        if let Ok(value) = &answer {
            self.put(&resource, value);
        }
        self.clock += 1;
        let used = self.held.get(&resource).map_or(self.clock, |held| held.used);
        self.held.insert(resource, Held { answer, epoch, stamp: self.clock, used, limit, whole: false });
        true
    }

    /// The answer held for `resource`, fresh or not, for a client that draws from its own copy (a merged targeted read).
    pub fn held(&self, resource: &Resource) -> Option<&Value> {
        self.answer(resource)
    }

    /// Changes whenever the answer held for `resource` does (a read, a prediction, a settle), for a client that keeps a
    /// copy derived from it (iOS's typed listings).
    pub fn stamp(&self, resource: &Resource) -> Option<u64> {
        self.held.get(resource).map(|held| held.stamp)
    }

    /// The error a read of `resource` answered, while it is what the store holds.
    pub fn failure(&self, resource: &Resource) -> Option<&str> {
        self.held.get(resource)?.answer.as_ref().err().map(String::as_str)
    }

    fn put(&mut self, resource: &Resource, value: &Value) {
        if self.detached {
            return;
        }
        let path = resource.path();
        let _ = match resource {
            Resource::Item(_) => self.view.put("item", path, &value.to_string()),
            Resource::Listing(_) => self.view.put("listing", path, &value.to_string()),
            Resource::Query(_) => self.view.put("query", path, &value.to_string()),
            Resource::Content(_) => self.view.put("content", path, &json!({ "body": value["content"], "truncated": value["truncated"], "mediaType": value["mediaType"] }).to_string()),
            Resource::Comments(_) => self.view.put("comments", path, &value.to_string()),
            Resource::ViewState => Ok(()),
        };
    }

    /// Another client changed the workspace: everything held is stale, and each page reads it again on its next build.
    pub fn changed(&mut self) {
        self.bump(Change::Other);
    }

    /// The client wrote outside `begin_write` (nothing it predicted or guarded): what it wrote is stale, as with `finish_written`.
    pub fn wrote(&mut self, written: Option<Written>) {
        self.bump(Change::Own(written));
    }

    /// Drops one answer, such as the view state after the client wrote it, so the next build reads it again.
    pub fn forget(&mut self, resource: &Resource) {
        self.held.remove(resource);
    }

    /// Changes held answers in place (such as live session state put into items), putting the ones `change` changed into the view.
    pub fn patch(&mut self, mut change: impl FnMut(&mut Value) -> bool) {
        let mut changed = Vec::new();
        for (resource, held) in &mut self.held {
            if let Ok(value) = &mut held.answer {
                if *resource != Resource::ViewState && change(value) {
                    changed.push((resource.clone(), value.clone()));
                }
            }
        }
        for (resource, value) in changed {
            self.put(&resource, &value);
            self.clock += 1;
            if let Some(held) = self.held.get_mut(&resource) {
                held.stamp = self.clock;
            }
        }
    }

    pub fn begin_write(&mut self) -> WriteId {
        self.next_write += 1;
        let id = WriteId(self.next_write);
        self.writes.insert(id, Write::default());
        id
    }

    /// Shows what `ori-view` predicts `request` makes of what the store holds (ASY-01) until `write` finishes, and guards
    /// what it touched against reads. Returns the prediction (`View::predict`'s answer).
    pub fn predict(&mut self, write: WriteId, request: &Value) -> Result<Value> {
        if !self.writes.contains_key(&write) {
            return Err("the write has finished".into());
        }
        if self.detached {
            return Err("a detached store takes the client's predictions through `predicted`".into());
        }
        let prediction = self.view.predict(&request.to_string())?;
        let token = self.view.apply(&prediction)?;
        let answer: Value = serde_json::from_str(&prediction).map_err(|error| error.to_string())?;
        self.apply(write, &answer, Some(token));
        Ok(answer)
    }

    /// Applies a prediction the client made itself (`View::predict`'s answer) to what is held until `write` finishes, and
    /// guards what it touched, as `predict` does.
    pub fn predicted(&mut self, write: WriteId, prediction: &Value) -> Result<()> {
        if !self.writes.contains_key(&write) {
            return Err("the write has finished".into());
        }
        self.apply(write, prediction, None);
        Ok(())
    }

    /// Guards `resource` until `write` finishes without predicting it, such as a file whose text the client is saving.
    pub fn guard(&mut self, write: WriteId, resource: Resource) {
        let Some(open) = self.writes.get_mut(&write) else { return };
        self.seq += 1;
        open.guarded.push(resource.clone());
        let guard = self.guards.entry(resource).or_default();
        guard.open += 1;
        guard.changed = self.seq;
    }

    fn apply(&mut self, write: WriteId, answer: &Value, token: Option<u64>) {
        let mut touched = Vec::new();
        for item in answer["items"].as_array().into_iter().flatten() {
            let Some(path) = item["path"].as_str() else { continue };
            let resource = Resource::Item(path.to_owned());
            let epoch = self.held.get(&resource).map_or(0, |held| held.epoch);
            touched.push((resource, Some((item["item"].clone(), epoch))));
        }
        for listing in answer["listings"].as_array().into_iter().flatten() {
            let resource = Resource::Listing(listing["path"].as_str().unwrap_or_default().to_owned());
            let Some(held) = self.held.get(&resource).filter(|held| held.answer.is_ok()) else { continue };
            let mut value = held.answer.clone().unwrap();
            value["entries"] = reordered(&value["entries"], &listing["entries"], &listing["added"]);
            touched.push((resource, Some((value, held.epoch))));
        }
        for query in answer["queries"].as_array().into_iter().flatten() {
            let resource = Resource::Query(query["path"].as_str().unwrap_or_default().to_owned());
            let Some(held) = self.held.get(&resource).filter(|held| held.answer.is_ok()) else { continue };
            let mut value = held.answer.clone().unwrap();
            value["children"] = reordered(&value["children"], &query["children"], &Value::Null);
            value["query"]["frontmatter"]["order"] = query["order"].clone();
            touched.push((resource, Some((value, held.epoch))));
        }
        self.seq += 1;
        let mut applied = Applied { token, replaced: Vec::new() };
        for (resource, next) in touched {
            let previous = self.held.get(&resource).cloned();
            if let Some((value, epoch)) = next {
                self.clock += 1;
                let used = previous.as_ref().map_or(self.clock, |held| held.used);
                self.held.insert(resource.clone(), Held { answer: Ok(value), epoch, stamp: self.clock, used, limit: None, whole: false });
            }
            applied.replaced.push((resource.clone(), previous, self.clock));
            let guard = self.guards.entry(resource.clone()).or_default();
            guard.open += 1;
            guard.changed = self.seq;
            self.writes.get_mut(&write).unwrap().guarded.push(resource);
        }
        self.writes.get_mut(&write).unwrap().applied.push(applied);
    }

    /// The write is done: what it guarded may be read again, everything held is stale, and its predictions settle at the first
    /// build that read the page afresh after it, or at once when it failed.
    pub fn finish(&mut self, write: WriteId, ok: bool) {
        self.finish_written(write, ok, None);
    }

    /// `finish`, saying what the write wrote: what it did not touch stays fresh, and a listing or query only some of whose
    /// entries it wrote reads just those.
    pub fn finish_written(&mut self, write: WriteId, ok: bool, written: Option<Written>) {
        let Some(write) = self.writes.remove(&write) else { return };
        self.seq += 1;
        for resource in write.guarded {
            if let Some(guard) = self.guards.get_mut(&resource) {
                guard.open -= 1;
                guard.changed = self.seq;
            }
        }
        if self.in_flight.is_empty() {
            self.guards.retain(|_, guard| guard.open > 0);
        }
        self.bump(Change::Own(if ok { written } else { None }));
        for applied in write.applied {
            if ok {
                self.settling.push((self.epoch, applied));
            } else {
                self.settle(applied);
            }
        }
    }

    fn settle(&mut self, applied: Applied) {
        if let Some(token) = applied.token {
            self.view.settle(token);
        }
        for (resource, previous, stamp) in applied.replaced.into_iter().rev() {
            if self.held.get(&resource).is_none_or(|held| held.stamp != stamp) {
                continue;
            }
            match previous {
                Some(previous) => drop(self.held.insert(resource, previous)),
                None => drop(self.held.remove(&resource)),
            }
        }
    }

    /// Builds `page` from what is held, with the client's row options (`ori-view`'s `Options`), to which the store adds each
    /// expanded row's load error (`expansionErrors`) and, unless given, the shared closed and opened metadata (`collapsedMetadata`, `expandedMetadata`).
    /// `screen` in the options is the request of `ori-view`'s `screen` (`client`, `ui`): it makes the build answer the tree in `Built::screen`.
    pub fn build(&mut self, page: &Page, mut options: Value) -> Result<Built> {
        let request = options.as_object_mut().and_then(|options| options.remove("screen"));
        let away = options["crossedSymlink"].as_bool().unwrap_or(false);
        let (item, options, wanted) = self.prepare(page, options)?;
        let parse = |text: Result<String>| -> Result<Value> { serde_json::from_str(&text?).map_err(|error| error.to_string()) };
        let (mut answer, screen) = match request {
            Some(request) => {
                let (rows, screen) = self.view.screen_parts(&options, &request.to_string())?;
                (parse(Ok(rows))?, Some(screen))
            }
            None => (parse(self.view.rows(&options))?, None),
        };
        let rows = match answer["rows"].take() {
            Value::Array(rows) => rows,
            _ => Vec::new(),
        };
        let (fields, content) = if is_directory(&item) {
            (parse(self.view.field_block(&item.to_string(), &options, &format!("field:{}", page.path), 0, away))?, None)
        } else {
            (Value::Null, self.answer(&Resource::Content(page.path.clone())).cloned())
        };
        let view_state = self.answer(&Resource::ViewState).cloned().unwrap_or_default();
        self.evict(&wanted);
        Ok(Built { item, rows, screen, fields, content, view_state, options })
    }

    /// `build`'s rows alone, as `ori-view` answers them (`{"rows": [...]}`), for a client that decodes them itself (iOS); with `screen` in the options, `{"rows": [...], "screen": Node}`.
    pub fn rows(&mut self, page: &Page, mut options: Value) -> Result<String> {
        let request = options.as_object_mut().and_then(|options| options.remove("screen"));
        let (_, options, wanted) = self.prepare(page, options)?;
        let rows = match request {
            Some(request) => self.view.screen(&options, &request.to_string())?,
            None => self.view.rows(&options)?,
        };
        self.evict(&wanted);
        Ok(rows)
    }

    /// What a build starts with: the page's item, the row options with the store's additions, and what the page needs.
    fn prepare(&mut self, page: &Page, mut options: Value) -> Result<(Value, String, Vec<Resource>)> {
        let item = match self.held.get(&Resource::Item(page.path.clone())).map(|held| &held.answer) {
            Some(Ok(item)) => item.clone(),
            Some(Err(error)) => return Err(error.clone()),
            None => return Err(format!("{} is not loaded", page.path)),
        };
        self.settle_fresh(page);
        let wanted = self.wanted(page);
        self.clock += 1;
        for resource in &wanted {
            if let Some(held) = self.held.get_mut(resource) {
                held.used = self.clock;
            }
        }
        let mut errors = serde_json::Map::new();
        for path in page.expanded.values() {
            let mut needs = Vec::new();
            self.contents(path, None, &mut needs);
            if let Some(error) = needs.iter().find_map(|resource| self.held.get(resource)?.answer.as_ref().err()) {
                errors.insert(path.clone(), json!(error));
            }
        }
        options["expansionErrors"] = Value::Object(errors);
        let view_state = self.answer(&Resource::ViewState).cloned().unwrap_or_default();
        for key in ["collapsedMetadata", "expandedMetadata"] {
            if options[key].is_null() {
                options[key] = view_state[key].as_array().cloned().map(Value::Array).unwrap_or(json!([]));
            }
        }
        Ok((item, options.to_string(), wanted))
    }

    /// Settles finished writes' predictions once `page` is all fresh after them; `build` does it, and a detached client
    /// calls it after loading.
    pub fn settle_fresh(&mut self, page: &Page) {
        if !self.ready(page) {
            return;
        }
        let epoch = self.epoch;
        let (due, later): (Vec<_>, Vec<_>) = std::mem::take(&mut self.settling).into_iter().partition(|(at, _)| *at <= epoch);
        self.settling = later;
        for (_, applied) in due {
            self.settle(applied);
        }
    }

    fn evict(&mut self, wanted: &[Resource]) {
        if self.held.len() <= CAP {
            return;
        }
        let mut old: Vec<(u64, Resource)> = self.held.iter().filter(|(resource, _)| !wanted.contains(resource) && !self.guarded(resource)).map(|(resource, held)| (held.used, resource.clone())).collect();
        old.sort_by_key(|(used, _)| *used);
        for (_, resource) in old.into_iter().take(self.held.len() - CAP / 2) {
            self.held.remove(&resource);
            match &resource {
                Resource::Item(path) => self.view.remove("item", path),
                Resource::Listing(path) => self.view.remove("listing", path),
                Resource::Query(path) => self.view.remove("query", path),
                Resource::Content(path) => self.view.remove("content", path),
                Resource::Comments(path) => self.view.remove("comments", path),
                Resource::ViewState => {}
            }
        }
    }

    /// Resolves the items rows name (`ori-view`'s `ItemRef`) against what is held, indexing each listing, query and comment
    /// page by entry path the first time a row names it, so a page's rows resolve in time linear in the page.
    pub fn resolver(&self) -> Resolver<'_> {
        Resolver { store: self, index: RefCell::default() }
    }
}

type Index<'a> = HashMap<&'a str, &'a Value>;

pub struct Resolver<'a> {
    store: &'a Store,
    index: RefCell<HashMap<(Resource, &'static str), Index<'a>>>,
}

impl<'a> Resolver<'a> {
    fn find(&self, resource: Resource, key: &'static str, path: &str) -> Option<&'a Value> {
        let mut index = self.index.borrow_mut();
        let store = self.store;
        let entries = index.entry((resource.clone(), key)).or_insert_with(|| {
            let list = store.answer(&resource).and_then(|answer| answer[key].as_array());
            list.into_iter().flatten().filter_map(|entry| Some((entry["path"].as_str()?, entry))).collect()
        });
        entries.get(path).copied()
    }

    /// The whole text of a file the store has read, as a row that shows a file's content draws it.
    pub fn text(&self, path: &str) -> Option<String> {
        let read = self.store.answer(&Resource::Content(path.to_owned()))?;
        if read["truncated"] == true { return None; }
        read["content"].as_str().map(str::to_owned)
    }

    /// The item a row names, from what is held; `given` is the item a field block was built for.
    pub fn resolve(&self, reference: &Value, given: &Value) -> Option<Value> {
        let path = reference["path"].as_str()?;
        let host = reference["host"].as_str().unwrap_or_default().to_owned();
        let entry = || self.find(Resource::Listing(host.clone()), "entries", path);
        let mut item = match reference["src"].as_str()? {
            "store" => self.store.answer(&Resource::Item(path.to_owned()))
                .or_else(|| self.store.values(|resource| matches!(resource, Resource::Listing(_))).find_map(|(_, listing)| listing["entries"].as_array()?.iter().find(|entry| entry["path"] == path)))
                .cloned(),
            "entry" => entry().cloned(),
            "child" => self.find(Resource::Query(host.clone()), "children", path).cloned(),
            "target" => entry().map(|entry| entry["target"].clone()).filter(Value::is_object),
            "result" => self.find(Resource::Query(host.clone()), "items", path).cloned(),
            "comment" => self.find(Resource::Comments(host.clone()), "entries", path).cloned(),
            "given" => Some(given.clone()),
            _ => None,
        }?;
        if let Some(name) = reference["rename"].as_str() {
            item["name"] = json!(name);
            item["title"] = Value::Null;
        }
        Some(item)
    }
}

/// Reads what `page` needs through `client` until it is all held; returns how many reads it made.
pub fn load(store: &mut Store, client: &dyn Client, page: &Page) -> usize {
    let mut count = 0;
    loop {
        let reads = store.reads(page);
        if reads.is_empty() {
            return count;
        }
        for read in reads {
            count += 1;
            let answer = client.call(read.route, read.body.clone());
            store.receive(read, answer);
        }
    }
}
