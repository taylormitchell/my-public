//! The window: its panes and tabs (`panes.rs`, `tab.rs`), the workspaces they show (one `Conn` each, shared by its tabs),
//! search, the quick switcher, the tab and divider drags, the answers that arrive from the workers, and the layout kept for
//! the next launch. Drawing is in `view.rs`.

use crate::client::OriClient;
use crate::outline::tab_keys;
use crate::page;
use crate::panes::{Edge, Node, Pane, PaneId, TabId};
use crate::sync::{Dot, FOCUS_GRACE};
use crate::tab::{ConfigRead, Conn, Open, Status, Tab};
use crate::workspace::{Choice, Memory};
use rune::{AppSpec, Key, KeyEvent, Latest, TextEdit, Tx, Waker};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap};
use std::rc::Rc;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

#[derive(Clone, Debug)]
pub struct Hit { pub path: String, pub text: String, pub place: String, pub directory: bool, pub item: serde_json::Value }

/// A search field and its `/search` answers, newest ask wins: the sidebar's and the quick switcher's.
pub struct Search {
    pub edit: TextEdit,
    /// What the text searches: items, or for the link choosers what the link providers find.
    pub source: Source,
    asked: Option<String>,
    pub results: Latest<Result<Vec<Hit>, String>>,
    pub hits: Vec<Hit>,
    pub selected: usize,
}

impl Search {
    pub fn new() -> Search {
        Search { edit: TextEdit::new(""), source: Source::Items, asked: Some(String::new()), results: Latest::default().debounce(std::time::Duration::from_millis(80)), hits: Vec::new(), selected: 0 }
    }

    /// A search of what the link providers find, which lists what it finds before anything is typed.
    pub fn sourced(source: Source) -> Search { Search { source, asked: None, ..Search::new() } }

    /// Asks for the text's results when it changed since the last ask.
    pub fn ask_if_changed(&mut self, client: Option<Arc<dyn OriClient>>) {
        let text = self.edit.text.trim().to_owned();
        if self.asked.as_deref() == Some(text.as_str()) { return; }
        self.asked = Some(text.clone());
        self.selected = 0;
        let Some(client) = client else { return };
        match self.source {
            Source::Providers | Source::Assignees => { let send = self.source == Source::Assignees; return self.results.request(text, move |text| {
                let answer = client.call("/link/search", json!({ "query": text, "limit": 50, "send": send }))?;
                Ok(answer["results"].as_array().into_iter().flatten().map(|found| Hit {
                    path: found["uri"].as_str().unwrap_or_default().to_owned(), text: found["title"].as_str().unwrap_or_default().to_owned(),
                    place: found["subtitle"].as_str().or(found["stateLabel"].as_str()).unwrap_or_default().to_owned(), directory: false, item: found.clone(),
                }).collect())
            }) }
            Source::Items => {}
        }
        if text.is_empty() {
            self.results.cancel();
            self.hits.clear();
            return;
        }
        self.results.request(text, move |text| {
            let answer = client.call("/search", json!({ "query": text, "limit": 40 }))?;
            Ok(answer["items"].as_array().into_iter().flatten().map(|item| {
                let path = item["path"].as_str().unwrap_or_default().to_owned();
                Hit { text: page::item_text(item), place: parent_of(&path), directory: page::is_directory(item), path, item: item.clone() }
            }).collect())
        });
    }

    /// Takes newly arrived results; returns an error to show, if the search failed.
    pub fn take(&mut self) -> Option<Result<(), String>> {
        let hits = self.results.take()?;
        Some(hits.map(|hits| self.hits = hits))
    }

}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Source { Items, Providers, Assignees }

/// The item link picker (BLK-12): `[[`, or `@` at the start or after a space, typed in a Markdown editor (a file, a text
/// item, a todo title) searches items with the text after it; Up and Down pick, Enter or Tab or a click puts `[[path]]`
/// over the trigger and the query, and Escape leaves the text as typed.
pub struct LinkPicker {
    pub tab: TabId,
    pub field: String,
    /// The key path the caret is looked up by: `body:<tab>/content` for a file, the field's key for a row.
    pub key: String,
    pub start: usize,
    pub search: Search,
    dismissed: bool,
}

/// The type menu (NEW-05): `/` as the first character of an empty draft opens it under the caret; the text after it filters
/// `ori-view`'s options, Up and Down pick, Enter, Tab or a click chooses, and Escape leaves the `/` as typed.
pub struct SlashMenu {
    pub tab: TabId,
    pub field: String,
    pub options: Vec<Value>,
    pub selected: usize,
    dismissed: bool,
}

impl State {
    /// Follows the focused draft: a typed prefix retypes it, and a leading `/` opens or filters the type menu.
    fn follow_creation(&mut self) {
        let Some(id) = self.active_id() else { self.slash = None; return };
        let Some(tab) = self.tabs.get_mut(&id) else { return };
        let Some(i) = tab.focused() else { self.slash = None; return };
        tab.follow_field(i);
        let line = &tab.lines[i];
        let empty_text = match &tab.open {
            Some(open) if open.id == line.ident => open.kind == "text",
            _ => matches!(line.row.kind, crate::page::Kind::Text { heading: None, as_file: false }) && line.row.text.trim().is_empty(),
        };
        let (start, caret) = line.edit.range();
        let (before, after) = line.edit.text.split_at(caret);
        let query = (empty_text && start == caret).then(|| crate::creation::rule(json!({ "event": "slash-query", "before": before, "after": after })));
        let Some(query) = query.as_ref().and_then(Value::as_str) else { self.slash = None; return };
        let field = line.field();
        let options: Vec<Value> = crate::creation::rule(json!({ "event": "slash", "query": query })).as_array().cloned().unwrap_or_default()
            .into_iter().filter(|option| option["type"].as_str().is_some_and(|kind| crate::creation::DRAFTS.contains(&kind))).collect();
        let kept = self.slash.as_ref().filter(|menu| menu.tab == id && menu.field == field);
        let (selected, dismissed) = kept.map_or((0, false), |menu| (menu.selected.min(options.len().saturating_sub(1)), menu.dismissed));
        self.slash = Some(SlashMenu { tab: id, field, options, selected, dismissed });
    }

    pub fn slash_shown(&self) -> Option<&SlashMenu> { self.slash.as_ref().filter(|menu| !menu.dismissed && !menu.options.is_empty()) }

    /// The type menu's keys, ahead of the editor's: whether it took `ev`.
    pub fn slash_key(&mut self, ev: &KeyEvent) -> bool {
        let Some(menu) = self.slash.as_mut().filter(|menu| !menu.dismissed && !menu.options.is_empty()) else { return false };
        let plain = !(ev.mods.cmd || ev.mods.alt || ev.mods.ctrl || ev.mods.shift);
        let count = menu.options.len();
        match ev.key {
            Key::Escape => { menu.dismissed = true; true }
            Key::Down | Key::Up if plain => { menu.selected = (menu.selected + if ev.key == Key::Down { 1 } else { count - 1 }) % count; true }
            Key::Enter | Key::Tab if plain => { let i = menu.selected; self.choose_slash(i); true }
            _ => false,
        }
    }

    /// The menu's `i`th option: the draft becomes its type, with its text (a heading's marker), keeping where it goes.
    pub fn choose_slash(&mut self, i: usize) {
        let Some(menu) = self.slash.take() else { return };
        let Some(option) = menu.options.get(i) else { return };
        let (kind, text) = (option["type"].as_str().unwrap_or("text").to_owned(), option["text"].as_str().unwrap_or_default().to_owned());
        let Some(tab) = self.tabs.get_mut(&menu.tab) else { return };
        let existing = tab.index_of(&menu.field).filter(|&i| !tab.is_open(i));
        if kind == "symlink" || kind == "provider-link" {
            let chosen = match existing {
                Some(i) => Some(tab.leave_for_link(i)),
                None => tab.drop_draft(&menu.field),
            };
            let Some((at, replaces)) = chosen else { return };
            let provider = kind == "provider-link";
            let caption = if provider { format!("Place a link from a provider in /{}", at.parent) } else { format!("Place a link in /{}", at.parent) };
            let placeholder = if provider { "Search" } else { "Search items" };
            self.open_palette(crate::palette::Mode::Choose(crate::palette::Chooser { caption, placeholder: placeholder.into(), action: crate::palette::Choice::Link { at, replaces, provider } }));
            return;
        }
        match existing {
            Some(_) if kind != "text" => tab.stage_replacement(&menu.field, &kind, &text),
            Some(i) => { tab.lines[i].edit.replace_text(text.clone()); tab.lines[i].edit.set_caret(text.len()); }
            None => tab.retype_draft(&menu.field, &kind, &text),
        }
    }

    /// Opens, follows or closes the picker for the active tab's focused editor, and asks for what its query matches.
    fn follow_link_picker(&mut self) {
        let Some(id) = self.active_id() else { self.link_picker = None; return };
        let Some(tab) = self.tabs.get(&id) else { return };
        let file = tab.header.content.as_ref().filter(|file| file.edit.focused && tab.spec.path.ends_with(".md"));
        let (field, key, edit) = match file {
            Some(file) => ("content".to_owned(), format!("body:{id}/content"), &file.edit),
            None => match tab.focused() {
                Some(i) if tab.lines[i].row.editable() => (tab.lines[i].field(), tab.lines[i].field(), &tab.lines[i].edit),
                _ => { self.link_picker = None; return }
            },
        };
        let trigger = (edit.anchor == edit.focus).then(|| crate::markdown::link_trigger(&edit.text, edit.focus)).flatten();
        let Some((start, query)) = trigger else { self.link_picker = None; return };
        let query = edit.text[query..edit.focus].to_owned();
        let client = tab.conn.client.clone();
        let same = self.link_picker.as_ref().is_some_and(|picker| picker.tab == id && picker.field == field && picker.start == start);
        if !same { self.link_picker = Some(LinkPicker { tab: id, field, key, start, search: Search::new(), dismissed: false }); }
        let Some(picker) = self.link_picker.as_mut().filter(|picker| !picker.dismissed) else { return };
        if picker.search.edit.text != query { picker.search.edit.replace_text(query); }
        picker.search.ask_if_changed(Some(client));
        let _ = picker.search.take();
    }

    /// The picker's keys, ahead of the editor's: whether it took `ev`.
    pub fn link_picker_key(&mut self, ev: &KeyEvent) -> bool {
        let Some(picker) = self.link_picker.as_mut().filter(|picker| !picker.dismissed) else { return false };
        let plain = !(ev.mods.cmd || ev.mods.alt || ev.mods.ctrl || ev.mods.shift);
        let count = picker.search.hits.len();
        match ev.key {
            Key::Escape => { picker.dismissed = true; true }
            Key::Down | Key::Up if plain && count > 0 => {
                picker.search.selected = (picker.search.selected + if ev.key == Key::Down { 1 } else { count - 1 }) % count;
                true
            }
            Key::Enter | Key::Tab if plain && count > 0 => { let i = picker.search.selected; self.choose_link(i); true }
            _ => false,
        }
    }

    /// Puts the picker's `i`th match over its trigger and query.
    pub fn choose_link(&mut self, i: usize) {
        let Some(picker) = self.link_picker.take() else { return };
        let Some(hit) = picker.search.hits.get(i) else { return };
        let (id, field, start, path) = (picker.tab, picker.field.clone(), picker.start, hit.path.clone());
        self.act(id, |tab| tab.insert_item_link(&field, start, &path));
    }

    pub fn link_picker_shown(&self) -> Option<&LinkPicker> { self.link_picker.as_ref().filter(|picker| !picker.dismissed) }
}

fn parent_of(path: &str) -> String { path.rsplit_once('/').map_or(String::new(), |(parent, _)| parent.to_owned()) }

pub struct Picker {
    pub open: bool,
    pub edit: TextEdit,
    pub error: Option<String>,
}

/// A tab being dragged by its button, and where a release would put it.
pub struct TabDrag { pub tab: TabId, moved: bool, pub target: Option<TabDrop> }

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum TabDrop {
    /// Into a pane's tab strip, before the tab at `index`.
    Strip { pane: PaneId, index: usize },
    /// Beside a pane, splitting it.
    Edge { pane: PaneId, edge: Edge },
}

/// A divider being dragged: the split (its path in the tree), the divider after child `index`, and the sizes at the press.
pub struct Resize { path: Vec<usize>, index: usize, sizes: Vec<f32> }

/// Where the view drew the panes, their tab strips, the tabs and the splits in the last frame, which the drags read.
#[derive(Default)]
pub struct Rects {
    pub panes: Vec<(PaneId, [f32; 4])>,
    pub strips: Vec<(PaneId, [f32; 4])>,
    pub tabs: HashMap<TabId, [f32; 4]>,
    pub splits: HashMap<String, [f32; 4]>,
    /// The tabs drawn with their rows, so a scroll waiting for them can be restored.
    pub drawn: Vec<TabId>,
}

fn inside(rect: &[f32; 4], x: f32, y: f32) -> bool { x >= rect[0] && x < rect[0] + rect[2] && y >= rect[1] && y < rect[1] + rect[3] }

/// What the window keeps for the next launch: the panes, which is active, and each tab's workspace, page and history.
#[derive(Serialize, Deserialize)]
struct Saved { root: Node, active: PaneId, tabs: Vec<SavedTab> }

#[derive(Serialize, Deserialize)]
struct SavedTab {
    id: TabId,
    workspace: Choice,
    path: String,
    back: Vec<String>,
    forward: Vec<String>,
    pinned: bool,
    scroll: f32,
    layout: String,
    grouping: Option<String>,
    /// The expanded rows, so the page comes back as tall as it was and its scroll lands where it was.
    #[serde(default)]
    expanded: BTreeMap<String, String>,
    /// The row cursor's row.
    #[serde(default)]
    cursor: Option<String>,
}

pub struct State {
    pub memory: Memory,
    pub picker: Picker,
    /// The workspaces the tabs show, by `Choice::place`.
    conns: HashMap<String, Rc<Conn>>,
    /// The workspace the sidebar shows and a new tab opens: the active tab's, or the last one's.
    pub home: Option<Rc<Conn>>,
    pub tabs: BTreeMap<TabId, Tab>,
    pub root: Node,
    pub active: PaneId,
    /// The palette (command search, the quick switcher, a chooser), while open.
    pub palette: Option<crate::palette::Palette>,
    pub link_picker: Option<LinkPicker>,
    pub slash: Option<SlashMenu>,
    pub tab_drag: Option<TabDrag>,
    /// Ctrl-Cmd-S hides the sidebar, as on the web; kept in `Prefs`.
    pub sidebar_hidden: bool,
    /// The last status a tab gave, shown as a toast for a few seconds, and each tab's status as last seen.
    pub toast: Option<Toast>,
    /// The sync dot at the window's top right, with its tooltip, while a workspace's tabs cannot be vouched for (`sync.rs`).
    pub sync_dot: Option<(Dot, String)>,
    /// A dot held on screen whatever the workspaces say, for a snapshot of each state.
    pub pinned_dot: Option<Dot>,
    seen_status: HashMap<TabId, Status>,
    resize: Option<Resize>,
    pub rects: RefCell<Rects>,
    /// The running HTML pages the last frame drew, for their web views (`html.rs`).
    pub html: RefCell<crate::html::Plan>,
    /// What a field's edit handler gets when its tab or line is gone.
    pub(crate) scratch: TextEdit,
    /// Workspace settings or Help, over the window.
    pub sheet: Option<crate::sheets::Sheet>,
    pub waker: Arc<Mutex<Option<Waker>>>,
    /// Watches the installed bundle for a newer build (`update.rs`); none outside `Ori.app`.
    pub update: Option<crate::update::Updater>,
    next_id: u64,
    framed: bool,
    /// The layout as last saved, and without its scroll offsets, so it is written only when it changes, and a scroll at most
    /// every two seconds.
    saved: String,
    saved_shape: String,
    saved_at: std::time::Instant,
}

impl State {
    pub fn new(memory: Memory) -> State {
        let sidebar_hidden = memory.sidebar_hidden();
        State {
            memory, picker: Picker { open: false, edit: TextEdit::new(""), error: None }, conns: HashMap::new(), home: None,
            tabs: BTreeMap::new(), root: Node::Pane(Pane { id: 1, tabs: Vec::new(), active: 0 }), active: 1,
            palette: None, link_picker: None, slash: None, tab_drag: None, sidebar_hidden, toast: None, sync_dot: None, pinned_dot: None, seen_status: HashMap::new(), resize: None, rects: RefCell::default(), html: RefCell::default(), scratch: TextEdit::new(""), sheet: None,
            waker: Arc::default(), update: crate::update::Updater::watching(), next_id: 1, framed: false, saved: String::new(), saved_shape: String::new(), saved_at: std::time::Instant::now(),
        }
    }

    fn next_id(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }

    pub fn active_id(&self) -> Option<TabId> { self.root.pane(self.active)?.active_tab() }
    pub fn active_tab(&self) -> Option<&Tab> { self.tabs.get(&self.active_id()?) }
    pub fn active_tab_mut(&mut self) -> Option<&mut Tab> { let id = self.active_id()?; self.tabs.get_mut(&id) }

    /// The active tab, which the checks and scenes read; there is one whenever a workspace is open.
    pub fn tab(&self) -> &Tab { self.active_tab().expect("an open tab") }
    pub fn tab_mut(&mut self) -> &mut Tab { self.active_tab_mut().expect("an open tab") }

    /// The text a field of the tab `id` edits: a line's, or `content` for a file page's.
    pub fn field_edit(&mut self, id: TabId, field: &str) -> &mut TextEdit {
        match self.tabs.get_mut(&id) {
            Some(tab) if field == "title" => &mut tab.title,
            Some(tab) if field == "content" => match &mut tab.header.content { Some(file) => &mut file.edit, None => &mut tab.scratch },
            Some(tab) if field.starts_with("note:") => tab.notes.edit(field[5..].parse().unwrap_or(0)),
            Some(tab) if field.starts_with("fe:") => tab.editor_edit(field.rsplit(':').next().and_then(|i| i.parse().ok()).unwrap_or(usize::MAX)),
            Some(tab) => tab.edit_of(field),
            None => &mut self.scratch,
        }
    }


    /// The workspace's connection, opening it if no tab has it open. The flag says it is new.
    fn conn_for(&mut self, choice: &Choice) -> Result<(Rc<Conn>, bool), String> {
        if let Some(conn) = self.conns.get(&choice.place()) { return Ok((conn.clone(), false)); }
        let conn = Conn::open(choice.clone(), self.waker.clone())?;
        self.conns.insert(choice.place(), conn.clone());
        Ok((conn, true))
    }

    fn make_tab(&mut self, conn: Rc<Conn>, fresh: bool, path: &str) -> TabId { self.make_tab_through(conn, fresh, path, Vec::new()) }

    fn make_tab_through(&mut self, conn: Rc<Conn>, fresh: bool, path: &str, route: Vec<crate::page::Level>) -> TabId {
        let id = self.next_id();
        let mut tab = Tab::routed(id, conn, path, route);
        if fresh { tab.connected(); }
        self.tabs.insert(id, tab);
        id
    }

    /// Opens a workspace from the picker in the active tab (or the first tab), at its last page or the one given.
    pub fn choose(&mut self, choice: Choice, page: Option<String>) {
        let (conn, fresh) = match self.conn_for(&choice) {
            Ok(opened) => opened,
            Err(error) => {
                self.picker.open = true;
                self.picker.error = Some(error);
                return;
            }
        };
        self.memory.choose(&choice);
        let page = page.or_else(|| self.memory.page(&choice)).unwrap_or_default();
        let id = self.make_tab(conn.clone(), fresh, &page);
        let pane = self.root.pane_mut(self.active).expect("the active pane");
        match pane.active_tab() {
            Some(old) => { pane.tabs[pane.active] = id; self.tabs.remove(&old); }
            None => { pane.tabs.push(id); pane.active = 0; }
        }
        self.home = Some(conn);
        self.picker = Picker { open: false, edit: TextEdit::new(""), error: None };
        self.drop_unused();
    }

    /// Closes the connections no tab uses.
    fn drop_unused(&mut self) {
        let home = self.home.as_ref().map(|conn| conn.choice.place());
        let tabs = &self.tabs;
        self.conns.retain(|place, _| Some(place) == home.as_ref() || tabs.values().any(|tab| &tab.conn.choice.place() == place));
    }

    /// Runs `f` on a tab from one of its handlers: the tab becomes the active one, and the window carries out what it asked.
    pub fn act<R>(&mut self, id: TabId, f: impl FnOnce(&mut Tab) -> R) -> Option<R> {
        let answer = f(self.tabs.get_mut(&id)?);
        self.focus_tab(id);
        self.after(id);
        Some(answer)
    }

    /// What a tab asked for in a handler or an answer: when a field of its took focus the rest of the window loses it; when a
    /// write of its landed the workspace's other tabs reload, so a page open twice stays the same; pages it opens elsewhere.
    fn after(&mut self, id: TabId) {
        let Some(tab) = self.tabs.get_mut(&id) else { return };
        let (took_focus, wrote, opens) = (std::mem::take(&mut tab.took_focus), std::mem::take(&mut tab.wrote), std::mem::take(&mut tab.opens));
        let conn = tab.conn.clone();
        if took_focus {
            self.palette = None;
            for (other, tab) in &mut self.tabs { if *other != id { tab.blur(); } }
        }
        if wrote {
            for (other, tab) in &mut self.tabs { if *other != id && Rc::ptr_eq(&tab.conn, &conn) { tab.reload(); } }
        }
        for (path, how, route) in opens { self.open_through(id, &path, how, route); }
    }

    /// Makes the tab the active one, in the active pane.
    pub fn focus_tab(&mut self, id: TabId) {
        let Some(pane_id) = self.root.pane_of(id) else { return };
        let pane = self.root.pane_mut(pane_id).unwrap();
        let at = pane.tabs.iter().position(|tab| *tab == id).unwrap();
        let shown = pane.active == at && self.active == pane_id;
        pane.active = at;
        self.active = pane_id;
        if let Some(tab) = self.tabs.get_mut(&id) {
            if !shown && tab.restore_scroll.is_none() && tab.scroll.get() > 0.0 { tab.restore_scroll = Some(tab.scroll.get()); }
            self.home = Some(tab.conn.clone());
        }
    }

    /// Opens `path` from the tab `from`: in it, in a new tab after it, or in the pane to the side (split off when there is none).
    pub fn open_from(&mut self, from: TabId, path: &str, how: Open) { self.open_through(from, path, how, Vec::new()) }

    /// `open_from`, with the route to `path` through the link or query its row sits in (NAV-03).
    pub fn open_through(&mut self, from: TabId, path: &str, how: Open, route: Vec<crate::page::Level>) {
        let Some(conn) = self.tabs.get(&from).map(|tab| tab.conn.clone()) else { return };
        let Some(pane) = self.root.pane_of(from) else { return };
        match how {
            Open::Here => { self.act(from, |tab| if route.is_empty() { tab.open(path) } else { tab.open_routed(path, route) }); }
            Open::NewTab => {
                let at = self.root.pane(pane).unwrap().tabs.iter().position(|tab| *tab == from).unwrap() + 1;
                let id = self.make_tab_through(conn, false, path, route);
                self.insert_tab(pane, at, id);
            }
            Open::Side => {
                let panes: Vec<PaneId> = self.root.panes().iter().map(|pane| pane.id).collect();
                match panes.iter().position(|id| *id == pane).and_then(|i| panes.get(i + 1)).copied().and_then(|side| self.root.pane(side).unwrap().active_tab()) {
                    Some(shown) => { self.focus_tab(shown); self.act(shown, |tab| if route.is_empty() { tab.open(path) } else { tab.open_routed(path, route) }); }
                    None => { let id = self.make_tab_through(conn, false, path, route); let new = self.next_id(); self.root.split(pane, Edge::Right, Pane::new(new, id)); self.focus_tab(id); }
                }
            }
        }
    }

    /// Puts a tab in a pane before `at` (pinned tabs stay first) and makes it active.
    fn insert_tab(&mut self, pane: PaneId, at: usize, id: TabId) {
        let tabs = &self.tabs;
        let pane_ref = self.root.pane_mut(pane).unwrap();
        pane_ref.tabs.insert(at.min(pane_ref.tabs.len()), id);
        pane_ref.tabs.sort_by_key(|tab| !tabs.get(tab).is_some_and(|tab| tab.pinned));
        self.focus_tab(id);
    }

    /// A new tab at the workspace's root in the active pane, with the quick switcher open to say where to go.
    pub fn new_tab(&mut self) {
        let Some(conn) = self.home.clone() else { self.picker.open = true; return };
        let id = self.make_tab(conn, false, "");
        let pane = self.root.pane(self.active).unwrap();
        let at = pane.active_tab().map_or(pane.tabs.len(), |_| pane.active + 1);
        self.insert_tab(self.active, at, id);
        self.open_palette(crate::palette::Mode::Switch);
    }

    /// Closes a tab, writing what its fields hold; the last tab of a pane closes the pane, unless it is the window's only one.
    pub fn close_tab(&mut self, id: TabId) {
        let Some(pane_id) = self.root.pane_of(id) else { return };
        if let Some(tab) = self.tabs.get_mut(&id) {
            if let Some(i) = tab.focused() { tab.commit(i); }
            tab.save_file();
            tab.save_editor();
        }
        let pane = self.root.pane_mut(pane_id).unwrap();
        let at = pane.tabs.iter().position(|tab| *tab == id).unwrap();
        pane.tabs.remove(at);
        if at < pane.active || pane.active >= pane.tabs.len() { pane.active = pane.active.saturating_sub(1); }
        let empty = pane.tabs.is_empty();
        self.tabs.remove(&id);
        if empty && self.root.panes().len() > 1 { self.remove_pane(pane_id); }
        if let Some(id) = self.active_id() { self.focus_tab(id); }
        self.drop_unused();
    }

    fn remove_pane(&mut self, id: PaneId) {
        let order: Vec<PaneId> = self.root.panes().iter().map(|pane| pane.id).collect();
        let at = order.iter().position(|pane| *pane == id).unwrap_or(0);
        self.root.remove_pane(id);
        if self.active == id || self.root.pane(self.active).is_none() {
            let left: Vec<PaneId> = self.root.panes().iter().map(|pane| pane.id).collect();
            self.active = left[at.saturating_sub(1).min(left.len() - 1)];
        }
    }

    /// Cmd-W: closes the active tab, unless it is pinned.
    pub fn close_active(&mut self) {
        let Some(id) = self.active_id() else { return };
        if self.tabs[&id].pinned { self.tabs.get_mut(&id).unwrap().status = Status::error("This tab is pinned; unpin it to close it"); return; }
        self.close_tab(id);
    }

    pub fn close_others(&mut self, id: TabId) {
        let Some(pane) = self.root.pane_of(id) else { return };
        let others: Vec<TabId> = self.root.pane(pane).unwrap().tabs.iter().copied().filter(|tab| *tab != id && !self.tabs[tab].pinned).collect();
        for other in others { self.close_tab(other); }
    }

    pub fn toggle_pin(&mut self, id: TabId) {
        let Some(tab) = self.tabs.get_mut(&id) else { return };
        tab.pinned = !tab.pinned;
        let Some(pane) = self.root.pane_of(id) else { return };
        let tabs = &self.tabs;
        self.root.pane_mut(pane).unwrap().tabs.sort_by_key(|tab| !tabs.get(tab).is_some_and(|tab| tab.pinned));
        self.focus_tab(id);
    }

    /// Cmd-Shift-[ and ]: the tab before or after the active one in its pane, wrapping.
    pub fn cycle_tab(&mut self, step: isize) {
        let pane = self.root.pane(self.active).unwrap();
        if pane.tabs.is_empty() { return; }
        let at = (pane.active as isize + step).rem_euclid(pane.tabs.len() as isize) as usize;
        let id = pane.tabs[at];
        self.focus_tab(id);
    }

    /// Cmd-1 to Cmd-8 pick that tab of the active pane, Cmd-9 its last.
    pub fn select_tab(&mut self, n: usize) {
        let pane = self.root.pane(self.active).unwrap();
        let Some(id) = (if n == 9 { pane.tabs.last() } else { pane.tabs.get(n - 1) }).copied() else { return };
        self.focus_tab(id);
    }

    /// Cmd-\ (beside) and Cmd-Shift-\ (below): the active tab again in a new pane on that edge.
    pub fn split(&mut self, edge: Edge) {
        let Some(id) = self.active_id() else { return };
        let copy = self.next_id();
        let tab = self.tabs[&id].duplicate(copy);
        self.tabs.insert(copy, tab);
        let pane = self.next_id();
        self.root.split(self.active, edge, Pane::new(pane, copy));
        self.focus_tab(copy);
    }

    pub fn tab_drag_start(&mut self, id: TabId) {
        self.focus_tab(id);
        self.tab_drag = Some(TabDrag { tab: id, moved: false, target: None });
    }

    /// The pointer is at `x`, `y` in the window, `travel` from the press: over a tab strip the tab goes among its tabs, near
    /// a pane's edge it splits the pane there, elsewhere over a pane it joins the pane's tabs.
    pub fn tab_drag_to(&mut self, x: f32, y: f32, travel: f32) {
        let target = self.drop_at(x, y);
        let Some(drag) = &mut self.tab_drag else { return };
        drag.moved |= travel > 4.0;
        drag.target = if drag.moved { target } else { None };
    }

    fn drop_at(&self, x: f32, y: f32) -> Option<TabDrop> {
        let rects = self.rects.borrow();
        if let Some((pane, _)) = rects.strips.iter().find(|(_, rect)| inside(rect, x, y)) {
            let tabs = &self.root.pane(*pane)?.tabs;
            let index = tabs.iter().filter(|tab| rects.tabs.get(tab).is_some_and(|rect| rect[0] + rect[2] / 2.0 < x)).count();
            return Some(TabDrop::Strip { pane: *pane, index });
        }
        let (pane, rect) = rects.panes.iter().find(|(_, rect)| inside(rect, x, y))?;
        let (fx, fy) = ((x - rect[0]) / rect[2], (y - rect[1]) / rect[3]);
        let edges = [(fx, Edge::Left), (1.0 - fx, Edge::Right), (fy, Edge::Top), (1.0 - fy, Edge::Bottom)];
        let (distance, edge) = edges.into_iter().min_by(|a, b| a.0.total_cmp(&b.0)).unwrap();
        if distance < 0.25 { return Some(TabDrop::Edge { pane: *pane, edge }); }
        Some(TabDrop::Strip { pane: *pane, index: self.root.pane(*pane)?.tabs.len() })
    }

    pub fn tab_drag_end(&mut self, cancelled: bool) {
        let Some(drag) = self.tab_drag.take() else { return };
        if let Some(target) = drag.target.filter(|_| !cancelled) { self.move_tab(drag.tab, target); }
    }

    /// Moves a tab into a pane's strip or to a pane's edge, closing the pane it leaves if that was its last tab.
    pub fn move_tab(&mut self, id: TabId, to: TabDrop) {
        let Some(from) = self.root.pane_of(id) else { return };
        let source = self.root.pane(from).unwrap();
        let at = source.tabs.iter().position(|tab| *tab == id).unwrap();
        let alone = source.tabs.len() == 1;
        if let TabDrop::Edge { pane, .. } = to && pane == from && alone { return; }
        let source = self.root.pane_mut(from).unwrap();
        source.tabs.remove(at);
        if at < source.active || source.active >= source.tabs.len() { source.active = source.active.saturating_sub(1); }
        match to {
            TabDrop::Strip { pane, index } => {
                let index = if pane == from && at < index { index - 1 } else { index };
                self.insert_tab(pane, index, id);
            }
            TabDrop::Edge { pane, edge } => {
                let new = self.next_id();
                self.root.split(pane, edge, Pane::new(new, id));
                self.focus_tab(id);
            }
        }
        if self.root.pane(from).is_some_and(|pane| pane.tabs.is_empty()) { self.remove_pane(from); }
        self.focus_tab(id);
    }

    pub fn resize_start(&mut self, path: Vec<usize>, index: usize) {
        let Some(Node::Split { sizes, .. }) = self.root.at_mut(&path) else { return };
        self.resize = Some(Resize { sizes: sizes.clone(), path, index });
    }

    /// The divider moved `dx`, `dy` from the press: the two children beside it trade that much of the split's length.
    pub fn resize_to(&mut self, dx: f32, dy: f32) {
        let Some(resize) = &self.resize else { return };
        let Some(rect) = self.rects.borrow().splits.get(&split_key(&resize.path)).copied() else { return };
        let Some(Node::Split { axis, sizes, .. }) = self.root.at_mut(&resize.path) else { return };
        let (travel, length) = if *axis == crate::panes::Axis::Row { (dx, rect[2]) } else { (dy, rect[3]) };
        let (i, start) = (resize.index, &resize.sizes);
        let pair = start[i] + start[i + 1];
        let first = (start[i] + travel / length.max(1.0)).clamp(0.12 * pair, 0.88 * pair);
        sizes[i] = first;
        sizes[i + 1] = pair - first;
    }

    pub fn resize_end(&mut self) { self.resize = None; }

    pub fn in_flight(&self) -> usize { self.tabs.values().map(|tab| tab.in_flight).sum() }

    pub fn searching(&self) -> bool { self.palette.as_ref().is_some_and(|palette| palette.search.results.is_pending()) }

    /// Applies the answers that arrived for each tab, and reloads a workspace's tabs when another client changed it.
    fn take_answers(&mut self) -> bool {
        let mut changed = false;
        for conn in self.conns.values().cloned().collect::<Vec<_>>() {
            for (id, apply) in conn.service.take() {
                changed = true;
                if let Some(tab) = self.tabs.get_mut(&id) { apply(tab); }
                self.after(id);
            }
            if conn.changed.swap(false, Ordering::Relaxed) {
                conn.config_read.set(ConfigRead::Due);
                let mut reloaded = 0;
                for tab in self.tabs.values_mut() { if Rc::ptr_eq(&tab.conn, &conn) { tab.reload(); reloaded += 1; } }
                crate::telemetry::feed_reload(reloaded);
                changed = true;
            }
        }
        changed
    }

    /// Asks each workspace's `/live` every 5 seconds while its tabs show an item that names a link, and reloads its tabs
    /// when a link's state moved, as web and iOS do (ASY-04).
    fn follow_live(&mut self, tx: &mut Tx) {
        if self.ask_live() { tx.wake_after(crate::live::EVERY); }
    }

    /// Asks `/live` for each workspace that is due; true when one was asked, which is due again in 5 seconds.
    fn ask_live(&mut self) -> bool {
        let mut asked = false;
        let now = std::time::Instant::now();
        for conn in self.conns.values() {
            if conn.live_due.get().is_some_and(|due| now < due) { continue; }
            let mut shown: Vec<(String, serde_json::Value)> = self.tabs.values().filter(|tab| Rc::ptr_eq(&tab.conn, conn)).flat_map(|tab| tab.live_shown()).collect();
            if shown.is_empty() { conn.live_due.set(None); continue; }
            shown.sort_by(|a, b| a.0.cmp(&b.0));
            shown.dedup_by(|a, b| a.0 == b.0);
            conn.live_due.set(Some(now + crate::live::EVERY));
            asked = true;
            let (changed, waker) = (conn.changed.clone(), self.waker.clone());
            conn.live.ask(shown, move || {
                changed.store(true, Ordering::Relaxed);
                if let Some(waker) = waker.lock().unwrap().as_ref() { waker(); }
            });
        }
        asked
    }

    /// Waits up to ten seconds for every call in flight to answer, `/live` too, and applies the answers, for a snapshot of
    /// loaded pages.
    pub fn settle_blocking(&mut self) {
        let start = std::time::Instant::now();
        while start.elapsed().as_secs() < 10 {
            self.follow_config();
            self.take_answers();
            self.ask_live();
            let live = self.conns.values().any(|conn| conn.live.asking() || conn.changed.load(Ordering::Relaxed));
            if self.in_flight() == 0 && !live { break; }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }

    fn layout(&self) -> Saved {
        let tabs = self.root.tabs().into_iter().filter_map(|id| self.tabs.get(&id)).map(|tab| SavedTab {
            id: tab.id, workspace: tab.conn.choice.clone(), path: tab.target().path.clone(), back: tab.back.clone(), forward: tab.forward.clone(),
            pinned: tab.pinned, scroll: tab.scroll.get(), layout: tab.spec.layout.clone(), grouping: tab.spec.grouping.clone(), expanded: tab.spec.expanded.clone(),
            cursor: tab.cursor.and_then(|i| tab.lines.get(i)).map(|line| line.row.key.clone()),
        }).collect();
        Saved { root: self.root.clone(), active: self.active, tabs }
    }

    /// Writes the layout when it changed since the last write, and the active tab's page as its workspace's last.
    fn persist(&mut self) {
        if self.tabs.is_empty() { return; }
        let mut layout = self.layout();
        let saved = serde_json::to_string(&layout).unwrap_or_default();
        if saved == self.saved { return; }
        for tab in &mut layout.tabs { tab.scroll = 0.0; }
        let shape = serde_json::to_string(&layout).unwrap_or_default();
        if shape == self.saved_shape && self.saved_at.elapsed().as_secs() < 2 { return; }
        (self.saved, self.saved_shape, self.saved_at) = (saved, shape, std::time::Instant::now());
        self.memory.set_layout(&self.saved);
        if let Some(tab) = self.active_tab() { let (choice, path) = (tab.conn.choice.clone(), tab.target().path.clone()); self.memory.set_page(&choice, &path); }
    }

    /// Reopens the layout the last run kept; false when there is none or none of its tabs opens.
    fn restore(&mut self) -> bool {
        let Some(saved) = self.memory.layout().and_then(|text| serde_json::from_str::<Saved>(&text).ok()) else { return false };
        let mut root = saved.root;
        self.next_id = root.max_id().max(saved.tabs.iter().map(|tab| tab.id).max().unwrap_or(0)) + 1;
        let mut active_tab = None;
        for saved_tab in saved.tabs {
            let Ok((conn, fresh)) = self.conn_for(&saved_tab.workspace) else { continue };
            let mut tab = Tab::restored(saved_tab.id, conn, &saved_tab.path);
            if fresh { tab.connected(); }
            tab.back = saved_tab.back;
            tab.forward = saved_tab.forward;
            tab.pinned = saved_tab.pinned;
            tab.spec.layout = saved_tab.layout;
            tab.spec.grouping = saved_tab.grouping;
            tab.spec.expanded = saved_tab.expanded;
            tab.restore_scroll = Some(saved_tab.scroll).filter(|y| *y > 0.0);
            tab.restore_cursor = saved_tab.cursor;
            tab.reload();
            if root.pane(saved.active).and_then(Pane::active_tab) == Some(tab.id) { active_tab = Some(tab.id); }
            self.tabs.insert(tab.id, tab);
        }
        for pane in root.panes().iter().map(|pane| pane.id).collect::<Vec<_>>() {
            let tabs = &self.tabs;
            let pane_ref = root.pane_mut(pane).unwrap();
            pane_ref.tabs.retain(|tab| tabs.contains_key(tab));
            pane_ref.active = pane_ref.active.min(pane_ref.tabs.len().saturating_sub(1));
            if pane_ref.tabs.is_empty() { root.remove_pane(pane); }
        }
        if self.tabs.is_empty() || root.tabs().is_empty() { self.tabs.clear(); self.conns.clear(); return false; }
        self.root = root;
        self.active = self.root.pane(saved.active).map_or(self.root.panes()[0].id, |pane| pane.id);
        if let Some(id) = active_tab.or_else(|| self.active_id()) { self.focus_tab(id); }
        true
    }
}

pub struct Toast { pub text: String, at: std::time::Instant }

/// How long a toast shows, as web's.
const TOAST_FOR: std::time::Duration = std::time::Duration::from_secs(6);

impl State {
    pub fn toggle_sidebar(&mut self) {
        self.sidebar_hidden = !self.sidebar_hidden;
        self.memory.set_sidebar_hidden(self.sidebar_hidden);
    }

    /// Shows a tab's new failure as the toast, and drops the toast once it has shown long enough; true when it changed.
    /// Successes show nothing, as on the web (PA-27).
    fn follow_toast(&mut self, tx: &mut Tx) -> bool {
        let mut changed = false;
        for (id, tab) in &self.tabs {
            if self.seen_status.get(id) == Some(&tab.status) { continue; }
            self.seen_status.insert(*id, tab.status.clone());
            if tab.status.error { self.toast = Some(Toast { text: tab.status.text.clone(), at: std::time::Instant::now() }); changed = true; }
        }
        if let Some(toast) = &self.toast {
            let left = TOAST_FOR.saturating_sub(toast.at.elapsed());
            if left.is_zero() { self.toast = None; changed = true; } else { tx.wake_after(left); }
        }
        changed
    }
}

impl State {
    /// The window came to the front: nothing on screen is known to be current until each workspace's next poll answers.
    pub fn regained_focus(&mut self) {
        let now = std::time::Instant::now();
        for conn in self.conns.values() { conn.sync.lock().unwrap().doubt(now, FOCUS_GRACE); }
    }

    /// Reads each workspace's config while it is due and its change stream is not failing, through one of its tabs, the active
    /// one first.
    fn follow_config(&mut self) {
        for conn in self.conns.values().cloned().collect::<Vec<_>>() {
            if conn.config_read.get() != ConfigRead::Due || conn.sync.lock().unwrap().failing() { continue; }
            let active = self.active_id().filter(|id| self.tabs.get(id).is_some_and(|tab| Rc::ptr_eq(&tab.conn, &conn)));
            let Some(id) = active.or_else(|| self.tabs.iter().find(|(_, tab)| Rc::ptr_eq(&tab.conn, &conn)).map(|(id, _)| *id)) else { continue };
            if let Some(tab) = self.tabs.get_mut(&id) { tab.read_config(); }
        }
    }

    /// Ends a workspace's doubt once the reload its poll asked for has landed, and shows the worst state of any workspace as the
    /// dot; true when the dot changed.
    fn follow_sync(&mut self, tx: &mut Tx) -> bool {
        let now = std::time::Instant::now();
        let (mut worst, mut wake): (Option<(Dot, String)>, Option<std::time::Duration>) = (None, None);
        for conn in self.conns.values() {
            let settled = !conn.changed.load(Ordering::Relaxed) && self.tabs.values().filter(|tab| Rc::ptr_eq(&tab.conn, conn)).all(|tab| tab.in_flight == 0);
            let mut sync = conn.sync.lock().unwrap();
            if settled { sync.reloaded(); }
            if let Some(dot) = sync.shown(now) && worst.as_ref().is_none_or(|(shown, _)| dot > *shown) { worst = Some((dot, crate::sync::help(dot, &conn.choice))); }
            if let Some(next) = sync.next_change(now) { wake = Some(wake.map_or(next, |soonest| soonest.min(next))); }
        }
        if let Some(wake) = wake { tx.wake_after(wake); }
        if let Some(dot) = self.pinned_dot { worst = self.home.as_ref().map(|conn| (dot, crate::sync::help(dot, &conn.choice))); }
        std::mem::replace(&mut self.sync_dot, worst) != self.sync_dot
    }

    /// Looks for a newer build of the app every two seconds and relaunches into it when idle (`update.rs`); true when the
    /// "Ori updated – restart" toast came or went.
    fn follow_update(&mut self, tx: &mut Tx) -> bool {
        let Some(mut update) = self.update.take() else { return false };
        let now = std::time::Instant::now();
        let offered = update.offered();
        if update.relaunching() {
            if update.ready(now) { tx.quit(); }
            tx.wake_after(std::time::Duration::from_millis(200));
        } else if update.due(now) {
            update.checked(now);
            let activity = crate::update::Activity {
                input_idle: crate::update::input_idle(),
                open: self.palette.is_some() || self.sheet.is_some() || self.link_picker.is_some() || self.slash.is_some() || self.tab_drag.is_some() || self.resize.is_some() || self.picker.open,
                unsaved: self.in_flight() > 0 || self.tabs.values().any(|tab| tab.has_focus()),
            };
            if update.step(now, update.disk(), activity) == crate::update::Step::Relaunch {
                self.saved.clear();
                self.saved_shape.clear();
                self.persist();
                update.launch(now);
            }
        }
        if !update.relaunching() && !update.stuck() { tx.wake_after(update.until_check(now)); }
        let changed = update.offered() != offered;
        self.update = Some(update);
        changed
    }

    /// The toast's Restart button: relaunch as soon as no field has focus and no write is in flight.
    pub fn restart_now(&mut self, tx: &mut Tx) {
        tx.blur();
        if let Some(update) = &mut self.update { update.force(); }
    }

    /// Opens the menus tabs' commands answered, and does what commands asked of the window (`commands::Effect`).
    pub fn follow_commands(&mut self, tx: &mut Tx) -> bool {
        let mut changed = false;
        for id in self.tabs.keys().copied().collect::<Vec<_>>() {
            if let Some(open) = self.tabs.get_mut(&id).and_then(|tab| tab.menu.take()) {
                let menu = crate::commands::popup(&open.entries);
                let (targets, answer, entries) = (open.targets, open.answer, open.entries);
                let picked = move |s: &mut State, picked: Option<&str>, tx: &mut Tx| {
                    let Some(command) = picked else { return };
                    let mut flat = Vec::new();
                    crate::commands::Entry::flatten(&entries, "", &mut flat);
                    let reason = flat.iter().find_map(|(_, entry)| match entry { crate::commands::Entry::Command { id, reason: Some(reason), .. } if id == command => Some(reason.clone()), _ => None });
                    s.act(id, |tab| match reason { Some(reason) => tab.status = Status::error(reason), None => tab.run_command(&targets, command, &answer) });
                    s.follow_commands(tx);
                };
                match open.at {
                    crate::commands::At::Press(press) => tx.popup_menu(menu, press, picked),
                    crate::commands::At::Anchor(anchor) => tx.popup_menu(menu, anchor.as_str(), picked),
                }
                changed = true;
            }
            let effects = self.tabs.get_mut(&id).map(|tab| std::mem::take(&mut tab.effects)).unwrap_or_default();
            for effect in effects {
                changed = true;
                match effect {
                    crate::commands::Effect::Copy(text) => tx.copy(text),
                    crate::commands::Effect::AddFiles(parent) => tx.open_files(rune::FileDialogOptions { title: "Add file".into(), ..Default::default() }, move |s: &mut State, picked, _| match picked {
                        Ok(Some(files)) => { s.act(id, |tab| tab.add_files(parent, files)); }
                        Ok(None) => {}
                        Err(error) => { s.act(id, |tab| tab.status = Status::error(error.to_string())); }
                    }),
                    // Rune's `open_url` refuses any scheme but web and mail, so agent session links go to the system's `open`.
                    crate::commands::Effect::OpenUrl(url) if url.starts_with("opencode://") => { let _ = std::process::Command::new("open").arg(&url).spawn(); }
                    crate::commands::Effect::OpenUrl(url) => { let _ = tx.open_url(&url); }
                    crate::commands::Effect::Help => self.sheet = Some(crate::sheets::Sheet::Help),
                    crate::commands::Effect::Settings => self.open_settings(),
                    crate::commands::Effect::Palette => self.open_palette(crate::palette::Mode::Commands),
                    crate::commands::Effect::Choose(chooser) => self.open_palette(crate::palette::Mode::Choose(chooser)),
                    crate::commands::Effect::Schedule { paths, items } => self.open_schedule(id, paths, &items),
                    crate::commands::Effect::Message(item) => self.open_message(id, &item),
                    crate::commands::Effect::Plugin { command, paths } => self.open_plugin(id, &command, paths),
                    crate::commands::Effect::Calendar { path, block } => self.open_calendar(id, path, block),
                    crate::commands::Effect::Query { path, field, item } => self.open_query(id, path, field, &item),
                    crate::commands::Effect::Facets(target) => self.open_facets(id, target),
                    crate::commands::Effect::Migrations => self.open_migrations(id),
                    crate::commands::Effect::AddField { names, row } => {
                        let menu = rune::PopupMenu::new().items(names.iter().map(|name| rune::PopupItem::new(name.clone(), crate::fields::add_label(name, &crate::view::label_of(name)))));
                        let anchor = self.tabs.get(&id).and_then(|tab| row.or_else(|| tab.cursor.and_then(|i| tab.lines.get(i)).map(|line| line.uid))).map_or_else(|| format!("page-menu:{id}"), |uid| format!("row:{uid}"));
                        tx.popup_menu(menu, anchor.as_str(), move |s: &mut State, picked, _| if let Some(name) = picked { let name = name.to_owned(); s.act(id, |tab| tab.add_picked_field(row, &name)); });
                    }
                    other @ (crate::commands::Effect::Comment { .. } | crate::commands::Effect::TrashPreview(_) | crate::commands::Effect::DeleteFailed { .. } | crate::commands::Effect::CloseSheet | crate::commands::Effect::SheetError(_) | crate::commands::Effect::MigrationStatus(_)) => self.sheet_effect(id, other),
                    crate::commands::Effect::Status { paths, current, anchor } => {
                        let menu = rune::PopupMenu::new().items(crate::fields::STATUSES.iter().map(|status| rune::PopupItem::new(*status, crate::fields::status_label(status)).checked(*status == current)));
                        let anchor = anchor.or_else(|| self.tabs.get(&id).and_then(|tab| tab.cursor.and_then(|i| tab.lines.get(i)).map(|line| format!("row:{}", line.uid)))).unwrap_or_else(|| format!("page-menu:{id}"));
                        tx.popup_menu(menu, anchor.as_str(), move |s: &mut State, picked, _| if let Some(status) = picked {
                            let status = status.to_owned();
                            s.act(id, |tab| tab.write("write", move |worker| { let paths: Vec<String> = paths.iter().map(|name| worker.resolve(name)).collect(); worker.client.call("/todo/update-many", json!({ "paths": paths, "patch": { "status": status } })) }));
                        });
                    }
                }
            }
        }
        changed
    }
}

impl State {
    /// A command's or a write's effect on the sheets: Add comment, its choices and its answer, the Trash page's preview and
    /// Delete permanently's answer.
    fn sheet_effect(&mut self, id: TabId, effect: crate::commands::Effect) {
        use crate::commands::Effect;
        use crate::sheets::Sheet;
        match effect {
            Effect::Comment { path, about } => self.open_comment(id, path, about),
            Effect::TrashPreview(preview) => { self.palette = None; self.sheet = Some(Sheet::Preview(preview)) }
            Effect::DeleteFailed { error, ids } => if let Some(Sheet::Confirm(confirm)) = &mut self.sheet {
                confirm.deleting = false;
                confirm.error = Some(error);
                if !ids.is_empty() { confirm.ids = ids; }
            },
            Effect::CloseSheet => if matches!(self.sheet, Some(Sheet::Comment(_) | Sheet::Confirm(_) | Sheet::Migrations(_))) { self.sheet = None },
            Effect::MigrationStatus(status) => if let Some(Sheet::Migrations(migrations)) = &mut self.sheet {
                migrations.running = false;
                match status { Ok(status) => migrations.status = Some(status), Err(error) => migrations.error = Some(error) }
            },
            Effect::SheetError(error) => match self.comment_form() { Some(form) => form.failed(error), None => { self.act(id, |tab| tab.status = Status::error(error)); } },
            _ => {}
        }
    }

    /// Carries out a tab's choosers and sheets without a frame, for scenes and checks.
    pub fn take_effects(&mut self, id: TabId) {
        let effects = self.tabs.get_mut(&id).map(|tab| std::mem::take(&mut tab.effects)).unwrap_or_default();
        for effect in effects {
            match effect {
                crate::commands::Effect::Choose(chooser) => self.open_palette(crate::palette::Mode::Choose(chooser)),
                crate::commands::Effect::Schedule { paths, items } => self.open_schedule(id, paths, &items),
                crate::commands::Effect::Message(item) => self.open_message(id, &item),
                    crate::commands::Effect::Plugin { command, paths } => self.open_plugin(id, &command, paths),
                crate::commands::Effect::Calendar { path, block } => self.open_calendar(id, path, block),
                crate::commands::Effect::Query { path, field, item } => self.open_query(id, path, field, &item),
                crate::commands::Effect::Facets(target) => self.open_facets(id, target),
                other => self.sheet_effect(id, other),
            }
        }
    }

    pub fn open_calendar(&mut self, id: TabId, path: String, block: bool) {
        let Some(tab) = self.tabs.get_mut(&id) else { return };
        tab.blur();
        let today = tab.spec.today.clone();
        self.palette = None;
        self.sheet = Some(crate::sheets::Sheet::Calendar(Box::new(crate::calendar::CalendarForm::new(id, path, block, today))));
    }

    pub fn open_schedule(&mut self, id: TabId, paths: Vec<String>, items: &[serde_json::Value]) {
        if paths.is_empty() { return; }
        let today = self.tabs.get(&id).map(|tab| tab.spec.today.clone()).unwrap_or_default();
        self.palette = None;
        if let Some(tab) = self.tabs.get_mut(&id) { tab.blur(); }
        self.sheet = Some(crate::sheets::Sheet::Schedule(Box::new(crate::schedule::ScheduleForm::new(id, paths, items, today))));
    }
}

pub fn split_key(path: &[usize]) -> String { format!("split:{}", path.iter().map(usize::to_string).collect::<Vec<_>>().join(".")) }

/// Keys no control took: tabs, splits, the switcher and search here; the rest go to the active tab (`outline::tab_keys`).
pub fn window_keys(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    tx.instant();
    let m = ev.mods;
    // Selected text (a preview, a comment, a decision) copies itself, as in any document; Copy takes the rows only without it.
    if ev.key == Key::Command('c') && m.cmd && !m.shift && !m.alt && tx.text_selection().is_some() { return false; }
    match crate::keys::chord(ev) {
        Some("command.open") => { crate::timing::label("command.open"); s.toggle_palette(); return true; }
        Some("file.toggle-preview") if s.palette.is_none() && let Some(id) = s.active_id() => { s.act(id, |tab| tab.toggle_preview()); return true; }
        _ => {}
    }
    if m.cmd {
        match ev.key {
            Key::Command('t') => { s.new_tab(); return true }
            Key::Command('w') if !m.shift => { s.close_active(); return true }
            Key::Command('[') | Key::Command('{') if m.shift => { s.cycle_tab(-1); return true }
            Key::Command(']') | Key::Command('}') if m.shift => { s.cycle_tab(1); return true }
            Key::Command(c @ '1'..='9') => { s.select_tab(c as usize - '0' as usize); return true }
            Key::Command('\\') => { s.split(if m.shift { Edge::Bottom } else { Edge::Right }); return true }
            Key::Command('|') => { s.split(Edge::Bottom); return true }
            Key::Command('p') if !m.shift => { s.open_palette(crate::palette::Mode::Switch); return true }
            Key::Command('s') | Key::Command('S') if m.ctrl => { s.toggle_sidebar(); return true }
            _ => {}
        }
    }
    if ev.key == Key::Escape && s.palette.is_some() { s.palette = None; return true; }
    let elsewhere = s.palette.is_some();
    let Some(id) = s.active_id() else { return false };
    s.act(id, |tab| tab_keys(tab, ev, tx, elsewhere)).unwrap_or(false)
}

/// `ORI_DESKTOP_WORKSPACE` (a URL or folder, with `ORI_DESKTOP_PAGE`) opens that workspace and remembers nothing, for tests
/// and snapshots, unless `ORI_DESKTOP_PREFS` names a prefs file to keep the layout in. Otherwise the window reopens the last
/// layout, or the last workspace, or the picker.
pub fn init() -> State {
    let given = std::env::var("ORI_DESKTOP_WORKSPACE").ok().as_deref().and_then(Choice::parse);
    let memory = match (std::env::var("ORI_DESKTOP_PREFS").ok(), &given) {
        (Some(path), _) => Memory::at(path),
        (None, Some(_)) => Memory::none(),
        (None, None) => Memory::open(),
    };
    let mut state = State::new(memory);
    if state.restore() { return state; }
    let page = given.as_ref().and_then(|_| std::env::var("ORI_DESKTOP_PAGE").ok());
    match given.or_else(|| state.memory.last()) {
        Some(choice) => state.choose(choice, page),
        None => state.picker.open = true,
    }
    state
}

fn setup(s: &mut State, waker: Waker) {
    *s.waker.lock().unwrap() = Some(waker);
}

/// `--screen <file>`: where the run writes the active tab's `ori-view` tree and hovered row (`scripts/parity-trees.ts`), as `--tree` writes the elements.
fn write_screen(s: &State) {
    static PATH: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
    static LAST: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());
    let Some(path) = PATH.get_or_init(|| std::env::args().skip_while(|arg| arg != "--screen").nth(1)) else { return };
    let Some(tab) = s.active_tab() else { return };
    let hovered = tab.hovered.and_then(|uid| tab.lines.iter().find(|line| line.uid == uid)).map(|line| line.row.key.clone());
    let text = serde_json::json!({ "screen": tab.screen_tree(), "hovered": hovered }).to_string();
    let mut last = LAST.lock().unwrap();
    if *last != text { let _ = std::fs::write(path, &text); *last = text; }
}

fn poll(s: &mut State, _: f64, tx: &mut Tx) -> bool {
    tx.instant();
    write_screen(s);
    if !s.framed { s.framed = rune_mac::remember_frame(WINDOW); }
    let drawn = std::mem::take(&mut s.rects.borrow_mut().drawn);
    for id in drawn {
        if let Some(tab) = s.tabs.get_mut(&id) && !tab.loading && let Some(y) = tab.restore_scroll.take() { tx.scroll_to_y(format!("body:{id}"), y); }
        if let Some(tab) = s.tabs.get_mut(&id) && !tab.loading && let Some(key) = tab.restore_cursor.take() { tab.cursor = tab.lines.iter().position(|line| line.row.key == key); }
    }
    for (id, tab) in &s.tabs {
        let Some(rect) = tab.header.content.as_ref().and_then(|file| file.styled.ask(tab.scroll.get())) else { continue };
        let (id, key, x) = (*id, format!("body:{id}/content"), rect[0] + 24.0);
        tx.text_offset_at(key.clone(), x, rect[1] + 1.0, move |s: &mut State, at, _| if let Some(file) = s.tabs.get(&id).and_then(|tab| tab.header.content.as_ref()) { file.styled.saw_top(at) });
        tx.text_offset_at(key, x, rect[1] + rect[3] - 1.0, move |s: &mut State, at, _| if let Some(file) = s.tabs.get(&id).and_then(|tab| tab.header.content.as_ref()) { file.styled.saw_bottom(&file.edit.text, at); });
    }
    let had_picker = s.link_picker.as_ref().map(|picker| (picker.start, picker.search.hits.len(), picker.search.edit.text.clone()));
    s.follow_link_picker();
    let had_slash = s.slash_shown().map(|menu| (menu.field.clone(), menu.options.len(), menu.selected));
    s.follow_creation();
    let mut changed = s.take_answers() || had_picker != s.link_picker.as_ref().map(|picker| (picker.start, picker.search.hits.len(), picker.search.edit.text.clone()))
        || had_slash != s.slash_shown().map(|menu| (menu.field.clone(), menu.options.len(), menu.selected));
    for event in crate::html::take_events() {
        changed = true;
        match event {
            crate::html::Event::Pressed(id) => { s.focus_tab(id); tx.blur(); }
            crate::html::Event::Open(id, path, how) => s.open_from(id, &path, how),
        }
    }
    for tab in s.tabs.values_mut() {
        changed |= tab.check_slow();
        if let Some(left) = tab.save_typing() { tx.wake_after(left); }
    }
    changed |= s.follow_toast(tx);
    changed |= s.follow_update(tx);
    changed |= s.follow_sync(tx);
    s.follow_config();
    s.follow_live(tx);
    for id in s.root.panes().iter().filter_map(|pane| pane.active_tab()).collect::<Vec<_>>() {
        if let Some(tab) = s.tabs.get_mut(&id) && tab.unshown { tab.show(); changed = true; }
    }
    changed |= s.follow_commands(tx);
    changed |= s.follow_palette();
    s.persist();
    changed
}

const WINDOW: &str = "ori-desktop";

fn expanded_todo(s: &mut State, title: &str, open_metadata: bool) {
    s.settle_blocking();
    let tab = s.tab_mut();
    // The pointer that pressed the disclosure rests on the row, so its quiet chips show.
    if let Some(i) = tab.lines.iter().position(|line| line.edit.text == title) { tab.toggle_expanded(i); tab.hovered = Some(tab.lines[i].uid); }
    s.settle_blocking();
    if open_metadata {
        let tab = s.tab_mut();
        if let Some(path) = tab.lines.iter().find_map(|line| if let crate::page::Kind::Properties { path } = &line.row.kind { Some(path.clone()) } else { None }) { if !tab.item_metadata_open(&path, true) { tab.toggle_item_metadata(&path, true); } }
        s.settle_blocking();
    }
}

/// A launch whose first config read failed, as at login before the network is up: no favourites and the config due while the
/// change stream fails, then the stream answers and the sidebar must show the favourites.
fn offline_launch(s: &mut State) {
    s.settle_blocking();
    let conn = s.home.clone().unwrap();
    conn.favourites.borrow_mut().clear();
    conn.favourite_items.borrow_mut().clear();
    conn.config_read.set(ConfigRead::Due);
    conn.sync.lock().unwrap().failed(std::time::Instant::now());
    s.settle_blocking();
    conn.sync.lock().unwrap().confirmed(std::time::Instant::now());
    s.settle_blocking();
}

pub fn spec() -> AppSpec<State> {
    AppSpec {
        setup: Some(setup),
        poll: Some(poll),
        on_key: Some(window_keys),
        min_size: Some((560.0, 400.0)),
        scenes: &[
            ("default", |_| {}),
            ("picker", |s| s.picker.open = true),
            ("settled", |s| s.settle_blocking()),
            ("cards", |s| { s.settle_blocking(); s.tab_mut().set_layout("cards"); s.settle_blocking() }),
            ("kanban", |s| { s.settle_blocking(); s.tab_mut().set_layout("kanban"); s.settle_blocking() }),
            ("status", |s| { s.settle_blocking(); s.tab_mut().set_grouping("status"); s.settle_blocking() }),
            ("comments", |s| { s.settle_blocking(); let tab = s.tab_mut(); tab.spec.comments_open = true; tab.reload(); s.settle_blocking() }),
            ("search", |s| { s.settle_blocking(); s.open_palette(crate::palette::Mode::Commands); if let Some(palette) = &mut s.palette { palette.search.edit.replace_text("groc"); } s.settle_palette(); }),
            ("fields", |s| { s.settle_blocking(); s.tab_mut().add_field("schedule"); let id = s.active_id().unwrap(); s.take_effects(id); }),
            ("expanded", |s| {
                s.settle_blocking();
                let tab = s.tab_mut();
                if let Some(i) = tab.lines.iter().position(|line| line.row.expandable && line.row.todo().is_none()) { tab.toggle_expanded(i); }
                s.settle_blocking()
            }),
            ("expanded-todo", |s| expanded_todo(s, "Plan the trip", true)),
            ("expanded-todo-closed", |s| expanded_todo(s, "Plan the trip", false)),
            ("expanded-empty-todo", |s| expanded_todo(s, "Call the plumber", true)),
            ("offline-launch", offline_launch),
            ("toast", |s| { s.settle_blocking(); s.tab_mut().status = Status::error("Undid Complete “Call the plumber”, except 1 part changed since"); }),
            ("drawer", |s| { s.settle_blocking(); s.tab_mut().toggle_metadata(); }),
            ("settings", |s| { s.settle_blocking(); s.open_settings(); }),
            ("help", |s| { s.settle_blocking(); s.sheet = Some(crate::sheets::Sheet::Help); }),
            ("inspect", |s| { s.settle_blocking(); crate::telemetry::feed_open("~/my", "~/.local/bin/tide"); crate::telemetry::feed_round(crate::telemetry::Round { poll_ms: 38.0, catch_up_ms: Some(212.0), cursor_before: 30040, cursor_after: Some(30044), paths: 6, walk: false, error: None }); s.sheet = Some(crate::sheets::Sheet::Inspect); }),
            ("migrations", |s| { s.settle_blocking(); let id = s.active_id().unwrap(); s.open_migrations(id); s.settle_blocking(); s.take_effects(id); }),
            ("new", |s| { s.settle_blocking(); s.open_palette(crate::palette::Mode::Commands); if let Some(palette) = &mut s.palette { palette.search.edit.replace_text("new"); } s.settle_palette(); }),
            ("palette", |s| { s.settle_blocking(); s.open_palette(crate::palette::Mode::Commands); s.settle_palette(); }),
            ("palette-typed", |s| { s.settle_blocking(); s.open_palette(crate::palette::Mode::Commands); s.settle_palette(); if let Some(palette) = &mut s.palette { palette.search.edit.replace_text("sched"); } s.settle_palette(); }),
            ("selection", |s| {
                s.settle_blocking();
                let tab = s.tab_mut();
                if let Some(i) = tab.lines.iter().position(|line| line.edit.text == "Plan the trip") { let id = tab.sid(i); tab.select(ori_view::selection::Event::HandleClick { id }); tab.extend_selection(1); }
            }),
            ("selection-three", |s| {
                s.settle_blocking();
                let tab = s.tab_mut();
                if let Some(i) = tab.lines.iter().position(|line| line.edit.text == "Call the plumber") { let id = tab.sid(i); tab.select(ori_view::selection::Event::HandleClick { id }); tab.extend_selection(1); tab.extend_selection(1); }
            }),
            ("folded", |s| {
                s.settle_blocking();
                let tab = s.tab_mut();
                if let Some(i) = tab.lines.iter().position(|line| matches!(line.row.kind, crate::page::Kind::Text { heading: Some(_), .. })) { tab.toggle_expanded(i); }
                s.settle_blocking();
            }),
            ("move-to", |s| scene_command(s, "Plan the trip", "item.move-to")),
            ("schedule", |s| scene_command(s, "Call the plumber", "todo.schedule.set")),
            ("block-time", |s| scene_command(s, "Call the plumber", "todo.calendar.block")),
            ("blocker", |s| { s.settle_blocking(); let id = s.active_id().unwrap(); let tab = s.tab_mut(); let item = tab.header.item.clone(); tab.choose_blocker(&item); s.take_effects(id); s.settle_palette(); }),
            ("zoom", |s| {
                s.settle_blocking();
                let tab = s.tab_mut();
                if let Some(i) = tab.lines.iter().position(|line| matches!(line.row.kind, crate::page::Kind::Text { heading: Some(_), .. })) { tab.zoom_into(i); }
                s.settle_blocking();
            }),
            ("filter", |s| scene_page_command(s, "view.filter")),
            ("query-expression", |s| scene_page_command(s, "query.expression")),
            ("expand-all", |s| scene_page_command(s, "view.expand-all")),
            ("split", split_scene),
            ("slash", |s| {
                s.settle_blocking();
                let tab = s.tab_mut();
                if let Some(uid) = tab.lines.iter().find(|line| line.edit.text == "receipts").map(|line| line.uid) { tab.gutter_add(uid, false, true); }
                s.settle_blocking();
                let tab = s.tab_mut();
                if let Some(i) = tab.focused() { tab.lines[i].edit.replace_text("/".to_owned()); tab.lines[i].edit.set_caret(1); }
                s.follow_creation();
            }),
            ("history", |s| { s.settle_blocking(); s.tab_mut().open("home"); s.settle_blocking(); }),
            ("trash", |s| { s.settle_blocking(); s.tab_mut().open_trash(); s.settle_blocking(); }),
            ("file-edit", |s| { s.settle_blocking(); s.tab_mut().toggle_preview(); }),
            ("add-comment", |s| {
                s.settle_blocking();
                let id = s.active_id().unwrap();
                let tab = s.tab_mut();
                let targets = tab.header_targets();
                tab.ask_commands(targets, false, |tab, targets, answer| tab.run_command(&targets, "comment.add", &answer));
                s.settle_blocking();
                s.take_effects(id);
                s.settle_blocking();
            }),
            ("sync-catching", |s| { s.settle_blocking(); s.pinned_dot = Some(Dot::Catching); }),
            ("sync-unreachable", |s| { s.settle_blocking(); s.pinned_dot = Some(Dot::Unreachable); }),
            ("sync-catching-split", |s| { split_scene(s); s.pinned_dot = Some(Dot::Catching); }),
            ("sync-catching-collapsed", |s| { s.settle_blocking(); s.sidebar_hidden = true; s.pinned_dot = Some(Dot::Catching); }),
            ("sync-unreachable-split-collapsed", |s| { split_scene(s); s.sidebar_hidden = true; s.pinned_dot = Some(Dot::Unreachable); }),
            ("collapsed", |s| { s.settle_blocking(); s.sidebar_hidden = true; }),
            ("split-collapsed", |s| { split_scene(s); s.sidebar_hidden = true; }),
            ("switcher", |s| { split_scene(s); s.open_palette(crate::palette::Mode::Switch); }),
        ],
        ..AppSpec::new("Ori", rune_mac::saved_size(WINDOW).unwrap_or((980.0, 680.0)), init, crate::view::view)
    }
}

/// Runs a command on the row with `text` as the row cursor would, and opens the chooser or sheet it asks for.
fn scene_command(s: &mut State, text: &str, command: &'static str) {
    s.settle_blocking();
    let id = s.active_id().unwrap();
    let tab = s.tab_mut();
    if let Some(i) = tab.lines.iter().position(|line| line.edit.text == text) { tab.cursor = Some(i); }
    let targets = tab.cursor_targets();
    tab.ask_commands(targets, true, move |tab, targets, answer| tab.run_command(&targets, command, &answer));
    s.settle_blocking();
    s.take_effects(id);
    s.settle_palette();
}

/// Runs a page command, as the … menu does, and opens the sheet it asks for once its answer has landed.
fn scene_page_command(s: &mut State, command: &'static str) {
    s.settle_blocking();
    let id = s.active_id().unwrap();
    s.tab_mut().ask_commands(crate::commands::Targets::default(), false, move |tab, targets, answer| tab.run_command(&targets, command, &answer));
    s.settle_blocking();
    s.take_effects(id);
    s.settle_blocking();
}

/// Two panes: the page with a todo open in a second tab on the left, and the page again on the right with one row expanded.
fn split_scene(s: &mut State) {
    s.settle_blocking();
    let id = s.active_id().unwrap();
    let todo = s.tab().lines.iter().find(|line| line.row.todo().is_some() && line.row.is_container()).and_then(|line| line.row.target());
    if let Some(todo) = todo { s.open_from(id, &todo, Open::NewTab); }
    s.focus_tab(id);
    s.split(Edge::Right);
    s.settle_blocking();
    let tab = s.tab_mut();
    if let Some(i) = tab.lines.iter().position(|line| line.row.expandable) { tab.toggle_expanded(i); }
    s.settle_blocking();
    let pinned = s.root.panes()[0].tabs[0];
    s.toggle_pin(pinned);
    let right = s.root.panes()[1].tabs[0];
    s.focus_tab(right);
}
