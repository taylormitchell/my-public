//! Random sessions: a small random workspace and a random sequence of user actions, sent through the calls the clients make
//! (`Host::route` for writes, `ori_store` for what a client holds, `View::commands` for the plan a command sends,
//! `View::creation` and `ori_view::draft` for where a draft goes and what leaving it creates), checked after every step against
//! the standing rules. The rules are stated against facts on disk, not against the current spec, and change only by Taylor's
//! decision (`areas/dev/research-testing-that-would-catch-ori-and-app-bugs-automatically`):
//!
//! 1. SAFETY: Remove, Delete, Cut and Move of a row that is not a physical child of the page (a query match, a link, a row
//!    living elsewhere) leave the target's own files unchanged (ORI-212, ORI-213).
//! 2. CONSERVATION: no text or todo is lost, wherever it ends up (workspace or trash), except by an edit of that text.
//! 3. UNDO: undo restores the live tree as it was before the action, and redo puts the action back.
//! 4. PLACEMENT: an item created from a draft lands where the core placed the draft.
//! 5. CUT/PASTE: what Cut took out of the workspace is back after Paste.
//! 6. AVAILABLE: a command the core says is available is not refused by the engine.
//!
//! Also: row keys are unique, every item row's path exists, and every item row of the screen tree has one glyph.
//!
//! `cargo test -p ori-host --test sessions` runs 64 sessions from seed 1; the nightly (`NIGHTLY_CHECKS` set) runs 500 from each
//! of six seeds that change daily, within a 240 s budget. `ORI_PROPERTY_SEED` (the first seed), `ORI_PROPERTY_SEEDS`,
//! `ORI_PROPERTY_CASES` (per seed) and `ORI_PROPERTY_BUDGET` (seconds) override them. A failure prints
//! the shrunk session as JSON; `ORI_PROPERTY_REPLAY='<json>'` runs that one session and prints each step. `STATS=<file>`
//! appends what each step did, for coverage. A failing session worth keeping goes in `SAVED`.
use ori_host::Host;
use ori_store::{load, Client, Page, Store};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestError, TestRng, TestRunner};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

const TODAY: &str = "2026-12-14";
const TZ: &str = "America/Toronto";
const QUERIES: [&str; 2] = ["Today", "Recent"];

/// Sessions that once failed, run before the random ones.
const SAVED: &[&str] = &[
    // Backspace on a match of a query that selects on nothing removable deleted the todo (fixed in 1b869c8ca3).
    r#"{"workspace":{"folders":[{"todos":[false],"texts":0,"nested":false}],"links":[],"list":true},"actions":[{"Goto":3},"Remove"]}"#,
    // A folder expanded directly and through a link listed its rows twice under the same keys.
    r#"{"workspace":{"folders":[{"todos":[],"texts":2,"nested":false}],"links":[[1,0]],"list":false},"actions":["Expand",{"Cursor":5},"Expand"]}"#,
    // Seeds 101 and 404 (2026-12-14): a draft beside a row whose path a Recent match also shows; the model looked up the wrong row.
    r#"{"workspace":{"folders":[{"todos":[false,false,false],"texts":0,"nested":true},{"todos":[],"texts":0,"nested":false}],"links":[],"list":false},"actions":["Expand",{"Create":{"below":true,"todo":true,"empty":false,"enter":false}},{"Create":{"below":true,"todo":false,"empty":false,"enter":false}},{"Cursor":0},{"Cursor":6},"Cut",{"Create":{"below":false,"todo":false,"empty":false,"enter":false}}]}"#,
    r#"{"workspace":{"folders":[{"todos":[],"texts":0,"nested":false}],"links":[[1,0]],"list":false},"actions":[{"Cursor":5},"Expand","Cut",{"Create":{"below":false,"todo":false,"empty":false,"enter":false}},{"Create":{"below":false,"todo":false,"empty":false,"enter":false}},{"Cursor":14},"Paste",{"Create":{"below":false,"todo":true,"empty":false,"enter":false}},{"Cursor":7},{"Create":{"below":false,"todo":false,"empty":false,"enter":false}}]}"#,
    // Seed 303: Undo, then a Move that changes nothing, then Redo; every client drops Redo after any write.
    r#"{"workspace":{"folders":[{"todos":[],"texts":0,"nested":false},{"todos":[],"texts":0,"nested":true}],"links":[],"list":false},"actions":[{"Goto":3},"Cut","Undo",{"MoveTo":2},"Redo"]}"#,
    // Undo of pasting a cut link conflicted (fixed in changeset 26610).
    r#"{"workspace":{"folders":[{"todos":[],"texts":0,"nested":false}],"links":[[1,0]],"list":false},"actions":["Cut","Paste","Undo"]}"#,
];

struct HostClient<'a>(&'a Host);
impl Client for HostClient<'_> {
    fn call(&self, route: &str, body: Value) -> Result<Value, String> {
        post(self.0, route, body)
    }
}

fn post(host: &Host, path: &str, body: Value) -> Result<Value, String> {
    match host.route(path, &body, Some("sessions")) {
        Some(Ok(reply)) => Ok(reply.body),
        Some(Err(failure)) => Err(failure.error.to_string()),
        None => Err(format!("{path} not served")),
    }
}

fn ok(result: &Result<Value, String>) -> String {
    match result {
        Ok(_) => "ok".into(),
        Err(error) => format!("refused: {error}"),
    }
}

// ---------- what a session is ----------

#[derive(Clone, Debug, Serialize, Deserialize)]
struct FolderSpec {
    /// One todo each; true is due today, so `Today` matches it.
    todos: Vec<bool>,
    texts: u8,
    nested: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct WsSpec {
    folders: Vec<FolderSpec>,
    /// (placed in that folder, or the root past the last; target, any entry by index)
    links: Vec<(u8, u8)>,
    /// Every page in the list layout instead of the document layout, the default.
    #[serde(default)]
    list: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
enum Action {
    Goto(u8),
    Cursor(u8),
    /// Expands or collapses the cursor row in place.
    Expand,
    /// dd
    Cut,
    /// Backspace
    Remove,
    /// Cmd+Backspace
    Delete,
    Complete,
    /// A draft above or below the cursor row, typed (or left empty) and left by Enter or Escape.
    Create { below: bool, todo: bool, empty: bool, enter: bool },
    /// A todo's title, or a text item's text.
    Edit,
    /// A link below the cursor row to an entry, by index.
    Link(u8),
    MoveTo(u8),
    Paste,
    Undo,
    Redo,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Session {
    workspace: WsSpec,
    actions: Vec<Action>,
}

fn session_strategy() -> impl Strategy<Value = Session> {
    let folder = (prop::collection::vec(any::<bool>(), 0..4), 0u8..3, any::<bool>()).prop_map(|(todos, texts, nested)| FolderSpec { todos, texts, nested });
    let workspace = (prop::collection::vec(folder, 1..4), prop::collection::vec((0u8..4, 0u8..12), 0..3), prop::bool::weighted(0.25)).prop_map(|(folders, links, list)| WsSpec { folders, links, list });
    let action = prop_oneof![
        2 => (0u8..8).prop_map(Action::Goto),
        3 => (0u8..16).prop_map(Action::Cursor),
        2 => Just(Action::Expand),
        3 => Just(Action::Cut),
        2 => Just(Action::Remove),
        1 => Just(Action::Delete),
        2 => Just(Action::Complete),
        3 => (any::<bool>(), any::<bool>(), prop::bool::weighted(0.2), any::<bool>()).prop_map(|(below, todo, empty, enter)| Action::Create { below, todo, empty, enter }),
        2 => Just(Action::Edit),
        1 => (0u8..16).prop_map(Action::Link),
        2 => (0u8..8).prop_map(Action::MoveTo),
        2 => Just(Action::Paste),
        2 => Just(Action::Undo),
        1 => Just(Action::Redo),
    ];
    (workspace, prop::collection::vec(action, 1..25)).prop_map(|(workspace, actions)| Session { workspace, actions })
}

// ---------- the workspace on disk ----------

fn walk(root: &Path, dir: &Path, out: &mut BTreeMap<String, String>) {
    let Ok(read) = std::fs::read_dir(dir) else { return };
    for entry in read.flatten() {
        let path = entry.path();
        let rel = path.strip_prefix(root).unwrap().to_string_lossy().to_string();
        if rel == ".ori/cache" || rel == ".ori/agent-activity" || rel.starts_with(".ori/cache/") {
            continue;
        }
        let meta = std::fs::symlink_metadata(&path).unwrap();
        if meta.file_type().is_symlink() {
            out.insert(rel, format!("-> {}", std::fs::read_link(&path).unwrap().display()));
        } else if meta.is_dir() {
            out.insert(rel, "dir".into());
            walk(root, &path, out);
        } else {
            out.insert(rel, format!("{:x}", Sha256::digest(std::fs::read(&path).unwrap())));
        }
    }
}

/// The live workspace: everything but the engine's own `.ori/` folder (trash, history, caches).
fn tree(root: &Path) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    walk(root, root, &mut out);
    out.retain(|k, _| k != ".ori" && !k.starts_with(".ori/"));
    out
}

/// Text contents and todo ids, in the workspace and, unless `live_only`, in the trash.
fn survivors(root: &Path, live_only: bool) -> BTreeSet<String> {
    fn go(root: &Path, dir: &Path, live_only: bool, out: &mut BTreeSet<String>) {
        let Ok(read) = std::fs::read_dir(dir) else { return };
        for entry in read.flatten() {
            let path = entry.path();
            let rel = path.strip_prefix(root).unwrap().to_string_lossy().to_string();
            let engine_own = rel == ".ori" || rel.starts_with(".ori/");
            if engine_own && (live_only || !(rel == ".ori" || rel.starts_with(".ori/trash"))) {
                continue;
            }
            let meta = std::fs::symlink_metadata(&path).unwrap();
            if meta.is_dir() {
                go(root, &path, live_only, out);
            } else if meta.is_file() {
                let text = std::fs::read_to_string(&path).unwrap_or_default();
                if path.file_name().unwrap() == ".ori.json" {
                    if let Some(id) = serde_json::from_str::<Value>(&text).ok().and_then(|v| v["id"].as_str().map(str::to_string)) {
                        out.insert(format!("id:{id}"));
                    }
                } else if rel.ends_with(".md") {
                    out.insert(format!("text:{text}"));
                }
            }
        }
    }
    let mut out = BTreeSet::new();
    go(root, root, live_only, &mut out);
    out
}

/// The item's own files under `rel` (not its metadata or links), by path under `rel`.
fn body_files(root: &Path, rel: &str) -> Option<BTreeMap<String, String>> {
    let base = root.join(rel);
    let meta = std::fs::symlink_metadata(&base).ok()?;
    let mut files = BTreeMap::new();
    if meta.is_file() {
        files.insert(String::new(), format!("{:x}", Sha256::digest(std::fs::read(&base).ok()?)));
        return Some(files);
    }
    walk(&base, &base, &mut files);
    files.retain(|k, v| !k.ends_with(".ori.json") && !v.starts_with("-> "));
    Some(files)
}

/// The entries a link can point at: folders, todos and text items of the live workspace.
fn entries(root: &Path) -> Vec<String> {
    tree(root).into_iter().filter(|(k, v)| (v == "dir" || k.ends_with(".md")) && !k.split('/').any(|part| part.starts_with('.'))).map(|(k, _)| k).collect()
}

// ---------- the screen tree ----------

fn count_glyphs(v: &Value) -> usize {
    match v {
        Value::Object(m) => usize::from(m.get("component").and_then(Value::as_str) == Some("glyph")) + m.values().map(count_glyphs).sum::<usize>(),
        Value::Array(a) => a.iter().map(count_glyphs).sum(),
        _ => 0,
    }
}

fn find_rows(v: &Value, keys: &BTreeSet<String>, out: &mut BTreeMap<String, usize>) {
    match v {
        Value::Object(m) => {
            if let Some(k) = m.get("key").and_then(Value::as_str).filter(|k| keys.contains(*k)) {
                if m.get("component").is_some() {
                    out.insert(k.to_string(), count_glyphs(v));
                    return;
                }
            }
            m.values().for_each(|c| find_rows(c, keys, out));
        }
        Value::Array(a) => a.iter().for_each(|c| find_rows(c, keys, out)),
        _ => {}
    }
}

fn glyph_problem(rows: &[Value], screen: Option<&ori_view::Node>) -> Option<String> {
    let tree = serde_json::to_value(screen?).ok()?;
    let keys: BTreeSet<String> = rows.iter().filter(|r| r["kind"] == "item").filter_map(|r| r["key"].as_str().map(str::to_string)).collect();
    let mut found = BTreeMap::new();
    find_rows(&tree, &keys, &mut found);
    found.into_iter().find(|(_, n)| *n != 1).map(|(k, n)| format!("GLYPH: row {k} has {n} glyphs in the screen tree"))
}

// ---------- the client ----------

struct Sim {
    root: PathBuf,
    host: Host,
    store: Store,
    pages: Vec<String>,
    page: usize,
    cursor: usize,
    rows: Vec<Value>,
    layout: &'static str,
    /// Expanded rows by key, with the path each shows.
    expanded: BTreeMap<String, String>,
    options: String,
    /// The live tree before the latest undoable action, while undo has not run since.
    undo_base: Option<BTreeMap<String, String>>,
    /// After an undo: the receipt that redoes it and the live tree redo must give back.
    redo: Option<(Value, BTreeMap<String, String>)>,
    clipboard: Vec<Value>,
    cut_lost: BTreeSet<String>,
    counter: usize,
    log: Vec<String>,
}

fn page_options(path: &str, layout: &str, expanded: &BTreeMap<String, String>) -> Value {
    json!({"mode":"page","path":path,"today":TODAY,"layout":layout,"expandedRows":expanded.keys().collect::<Vec<_>>(),"expandedMetadataFields":[],"revealedCollections":[],"collapsedHeadings":[],"groupings":{},"todoProperties":true,"scoped":true,"crossedSymlink":false,"selectionActive":false,"selectionRowKeys":[],"showHidden":false,"zoomStack":[],
        "screen": {"client": {"platform": "desktop", "input": "pointer"}, "ui": {"metadataFlipped": false}}})
}

fn stat(line: &str) {
    if let Ok(path) = std::env::var("STATS") {
        use std::io::Write;
        let _ = writeln!(std::fs::OpenOptions::new().create(true).append(true).open(path).unwrap(), "{line}");
    }
}

/// Where a row's draft or paste lands, as the placement routes take it.
fn placement(spot: &Value) -> Value {
    let mut body = json!({"parentPath": spot["directoryPath"], "position": spot["position"]});
    if !spot["relativeTo"].is_null() {
        body["relativeTo"] = spot["relativeTo"].clone();
    }
    body
}

impl Sim {
    fn build(spec: &WsSpec, id: usize) -> Sim {
        let scratch = if Path::new("/dev/shm").is_dir() { PathBuf::from("/dev/shm") } else { std::env::temp_dir() };
        let root = scratch.join(format!("ori-sessions-{}-{id}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let host = Host::open(&root).unwrap();
        let make = |path: &str, body: Value| post(&host, path, body).unwrap();
        let mut entries: Vec<String> = vec![];
        let mut pages = vec![String::new()];
        for (i, folder) in spec.folders.iter().enumerate() {
            let name = format!("F{i}");
            make("/directory/create", json!({"parentPath": "", "title": name}));
            pages.push(name.clone());
            entries.push(name.clone());
            for (j, due) in folder.todos.iter().enumerate() {
                let mut body = json!({"parentPath": name, "title": format!("todo {i}-{j}"), "asOf": TODAY, "timeZone": TZ});
                if *due {
                    body["schedule"] = json!({"by": TODAY});
                }
                entries.push(make("/todo/create", body)["path"].as_str().unwrap().to_string());
            }
            if folder.texts > 0 {
                let texts: Vec<String> = (0..folder.texts).map(|k| format!("text body {i}-{k}")).collect();
                make("/file/create-many", json!({"parentPath": name, "texts": texts, "position": "end"}));
            }
            if folder.nested {
                let sub = make("/directory/create", json!({"parentPath": name, "title": format!("Sub{i}")}));
                pages.push(sub["path"].as_str().unwrap().to_string());
                entries.push(sub["path"].as_str().unwrap().to_string());
                let deep = make("/todo/create", json!({"parentPath": sub["path"], "title": format!("deep {i}"), "asOf": TODAY, "timeZone": TZ, "schedule": {"by": TODAY}}));
                make("/file/create-many", json!({"parentPath": deep["path"], "texts": [format!("deep text {i}")], "position": "end"}));
            }
        }
        make("/query/create", json!({"parentPath": "", "title": "Today", "fields": {"query": "type:todo owned:false due<=today -status:done"}}));
        make("/query/create", json!({"parentPath": "", "title": "Recent", "fields": {"query": "type:todo"}}));
        pages.extend(QUERIES.map(String::from));
        for (n, (at, target)) in spec.links.iter().enumerate() {
            let parent = if (*at as usize) < spec.folders.len() { format!("F{at}") } else { String::new() };
            let target = entries[*target as usize % entries.len()].clone();
            let _ = post(&host, "/symlink/create", json!({"parentPath": parent, "targetPath": target, "name": format!("lnk{n}")}));
        }
        let mut sim = Sim { root, host, store: Store::new(), pages, page: 0, cursor: 0, rows: vec![], layout: if spec.list { "list" } else { "document" }, expanded: BTreeMap::new(), options: String::new(), undo_base: None, redo: None, clipboard: vec![], cut_lost: BTreeSet::new(), counter: 0, log: vec![] };
        sim.refresh().unwrap();
        sim
    }

    fn page_path(&self) -> String {
        self.pages[self.page].clone()
    }

    fn on_query(&self) -> bool {
        QUERIES.contains(&self.page_path().as_str())
    }

    /// Reloads the page as a client does after a write, and checks its rows.
    fn refresh(&mut self) -> Result<(), String> {
        self.store.changed();
        if !self.page_path().is_empty() && std::fs::symlink_metadata(self.root.join(self.page_path())).is_err() {
            self.page = 0;
            self.cursor = 0;
        }
        let path = self.page_path();
        let page = Page { path: path.clone(), expanded: self.expanded.clone(), comments: None };
        load(&mut self.store, &HostClient(&self.host), &page);
        let built = self.store.build(&page, page_options(&path, self.layout, &self.expanded))?;
        let glyphs = glyph_problem(&built.rows, built.screen.as_ref());
        self.rows = built.rows.into_iter().filter(|r| matches!(r["kind"].as_str(), Some("item" | "text-item"))).collect();
        self.options = built.options;
        self.cursor = self.cursor.min(self.rows.len().saturating_sub(1));
        if let Some(problem) = glyphs {
            return Err(problem);
        }
        let mut seen = BTreeSet::new();
        for row in &self.rows {
            let key = row["key"].as_str().unwrap_or("").to_string();
            if !seen.insert(key.clone()) {
                return Err(format!("ROWS: duplicate row key {key}"));
            }
            if let Some(p) = row["entryPath"].as_str().filter(|p| !p.is_empty()) {
                if std::fs::symlink_metadata(self.root.join(p)).is_err() {
                    return Err(format!("ROWS: row {key} names {p}, which does not exist"));
                }
            }
        }
        Ok(())
    }

    fn commands(&self, key: &str) -> Value {
        let request = json!({"keys": [key], "client": {"platform": "desktop", "input": "pointer"}});
        serde_json::from_str(&self.store.view().commands(&self.options, &request.to_string()).unwrap()).unwrap()
    }

    fn available(commands: &Value, id: &str) -> bool {
        commands["commands"].as_array().unwrap().iter().any(|c| c["id"] == id && c["available"] == true)
    }

    fn creation(&self, request: Value) -> Value {
        serde_json::from_str(&self.store.view().creation(&self.options, &request.to_string()).unwrap()).unwrap()
    }

    fn row(&self) -> Option<Value> {
        self.rows.get(self.cursor).cloned()
    }

    fn latest_receipt(&self) -> Value {
        post(&self.host, "/history/latest", json!({})).map(|latest| latest["receipt"]["id"].clone()).unwrap_or(Value::Null)
    }

    /// The path whose own files a Remove, Delete, Cut or Move of this row must leave alone: the target of a match, a link
    /// or a row that lives outside the page's folder.
    fn protected_target(&self, row: &Value) -> Option<String> {
        let page = self.page_path();
        let path = row["entryPath"].as_str().filter(|p| !p.is_empty())?.to_string();
        if !row["resultOf"].is_null() {
            return Some(path);
        }
        if row["symlink"] == true {
            let real = std::fs::canonicalize(self.root.join(&path)).ok()?;
            let root = std::fs::canonicalize(&self.root).ok()?;
            return real.strip_prefix(&root).ok().map(|p| p.to_string_lossy().to_string());
        }
        let inside = |dir: &str| page.is_empty() || dir == page || dir.starts_with(&format!("{page}/"));
        match row["directoryPath"].as_str() {
            Some(dir) if !inside(dir) => Some(path),
            _ => None,
        }
    }

    fn class(&self, row: &Value) -> &'static str {
        if !row["resultOf"].is_null() {
            "match"
        } else if row["symlink"] == true {
            "link"
        } else if self.protected_target(row).is_some() {
            "elsewhere"
        } else {
            "child"
        }
    }

    /// Runs one action and checks the rules after it.
    fn step(&mut self, action: &Action) -> Result<(), String> {
        self.counter += 1;
        let before_tree = tree(&self.root);
        let mut before_survivors = survivors(&self.root, false);
        let before_live = survivors(&self.root, true);
        let before_receipt = self.latest_receipt();
        let mutated;
        let mut protected: Option<(String, Option<BTreeMap<String, String>>, String)> = None;
        match action {
            Action::Goto(i) => {
                // Past the last page are the query pages again, so matches come up as often as children.
                let (i, n) = (*i as usize, self.pages.len());
                self.page = if i < n { i } else { n - QUERIES.len() + i % QUERIES.len() };
                self.cursor = 0;
                self.expanded.clear();
                return self.refresh();
            }
            Action::Expand => {
                let Some(row) = self.row() else { return Ok(()) };
                if row["expandable"] != true {
                    return Ok(());
                }
                let key = row["key"].as_str().unwrap().to_string();
                let path = if row["symlink"] == true { self.protected_target(&row) } else { row["entryPath"].as_str().map(str::to_string) };
                let Some(path) = path else { return Ok(()) };
                if self.expanded.remove(&key).is_none() {
                    self.expanded.insert(key.clone(), path);
                }
                self.log.push(format!("Expand {key} -> {}", self.expanded.contains_key(&key)));
                stat(&format!("Expand {}", self.class(&row)));
                return self.refresh();
            }
            Action::Cursor(i) => {
                if !self.rows.is_empty() {
                    self.cursor = *i as usize % self.rows.len();
                }
                return Ok(());
            }
            Action::Cut | Action::Remove | Action::Delete => {
                let Some(row) = self.row() else { return Ok(()) };
                let key = row["key"].as_str().unwrap().to_string();
                let commands = self.commands(&key);
                let (id, plan, command) = match action {
                    Action::Cut => ("item.cut", &commands["delete"], "Cut"),
                    Action::Remove => ("item.remove", &commands["remove"], "Remove"),
                    _ => ("item.delete", &commands["delete"], "Delete"),
                };
                if !Self::available(&commands, id) || plan.is_null() {
                    return Ok(());
                }
                let target = self.protected_target(&row);
                stat(&format!("{command} on {} {}", self.class(&row), plan["effects"]));
                protected = target.map(|p| (p.clone(), body_files(&self.root, &p), format!("{command} of row {key}")));
                let rows = plan["rows"].clone();
                let result = post(&self.host, "/view/remove", json!({"rows": rows, "command": command, "asOf": TODAY, "timeZone": TZ}));
                self.log.push(format!("{command} row {key} plan {rows} -> {}", ok(&result)));
                let reply = result.map_err(|e| format!("AVAILABLE: {id} was available but the engine refused: {e}"))?;
                mutated = true;
                if matches!(action, Action::Cut) {
                    self.clipboard = rows.as_array().into_iter().flatten().filter_map(|r| {
                        if let Some(p) = r["unmatch"]["path"].as_str() {
                            return Some(json!({"kind": "entry", "path": p, "targetPath": p, "paste": "link"}));
                        }
                        let p = r["delete"].as_str()?;
                        let record = reply["records"].as_array()?.iter().find(|record| record["originalPath"] == p)?;
                        Some(json!({"kind": "cut-entry", "recordId": record["id"]}))
                    }).collect();
                    self.cut_lost = before_live.difference(&survivors(&self.root, true)).cloned().collect();
                }
            }
            Action::Complete => {
                let Some(row) = self.row() else { return Ok(()) };
                let Some(display) = row["todo"]["display"].as_str() else { return Ok(()) };
                let path = if row["symlink"] == true {
                    let Some(target) = self.protected_target(&row) else { return Ok(()) };
                    target
                } else {
                    row["entryPath"].as_str().unwrap().to_string()
                };
                let result = post(&self.host, "/todo/complete", json!({"path": path, "completed": display != "done", "asOf": TODAY, "timeZone": TZ}));
                self.log.push(format!("Complete {path} -> {}", ok(&result)));
                result.map_err(|e| format!("AVAILABLE: complete refused: {e}"))?;
                mutated = true;
            }
            Action::Create { below, todo, empty, enter } => {
                let Some(row) = self.row() else { return Ok(()) };
                let key = row["key"].as_str().unwrap().to_string();
                let command = if *below { "item.insert-below" } else { "item.insert-above" };
                let spot = self.creation(json!({"kind": "insertion", "command": command, "keys": [key]}));
                if spot.is_null() || matches!(spot["type"].as_str(), Some("symlink" | "session-link")) {
                    return Ok(());
                }
                let kind = if *todo { "todo" } else { spot["type"].as_str().unwrap_or("text") };
                let label = if *empty { String::new() } else { format!("new{}", self.counter) };
                let draft = json!({"id": "draft", "anchor": {"directoryPath": spot["directoryPath"], "relativeTo": spot["relativeTo"], "position": spot["position"]}, "depth": spot["depth"], "type": kind, "text": label, "untouched": spot["untouched"] == true});
                let policy = json!({"flat": self.layout != "document"});
                let event = if *enter { json!({"event": "enter", "draft": draft, "caret": label.len(), "policy": policy, "nextId": "next"}) } else { json!({"event": "exit", "draft": draft, "policy": policy}) };
                let answer: Value = serde_json::from_str(&ori_view::draft(&event.to_string())?).unwrap();
                self.log.push(format!("Create {command} {kind} {label:?} enter={enter} at {} -> {}", placement(&spot), answer["kind"]));
                stat(&format!("Create {kind} empty={empty} enter={enter} -> {}", answer["kind"]));
                if answer["kind"] != "submit" {
                    return Ok(());
                }
                let submit = &answer["submit"];
                let mut body = placement(&submit["anchor"]);
                let result = if submit["type"] == "todo" {
                    body["title"] = submit["text"].clone();
                    body["asOf"] = json!(TODAY);
                    body["timeZone"] = json!(TZ);
                    // As the desktop does for every todo: the view it is made in, which makes it a match beside a query's results.
                    let view = self.creation(json!({"kind": "view", "directoryPath": submit["anchor"]["directoryPath"], "relativeTo": submit["anchor"]["relativeTo"]}));
                    if !view.is_null() {
                        body["view"] = view;
                    }
                    post(&self.host, "/todo/create", body)
                } else {
                    body["texts"] = json!([submit["text"]]);
                    post(&self.host, "/file/create-many", body)
                };
                self.log.push(format!("  created -> {}", ok(&result)));
                result.map_err(|e| format!("AVAILABLE: create refused: {e}"))?;
                mutated = true;
                // The continuation Enter opens is untouched; leaving it creates nothing (EDT-06).
                if !answer["next"].is_null() {
                    let exit = json!({"event": "exit", "draft": answer["next"], "policy": policy});
                    let left: Value = serde_json::from_str(&ori_view::draft(&exit.to_string())?).unwrap();
                    if left["kind"] != "close" {
                        return Err(format!("DRAFT: leaving an untouched continuation does {left}"));
                    }
                }
                let keys_before: Vec<Value> = self.rows.iter().map(|r| r["key"].clone()).collect();
                self.refresh()?;
                if !self.on_query() {
                    let new: Vec<usize> = self.rows.iter().enumerate().filter(|(_, r)| !keys_before.contains(&r["key"])).map(|(i, _)| i).collect();
                    // The draft opened beside the cursor row; another row can show the same path (a query match of the same todo).
                    let anchor = spot["relativeTo"].as_str().and_then(|_| self.rows.iter().position(|r| r["key"] == key.as_str()));
                    // Below an expanded row is after the rows it reveals.
                    let after = |at: usize| (at + 1..self.rows.len()).find(|&i| self.rows[i]["depth"].as_u64() <= self.rows[at]["depth"].as_u64() || new.contains(&i)).unwrap_or(self.rows.len());
                    match (new.as_slice(), anchor, spot["position"].as_str()) {
                        ([n], Some(at), Some("below")) if *n != after(at) => return Err(format!("PLACEMENT: draft below row {at} was created at row {n}")),
                        ([n], Some(at), Some("above")) if *n + 1 != at => return Err(format!("PLACEMENT: draft above row {at} was created at row {n}")),
                        ([], _, _) if spot["depth"] == 0 => return Err("PLACEMENT: the created item is not a row of the page".into()),
                        _ => {}
                    }
                }
            }
            Action::Edit => {
                let Some(row) = self.row() else { return Ok(()) };
                let Some(path) = row["entryPath"].as_str().filter(|_| row["symlink"] != true).map(str::to_string) else { return Ok(()) };
                let text = format!("edited {}", self.counter);
                let result = if row["todo"].is_object() {
                    post(&self.host, "/rename", json!({"path": path, "title": text}))
                } else if path.ends_with(".md") && self.root.join(&path).is_file() {
                    before_survivors.remove(&format!("text:{}", std::fs::read_to_string(self.root.join(&path)).unwrap()));
                    post(&self.host, "/fs/write", json!({"path": path, "content": format!("{text}\n")}))
                } else {
                    return Ok(());
                };
                self.log.push(format!("Edit {path} -> {}", ok(&result)));
                stat("Edit");
                result.map_err(|e| format!("AVAILABLE: edit refused: {e}"))?;
                mutated = true;
            }
            Action::Link(i) => {
                let Some(row) = self.row() else { return Ok(()) };
                let spot = self.creation(json!({"kind": "insertion", "command": "item.insert-below", "keys": [row["key"]]}));
                let targets = entries(&self.root);
                if spot.is_null() || targets.is_empty() {
                    return Ok(());
                }
                let mut body = placement(&spot);
                body["targetPath"] = json!(targets[*i as usize % targets.len()]);
                let result = post(&self.host, "/symlink/create", body.clone());
                self.log.push(format!("Link {body} -> {}", ok(&result)));
                stat(&format!("Link {}", if result.is_ok() { "ok" } else { "refused" }));
                mutated = result.is_ok();
            }
            Action::MoveTo(i) => {
                let Some(row) = self.row() else { return Ok(()) };
                let key = row["key"].as_str().unwrap().to_string();
                let commands = self.commands(&key);
                if commands["move"].is_null() {
                    return Ok(());
                }
                let folders: Vec<&String> = self.pages.iter().filter(|p| !p.is_empty() && !QUERIES.contains(&p.as_str())).collect();
                let Some(destination) = folders.get(*i as usize % folders.len().max(1)).map(|p| p.to_string()) else { return Ok(()) };
                protected = self.protected_target(&row).map(|p| (p.clone(), body_files(&self.root, &p), format!("Move of row {key}")));
                let result = post(&self.host, "/view/move", json!({"rows": commands["move"], "parentPath": destination, "position": "end", "asOf": TODAY, "timeZone": TZ}));
                self.log.push(format!("MoveTo {destination} row {key} plan {} -> {}", commands["move"], ok(&result)));
                stat(&format!("Move {} {}", self.class(&row), if result.is_ok() { "ok" } else { "refused" }));
                mutated = result.is_ok();
            }
            Action::Paste => {
                let Some(row) = self.row() else { return Ok(()) };
                if self.clipboard.is_empty() {
                    return Ok(());
                }
                let spot = self.creation(json!({"kind": "paste", "command": "item.paste-below", "keys": [row["key"]]}));
                let Some(parent) = spot["directoryPath"].as_str().map(str::to_string) else { return Ok(()) };
                let cut = self.clipboard.iter().all(|e| e["kind"] == "cut-entry");
                let result = if cut {
                    let mut at = json!({"parentPath": parent});
                    if let Some(p) = spot["relativeTo"].as_str() {
                        at[if spot["position"] == "above" { "beforePath" } else { "afterPath" }] = json!(p);
                    }
                    let records: Vec<Value> = self.clipboard.iter().map(|e| json!({"id": e["recordId"]})).collect();
                    post(&self.host, "/trash/paste-cut-many", json!({"entries": records, "placement": at}))
                } else {
                    let mut body = placement(&spot);
                    body["items"] = json!(self.clipboard);
                    post(&self.host, "/paste", body)
                };
                self.log.push(format!("Paste cut={cut} at {} -> {}", placement(&spot), ok(&result)));
                stat(&format!("Paste cut={cut} {}", if result.is_ok() { "ok" } else { "refused" }));
                let reply = match result {
                    Ok(reply) => reply,
                    Err(_) if !cut => return Ok(()),
                    Err(e) => return Err(format!("AVAILABLE: paste of cut entries refused: {e}")),
                };
                mutated = true;
                if cut {
                    self.clipboard.clear();
                    // A stale record (its entry came back by undo and went again) is skipped and named (clipboard.md).
                    let skipped = reply["failures"].as_array().is_some_and(|f| !f.is_empty());
                    let missing: Vec<String> = if skipped { vec![] } else { self.cut_lost.difference(&survivors(&self.root, true)).take(2).cloned().collect() };
                    self.cut_lost.clear();
                    if !missing.is_empty() {
                        return Err(format!("CUT/PASTE: after paste, content is not back in the workspace: {missing:?}"));
                    }
                }
            }
            Action::Undo => {
                let Some(base) = self.undo_base.take() else { return Ok(()) };
                // Once undo brings cut entries out of trash, Paste duplicates them from where they are (CLP-08).
                self.cut_lost.clear();
                let undone = post(&self.host, "/history/undo", json!({"receiptId": before_receipt}))?;
                self.log.push(format!("Undo {before_receipt} -> conflicts {}", undone["conflicts"]));
                stat("Undo");
                if undone["conflicts"].as_array().is_some_and(|c| !c.is_empty()) {
                    return Err(format!("UNDO: conflicts {}", undone["conflicts"]));
                }
                let after = tree(&self.root);
                if after != base {
                    return Err(format!("UNDO: the tree after undo differs from before the action: {}", difference(&base, &after)));
                }
                self.redo = Some((undone["nextReceipt"]["id"].clone(), before_tree));
                return self.refresh();
            }
            Action::Redo => {
                let Some((receipt, base)) = self.redo.take() else { return Ok(()) };
                let redone = post(&self.host, "/history/redo", json!({"receiptId": receipt}))?;
                self.log.push(format!("Redo {receipt} -> conflicts {}", redone["conflicts"]));
                stat("Redo");
                if redone["conflicts"].as_array().is_some_and(|c| !c.is_empty()) {
                    return Err(format!("UNDO: redo conflicts {}", redone["conflicts"]));
                }
                let after = tree(&self.root);
                if after != base {
                    return Err(format!("UNDO: the tree after redo differs from after the action: {}", difference(&base, &after)));
                }
                self.undo_base = Some(before_tree);
                return self.refresh();
            }
        }
        if let Some((target, Some(files), what)) = &protected {
            if mutated && body_files(&self.root, target).as_ref() != Some(files) {
                return Err(format!("SAFETY: {what} changed the files of its target {target}"));
            }
        }
        // Every client drops its Redo after any write, as the engine does, even one that changed nothing.
        if mutated {
            self.redo = None;
        }
        if mutated && tree(&self.root) != before_tree {
            // A move into the folder an item is already in changes nothing and records no step, so undo would reach further back.
            if self.latest_receipt() == before_receipt {
                return Err("UNDO: the action changed the tree but recorded no undo step".into());
            }
            self.undo_base = Some(before_tree);
        }
        let after = survivors(&self.root, false);
        let lost: Vec<&String> = before_survivors.difference(&after).take(3).collect();
        if !lost.is_empty() {
            return Err(format!("CONSERVATION: lost {lost:?}"));
        }
        self.refresh()
    }
}

fn difference(a: &BTreeMap<String, String>, b: &BTreeMap<String, String>) -> String {
    let keys: BTreeSet<&String> = a.keys().chain(b.keys()).collect();
    let short = |v: Option<&String>| v.map(|s| s.chars().take(10).collect::<String>());
    keys.into_iter().filter(|k| a.get(*k) != b.get(*k)).take(6).map(|k| format!("{k}: {:?} -> {:?}", short(a.get(k)), short(b.get(k)))).collect::<Vec<_>>().join("; ")
}

static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// Plays a session on a fresh workspace; the error names the step, the rule and the steps so far, and the session up to that step.
fn play(session: &Session, trace: bool) -> Result<(), (Session, String)> {
    let mut sim = Sim::build(&session.workspace, NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst));
    let mut outcome = Ok(());
    for (i, action) in session.actions.iter().enumerate() {
        if let Err(e) = sim.step(action) {
            let upto = Session { workspace: session.workspace.clone(), actions: session.actions[..=i].to_vec() };
            outcome = Err((upto, format!("step {i} {action:?}: {e}\nsteps:\n  {}", sim.log.join("\n  "))));
            break;
        }
    }
    if trace {
        let rows: Vec<String> = sim.rows.iter().map(|r| format!("{} {} in {}", r["kind"], r["key"], r["directoryPath"])).collect();
        eprintln!("page {:?}, steps:\n  {}\nrows after:\n  {}\nlive tree after: {:#?}", sim.page_path(), sim.log.join("\n  "), rows.join("\n  "), tree(&sim.root));
    }
    let _ = std::fs::remove_dir_all(&sim.root);
    outcome
}

fn env_number(name: &str) -> Option<u64> {
    std::env::var(name).ok().and_then(|value| value.parse().ok())
}

#[test]
fn random_sessions_keep_the_standing_rules() {
    if let Ok(replay) = std::env::var("ORI_PROPERTY_REPLAY") {
        let session: Session = serde_json::from_str(&replay).expect("ORI_PROPERTY_REPLAY is a session as JSON");
        play(&session, true).unwrap_or_else(|(_, e)| panic!("{e}"));
        return;
    }
    for saved in SAVED {
        play(&serde_json::from_str(saved).unwrap(), false).unwrap_or_else(|(_, e)| panic!("saved session {saved}\n{e}"));
    }
    // The nightly covers new ground every night: six seeds from the date, 500 sessions each, starting no seed past its budget.
    let nightly = std::env::var_os("NIGHTLY_CHECKS").is_some();
    let day = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() / 86_400;
    let first = env_number("ORI_PROPERTY_SEED").unwrap_or(if nightly { day * 1_000 } else { 1 });
    let seeds = env_number("ORI_PROPERTY_SEEDS").unwrap_or(if nightly { 6 } else { 1 });
    let cases = env_number("ORI_PROPERTY_CASES").unwrap_or(if nightly { 500 } else { 64 }) as u32;
    let budget = std::time::Duration::from_secs(env_number("ORI_PROPERTY_BUDGET").unwrap_or(240));
    let started = std::time::Instant::now();
    for seed in first..first + seeds {
        if started.elapsed() > budget {
            eprintln!("stopped before seed {seed}: the {}s budget is spent", budget.as_secs());
            break;
        }
        let mut bytes = [0u8; 32];
        bytes[..8].copy_from_slice(&seed.to_le_bytes());
        let config = Config { cases, max_shrink_iters: 400, failure_persistence: None, ..Config::default() };
        let mut runner = TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &bytes));
        let seed_started = std::time::Instant::now();
        match runner.run(&session_strategy(), |session| play(&session, false).map_err(|(_, e)| TestCaseError::fail(e))) {
            Ok(()) => eprintln!("{cases} random sessions from seed {seed} kept the rules in {:.1}s", seed_started.elapsed().as_secs_f64()),
            Err(TestError::Fail(reason, session)) => {
                let session = play(&session, false).err().map_or(session, |(upto, _)| upto);
                let json = serde_json::to_string(&session).unwrap();
                panic!("A random session broke a rule (seed {seed}, {cases} cases). Shrunk:\n{reason}\n\nReplay it:\n  ORI_PROPERTY_REPLAY='{json}' cargo test -p ori-host --test sessions\nOr the whole seed:\n  ORI_PROPERTY_SEED={seed} ORI_PROPERTY_CASES={cases} cargo test -p ori-host --test sessions\nKeep it: add the session to SAVED once fixed.");
            }
            Err(TestError::Abort(reason)) => panic!("aborted: {reason}"),
        }
    }
}
