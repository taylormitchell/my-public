//! Random sessions: a small random workspace and a random sequence of user actions, sent through the calls the clients make
//! (`Host::route` for writes, `ori_store` for what a client holds, `View::commands` for the plan a command sends,
//! `View::creation` for where a draft goes and `View::compose` for what typing, leaving and saving it show and create), checked after every step against
//! the standing rules. The rules are stated against facts on disk, not against the current spec, and change only by Taylor's
//! decision (`areas/dev/research-testing-that-would-catch-ori-and-app-bugs-automatically`):
//!
//! 1. SAFETY: Remove and Move of a row that is not a physical child of the page (a query match, a link, a row living
//!    elsewhere) leave the target's own files unchanged (ORI-212, ORI-213); so do Delete and Cut, except of the item the
//!    row is when their plan deletes it, never through a link (ORI-227).
//! 2. CONSERVATION: no text or todo is lost, wherever it ends up (workspace or trash), except by an edit of that text.
//! 3. UNDO: undo restores the live tree as it was before the action, and redo puts the action back.
//! 4. PLACEMENT: an item created from a draft lands where the core placed the draft.
//! 5. CUT/PASTE: what Cut took out of the workspace is back after Paste.
//! 6. AVAILABLE: a command the core says is available is not refused by the engine.
//! 7. FRAMES: from one frame to the next, a row stays, keeps its place among the rows that stay, and keeps its glyph and
//!    label, unless the step itself changes them; no row shows twice (ORI-217). Drafts, edits and their saves run through
//!    `View::compose` as a client sends them (start, typing, Enter or Escape, the queue's next, created, the reload,
//!    reloaded; edit, commit, saved), and the page is drawn after each event without reading, as a client draws it, so a
//!    draft and the entry it becomes, and an edit and its saved text, are checked frame by frame, including the create's
//!    answer before the reload, another device's change while drafting, and undo. A renamed todo may take its new place
//!    in a sorted query when its saved title arrives.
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

/// The engine reads the machine's date wherever a request carries none, so the harness's day is the real one.
fn today() -> &'static str {
    static TODAY: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    TODAY.get_or_init(|| chrono::Local::now().format("%Y-%m-%d").to_string())
}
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
    // FRAMES (ORI-217): a renamed todo that had been expanded and collapsed showed its old title after the reload, because the
    // item read for its expansion shadowed the listing's fresh entry.
    r#"{"workspace":{"folders":[{"todos":[],"texts":0,"nested":true}],"links":[[1,0]],"list":false},"actions":[{"Goto":2},"Expand","Expand","Edit"]}"#,
    // FRAMES: Enter's continuation jumped to the end of the page when the create answered before the reload listed its entry.
    r#"{"workspace":{"folders":[{"todos":[],"texts":0,"nested":false}],"links":[],"list":false},"actions":[{"Create":{"below":false,"todo":false,"empty":false,"enter":true,"typed":0,"midway":false,"late":true}}]}"#,
    // DRAFT: Escape in a bullet continuation created a `- ` line, not a blank text.
    r#"{"workspace":{"folders":[{"todos":[],"texts":0,"nested":false}],"links":[],"list":false},"actions":[{"Create":{"below":false,"todo":false,"empty":false,"enter":true,"typed":3}}]}"#,
    // FRAMES: a text draft in the List layout changed from no glyph to the file glyph of the row it became.
    r#"{"workspace":{"folders":[{"todos":[],"texts":0,"nested":true}],"links":[],"list":true},"actions":[{"Create":{"below":false,"todo":false,"empty":false,"enter":false,"typed":0}}]}"#,
    // FRAMES: a todo made on Today below an expanded query took the place of that query's match of it, not of Today's result.
    r#"{"workspace":{"folders":[{"todos":[true],"texts":0,"nested":false}],"links":[],"list":false,"touch":false},"actions":["Cut",{"Goto":6},"Paste",{"MoveTo":0},{"Create":{"below":false,"todo":false,"empty":false,"enter":false,"typed":0,"midway":false,"late":false}},{"MoveTo":0},"Expand",{"Create":{"below":true,"todo":false,"empty":false,"enter":false,"typed":0,"midway":false,"late":false}}]}"#,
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

/// A write's reply with the paths it changed.
fn post_changed(host: &Host, path: &str, body: Value) -> Result<(Value, Vec<String>), String> {
    match host.route(path, &body, Some("sessions")) {
        Some(Ok(reply)) => Ok((reply.body, reply.changed_paths)),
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
    /// Every page drawn for touch, as the phone draws it, instead of a pointer.
    #[serde(default)]
    touch: bool,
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
    /// A draft above or below the cursor row, typed (or left empty) and left by Enter or Escape. `typed` starts the text with
    /// nothing, a heading marker, a todo's `[] `, a bullet or a folder's `> ` (NEW-06, ORI-208).
    /// `midway` reloads the page while the draft is open, as another device's change does (EDT-11); `late` leaves Enter's
    /// continuation only after the created entry is listed, so it follows the entry (EDT-09).
    Create { below: bool, todo: bool, empty: bool, enter: bool, #[serde(default)] typed: u8, #[serde(default)] midway: bool, #[serde(default)] late: bool },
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
    let workspace = (prop::collection::vec(folder, 1..4), prop::collection::vec((0u8..4, 0u8..12), 0..3), prop::bool::weighted(0.25), prop::bool::weighted(0.25)).prop_map(|(folders, links, list, touch)| WsSpec { folders, links, list, touch });
    let action = prop_oneof![
        2 => (0u8..8).prop_map(Action::Goto),
        3 => (0u8..16).prop_map(Action::Cursor),
        2 => Just(Action::Expand),
        3 => Just(Action::Cut),
        2 => Just(Action::Remove),
        1 => Just(Action::Delete),
        2 => Just(Action::Complete),
        3 => (any::<bool>(), any::<bool>(), prop::bool::weighted(0.2), any::<bool>(), prop_oneof![3 => Just(0u8), 1 => Just(1u8), 1 => Just(2u8), 1 => Just(3u8), 1 => Just(4u8)], prop::bool::weighted(0.25), prop::bool::weighted(0.3)).prop_map(|(below, todo, empty, enter, typed, midway, late)| Action::Create { below, todo, empty, enter, typed, midway, late }),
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

// ---------- frames ----------

/// One row of a frame as a person sees it: what it is drawn as (a draft's row and the entry it became share an id), its
/// glyph, its label and its in-between state.
#[derive(Clone, Debug, PartialEq)]
struct Shown {
    id: String,
    key: String,
    glyph: String,
    text: Option<String>,
    state: Option<String>,
}

/// A row's glyph: the glyph's type and state, a disclosure drawn in its place, or none.
fn glyph_of(node: &ori_view::Node) -> String {
    use ori_view::Component;
    let parts: Vec<&ori_view::Node> = node.children.iter().filter(|part| part.component != Some(Component::Gutter)).collect();
    let label = parts.iter().position(|part| part.component == Some(Component::Label)).unwrap_or(parts.len());
    match parts[..label].iter().find(|part| matches!(part.component, Some(Component::Glyph | Component::Disclosure))) {
        Some(part) if part.component == Some(Component::Glyph) => format!("{}/{}", part.variants.get("type").map_or("", String::as_str), part.variants.get("state").map_or("", String::as_str)),
        Some(_) => "disclosure".into(),
        None => "none".into(),
    }
}

/// The page's contents rows as they are drawn.
fn frame_of(screen: Option<&ori_view::Node>) -> Vec<Shown> {
    use ori_view::Component;
    let contents = screen.into_iter().flat_map(|page| page.children.iter()).find(|part| part.component == Some(Component::Contents));
    contents.into_iter().flat_map(|contents| contents.children.iter()).filter(|node| node.component == Some(Component::Item)).map(|node| Shown {
        id: node.id.clone().or_else(|| node.key.clone()).unwrap_or_default(),
        key: node.key.clone().unwrap_or_default(),
        glyph: glyph_of(node),
        text: node.children.iter().find(|part| part.component == Some(Component::Label)).and_then(|label| label.text.clone()),
        state: node.variants.get("state").cloned(),
    }).collect()
}

/// What one step may do to the rows it touches: take them away, change their text, change their glyph, move them.
#[derive(Default)]
struct Allow {
    gone: Vec<String>,
    text: Vec<String>,
    glyph: Vec<String>,
    moved: Vec<String>,
}

/// FRAMES: from one frame to the next, a row stays (unless the step takes it away), keeps its place among the rows that stay,
/// keeps its glyph and label (unless the step changes them), and no row shows twice.
fn continuity(before: &[Shown], after: &[Shown], what: &str, allow: &Allow) -> Result<(), String> {
    let mut seen = BTreeSet::new();
    if let Some(twice) = after.iter().find(|row| !seen.insert(row.id.clone())) {
        return Err(format!("FRAMES: {what}: row {} shows twice", twice.id));
    }
    let now: BTreeMap<&str, &Shown> = after.iter().map(|row| (row.id.as_str(), row)).collect();
    for row in before {
        match now.get(row.id.as_str()) {
            None if allow.gone.contains(&row.id) => {}
            None => return Err(format!("FRAMES: {what}: row {} ({:?}) vanished", row.id, row.text)),
            Some(next) => {
                if next.glyph != row.glyph && !allow.glyph.contains(&row.id) {
                    return Err(format!("FRAMES: {what}: row {} ({:?}, then {:?}) changed its glyph from {} to {}", row.id, row.text, next.text, row.glyph, next.glyph));
                }
                if next.text != row.text && !allow.text.contains(&row.id) {
                    return Err(format!("FRAMES: {what}: row {} changed its label from {:?} to {:?}", row.id, row.text, next.text));
                }
            }
        }
    }
    let had: BTreeSet<&str> = before.iter().map(|row| row.id.as_str()).collect();
    let stays = |id: &&str| !allow.moved.iter().any(|moved| moved == id);
    let kept_before: Vec<&str> = before.iter().map(|row| row.id.as_str()).filter(|id| now.contains_key(id)).filter(stays).collect();
    let kept_after: Vec<&str> = after.iter().map(|row| row.id.as_str()).filter(|id| had.contains(id)).filter(stays).collect();
    if kept_before != kept_after {
        return Err(format!("FRAMES: {what}: rows jumped: {kept_before:?} -> {kept_after:?}"));
    }
    Ok(())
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
    input: &'static str,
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
    /// The page's rows as last drawn.
    shown: Vec<Shown>,
}

fn page_options(path: &str, layout: &str, input: &str, expanded: &BTreeMap<String, String>) -> Value {
    json!({"mode":"page","path":path,"today":today(),"layout":layout,"expandedRows":expanded.keys().collect::<Vec<_>>(),"expandedMetadataFields":[],"revealedCollections":[],"collapsedHeadings":[],"groupings":{},"todoProperties":true,"scoped":true,"crossedSymlink":false,"selectionActive":false,"selectionRowKeys":[],"showHidden":false,"zoomStack":[],
        "screen": {"client": {"platform": "desktop", "input": input}, "ui": {"metadataFlipped": false}}})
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
                let mut body = json!({"parentPath": name, "title": format!("todo {i}-{j}"), "asOf": today(), "timeZone": TZ});
                if *due {
                    body["schedule"] = json!({"by": today()});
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
                let deep = make("/todo/create", json!({"parentPath": sub["path"], "title": format!("deep {i}"), "asOf": today(), "timeZone": TZ, "schedule": {"by": today()}}));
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
        let mut sim = Sim { root, host, store: Store::new(), pages, page: 0, cursor: 0, rows: vec![], layout: if spec.list { "list" } else { "document" }, input: if spec.touch { "touch" } else { "pointer" }, expanded: BTreeMap::new(), options: String::new(), undo_base: None, redo: None, clipboard: vec![], cut_lost: BTreeSet::new(), counter: 0, log: vec![], shown: vec![] };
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
        let built = self.store.build(&page, page_options(&path, self.layout, self.input, &self.expanded))?;
        // A touch row draws a folder's disclosure in its glyph's place (PA-04).
        let glyphs = if self.input == "pointer" { glyph_problem(&built.rows, built.screen.as_ref()) } else { None };
        self.shown = frame_of(built.screen.as_ref());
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

    /// One event of the page's in-between rows, as the client sends it.
    fn compose(&self, event: Value) -> Result<Value, String> {
        serde_json::from_str(&self.store.view().compose(&event.to_string())?).map_err(|error| error.to_string())
    }

    /// Draws the page from what the client holds, without reading anything, as a client does after an event, and checks it
    /// against the frame before.
    fn watch(&mut self, what: &str, allow: &Allow) -> Result<(), String> {
        let path = self.page_path();
        let page = Page { path: path.clone(), expanded: self.expanded.clone(), comments: None };
        let built = self.store.build(&page, page_options(&path, self.layout, self.input, &self.expanded))?;
        let now = frame_of(built.screen.as_ref());
        self.log.push(format!("  frame {what}: {}", now.iter().map(|row| format!("{}{}", row.id, row.state.as_ref().map(|state| format!("[{state}]")).unwrap_or_default())).collect::<Vec<_>>().join(" ")));
        continuity(&self.shown, &now, what, allow)?;
        self.shown = now;
        Ok(())
    }

    /// Runs the create the queue handed out as a client does: the request, `created`, and the reload that lists the entry. Returns the keys shown before the reload.
    fn run_job(&mut self, job: &Value, id: &str, page: &str) -> Result<Vec<Value>, String> {
        let mut body = placement(&job["placement"]);
        let result = if job["type"] == "todo" {
            body["title"] = job["text"].clone();
            body["asOf"] = json!(today());
            body["timeZone"] = json!(TZ);
            // As the desktop does for every todo: the view it is made in, which makes it a match beside a query's results.
            let view = self.creation(json!({"kind": "view", "directoryPath": job["placement"]["directoryPath"], "relativeTo": job["placement"]["relativeTo"]}));
            if !view.is_null() {
                body["view"] = view;
            }
            post(&self.host, "/todo/create", body).map(|reply| reply["path"].clone())
        } else if job["type"] == "folder" {
            body["title"] = job["text"].clone();
            post(&self.host, "/directory/create", body).map(|reply| reply["path"].clone())
        } else {
            body["texts"] = json!([job["text"]]);
            post(&self.host, "/file/create-many", body).map(|reply| reply["items"][0]["path"].clone())
        };
        self.log.push(format!("  created -> {}", ok(&result)));
        let path = result.map_err(|e| format!("AVAILABLE: create refused: {e}"))?;
        self.compose(json!({"event": "created", "id": id, "path": path}))?;
        self.watch("create answered", &Allow::default())?;
        let keys_before: Vec<Value> = self.rows.iter().map(|r| r["key"].clone()).collect();
        // A flat layout shows a text as its file, named by the engine from its first words (MOD-07).
        let named = if job["type"] == "text" && self.layout != "document" { vec![id.to_string()] } else { vec![] };
        self.reload_watched("reload after the create", &Allow { text: named, ..Allow::default() })?;
        self.compose(json!({"event": "reloaded", "page": page}))?;
        self.watch("reloaded", &Allow::default())?;
        Ok(keys_before)
    }

    /// Leaving the continuation Enter opens keeps it as a blank text, where a flat layout shows none (EDT-06, LAY-10).
    fn leave_continuation(&mut self, next: Option<String>, policy: &Value) -> Result<(), String> {
        let Some(next) = next else { return Ok(()) };
        let left = self.compose(json!({"event": "exit", "policy": policy}))?;
        if policy["flat"] == true {
            if left["kind"] != "close" {
                return Err(format!("DRAFT: leaving an empty continuation in a flat layout does {left}"));
            }
            return self.watch("continuation left", &Allow { gone: vec![next], ..Allow::default() });
        }
        if left["kind"] != "submit" || left["id"] != next.as_str() {
            return Err(format!("DRAFT: leaving a continuation does {left}"));
        }
        self.watch("continuation left", &Allow { text: vec![next.clone()], glyph: vec![next], ..Allow::default() })
    }

    /// Reloads as `refresh` does, and checks the frame it draws against the frame before.
    fn reload_watched(&mut self, what: &str, allow: &Allow) -> Result<(), String> {
        let before = std::mem::take(&mut self.shown);
        self.refresh()?;
        continuity(&before, &self.shown, what, allow)
    }

    /// The rows a write that changed `changed` may take away, move or redraw: the rows of those paths and of the folders whose
    /// order or metadata it changed, and every row inside them.
    fn touched(&self, changed: &[String]) -> Vec<String> {
        let paths: Vec<String> = changed.iter().map(|path| if path.starts_with(".ori") { String::new() } else { path.split("/.ori").next().unwrap_or(path).to_string() }).collect();
        let under = |path: &str, of: &str| of.is_empty() || path == of || path.starts_with(&format!("{of}/"));
        // A link's row shows its target's title.
        let links: Vec<&str> = self.rows.iter().filter(|r| r["symlink"] == true && self.protected_target(r).is_some_and(|target| paths.iter().any(|path| under(&target, path)))).filter_map(|r| r["key"].as_str()).collect();
        self.shown.iter().filter(|shown| links.contains(&shown.key.as_str()) || paths.iter().any(|path| path.is_empty() || [&shown.key, &shown.id].iter().any(|key| key.ends_with(&format!(":{path}")) || key.contains(&format!(":{path}/")) || key.contains(&format!(":{path}:"))))).map(|shown| shown.id.clone()).collect()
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
                    Action::Cut => ("item.cut", &commands["cut"], "Cut"),
                    Action::Remove => ("item.remove", &commands["remove"], "Remove"),
                    _ => ("item.delete", &commands["delete"], "Delete"),
                };
                if !Self::available(&commands, id) || plan.is_null() {
                    return Ok(());
                }
                let deletes = |path: &String| plan["rows"].as_array().is_some_and(|rows| rows.iter().any(|r| r["delete"].as_str() == Some(path.as_str())));
                let target = self.protected_target(&row).filter(|path| matches!(action, Action::Remove) || !deletes(path));
                stat(&format!("{command} on {} {}", self.class(&row), plan["effects"]));
                protected = target.map(|p| (p.clone(), body_files(&self.root, &p), format!("{command} of row {key}")));
                let rows = plan["rows"].clone();
                let result = post(&self.host, "/view/remove", json!({"rows": rows, "command": command, "asOf": today(), "timeZone": TZ}));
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
                let result = post(&self.host, "/todo/complete", json!({"path": path, "completed": display != "done", "asOf": today(), "timeZone": TZ}));
                self.log.push(format!("Complete {path} -> {}", ok(&result)));
                result.map_err(|e| format!("AVAILABLE: complete refused: {e}"))?;
                mutated = true;
            }
            Action::Create { below, todo, empty, enter, typed, midway, late } => {
                let Some(row) = self.row() else { return Ok(()) };
                let key = row["key"].as_str().unwrap().to_string();
                let command = if *below { "item.insert-below" } else { "item.insert-above" };
                let spot = self.creation(json!({"kind": "insertion", "command": command, "keys": [key]}));
                if spot.is_null() || matches!(spot["type"].as_str(), Some("symlink" | "provider-link")) {
                    return Ok(());
                }
                let page = self.page_path();
                let policy = json!({"flat": self.layout != "document"});
                let mut insertion = spot.clone();
                if *todo {
                    insertion["type"] = json!("todo");
                }
                let started = self.compose(json!({"event": "start", "page": page, "insertion": insertion, "policy": policy}))?;
                let id = started["id"].as_str().unwrap_or_default().to_string();
                self.watch("draft opened", &Allow::default())?;
                let prefix = ["", "## ", "[] ", "- ", "> "][*typed as usize % 5];
                let label = if *empty { String::new() } else { format!("{prefix}new{}", self.counter) };
                let mut field = String::new();
                for c in label.chars() {
                    field.push(c);
                    let typed = self.compose(json!({"event": "type", "text": field}))?;
                    field = typed["draft"]["text"].as_str().unwrap_or_default().to_string();
                    let retyped = typed["retyped"] == true;
                    self.watch("typing", &Allow { text: vec![id.clone()], glyph: if retyped { vec![id.clone()] } else { vec![] }, ..Allow::default() })?;
                }
                if *midway {
                    self.reload_watched("another device's change while drafting", &Allow::default())?;
                }
                let caret = field.encode_utf16().count();
                let mut left = if *enter { self.compose(json!({"event": "enter", "caret": caret, "policy": policy}))? } else { self.compose(json!({"event": "exit", "policy": policy}))? };
                if left["kind"] == "edit" {
                    // Enter kept the draft open (an empty todo became a text, a name is missing); the user leaves it.
                    self.watch("Enter kept the draft", &Allow { text: vec![id.clone()], glyph: vec![id.clone()], ..Allow::default() })?;
                    left = self.compose(json!({"event": "exit", "policy": policy}))?;
                }
                self.log.push(format!("Create {command} {} {label:?} enter={enter} at {} -> {}", insertion["type"], placement(&spot), left["kind"]));
                stat(&format!("Create {} typed={typed} empty={empty} enter={enter} -> {}", insertion["type"], left["kind"]));
                if left["kind"] != "submit" {
                    return self.watch("draft closed", &Allow { gone: vec![id.clone()], ..Allow::default() });
                }
                // Enter keeps the text before the caret; Escape on an empty todo leaves a blank text (EDT-06).
                self.watch("draft submitted", &Allow { text: vec![id.clone()], glyph: if *enter { vec![] } else { vec![id.clone()] }, ..Allow::default() })?;
                let continuation = left["next"]["id"].as_str().map(str::to_string);
                if continuation.is_some() {
                    self.watch("continuation opened", &Allow::default())?;
                }
                if !*late {
                    self.leave_continuation(continuation.clone(), &policy)?;
                }
                let job = self.compose(json!({"event": "next"}))?;
                if job["id"] != id.as_str() {
                    return Err(format!("DRAFT: the queue hands out {job} for draft {id}"));
                }
                let keys_before = self.run_job(&job, &id, &page)?;
                mutated = true;
                if *late {
                    self.leave_continuation(continuation, &policy)?;
                }
                loop {
                    let job = self.compose(json!({"event": "next"}))?;
                    if job.is_null() {
                        break;
                    }
                    let left = job["id"].as_str().unwrap_or_default().to_string();
                    self.run_job(&job, &left, &page)?;
                }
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
                let key = row["key"].as_str().unwrap_or_default().to_string();
                let text = format!("edited {}", self.counter);
                let todo = row["todo"].is_object();
                let Some(shown) = self.shown.iter().find(|shown| shown.key == key).cloned() else { return Ok(()) };
                let base = if todo {
                    shown.text.clone().unwrap_or_default()
                } else if row["kind"] == "text-item" && row["asFile"] != true && self.root.join(&path).is_file() {
                    row["rawText"].as_str().unwrap_or_default().to_string()
                } else {
                    return Ok(());
                };
                let page = self.page_path();
                let id = shown.id;
                self.compose(json!({"event": "edit", "page": page, "key": key, "path": path, "text": base, "textItem": !todo}))?;
                self.watch("editor opened", &Allow::default())?;
                let commit = self.compose(json!({"event": "commit", "key": key, "text": text}))?;
                // Every row of the item shows the text the editor left with, as the edited one does.
                let keys: Vec<&str> = self.rows.iter().filter(|r| r["entryPath"] == path.as_str() || r["item"]["path"] == path.as_str() || (r["symlink"] == true && self.protected_target(r).as_deref() == Some(path.as_str()))).filter_map(|r| r["key"].as_str()).collect();
                let rows_of_item: Vec<String> = self.shown.iter().filter(|shown| shown.id == id || keys.contains(&shown.key.as_str())).map(|shown| shown.id.clone()).collect();
                self.watch("editor left", &Allow { text: rows_of_item.clone(), ..Allow::default() })?;
                let label = self.shown.iter().find(|shown| shown.id == id).and_then(|shown| shown.text.clone());
                if commit["save"] == true && label.as_deref() != Some(text.as_str()) {
                    return Err(format!("FRAMES: the edited row {id} shows {label:?} after its editor left with {text:?}"));
                }
                let result = if todo {
                    post(&self.host, "/rename", json!({"path": path, "title": text}))
                } else {
                    before_survivors.remove(&format!("text:{}", std::fs::read_to_string(self.root.join(&path)).unwrap()));
                    post(&self.host, "/fs/write", json!({"path": path, "content": format!("{text}\n")}))
                };
                self.log.push(format!("Edit {path} -> {}", ok(&result)));
                stat("Edit");
                result.map_err(|e| format!("AVAILABLE: edit refused: {e}"))?;
                mutated = true;
                self.compose(json!({"event": "saved", "key": key}))?;
                self.watch("save answered", &Allow::default())?;
                // A query sorts its results; a renamed match takes its new place, with its expanded rows, once the saved title arrives.
                let moved = if todo { self.shown.iter().filter(|shown| rows_of_item.contains(&shown.id) || shown.key.contains(&format!("{path}/")) || shown.key.contains(&format!("{path}:"))).map(|shown| shown.id.clone()).collect() } else { vec![] };
                self.reload_watched("reload after the edit", &Allow { moved, ..Allow::default() })?;
                self.compose(json!({"event": "reloaded", "page": page}))?;
                self.watch("reloaded", &Allow::default())?;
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
                let result = post(&self.host, "/view/move", json!({"rows": commands["move"], "parentPath": destination, "position": "end", "asOf": today(), "timeZone": TZ}));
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
                let (undone, changed) = post_changed(&self.host, "/history/undo", json!({"receiptId": before_receipt}))?;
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
                let touched = self.touched(&changed);
                return self.reload_watched("reload after undo", &Allow { gone: touched.clone(), text: touched.clone(), glyph: touched.clone(), moved: touched });
            }
            Action::Redo => {
                let Some((receipt, base)) = self.redo.take() else { return Ok(()) };
                let (redone, changed) = post_changed(&self.host, "/history/redo", json!({"receiptId": receipt}))?;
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
                let touched = self.touched(&changed);
                return self.reload_watched("reload after redo", &Allow { gone: touched.clone(), text: touched.clone(), glyph: touched.clone(), moved: touched });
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
