//! A tab: one page of one workspace, with its lines, its Back and Forward, its scroll and the answers that arrive for it from
//! its workspace's worker. Tabs on the same workspace share its `Conn`. Editing is in `outline.rs`, the window in `app.rs`.

use crate::client::OriClient;
use crate::live::Live;
use crate::page::{self, Built, Kind, Row, Spec};
use crate::panes::TabId;
use crate::service::{Service, Worker};
use crate::sync::Freshness;
use crate::workspace::Choice;
use rune::{TextEdit, Waker};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

/// The creation draft open in a tab's field (`ori-view`'s compose): its id, which its line and its entry's line keep, what it
/// becomes, the text compose was last told, and the key of the blank text it replaces (NEW-05), which Backspace gives back.
#[derive(Clone, Debug)]
pub struct OpenDraft {
    pub id: String,
    pub kind: String,
    pub text: String,
    pub replaces: Option<String>,
}

pub struct Line {
    /// Stable for the line's life, through renames, moves and its draft's creation, and unique in the window: its field's key
    /// and its calls' handle.
    pub uid: u64,
    /// What the line is to the page's tree: its node's id, which a draft and the entry it becomes share, else its row's key.
    /// A build's row takes over the line with the same one.
    pub ident: String,
    pub row: Row,
    pub edit: TextEdit,
    /// Calls about this line that have not answered yet; the line draws dimmed while they are slow.
    pub pending: usize,
    pub styled: crate::markdown::Cache,
    /// What the page's tree says this row draws, as an index into `Tab::nodes`; none for a continuation Enter opened until a
    /// build places it.
    pub node: Option<usize>,
}

impl Line {
    pub fn new(uid: u64, row: Row) -> Self {
        Line { uid, ident: row.key.clone(), edit: TextEdit::new(row.text.clone()), row, pending: 0, styled: Default::default(), node: None }
    }
    pub fn field(&self) -> String { field_key(self.uid) }
    /// How a queued call names the line's entry: its path.
    pub fn id(&self) -> String { self.row.path.clone() }
}

/// Takes the nodes of the page's rows out of its tree (the contents' rows, then the comments section's) and how many are the contents'; the lines
/// keep an index into them, and `Tab::screen_tree` puts them back.
fn take_row_nodes(screen: Option<&mut ori_view::Node>) -> (Vec<ori_view::Node>, usize) {
    let (mut nodes, mut contents, mut seen) = (vec![], 0, false);
    for child in screen.into_iter().flat_map(|page| page.children.iter_mut()) {
        if child.component == Some(ori_view::Component::Contents) { nodes = std::mem::take(&mut child.children); contents = nodes.len(); seen = true; } else if seen { nodes.push(std::mem::take(child)); }
    }
    (nodes, contents)
}

pub fn field_key(uid: u64) -> String { format!("f:{uid}") }

/// A line id no other line in the window has, so two tabs on one page draw distinct keys.
pub fn new_uid() -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    NEXT.fetch_add(1, Ordering::Relaxed) + 1
}

/// Where the workspace's `/config` (the favourites, destinations and servers) stands. It is due when the workspace opens, when
/// another client or an undo changed it, and after a read failed, as at login before the network is up; the window asks for a
/// due read once the change stream answers (`State::follow_config`), as web refreshes it on each change.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum ConfigRead { Due, Asking, Current }

/// A workspace some tabs show: the service, its worker, and the thread that watches its change stream, shared by those tabs.
pub struct Conn {
    pub choice: Choice,
    pub client: Arc<dyn OriClient>,
    pub service: Service,
    pub favourites: RefCell<Vec<String>>,
    /// How many times this window has changed the favourites. An answer to a call made before the last change holds the
    /// favourites as they were, so `configured` takes its favourites only from a call made at the current count.
    pub favourites_written: Cell<u64>,
    /// The favourites' items, for their type icons and titles, by path.
    pub favourite_items: RefCell<HashMap<String, Value>>,
    /// The workspace folder's name (web's root crumb), and items' titles by path as builds saw them, for the breadcrumbs and
    /// a page's title before its build lands.
    pub root_name: RefCell<String>,
    pub titles: RefCell<HashMap<String, String>>,
    /// The settings `/config` gave, which the Settings sheet edits.
    pub config: RefCell<Value>,
    pub config_read: Cell<ConfigRead>,
    /// Whether the workspace has an OpenCode server configured, so a todo can be given an agent (`addableFields`, a stub).
    pub agents: Cell<bool>,
    /// Set by the watcher when another client changed the workspace.
    pub changed: Arc<AtomicBool>,
    /// Whether what the tabs show can be vouched for as current, which the window's dot says (`sync.rs`).
    pub sync: Arc<Mutex<Freshness>>,
    pub live: Arc<Live>,
    /// When `/live` is next asked about the sessions the workspace's tabs show; `None` while none shows one.
    pub live_due: Cell<Option<std::time::Instant>>,
    /// The Ori clipboard: what Copy or Cut put there, as web's `OriClipboard` entries.
    pub clipboard: RefCell<Vec<Value>>,
    stop: Arc<AtomicBool>,
}

impl Drop for Conn {
    fn drop(&mut self) { self.stop.store(true, Ordering::Relaxed); }
}

impl Conn {
    pub fn open(choice: Choice, waker: Arc<Mutex<Option<Waker>>>) -> Result<Rc<Conn>, String> {
        let client = choice.connect()?;
        let (stop, changed, outside) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicBool::new(false)), Arc::new(AtomicUsize::new(0)));
        let sync = Arc::new(Mutex::new(Freshness::new(std::time::Instant::now())));
        watch_changes(client.clone(), stop.clone(), changed.clone(), outside.clone(), sync.clone(), waker.clone());
        let live = Arc::new(choice.live(&client));
        let service = Service::start(client.clone(), live.clone(), outside.clone(), waker);
        let client: Arc<dyn OriClient> = Arc::new(crate::client::Elsewhere { client, outside });
        Ok(Rc::new(Conn { live, live_due: Cell::new(None), choice, client, service, favourites: RefCell::default(), favourites_written: Cell::new(0), favourite_items: RefCell::default(), root_name: RefCell::default(), titles: RefCell::default(), config: RefCell::default(), config_read: Cell::new(ConfigRead::Due), agents: Cell::new(false), clipboard: RefCell::default(), changed, sync, stop }))
    }
}

/// Where a link or row opens: in its tab, a new tab beside it, or a tab in the pane to the side.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Open { Here, NewTab, Side }

impl Open {
    /// Cmd-click opens a new tab, Alt-click to the side.
    pub fn from_mods(mods: rune::Mods) -> Open { if mods.cmd { Open::NewTab } else if mods.alt { Open::Side } else { Open::Here } }
}

/// What the last thing done reported. Success is kept but not shown; a failure or a history warning shows as the red toast
/// (PA-27, web's `ErrorToast`). A plain string is a success.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Status { pub text: String, pub error: bool }

impl Status {
    pub fn error(text: impl Into<String>) -> Status { Status { text: text.into(), error: true } }
    pub fn is_empty(&self) -> bool { self.text.is_empty() }
    pub fn clear(&mut self) { *self = Status::default(); }
}

impl From<String> for Status { fn from(text: String) -> Status { Status { text, error: false } } }
impl From<&str> for Status { fn from(text: &str) -> Status { text.to_owned().into() } }

/// The version of a file its editor started from or last wrote: its text and hash.
#[derive(Clone, Default)]
pub struct Stored { pub text: String, pub hash: String }

/// A file page's text, edited in place. It saves by itself (EDT-10): a while after the last key, and at once when the editor
/// loses focus or on Cmd-S.
pub struct FileText {
    pub edit: TextEdit,
    pub saved: String,
    /// The version the next write goes over. The worker keeps it, so writes queued behind each other each go over the last.
    pub stored: Arc<Mutex<Stored>>,
    pub editable: bool,
    writes: usize,
    /// The text at the last frame, and when it is due to be written.
    typed: String,
    due: Option<std::time::Instant>,
    /// Whether this editing has written the file before, so its writes are one undo step.
    continues: bool,
    pub styled: crate::markdown::Cache,
}

impl FileText {
    fn new(text: String, hash: Option<String>, editable: bool) -> FileText {
        let stored = Stored { text: text.clone(), hash: hash.unwrap_or_default() };
        FileText { edit: TextEdit::new(text.clone()), saved: text.clone(), stored: Arc::new(Mutex::new(stored)), editable, writes: 0, typed: text, due: None, continues: false, styled: Default::default() }
    }

    pub fn version(&self) -> String { self.stored.lock().unwrap().hash.clone() }

    /// Brings `theirs`, a version that came from `was`, into the editor's text, with the caret and the editor's undo kept.
    fn bring(&mut self, was: &str, theirs: &str) {
        let merge = ori_view::merge::merge(was, &self.edit.text, theirs);
        if merge.edits.is_empty() { return; }
        let moved = |at: usize| merge.edits.iter().fold(at, |to, edit| if edit.end <= at { to + edit.text.len() - (edit.end - edit.start) } else if edit.start < at { to + edit.start - at } else { to });
        let (anchor, focus) = (moved(self.edit.anchor), moved(self.edit.focus));
        self.edit.undo_group(|edit| for change in merge.edits.iter().rev() {
            edit.set_selection(change.start, change.end);
            edit.insert(&change.text);
        });
        self.edit.set_selection(anchor, focus);
    }
}

/// Writes `text` over the stored version. A change from elsewhere is merged into it (EDT-08); the answer is what was written
/// in place of `text`, and whether both had changed the same lines.
fn write_file(client: &dyn OriClient, path: &str, text: &str, stored: &Mutex<Stored>, continues: bool) -> Result<(String, bool), String> {
    let (mut text, mut both) = (text.to_owned(), false);
    for _ in 0..5 {
        let was = stored.lock().unwrap().clone();
        if text == was.text { return Ok((text, both)); }
        match client.call("/fs/write", json!({ "path": path, "content": text, "expectedHash": was.hash, "continues": continues })) {
            Ok(_) => {
                let hash = Sha256::digest(text.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect();
                *stored.lock().unwrap() = Stored { text: text.clone(), hash };
                return Ok((text, both));
            }
            Err(error) => {
                let read = client.call("/fs/read", json!({ "path": path })).map_err(|_| error.to_string())?;
                let (Some(theirs), Some(hash)) = (read["content"].as_str(), read["contentHash"].as_str()) else { return Err(error.to_string()) };
                if hash == was.hash { return Err(error.to_string()); }
                let merge = ori_view::merge::merge(&was.text, &text, theirs);
                for edit in merge.edits.iter().rev() { text.replace_range(edit.start..edit.end, &edit.text); }
                both |= merge.both;
                *stored.lock().unwrap() = Stored { text: theirs.to_owned(), hash: hash.to_owned() };
            }
        }
    }
    Err("the file keeps changing elsewhere".into())
}

/// How long until a failed write is tried again.
const RETRY: std::time::Duration = std::time::Duration::from_secs(10);

/// What the opened page's header shows, from its last build.
#[derive(Default)]
pub struct Header {
    pub item: Value,
    pub fields: Vec<Row>,
    pub unset: Vec<String>,
    pub content: Option<FileText>,
}

/// How long calls may take before the toolbar says "Loading…".
const SLOW_MS: u64 = 1000;

pub struct Tab {
    pub id: TabId,
    pub conn: Rc<Conn>,
    pub pinned: bool,
    /// The page the tab shows and its disclosure. Every part of the page (the tab's title, the breadcrumbs, the header, the
    /// rows) is drawn from it and from its last build, so they switch together.
    pub spec: Spec,
    /// The page the tab is going to (Open, Back, Forward, a crumb, a zoom): the next build reads it, and its build's landing
    /// makes it `spec`. Until then the tab shows the page it showed, whole.
    pub pending: Option<Spec>,
    /// The spec a queued build reads when it starts, so a build waiting behind writes uses the newest disclosure, and whether
    /// it is a page the tab is going to.
    shared_spec: Arc<Mutex<(Spec, bool)>>,
    /// Each visited page's disclosure, so going back finds it as it was.
    specs: HashMap<String, Spec>,
    pub header: Header,
    /// The tree of the page's regions from the last build, which `--screen` writes.
    pub screen: Option<ori_view::Node>,
    /// The nodes of the page's rows, which its lines index, and how many of them are the contents' rows (the rest are the comments section's).
    pub nodes: Vec<ori_view::Node>,
    contents_rows: usize,
    /// The items whose metadata the user closed and those whose metadata the user opened, shared with every client through the workspace's view state (DIS-09, DIS-13).
    pub collapsed_metadata: std::collections::BTreeSet<String>,
    pub expanded_metadata: std::collections::BTreeSet<String>,
    /// Whether a new tab's first page has not been built yet.
    pub loading: bool,
    /// A tab restored from the last run that has not been shown yet: it builds when it first is (`show`).
    pub unshown: bool,
    /// A New link's page, whose first build ends in a draft at its top.
    pub draft_on_load: bool,
    pub lines: Vec<Line>,
    /// The row cursor while no field has focus (Escape leaves a field for it).
    pub cursor: Option<usize>,
    pub status: Status,
    pub back: Vec<String>,
    pub forward: Vec<String>,
    /// Receipts of the steps Undo took back, newest last, for Redo.
    redo: Vec<String>,
    /// Every call and how long it took on the worker, newest last.
    pub log: Vec<(String, f64)>,
    /// Calls this tab queued whose answers it has not applied yet.
    pub in_flight: usize,
    /// When calls began being in flight, and whether they have taken long enough to show "Loading…".
    pub busy_since: Option<std::time::Instant>,
    pub slow: bool,
    /// The row the pointer is over, whose quiet chips show (web's `.row:hover .quiet-chips`).
    pub hovered: Option<u64>,
    /// Paths whose removal is in flight, left out of builds that started before it.
    removing: HashSet<String>,
    queued_build: Option<Arc<AtomicBool>>,
    /// Where the page is scrolled, as the view last saw it; each visited page's, for Back; and an offset to scroll to once drawn.
    pub scroll: Rc<Cell<f32>>,
    scrolls: HashMap<String, f32>,
    pub restore_scroll: Option<f32>,
    /// The row cursor's row (its `Row::key`) a restored tab puts the cursor back on once its rows are drawn.
    pub restore_cursor: Option<String>,
    /// Set while a vertical arrow is sent back to the field to move inside it.
    pub(crate) pass_vertical: bool,
    /// The field a vertical arrow is leaving for, until the caret offset there is read.
    pub(crate) crossing: Option<String>,
    pub(crate) scratch: TextEdit,
    /// The note fields of an open decision page.
    pub notes: crate::decision::Notes,
    /// The row being dragged, if any.
    pub drag: Option<crate::drag::Dragging>,
    /// A row drag from another pane's page while it is over this one.
    pub incoming: Option<crate::drag::Incoming>,
    /// Row rects the view records while a drag is live, which the drag reads.
    pub rects: RefCell<crate::drag::Rects>,
    /// What the window does after a handler: a field took focus (the rest lose it), a write landed (the workspace's other tabs
    /// reload), pages to open elsewhere.
    pub(crate) took_focus: bool,
    pub(crate) wrote: bool,
    pub(crate) opens: Vec<(String, Open, Vec<page::Level>)>,
    /// The field being edited, and the values of fields whose writes are in flight, by row key.
    pub editor: Option<crate::fields::FieldEditor>,
    pub saving: HashMap<String, crate::fields::Saving>,
    /// A row's menu `ori-view` answered, which the window opens at the pointer.
    pub menu: Option<crate::commands::Opened>,
    /// The selected rows (Shift ranges, Escape from a field, the drag handle, the rubber band), the row a Shift range starts
    /// from, the rubber band being drawn, and whether the press under way selects, so the field it lands on gives focus back.
    pub selected: Vec<u64>,
    pub anchor: Option<u64>,
    pub band: Option<crate::selection::Band>,
    pub press_selects: bool,
    /// What commands asked of the window since it last looked (`commands::Effect`).
    pub effects: Vec<crate::commands::Effect>,
    /// The first key of a sequence typed on the row cursor (`yy`, `tt`), waiting on the second.
    pub pending_key: Option<String>,
    /// Command search's sections, answered by the worker, for the window to take.
    pub palette_answer: Option<Vec<crate::palette::Section>>,
    /// Rename and the todo text commands on a row open its page; these focus its title or a field once it is built.
    pub focus_title: bool,
    pub pending_field: Option<String>,
    /// The drag of a field row by its handle, and where Add field beside a field row puts what it adds.
    pub field_drag: Option<crate::field_gutter::FieldDrag>,
    pub(crate) field_site: Option<crate::field_gutter::FieldSite>,
    /// The label of the step Redo would redo.
    pub(crate) undone: String,
    /// The creation draft open in a field, the row whose text a field edits (its key, once `compose` was told), the draft a
    /// build is to focus once it shows it (with its caret in UTF-16 units), and the compose change the next applied build must
    /// have seen (`Service::composed`).
    pub open: Option<OpenDraft>,
    pub(crate) editing_row: Option<String>,
    pub(crate) focus_on: Option<(String, usize)>,
    composed_at: u64,
    /// The file whose editor shows (Edit) instead of its preview: rendered Markdown, a running HTML page, or the text.
    pub editing: Option<String>,
    /// The page's title, edited in place in its header (`header.rs`), and the page and text it last showed there, so only an
    /// edit of that text renames.
    pub title: TextEdit,
    pub(crate) title_shown: (String, String),
    /// The Trash page, while the tab shows it in place of its item page (`trash.rs`).
    pub trash: Option<crate::trash::Trash>,
    /// Whether files dragged in from another app are over the page.
    pub file_over: bool,
}

fn today() -> String { chrono::Local::now().format("%Y-%m-%d").to_string() }

impl Tab {
    /// A tab on `path`, its build queued.
    pub fn new(id: TabId, conn: Rc<Conn>, path: &str) -> Tab { Tab::with(id, conn, path, Vec::new(), false) }

    /// A tab opened on `path` through `route`, the way another tab's row led there.
    pub fn routed(id: TabId, conn: Rc<Conn>, path: &str, route: Vec<page::Level>) -> Tab { Tab::with(id, conn, path, route, false) }

    /// A tab restored from the last run, which builds when it is first shown.
    pub fn restored(id: TabId, conn: Rc<Conn>, path: &str) -> Tab { Tab::with(id, conn, path, Vec::new(), true) }

    fn with(id: TabId, conn: Rc<Conn>, path: &str, route: Vec<page::Level>, unshown: bool) -> Tab {
        let mut tab = Tab {
            id, conn, pinned: false, spec: Spec::default(), pending: None, shared_spec: Arc::default(), specs: HashMap::new(), header: Header::default(), screen: None, nodes: Vec::new(), contents_rows: 0, collapsed_metadata: Default::default(), expanded_metadata: Default::default(), loading: false, unshown, draft_on_load: false,
            lines: Vec::new(), cursor: None, status: Status::default(), back: Vec::new(), forward: Vec::new(),
            redo: Vec::new(), log: Vec::new(), in_flight: 0, busy_since: None, slow: false, hovered: None, removing: HashSet::new(), queued_build: None,
            scroll: Rc::default(), scrolls: HashMap::new(), restore_scroll: None, restore_cursor: None,
            pass_vertical: false, crossing: None, scratch: TextEdit::new(""), notes: Default::default(), drag: None, incoming: None, rects: Default::default(),
            took_focus: false, wrote: false, opens: Vec::new(), editor: None, saving: HashMap::new(), menu: None, selected: Vec::new(), anchor: None, band: None, press_selects: false, effects: Vec::new(), pending_key: None, palette_answer: None, focus_title: false, pending_field: None, field_drag: None, field_site: None, undone: String::new(), open: None, editing_row: None, focus_on: None, composed_at: 0, editing: None, title: TextEdit::new(""), title_shown: Default::default(), trash: None, file_over: false,
        };
        tab.navigate(path, route);
        tab
    }

    /// A copy of this tab as another tab: the same page, disclosure and history.
    pub fn duplicate(&self, id: TabId) -> Tab {
        let mut tab = Tab::new(id, self.conn.clone(), &self.spec.path);
        tab.spec = self.spec.clone();
        tab.specs = self.specs.clone();
        tab.back = self.back.clone();
        tab.forward = self.forward.clone();
        tab.restore_scroll = Some(self.scroll.get());
        tab.reload();
        tab
    }

    /// Whether the page shows its file as a preview, which it does unless Edit opened the editor (FIL-05).
    pub fn previews_file(&self) -> bool { self.header.content.is_some() && self.editing.as_ref() != Some(&self.spec.path) }

    /// Whether the page is an HTML file running as a web page.
    pub fn runs_html(&self) -> bool { crate::html::is_html(&self.spec.path) && self.previews_file() }

    /// Whether the page shows its file in a web view: an HTML file running as a page, or a picture, PDF, audio or video
    /// file, which the web view shows as Safari does.
    pub fn runs_web(&self) -> bool { self.runs_html() || self.shows_media() }

    fn shows_media(&self) -> bool {
        self.trash.is_none() && self.header.item["entryKind"] == "file" && self.header.item["path"].as_str() == Some(self.spec.path.as_str())
            && matches!(ori_view::file_kind(&self.spec.path).viewer, ori_view::Viewer::Image | ori_view::Viewer::Pdf | ori_view::Viewer::Audio | ori_view::Viewer::Video)
    }

    /// Edit, or Preview: the file's editor, focused at the start, or the saved file previewed again. A file Ori cannot edit
    /// has no editor.
    pub fn toggle_preview(&mut self) {
        let Some(file) = self.header.content.as_mut() else { return };
        if self.editing.as_ref() != Some(&self.spec.path) {
            if !file.editable { return; }
            file.edit.set_caret(0);
            file.edit.focused = true;
            self.took_focus = true;
            self.editing = Some(self.spec.path.clone());
        } else {
            self.save_file();
            if let Some(file) = self.header.content.as_mut() { file.edit.focused = false; }
            self.editing = None;
        }
    }

    /// The tab's title: the page's item, or its last path segment while it loads.
    pub fn title(&self) -> String {
        if self.trash.is_some() { return "Trash".into(); }
        if self.spec.path.is_empty() { return self.conn.root_label(); }
        let title = page::item_text(&self.header.item);
        if title.is_empty() { self.spec.path.rsplit('/').next().unwrap_or_default().to_owned() } else { title }
    }

    /// Whether calls have been in flight long enough that "Loading…" is worth showing; the window checks each frame.
    pub fn check_slow(&mut self) -> bool {
        let slow = self.busy_since.is_some_and(|since| since.elapsed().as_millis() as u64 >= SLOW_MS);
        let changed = slow != self.slow;
        self.slow = slow;
        changed
    }

    /// Queues a call on the workspace's worker, its answer applied to this tab.
    pub fn run<T: Send + 'static>(&mut self, label: &'static str, work: impl FnOnce(&mut Worker) -> T + Send + 'static, apply: impl FnOnce(&mut Tab, T, f64) + Send + 'static) {
        let writes = matches!(label, "create" | "write" | "rename" | "remove" | "place" | "complete" | "undo" | "redo");
        if writes && !matches!(label, "undo" | "redo") { self.redo.clear(); }
        // Every job outside these reads may write, so it makes what the store holds stale once it is done.
        let reads = matches!(label, "build" | "commands" | "comments" | "config" | "copy" | "drag" | "facets" | "history" | "layers" | "live" | "read" | "select" | "titles" | "disclose" | "opened");
        let work = move |worker: &mut Worker| {
            if reads { return work(worker); }
            let write = worker.store.begin_write();
            worker.write = Some(write);
            let answer = work(worker);
            worker.write = None;
            worker.store.finish(write, true);
            answer
        };
        if self.in_flight == 0 {
            self.busy_since = Some(std::time::Instant::now());
            self.conn.service.wake_after(SLOW_MS + 50);
        }
        self.in_flight += 1;
        self.conn.service.run(self.id, work, move |t, answer, ms| {
            t.in_flight -= 1;
            if t.in_flight == 0 { t.busy_since = None; t.slow = false; }
            t.log.push((label.to_owned(), ms));
            if t.log.len() > 200 { t.log.remove(0); }
            if writes { t.wrote = true; }
            apply(t, answer, ms)
        });
    }

    /// Opens the workspace's service history, once per workspace, and makes its config due.
    pub fn connected(&mut self) {
        self.run("history", |worker| worker.client.call("/history/open", json!({})), |_, _, _| {});
        self.conn.config_read.set(ConfigRead::Due);
    }

    /// Reads the workspace's config; a failed read leaves it due, and a change while it was asked keeps it due.
    pub fn read_config(&mut self) {
        self.conn.config_read.set(ConfigRead::Asking);
        let asked = self.conn.favourites_written.get();
        self.run("config", |worker| -> crate::client::Result<Value> {
            let config = worker.client.call("/config", json!({}))?;
            let _ = worker.store.set_config(&config.to_string());
            Ok(config)
        }, move |t, config, _| {
            let still_asking = t.conn.config_read.get() == ConfigRead::Asking;
            match config {
                Ok(config) => { t.configured(config, asked); if still_asking { t.conn.config_read.set(ConfigRead::Current); } }
                Err(_) => if still_asking { t.conn.config_read.set(ConfigRead::Due); },
            }
        });
    }

    /// Shares the disclosure with a build that has not started, and queues a build unless one is still waiting to start.
    pub fn reload(&mut self) {
        *self.shared_spec.lock().unwrap() = (self.target().clone(), self.pending.is_some());
        if self.unshown { return; }
        if self.queued_build.as_ref().is_some_and(|started| !started.load(Ordering::Relaxed)) { return; }
        let started = Arc::new(AtomicBool::new(false));
        self.queued_build = Some(started.clone());
        let (shared, id, composed) = (self.shared_spec.clone(), self.id, self.conn.service.composed.clone());
        self.run("build", move |worker| {
            started.store(true, Ordering::Relaxed);
            let (spec, switching) = shared.lock().unwrap().clone();
            if switching { page::show_held(worker, id, &spec); }
            let seen = composed.load(Ordering::SeqCst);
            page::load(worker, &spec).and_then(|built| page::reloaded(worker, &spec, built)).map(|built| (seen, built))
        }, |t, built, _| match built {
            // A build that read the drafts before the last change to them is dropped; the change queued the one after it.
            Ok((seen, _)) if seen < t.composed_at && t.pending.is_none() => {}
            Ok((_, built)) => t.apply_built(built),
            Err(error) => { t.loading = false; t.pending = None; t.status = Status::error(error); }
        });
    }

    /// One event of the workspace's drafts and edits (`ori-view`'s compose), answered in this frame.
    pub fn compose(&self, event: Value) -> Value {
        self.conn.service.composer.event(&event.to_string()).ok().and_then(|answer| serde_json::from_str(&answer).ok()).unwrap_or(Value::Null)
    }

    /// The drafts or edits changed what the page shows: a build reads them, and builds that read them before are dropped.
    pub fn recompose(&mut self) {
        self.composed_at = self.conn.service.composed.fetch_add(1, Ordering::SeqCst) + 1;
        self.reload();
    }

    /// The items this tab shows that name a session, by path, with the sessions they show: what `/live` is asked about.
    pub fn live_shown(&self) -> Vec<(String, Value)> {
        let items = self.lines.iter().filter_map(|line| line.row.item()).chain(std::iter::once(&self.header.item));
        items.filter(|item| page::has_live_link(item)).filter_map(|item| Some((item["path"].as_str()?.to_owned(), page::live_links(item)))).collect()
    }

    /// The tab is drawn: its first build starts if it was waiting for that.
    pub fn show(&mut self) {
        if !self.unshown { return; }
        self.unshown = false;
        self.reload();
    }

    /// A build landed: the page it is for shows, every part at once, if it is the page the tab shows or is going to.
    pub(crate) fn apply_built(&mut self, built: Built) {
        let built_for = |spec: &Spec| spec.path == built.spec_path && spec.zoom == built.spec_zoom;
        match &self.pending {
            Some(next) if built_for(next) => self.commit_pending(),
            Some(_) => return,
            None if !built_for(&self.spec) => return,
            None => {}
        }
        self.loading = false;
        let mut content = self.header.content.take();
        match (&mut content, built.content) {
            (Some(file), Some((text, hash, editable))) => {
                // A build from before a write that is still going has the older text.
                if file.edit.text == file.saved && file.writes == 0 {
                    if file.edit.focused { file.bring(&file.saved.clone(), &text); } else if file.saved != text { file.edit.replace_text(text.clone()); }
                    *file.stored.lock().unwrap() = Stored { text: text.clone(), hash: hash.unwrap_or_default() };
                    file.typed = text.clone();
                    file.saved = text;
                }
                file.editable = editable;
            }
            (_, Some((text, hash, editable))) => content = Some(FileText::new(text, hash, editable)),
            (_, None) => content = None,
        }
        self.collapsed_metadata = built.collapsed_metadata;
        self.expanded_metadata = built.expanded_metadata;
        let mut screen = built.screen;
        let (nodes, contents_rows) = take_row_nodes(screen.as_mut());
        self.screen = screen;
        self.header = Header { item: built.item, fields: built.fields, unset: built.unset, content };
        self.notes.sync(&self.header.item);
        self.learn_titles();
        self.saving.retain(|_, saving| !saving.answered);
        let cursor_uid = self.cursor.and_then(|i| self.lines.get(i)).map(|line| line.uid);
        let tracked: Vec<u64> = self.selected.iter().copied().chain(cursor_uid).collect();
        let mut old: HashMap<String, Line> = std::mem::take(&mut self.lines).into_iter().rev().map(|line| (line.ident.clone(), line)).collect();
        let at: HashMap<&str, usize> = nodes.iter().enumerate().filter_map(|(i, node)| Some((node.key.as_deref()?, i))).collect();
        for mut row in built.rows {
            if !row.path.is_empty() && self.removing.contains(&row.path) { continue; }
            let node = at.get(row.key.as_str()).copied();
            let ident = node.and_then(|i| nodes[i].id.clone()).unwrap_or_else(|| row.key.clone());
            // An item's title saving shows the text its editor left with, which the tree's label has until the saved title arrives.
            if let Some(label) = node.filter(|i| matches!(row.kind, Kind::Item { comment: false, .. }) && matches!(nodes[*i].variants.get("state").map(String::as_str), Some("saving" | "failed"))).and_then(|i| nodes[i].children.iter().find(|part| part.component == Some(ori_view::Component::Label))?.text.clone()) { row.text = label; }
            let mut line = match old.remove(&ident) {
                Some(mut line) => {
                    if !line.edit.focused && line.edit.text != row.text { line.edit.replace_text(row.text.clone()); }
                    line.row = row;
                    line
                }
                None => match Self::moved_from(&mut old, &tracked, &row) {
                    Some(mut line) => { line.row = row; line }
                    None => Line::new(new_uid(), row),
                },
            };
            line.ident = ident;
            line.node = node;
            self.lines.push(line);
        }
        // Freeing thousands of small nodes takes milliseconds, which the frame need not wait for.
        let previous = std::mem::replace(&mut self.nodes, nodes);
        std::thread::spawn(move || drop(previous));
        self.contents_rows = contents_rows;
        if let Some((id, caret)) = self.focus_on.take() {
            match self.lines.iter().find(|line| line.ident == id) {
                Some(line) => { let (field, at) = (line.field(), crate::creation::byte_at(&line.edit.text, caret)); self.focus_field(&field, at); }
                None => if self.open.as_ref().is_some_and(|open| open.id == id) { self.focus_on = Some((id, caret)); },
            }
        }
        if let Some(cursor) = self.cursor {
            self.cursor = (!self.lines.is_empty()).then(|| cursor_uid.and_then(|uid| self.index_of_uid(uid)).unwrap_or(cursor).min(self.lines.len() - 1));
        }
        if std::mem::take(&mut self.draft_on_load) { self.new_item(); }
    }

    /// The selected or cursor line a placement moved to a new key (Indent, Outdent): the unclaimed one with the same file name and text, so the selection and cursor follow it.
    fn moved_from(old: &mut HashMap<String, Line>, tracked: &[u64], row: &Row) -> Option<Line> {
        if tracked.is_empty() || row.path.is_empty() { return None; }
        let name = row.path.rsplit('/').next();
        let key = old.iter().find(|(_, line)| tracked.contains(&line.uid) && line.row.path.rsplit('/').next() == name && line.row.text == row.text)?.0.clone();
        old.remove(&key)
    }

    /// The page's tree whole: its header and drawer, then its rows' nodes.
    pub fn screen_tree(&self) -> Option<ori_view::Node> {
        let mut page = self.screen.clone()?;
        if let Some(at) = page.children.iter().position(|child| child.component == Some(ori_view::Component::Contents)) {
            page.children.truncate(at + 1);
            page.children[at].children = self.nodes[..self.contents_rows].to_vec();
            page.children.extend_from_slice(&self.nodes[self.contents_rows..]);
        }
        Some(page)
    }

    /// The node the tree gives a line, or none for a continuation no build has placed yet.
    pub fn node_of(&self, line: &Line) -> Option<&ori_view::Node> { line.node.and_then(|at| self.nodes.get(at)) }

    /// Whether the line is in the comments section after the page's contents.
    pub fn after(&self, line: &Line) -> bool { line.node.is_some_and(|at| at >= self.contents_rows) }

    pub fn index_of_uid(&self, uid: u64) -> Option<usize> { self.lines.iter().position(|line| line.uid == uid) }

    pub fn line_mut(&mut self, uid: u64) -> Option<&mut Line> { self.lines.iter_mut().find(|line| line.uid == uid) }

    /// A call about a line answered.
    pub fn settled(&mut self, uid: u64) {
        if let Some(line) = self.line_mut(uid) { line.pending = line.pending.saturating_sub(1); }
    }

    pub fn mark_removing(&mut self, path: &str) { self.removing.insert(path.to_owned()); }
    pub fn unmark_removing(&mut self, path: &str) { self.removing.remove(path); }

    /// Opens a page, remembering the current one for Back. A pinned tab keeps its page and opens others in a new tab.
    pub fn open(&mut self, path: &str) { self.go(path, Vec::new()) }

    /// Opens `path` from this page as a click or `.` does: through the symlink at `link` when the row was one, so the crumbs and Up
    /// keep the link's place (NAV-03). `open` starts the page's own route.
    pub fn open_through(&mut self, path: &str, link: Option<&str>) {
        let route = self.target().route_to(path, link);
        self.go(path, route);
    }

    /// Opens `path` in this tab, with the route another tab's row led there.
    pub fn open_routed(&mut self, path: &str, route: Vec<page::Level>) { self.go(path, route) }

    /// Opens `path` at its own place; the page itself, reached through a symlink, reopens without the route (NAV-06). The Location link and Where it lives do this.
    pub fn open_physical(&mut self, path: &str) {
        if path != self.target().path { self.open(path); return; }
        if self.target().route.is_empty() { return; }
        self.back.push(self.visit());
        self.forward.clear();
        self.navigate(path, Vec::new());
    }

    fn go(&mut self, path: &str, route: Vec<page::Level>) {
        if self.trash.is_some() && self.pending.is_none() && path == self.spec.path && self.spec.zoom.is_empty() { self.trash = None; self.reload(); return; }
        if self.trash.is_none() && path == self.target().path && self.target().zoom.is_empty() { return; }
        if self.pinned { self.opens.push((path.to_owned(), Open::NewTab, route)); return; }
        self.back.push(self.visit());
        self.forward.clear();
        self.navigate(path, route);
    }

    /// Opens a page with `trail`, the pages above it, kept for Back after the current one: an `ori://` link's folders.
    pub fn open_trail(&mut self, trail: Vec<String>, path: &str) {
        if self.trash.is_none() && path == self.target().path && self.target().zoom.is_empty() { return; }
        if self.pinned { self.opens.push((path.to_owned(), Open::NewTab, Vec::new())); return; }
        self.back.push(self.visit());
        for page in trail { if self.back.last() != Some(&page) { self.back.push(page); } }
        self.forward.clear();
        self.navigate(path, Vec::new());
    }

    /// The page the tab is going to, or the one it shows when it is going nowhere.
    pub fn target(&self) -> &Spec { self.pending.as_ref().unwrap_or(&self.spec) }

    /// The page as Back and Forward keep it: its path, then the zoomed headings when a section is zoomed, then the route when it crossed a symlink.
    fn visit(&self) -> String {
        let spec = self.target();
        if spec.zoom.is_empty() && spec.route.is_empty() { return spec.path.clone(); }
        format!("{}\u{1}{}\u{2}{}", spec.path, serde_json::to_string(&spec.zoom).unwrap_or_default(), serde_json::to_string(&spec.route).unwrap_or_default())
    }

    /// Goes to a place Back or Forward kept.
    fn go_to(&mut self, place: &str) {
        let (place, route) = place.split_once('\u{2}').map_or((place, Vec::new()), |(place, route)| (place, serde_json::from_str(route).unwrap_or_default()));
        let (path, zoom) = place.split_once('\u{1}').map_or((place, Vec::new()), |(path, zoom)| (path, serde_json::from_str(zoom).unwrap_or_default()));
        if path != self.target().path || !self.target().zoom.is_empty() || self.target().route != route { self.navigate(path, route); }
        if !zoom.is_empty() { self.set_zoom(zoom); }
    }

    /// Shows a section of the page, or the whole page for none, as one step Back returns from (NAV-07).
    pub fn zoom_to(&mut self, zoom: Vec<page::Zoom>) {
        if zoom == self.target().zoom { return; }
        self.back.push(self.visit());
        self.forward.clear();
        self.set_zoom(zoom);
    }

    fn set_zoom(&mut self, zoom: Vec<page::Zoom>) {
        self.save_editor();
        let mut next = self.pending.take().unwrap_or_else(|| self.spec.clone());
        next.zoom = zoom;
        self.pending = Some(next);
        self.reload();
    }

    /// Opens a page here, in a new tab or to the side, with the route through the link or query that led there.
    fn open_row(&mut self, path: &str, link: Option<&str>, how: Open) {
        match how {
            Open::Here => self.open_through(path, link),
            other => { let route = self.target().route_to(path, link); self.opens.push((path.to_owned(), other, route)) }
        }
    }

    /// Opens `path` at its own place here, in a new tab or to the side, as a link inside a page does.
    pub fn open_with(&mut self, path: &str, how: Open) {
        match how {
            Open::Here => self.open(path),
            other => self.opens.push((path.to_owned(), other, Vec::new())),
        }
    }

    pub fn go_back(&mut self) {
        if self.trash.take().is_some() { self.reload(); return; }
        let Some(place) = self.back.pop() else { return };
        self.forward.push(self.visit());
        self.go_to(&place);
    }

    pub fn go_forward(&mut self) {
        let Some(place) = self.forward.pop() else { return };
        self.back.push(self.visit());
        self.go_to(&place);
    }

    /// Up leaves the innermost zoomed section first, then opens the parent (NAV-04).
    pub fn go_up(&mut self) {
        if let Some((_, outer)) = self.target().zoom.split_last() { let outer = outer.to_vec(); self.zoom_to(outer); return; }
        if self.target().path.is_empty() { return; }
        let mut levels = self.target().levels();
        levels.pop();
        let parent = levels.last().map_or(String::new(), |level| level.path.clone());
        self.go(&parent, page::crossed(levels));
    }

    /// Goes to `path`: the page the tab shows stays until the new one's build lands (`commit_pending`); a new tab, which shows
    /// nothing yet, takes it at once.
    fn navigate(&mut self, path: &str, route: Vec<page::Level>) {
        self.save_editor();
        self.commit_title();
        self.save_file();
        self.note_opened(path);
        let show_hidden = self.target().show_hidden;
        if let Some(left) = self.pending.take() { self.specs.insert(left.path.clone(), left); }
        let mut next = if path == self.spec.path { self.spec.clone() } else { self.specs.remove(path).unwrap_or_else(|| Spec { path: path.to_owned(), layout: "document".into(), ..Spec::default() }) };
        next.today = today();
        next.show_hidden = show_hidden;
        next.zoom.clear();
        next.route = route;
        if self.spec.layout.is_empty() {
            self.spec = next;
            self.restore_scroll = Some(self.scrolls.get(path).copied().unwrap_or(0.0));
            self.show_title();
            self.loading = true;
        } else {
            self.pending = Some(next);
        }
        self.reload();
    }

    /// Tells the workspace the user came to this page, for its `openedAt` on every device.
    fn note_opened(&mut self, path: &str) {
        // A tab restored at launch is the app's doing, not the user's.
        if path.is_empty() || path == self.spec.path || self.unshown { return; }
        let body = json!({ "path": path, "device": device() });
        self.run("opened", move |worker| { let _ = worker.client.call("/opened", body); }, |_, _, _| {});
    }

    /// The pending page's build landed: it becomes the page the tab shows, in the frame that draws its build.
    fn commit_pending(&mut self) {
        let Some(next) = self.pending.take() else { return };
        let previous = std::mem::replace(&mut self.spec, next);
        if previous.path != self.spec.path {
            self.scrolls.insert(previous.path.clone(), self.scroll.get());
            self.specs.insert(previous.path.clone(), previous);
            self.restore_scroll = Some(self.scrolls.get(&self.spec.path).copied().unwrap_or(0.0));
            self.header.content = None;
            self.editing = None;
        } else if previous.zoom != self.spec.zoom {
            self.restore_scroll = Some(0.0);
        }
        self.cursor = None;
        self.trash = None;
    }

    /// Expands or collapses a row in place, loading what it reveals; on a heading, folds or unfolds its section.
    pub fn toggle_expanded(&mut self, i: usize) {
        let row = &self.lines[i].row;
        if let Kind::Text { heading: Some(_), as_file: false } = row.kind {
            let key = row.key.clone();
            if !self.spec.collapsed_headings.remove(&key) { self.spec.collapsed_headings.insert(key); }
            self.reload();
            return;
        }
        if !row.expandable { return; }
        let key = row.key.clone();
        let path = row.target().unwrap_or_else(|| row.path.clone());
        if self.spec.expanded.remove(&key).is_none() { self.spec.expanded.insert(key, path); }
        self.reload();
    }

    /// What a press on a row that is not a field does: open it, fold it, or reveal what it hides.
    pub fn activate(&mut self, i: usize) { self.activate_with(i, Open::Here) }

    /// `activate`, opening what the row opens `how`.
    pub fn activate_with(&mut self, i: usize, how: Open) {
        let row = self.lines[i].row.clone();
        match &row.kind {
            Kind::Group { .. } => { if !self.spec.collapsed_groups.remove(&row.key) { self.spec.collapsed_groups.insert(row.key.clone()); } self.reload(); }
            Kind::Filtered { collection, .. } => { if !self.spec.revealed.remove(collection) { self.spec.revealed.insert(collection.clone()); } self.reload(); }
            Kind::Ghost { .. } => {
                let host = row.key.strip_prefix("ghost:").unwrap_or_default();
                self.insert("add", json!({ "kind": "insertion", "command": "item.add-inside", "keys": [host] }));
            }
            Kind::CommentsHeading { .. } => { self.spec.comments_open = !self.spec.comments_open; self.reload(); }
            Kind::Text { as_file: true, .. } => self.open_row(&row.path, None, how),
            Kind::Text { heading: Some(_), .. } => self.toggle_expanded(i),
            Kind::Item { comment: false, .. } => if let Some(target) = row.target() { self.open_row(&target, row.through(&target).as_deref(), how) },
            Kind::Field { name, item, .. } if name == "location" => if let Some(path) = item["path"].as_str() { self.open_physical(path) },
            Kind::Field { name, item, .. } if crate::fields::editable(name) && name != "status" => self.edit_field(&row.key, name, item),
            _ => {}
        }
    }

    /// Takes back the workspace's latest step through the service's history (UND), then rebuilds the page.
    pub fn undo(&mut self) {
        self.run("undo", |worker| {
            let latest = worker.client.call("/history/latest", json!({}))?;
            let Some(id) = latest["receipt"]["id"].as_str() else { return Ok(None) };
            worker.client.call("/history/undo", json!({ "receiptId": id })).map(Some)
        }, |t, result, _| {
            t.history_result(result, "undo");
            t.reload();
        });
    }

    pub fn redo_label(&self) -> Option<String> { self.redo.last().map(|_| self.undone.clone()) }

    pub fn redo(&mut self) {
        let Some(id) = self.redo.pop() else { self.status = "Nothing to redo".into(); return };
        self.run("redo", move |worker| worker.client.call("/history/redo", json!({ "receiptId": id })).map(Some), |t, result, _| {
            t.history_result(result, "redo");
            t.reload();
        });
    }

    fn history_result(&mut self, result: Result<Option<Value>, String>, direction: &str) {
        let result = match result {
            Ok(Some(result)) => result,
            Ok(None) => { self.status = "Nothing to undo".into(); return }
            Err(error) => { self.status = Status::error(error); return }
        };
        self.conn.config_read.set(ConfigRead::Due);
        let label = result["receipt"]["label"].as_str().unwrap_or("the last change").to_owned();
        let conflicts = result["conflicts"].as_array().map_or(0, Vec::len);
        self.status = match (direction, conflicts) {
            ("undo", 0) => format!("Undid {label}").into(),
            ("redo", 0) => format!("Redid {label}").into(),
            (_, n) => Status::error(format!("{} {label}, except {n} part{} changed since", if direction == "undo" { "Undid" } else { "Redid" }, if n == 1 { "" } else { "s" })),
        };
        if direction == "undo" && let Some(next) = result["nextReceipt"]["id"].as_str() { self.redo.push(next.to_owned()); self.undone = label; }
    }

    /// Writes the file page's text once typing has paused; the answer is how long until it is due.
    pub fn save_typing(&mut self) -> Option<std::time::Duration> {
        let now = std::time::Instant::now();
        let file = self.header.content.as_mut().filter(|file| file.editable)?;
        if file.edit.text != file.typed {
            file.typed = file.edit.text.clone();
            file.due = Some(now + std::time::Duration::from_millis(ori_view::file_kind(&self.spec.path).save_after_ms.into()));
        }
        if file.edit.text == file.saved { file.due = None; }
        let left = file.due?.saturating_duration_since(now);
        if left.is_zero() { self.write_file(); None } else { Some(left) }
    }

    /// Writes the file page's text if it changed, as its editor is left.
    pub fn save_file(&mut self) {
        self.write_file();
        if let Some(file) = &mut self.header.content { file.continues = false; }
    }

    fn write_file(&mut self) {
        let Some(file) = self.header.content.as_mut().filter(|file| file.editable && file.edit.text != file.saved) else { return };
        let (path, text, stored, continues) = (self.spec.path.clone(), file.edit.text.clone(), file.stored.clone(), file.continues);
        file.saved = text.clone();
        file.due = None;
        file.continues = true;
        file.writes += 1;
        let (written_path, sent) = (path.clone(), text.clone());
        self.run("write", move |worker| write_file(worker.client.as_ref(), &path, &text, &stored, continues), move |t, written, _| {
            if t.spec.path == written_path && let Some(file) = &mut t.header.content {
                file.writes = file.writes.saturating_sub(1);
                match &written {
                    Ok((text, _)) if *text != sent => {
                        let clean = file.edit.text == file.saved;
                        file.bring(&sent, text);
                        if clean { file.saved = file.edit.text.clone(); }
                    }
                    Ok(_) => {}
                    Err(_) => {
                        file.saved = file.stored.lock().unwrap().text.clone();
                        file.due = Some(std::time::Instant::now() + RETRY);
                        t.conn.service.wake_after(RETRY.as_millis() as u64);
                    }
                }
            }
            match written {
                Ok((_, true)) => t.status = Status::error("Lines you changed were also changed elsewhere. Both versions are in the text, theirs first."),
                Ok(_) => if t.status.error { t.status.clear() },
                Err(error) => t.status = Status::error(format!("Not saved yet: {error}. Ori tries again.")),
            }
            t.reload();
        });
    }

    pub fn set_layout(&mut self, layout: &str) {
        if self.spec.layout == layout { return; }
        self.spec.layout = layout.to_owned();
        self.reload();
    }

    pub fn set_grouping(&mut self, by: &str) {
        self.spec.grouping = Some(by.to_owned());
        self.spec.collapsed_groups.clear();
        self.reload();
    }

    /// Whether any field in the tab has focus.
    pub fn has_focus(&self) -> bool { self.title.focused || self.lines.iter().any(|line| line.edit.focused) || self.header.content.as_ref().is_some_and(|file| file.edit.focused) || self.editor_focused() }

    pub fn blur(&mut self) {
        for line in &mut self.lines { line.edit.focused = false; }
        self.title.focused = false;
        if let Some(file) = &mut self.header.content { file.edit.focused = false; }
        if let Some(editor) = &mut self.editor { for edit in &mut editor.edits { edit.focused = false; } }
    }
}

/// Another client's change: `/changes/poll` on a thread of its own, waking the window when the workspace changed. A gap in
/// its rounds longer than a few seconds means the machine slept, so connections made before it are dropped and the next ask
/// opens a new one; a failed ask is tried again at the usual pace. Each answer or failure also tells `sync` whether the tabs
/// can be vouched for, and a doubt (focus, wake) makes the next ask come at once.
fn watch_changes(client: Arc<dyn OriClient>, stop: Arc<AtomicBool>, changed: Arc<AtomicBool>, outside: Arc<AtomicUsize>, sync: Arc<Mutex<Freshness>>, waker: Arc<Mutex<Option<Waker>>>) {
    const PACE: std::time::Duration = std::time::Duration::from_millis(500);
    const IN_DOUBT: std::time::Duration = std::time::Duration::from_millis(100);
    const SLEPT: std::time::Duration = std::time::Duration::from_secs(5);
    std::thread::spawn(move || {
        let mut revision = None;
        let mut last = std::time::SystemTime::now();
        let wake = || if let Some(waker) = waker.lock().unwrap().as_ref() { waker(); };
        while !stop.load(Ordering::Relaxed) {
            let now = std::time::SystemTime::now();
            if now.duration_since(last).is_ok_and(|gap| gap > SLEPT) {
                client.reconnect();
                sync.lock().unwrap().doubt(std::time::Instant::now(), std::time::Duration::ZERO);
                wake();
            }
            last = now;
            if sync.lock().unwrap().take_kick() { client.nudge(); }
            let started = std::time::Instant::now();
            match client.changes(revision) {
                Ok((next, changed_since)) => {
                    if changed_since && revision.is_some() {
                        outside.fetch_add(1, Ordering::Relaxed);
                        changed.store(true, Ordering::Relaxed);
                        sync.lock().unwrap().saw_change();
                    }
                    let cleared = client.current_as_of(started).is_some_and(|as_of| sync.lock().unwrap().confirmed(as_of));
                    if cleared || (changed_since && revision.is_some()) { wake(); }
                    revision = Some(next);
                }
                Err(_) => { sync.lock().unwrap().failed(std::time::Instant::now()); wake(); }
            }
            let pace = { let sync = sync.lock().unwrap(); if sync.in_doubt() && !sync.failing() { IN_DOUBT } else { PACE } };
            let until = std::time::Instant::now() + pace;
            while std::time::Instant::now() < until && !stop.load(Ordering::Relaxed) && !sync.lock().unwrap().has_kick() { std::thread::sleep(std::time::Duration::from_millis(20)); }
        }
    });
}

/// This Mac's name, as the file its opens are kept in.
fn device() -> &'static str {
    static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    NAME.get_or_init(|| {
        let name = std::process::Command::new("hostname").output().map(|out| String::from_utf8_lossy(&out.stdout).trim().trim_end_matches(".local").to_lowercase()).unwrap_or_default();
        if name.is_empty() { "mac".into() } else { name }
    })
}
