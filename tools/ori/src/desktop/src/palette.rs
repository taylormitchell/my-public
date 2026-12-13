//! The palette (web's `SearchPanel` on desktop): a floating text field with its options listed under it, over a dimmed
//! window. One component serves every search: Cmd-K and the sidebar's Search open command search (web's `CommandSheet`,
//! CMD-06), which lists the cursor row's commands (or the selection's), the page's own, Recent, items as you type and the
//! page's other commands; Cmd-P opens it as the quick switcher (Recent, then items); and the choosers (Move to, Add to)
//! list their destinations in it. What each command section lists and every label are `ori-view`'s answers, composed as the
//! row and page menus are (`commands.rs`).

use crate::app::{Hit as Found, Search, State};
use crate::commands::{self, Answer, Entry, Targets};
use crate::look::{self, Look};
use crate::panes::TabId;
use crate::tab::{Open, Status, Tab};
use rune::{El, Icon, TextStyle, Tx, col, el, icon, row, text, text_input};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::OnceLock;

const FIELD: TextStyle = TextStyle::new(16.0, 400.0);
const RESULT: TextStyle = TextStyle::new(14.0, 400.0);
const SECTION: TextStyle = TextStyle::new(11.0, 600.0);
const RESULT_H: f32 = 34.0;
const SECTION_H: f32 = 27.0;

/// The commands one section lists, the targets they run on, and the answer that says they apply.
pub struct Section { pub title: String, pub targets: Targets, pub answer: Answer, pub rows: Vec<(String, Entry)> }

/// What the palette is open for.
pub enum Mode {
    /// Command search: commands and items.
    Commands,
    /// The quick switcher: pages only.
    Switch,
    /// A chooser: destinations for a command, with what it says over the field.
    Choose(Chooser),
}

pub struct Chooser { pub caption: String, pub placeholder: String, pub action: Choice }

impl Chooser {
    /// Whether a found item can be chosen: a todo with an id other than the blocked one for Blocked by (web's
    /// `BlockerChooser`); for a place, as web's `MoveSheet`, a folder or todo that is not where the entries all are already,
    /// not one of them and not inside one (Add to may link the root anywhere).
    fn allows(&self, found: &Found) -> bool {
        let (operation, paths) = match &self.action {
            Choice::Blocker { path, .. } => return found.item["type"] == "todo" && found.item["frontmatter"]["id"].is_string() && found.path != *path,
            Choice::Place { operation, paths } => (operation, paths),
            Choice::Assign { .. } | Choice::StartAgent { .. } | Choice::SendTo { .. } => return true,
            Choice::MoveRows { .. } => return found.directory,
            Choice::Link { session, .. } => return *session || found.item["type"] != "error",
        };
        let candidate = found.path.as_str();
        if !found.directory { return false; }
        let parent = |path: &str| path.rsplit_once('/').map_or(String::new(), |(parent, _)| parent.to_owned());
        !paths.iter().all(|target| parent(target) == candidate)
            && paths.iter().all(|target| candidate != target && (*operation == "link-into" && target.is_empty() || !candidate.starts_with(&format!("{target}/"))))
    }
}

/// What picking a destination does.
pub enum Choice {
    /// Move to, Move and leave link, or Add to (`link-into`) the chosen folder or todo.
    Place { operation: &'static str, paths: Vec<String> },
    /// Move to… by `ori-view`'s move plan, when a row is linked rather than moved (ORI-213).
    MoveRows { rows: serde_json::Value },
    /// The todo at `path` waits on the chosen one (`blocked.by`, its id); `current` is the blocker it has, if any.
    Blocker { path: String, current: Option<String> },
    /// Assign agent: the chosen OpenCode session becomes the todo's assignee (web's `AgentChooserSheet`).
    Assign { path: String },
    /// Start agent: a new session of the chosen agent on the todo.
    StartAgent { path: String },
    /// Where Message agent sends: the assigned session and a new session on each server first, then sessions.
    SendTo { first: Vec<Found> },
    /// The type menu's Link to item or Link to session: a link to the chosen item, or a `.uri` file holding the chosen
    /// session, where the draft was (web's `SymlinkReplacementChooser` and `SessionLinkReplacementChooser`).
    Link { at: crate::client::Placement, replaces: Option<String>, session: bool },
}

impl Choice {
    fn source(&self) -> crate::app::Source {
        match self { Choice::Assign { .. } | Choice::SendTo { .. } | Choice::Link { session: true, .. } => crate::app::Source::Sessions, Choice::StartAgent { .. } => crate::app::Source::Agents, _ => crate::app::Source::Items }
    }
}

pub struct Palette { pub tab: TabId, pub mode: Mode, pub search: Search, pub sections: Vec<Section>, pub recent: Vec<Found>, pub loading: bool }

/// One row the panel shows.
#[derive(Clone, Debug, PartialEq)]
pub enum Hit { Command { section: usize, row: usize }, Item(usize), Recent(usize), NoBlocker }

fn aliases() -> &'static HashMap<String, String> {
    static ALIASES: OnceLock<HashMap<String, String>> = OnceLock::new();
    ALIASES.get_or_init(|| {
        let catalogue: Value = serde_json::from_str(&ori_view::command_catalogue()).unwrap_or_default();
        catalogue.as_array().into_iter().flatten().filter_map(|command| Some((command["id"].as_str()?.to_owned(), command["aliases"].as_str()?.to_owned()))).collect()
    })
}

fn parent(path: &str) -> String { path.rsplit_once('/').map_or(String::new(), |(parent, _)| parent.to_owned()) }

fn ellipsize(text: &str) -> String { if text.chars().count() > 36 { format!("{}…", text.chars().take(35).collect::<String>()) } else { text.to_owned() } }

fn id_of(entry: &Entry) -> &str { match entry { Entry::Command { id, .. } | Entry::Choice { id, .. } => id, _ => "" } }

fn label_of(prefix: &str, entry: &Entry) -> String {
    match entry { Entry::Command { label, .. } | Entry::Choice { label, .. } => format!("{prefix}{label}"), _ => String::new() }
}

/// How well a command's label matches the typed text, as web's `commandRank`: 0 the whole label, 1 its start, 2 a word's start.
fn rank(label: &str, typed: &str) -> usize {
    let label = label.to_lowercase();
    let label = label.trim_end_matches('…');
    if label == typed { 0 } else if label.starts_with(typed) { 1 } else if label.split([' ', ':']).any(|word| word.starts_with(typed)) { 2 } else { 3 }
}

impl Palette {
    fn matches(&self, section: usize, row: usize, typed: &str) -> bool {
        let (prefix, entry) = &self.sections[section].rows[row];
        typed.is_empty() || format!("{} {}", label_of(prefix, entry), aliases().get(id_of(entry)).map_or("", String::as_str)).to_lowercase().contains(typed)
    }

    fn section_hits(&self, section: usize, typed: &str) -> Vec<Hit> {
        (0..self.sections.get(section).map_or(0, |section| section.rows.len())).filter(|row| self.matches(section, *row, typed)).map(|row| Hit::Command { section, row }).collect()
    }

    /// The rows that match the typed text, each under its heading, in web's order: with nothing typed the row's commands
    /// (first when a selection opened it), Recent, the page's and the rest; typed, the commands that start with it, the row's
    /// and the page's that match, items, then the other commands.
    pub fn hits(&self) -> Vec<(String, Hit)> {
        let typed = self.search.edit.text.trim().to_lowercase();
        let items = || (0..self.search.hits.len()).map(|i| ("Items".to_owned(), Hit::Item(i))).collect::<Vec<_>>();
        let recent = || (0..self.recent.len()).map(|i| ("Recent".to_owned(), Hit::Recent(i))).collect::<Vec<_>>();
        match &self.mode {
            Mode::Switch => return if typed.is_empty() { recent() } else { items() },
            Mode::Choose(chooser) if chooser.action.source() != crate::app::Source::Items => {
                let typed_ok = |found: &Found| typed.is_empty() || chooser.action.source() == crate::app::Source::Sessions || format!("{} {}", found.text, found.place).to_lowercase().contains(&typed);
                let first = if typed.is_empty() { self.recent.len() } else { 0 };
                return (0..first).map(|i| (String::new(), Hit::Recent(i)))
                    .chain(self.search.hits.iter().enumerate().filter(|(_, found)| typed_ok(found) && !self.recent.iter().any(|recent| recent.path == found.path)).map(|(i, _)| (String::new(), Hit::Item(i)))).collect();
            }
            Mode::Choose(chooser) => return if typed.is_empty() {
                let clear = matches!(&chooser.action, Choice::Blocker { current: Some(_), .. }).then(|| (String::new(), Hit::NoBlocker));
                clear.into_iter().chain(self.recent.iter().enumerate().filter(|(_, found)| chooser.allows(found)).map(|(i, _)| (String::new(), Hit::Recent(i)))).collect()
            } else {
                self.search.hits.iter().enumerate().filter(|(_, found)| chooser.allows(found)).map(|(i, _)| (String::new(), Hit::Item(i))).collect()
            },
            Mode::Commands => {}
        }
        let titled = |section: usize, hits: Vec<Hit>| hits.into_iter().map(|hit| (self.sections[section].title.clone(), hit)).collect::<Vec<_>>();
        let count = self.sections.len();
        let (row, page, rest) = ((count == 3).then_some(0), count.checked_sub(2), count.checked_sub(1));
        let mut out = Vec::new();
        let row_first = !typed.is_empty() || row.is_some_and(|row| self.sections[row].targets.selection);
        if typed.is_empty() {
            if row_first && let Some(row) = row { out.extend(titled(row, self.section_hits(row, ""))); }
            out.extend(recent());
            if !row_first && let Some(row) = row { out.extend(titled(row, self.section_hits(row, ""))); }
            if let Some(page) = page { out.extend(titled(page, self.section_hits(page, ""))); }
            if let Some(rest) = rest { out.extend(titled(rest, self.section_hits(rest, ""))); }
            return out;
        }
        let rest_hits = rest.map(|rest| self.section_hits(rest, &typed)).unwrap_or_default();
        let label = |hit: &Hit| match hit { Hit::Command { section, row } => label_of(&self.sections[*section].rows[*row].0, &self.sections[*section].rows[*row].1), _ => String::new() };
        let mut leading: Vec<Hit> = rest_hits.iter().filter(|hit| rank(&label(hit), &typed) < 3).cloned().collect();
        leading.sort_by_key(|hit| rank(&label(hit), &typed));
        let trailing: Vec<Hit> = rest_hits.into_iter().filter(|hit| !leading.contains(hit)).collect();
        let more = if leading.is_empty() { "Commands" } else { "More commands" };
        out.extend(leading.into_iter().map(|hit| ("Commands".to_owned(), hit)));
        if let Some(row) = row { out.extend(titled(row, self.section_hits(row, &typed))); }
        if let Some(page) = page { out.extend(titled(page, self.section_hits(page, &typed))); }
        out.extend(items());
        out.extend(trailing.into_iter().map(|hit| (more.to_owned(), hit)));
        out
    }
}

impl Tab {
    /// What command search lists for this tab: the cursor's row or the selection, the opened item, and the page.
    fn palette_sections(&mut self, then: impl FnOnce(&mut Tab, Vec<Section>) + Send + 'static) {
        let row = (!self.selected.is_empty() || self.cursor.is_some()).then(|| self.cursor_targets()).filter(|targets| !targets.uids.is_empty());
        let row_title = row.as_ref().map(|targets| if targets.selection { format!("{} selected", targets.uids.len()) } else {
            targets.uids.first().and_then(|uid| self.index_of_uid(*uid)).map_or_else(String::new, |i| format!("Actions on \"{}\"", ellipsize(&self.lines[i].edit.text)))
        });
        let header = self.header_targets();
        let (spec, client) = (self.spec.clone(), commands::client(self, true));
        let names: Vec<(String, String)> = row.iter().flat_map(|targets| targets.uids.iter()).filter_map(|uid| self.index_of_uid(*uid)).map(|i| (self.lines[i].row.key.clone(), self.lines[i].id())).collect();
        self.run("commands", move |worker| {
            let row = match row {
                Some(mut targets) => { targets.keys = names.iter().map(|(key, name)| crate::placement::current_key(worker, key, name)).collect(); Some((commands::ask(worker, &spec, &targets, &client)?, targets)) }
                None => None,
            };
            Ok::<_, String>((row, commands::ask(worker, &spec, &header, &client)?, commands::ask(worker, &spec, &Targets::default(), &client)?))
        }, move |tab, answers, _| match answers {
            Ok((row, own, page)) => {
                let mut sections = Vec::new();
                if let Some((answer, targets)) = row {
                    let mut entries = commands::shared_entries(&answer);
                    entries.extend(answer.unlisted.iter().filter(|id| answer.available(id)).map(|id| commands::entry_of(&answer, id)));
                    sections.push(Section { title: row_title.unwrap_or_default(), rows: flat(&entries), targets, answer });
                }
                let page_entries = commands::page_own(tab, &own, &page);
                let title = format!("Page: {}", ellipsize(&tab.title()));
                sections.push(Section { title, rows: flat(&page_entries), targets: tab.header_targets(), answer: own });
                sections.push(Section { title: "Commands".into(), rows: flat(&commands::global(tab, &page)), targets: Targets::default(), answer: page });
                then(tab, sections);
            }
            Err(error) => tab.status = Status::error(error),
        });
    }
}

fn flat(entries: &[Entry]) -> Vec<(String, Entry)> {
    let mut out = Vec::new();
    Entry::flatten(entries, "", &mut out);
    out
}

impl State {
    /// Opens the palette over the active tab, for command search, the switcher or a chooser.
    pub fn open_palette(&mut self, mode: Mode) {
        let Some(id) = self.active_id() else { return };
        let mut search = Search::new();
        if let Some(waker) = self.waker.lock().unwrap().clone() { search.results.set_waker(waker); }
        search.edit.focused = true;
        let commands = matches!(mode, Mode::Commands);
        if let Mode::Choose(chooser) = &mode && chooser.action.source() != crate::app::Source::Items { search = Search::sourced(chooser.action.source()); search.edit.focused = true; if let Some(waker) = self.waker.lock().unwrap().clone() { search.results.set_waker(waker); } }
        let recent = match &mode {
            Mode::Choose(Chooser { action: Choice::Blocker { .. }, .. }) => self.page_todos(id),
            Mode::Choose(Chooser { action: Choice::SendTo { first }, .. }) => first.clone(),
            Mode::Choose(chooser) if chooser.action.source() != crate::app::Source::Items => Vec::new(),
            Mode::Choose(_) => self.nearby(id),
            _ => self.recent(),
        };
        self.palette = Some(Palette { tab: id, mode, search, sections: Vec::new(), recent, loading: commands });
        self.act(id, |tab| {
            tab.blur();
            if commands { tab.palette_sections(|tab, sections| tab.palette_answer = Some(sections)); }
        });
    }

    /// Cmd-K: opens command search, or closes the palette when it is open, as on the web.
    pub fn toggle_palette(&mut self) {
        if self.palette.is_some() { self.palette = None; } else { self.open_palette(Mode::Commands); }
    }

    /// Recent: the open tabs' pages and the favourites.
    fn recent(&self) -> Vec<Found> {
        let mut hits: Vec<Found> = Vec::new();
        let open = self.root.tabs().into_iter().filter_map(|id| self.tabs.get(&id)).map(|tab| (tab.spec.path.clone(), tab.title()));
        let favourites = self.home.iter().flat_map(|conn| conn.favourites.borrow().clone()).map(|path| { let name = self.home.as_ref().map_or_else(String::new, |conn| conn.title_of(&path)); (path, name) });
        for (path, text) in open.chain(favourites) {
            if hits.iter().any(|hit| hit.path == path) { continue; }
            hits.push(Found { place: path.rsplit_once('/').map_or(String::new(), |(parent, _)| parent.to_owned()), text, directory: true, path, item: Value::Null });
        }
        hits
    }

    /// A chooser's destinations before anything is typed, as web's `MoveSheet`: this page and the folders and todos on it,
    /// its ancestors, the workspace root, then the todo and default homes.
    fn nearby(&self, id: TabId) -> Vec<Found> {
        let Some(tab) = self.tabs.get(&id) else { return Vec::new() };
        let found = |path: String, text: String| Found { place: path.rsplit_once('/').map_or(String::new(), |(parent, _)| parent.to_owned()), text, directory: true, path, item: Value::Null };
        let mut out = vec![Found { item: tab.header.item.clone(), ..found(tab.spec.path.clone(), tab.title()) }];
        for line in tab.lines.iter().filter(|line| line.row.depth == 0 && line.row.is_container()) {
            if let Some(path) = line.row.target() { out.push(Found { item: line.row.item().cloned().unwrap_or_default(), ..found(path, line.edit.text.clone()) }); }
        }
        let segments: Vec<&str> = tab.spec.path.split('/').filter(|segment| !segment.is_empty()).collect();
        for n in (1..segments.len()).rev() { let path = segments[..n].join("/"); out.push(found(path.clone(), tab.conn.title_of(&path))); }
        out.push(found(String::new(), tab.conn.root_label()));
        for home in ["todoParent", "defaultParent"] {
            if let Some(path) = tab.conn.config.borrow()["settings"][home].as_str().or(tab.conn.config.borrow()[home].as_str()) { out.push(found(path.to_owned(), tab.conn.title_of(path))); }
        }
        let mut seen = std::collections::HashSet::new();
        out.retain(|found| seen.insert(found.path.clone()));
        out
    }

    /// A blocker chooser's todos before anything is typed: the todos on the page and its own (web lists the todos it has
    /// loaded).
    fn page_todos(&self, id: TabId) -> Vec<Found> {
        let Some(tab) = self.tabs.get(&id) else { return Vec::new() };
        let header = (tab.header.item["type"] == "todo").then(|| Found { place: parent(&tab.spec.path), text: tab.title(), directory: true, path: tab.spec.path.clone(), item: tab.header.item.clone() });
        let rows = tab.lines.iter().filter(|line| line.row.todo().is_some()).filter_map(|line| {
            let item = line.row.item()?.clone();
            let path = item["path"].as_str()?.to_owned();
            Some(Found { place: parent(&path), text: line.edit.text.clone(), directory: true, path, item })
        });
        let mut seen = std::collections::HashSet::new();
        header.into_iter().chain(rows).filter(|found| seen.insert(found.path.clone())).collect()
    }

    /// Takes the sections the tab's worker answered, and asks for items matching the typed text.
    pub fn follow_palette(&mut self) -> bool {
        let Some(palette) = &mut self.palette else { return false };
        let mut changed = false;
        if let Some(sections) = self.tabs.get_mut(&palette.tab).and_then(|tab| tab.palette_answer.take()) { palette.sections = sections; palette.loading = false; changed = true; }
        let client = self.tabs.get(&palette.tab).map(|tab| tab.conn.client.clone());
        palette.search.ask_if_changed(client);
        if palette.search.take().is_some() { changed = true; }
        changed
    }

    /// Waits for the palette's sections and search answers, for snapshots and tests.
    pub fn settle_palette(&mut self) {
        let start = std::time::Instant::now();
        self.settle_blocking();
        self.follow_palette();
        while let Some(palette) = &mut self.palette && start.elapsed().as_secs() < 10 {
            if !palette.search.results.is_pending() { break; }
            if let Some(hits) = palette.search.results.take() { palette.search.hits = hits.unwrap_or_default(); break; }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }

    /// Runs the row at `i` and closes the panel.
    pub fn run_hit(&mut self, i: usize, how: Open) {
        let Some(palette) = self.palette.take() else { return };
        let Some((_, hit)) = palette.hits().get(i).cloned() else { return };
        let id = palette.tab;
        match (hit.clone(), palette.mode) {
            (Hit::Command { section, row }, _) => {
                let section = &palette.sections[section];
                let command = id_of(&section.rows[row].1).to_owned();
                self.act(id, |tab| tab.run_command(&section.targets, &command, &section.answer));
            }
            (Hit::NoBlocker, Mode::Choose(Chooser { action: Choice::Blocker { path, .. }, .. })) => { self.act(id, |tab| tab.set_blocker(path, None)); }
            (Hit::Recent(i) | Hit::Item(i), Mode::Choose(chooser)) => if let Some(found) = if matches!(hit, Hit::Item(_)) { palette.search.hits.get(i) } else { palette.recent.get(i) } {
                match chooser.action {
                    Choice::Place { operation, paths } => { let destination = found.path.clone(); self.act(id, |tab| tab.place_into(operation, paths, destination)); }
                    Choice::MoveRows { rows } => { let destination = found.path.clone(); self.act(id, |tab| tab.move_rows_into(rows, destination)); }
                    Choice::Blocker { path, .. } => { let blocker = found.item["frontmatter"]["id"].as_str().map(str::to_owned); self.act(id, |tab| tab.set_blocker(path, blocker)); }
                    Choice::Assign { path } => { let uri = found.path.clone(); self.act(id, |tab| tab.write("write", move |worker| { let path = worker.resolve(&path); worker.client.call("/todo/assign", json!({ "path": path, "assignee": uri })) })); }
                    Choice::StartAgent { path } => {
                        let (server, agent) = (found.item["serverId"].clone(), found.item["agent"].clone());
                        self.act(id, |tab| tab.write("write", move |worker| { let path = worker.resolve(&path); worker.client.call("/todo/start-agent", json!({ "path": path, "serverId": server, "agent": agent })) }));
                    }
                    Choice::SendTo { .. } => self.send_to(found),
                    Choice::Link { at, replaces, session } => { let found = found.clone(); self.act(id, |tab| tab.create_link(at, replaces, session, &found)); }
                }
            },
            (Hit::NoBlocker, _) => {}
            (Hit::Recent(i), _) => if let Some(found) = palette.recent.get(i) { self.open_from(id, &found.path, how) },
            (Hit::Item(i), _) => if let Some(found) = palette.search.hits.get(i) { self.open_from(id, &found.path, how) },
        }
    }
}

/// A command's icon by the web's name for it, where the app draws one; the rest keep the space.
fn command_icon(name: Option<&str>) -> Option<&'static Icon> {
    Some(match name? {
        "plus" => &look::PLUS, "folder" => &look::FOLDER, "file" => &look::FILE, "link" => &look::LINK, "chain" => &look::CHAIN, "trash" => &look::TRASH,
        "settings" => &look::SETTINGS, "home" => &look::HOME, "comment" => &look::COMMENT, "query" => &look::QUERY,
        "open" => &look::OPEN, "cards" => &look::CARDS, "move" => &look::OPEN,
        _ => return None,
    })
}

enum Lead { Icon(&'static Icon), Shape(El), None }

pub fn view(s: &State, t: &Look, size: [f32; 2]) -> El {
    let palette = s.palette.as_ref().unwrap();
    let hits = palette.hits();
    let today = s.tabs.get(&palette.tab).map(|tab| tab.spec.today.clone()).unwrap_or_default();
    let (placeholder, caption) = match &palette.mode {
        Mode::Commands => ("Search items and commands", None),
        Mode::Switch => ("Go to a page", None),
        Mode::Choose(chooser) => (chooser.placeholder.as_str(), Some(chooser.caption.clone())),
    };
    let field = text_input(&palette.search.edit, FIELD).key("palette-input").color(t.text).placeholder(placeholder, t.text_secondary).w_full().px(16.0).py(14.0).single_line()
        .on_edit(|s: &mut State| &mut s.palette.as_mut().unwrap().search.edit)
        .on_input_key(|s: &mut State, ev, tx| {
            let Some(palette) = &mut s.palette else { return false };
            let count = palette.hits().len();
            let control = ev.mods.ctrl && !ev.mods.cmd && !ev.mods.alt && !ev.mods.shift;
            let step = match &ev.key {
                rune::Key::Down => 1,
                rune::Key::Up => -1,
                rune::Key::Text(typed) if control && typed == "n" => 1,
                rune::Key::Text(typed) if control && typed == "p" => -1,
                rune::Key::Enter => { let i = palette.search.selected; s.run_hit(i, if ev.mods.cmd { Open::Side } else { Open::Here }); tx.blur(); s.follow_commands(tx); return true }
                rune::Key::Escape => { s.palette = None; tx.blur(); return true }
                _ => return false,
            };
            if count > 0 { palette.search.selected = (palette.search.selected as isize + step).rem_euclid(count as isize) as usize; }
            tx.scroll_into_view(format!("palette:{}", palette.search.selected));
            true
        });
    let mut list = col().key("palette-hits").w_full().px(6.0).pt(4.0).pb(6.0);
    let mut heading: Option<&str> = None;
    let mut height = 10.0;
    for (i, (title, hit)) in hits.iter().enumerate() {
        let (lead, label, place, hint) = match hit {
            Hit::Command { section, row } => {
                let (prefix, entry) = &palette.sections[*section].rows[*row];
                let (hint, glyph) = match entry { Entry::Command { hint, icon, .. } => (hint.clone(), command_icon(icon.as_deref())), _ => (None, None) };
                let key = crate::keys::hint(id_of(entry));
                let key = if palette.sections[*section].title.starts_with("Page: ") { None } else { key };
                (glyph.map_or(Lead::None, Lead::Icon), label_of(prefix, entry), String::new(), [hint, key].into_iter().flatten().collect::<Vec<_>>().join("  "))
            }
            Hit::NoBlocker => (Lead::Icon(&look::CLOSE), "No blocker".to_owned(), String::new(), String::new()),
            Hit::Item(i) | Hit::Recent(i) => {
                let found = if matches!(hit, Hit::Item(_)) { &palette.search.hits[*i] } else { &palette.recent[*i] };
                let ori = found.item.is_null() || found.item["type"].is_string();
                let place = if !ori { found.place.clone() } else if found.path.is_empty() { String::new() } else if found.place.is_empty() { "/".to_owned() } else { format!("{}/", found.place) };
                let shape = (!found.item.is_null() && ori).then(|| crate::view::item_shape(&found.item, &today, t));
                let glyph: &'static Icon = if found.item["kind"] == "new" { &look::PLUS } else if !ori { &look::BOT } else if found.directory { &look::FOLDER } else { &look::FILE };
                (shape.map(Lead::Shape).unwrap_or(Lead::Icon(glyph)), found.text.clone(), place, if found.item["assigned"] == true { "Assigned".into() } else { String::new() })
            }
        };
        if !title.is_empty() && heading != Some(title.as_str()) {
            list = list.child(text(title.to_uppercase()).font(SECTION).color(t.text_secondary).px(10.0).pt(8.0).pb(4.0));
            heading = Some(title);
            height += SECTION_H;
        }
        let lead = match lead { Lead::Icon(glyph) => icon(glyph, 16.0).color(t.text_secondary), Lead::Shape(shape) => row().size(16.0, 16.0).center().child(shape), Lead::None => el().size(16.0, 16.0) };
        list = list.child(
            row().key(format!("palette:{i}")).w_full().min_h(RESULT_H).px(10.0).gap(10.0).radius(6.0).center_y().hover_fill(t.hover)
                .fill(if i == palette.search.selected { t.hover } else { t.card })
                .child(lead)
                .child(text(label).font(RESULT).color(t.text).max_lines(1).truncate().shrink())
                .child(row().grow(1.0).shrink().min_w(0.0).ml(12.0).justify_end().child(text(place).font(look::SMALL).color(t.faint).max_lines(1).truncate().shrink()))
                .child(text(hint).font(look::SMALL).color(t.faint))
                .on_press_tx(move |s: &mut State, tx: &mut Tx| { s.run_hit(i, Open::from_mods(tx.mods())); s.follow_commands(tx); }),
        );
        height += RESULT_H;
    }
    let typed = !palette.search.edit.text.trim().is_empty();
    if hits.is_empty() && (typed || !matches!(&palette.mode, Mode::Choose(Chooser { action: Choice::Blocker { .. }, .. }))) {
        let label = if palette.loading || palette.search.results.is_pending() { "Searching…" } else if matches!(&palette.mode, Mode::Choose(Chooser { action: Choice::StartAgent { .. }, .. })) { "No agents. Unavailable servers are omitted." } else if matches!(&palette.mode, Mode::Choose(Chooser { action: Choice::Assign { .. } | Choice::SendTo { .. } | Choice::Link { session: true, .. }, .. })) { "No sessions found. Unavailable servers are omitted." } else if matches!(&palette.mode, Mode::Choose(Chooser { action: Choice::Link { .. }, .. })) { "No matching items" } else if matches!(&palette.mode, Mode::Choose(Chooser { action: Choice::Blocker { .. }, .. })) { "No matching todos" } else if matches!(palette.mode, Mode::Choose(_)) { "No matching folders" } else if typed { "No matches" } else { "Type to find items and commands" };
        list = list.child(text(label).font(RESULT).color(t.text_secondary).px(10.0).py(12.0));
        height += 44.0;
    }
    let max = 560.0_f32.min(size[1] * 0.7) - 49.0 - if caption.is_some() { 28.0 } else { 0.0 };
    let mut panel = col().key("palette").w(640.0_f32.min(size[0] - 32.0)).radius(12.0).fill(t.card).border(1.0, t.border);
    panel = panel.child(field).child(el().w_full().h(1.0).fill(t.separator));
    if let Some(caption) = caption { panel = panel.child(text(caption).font(look::BODY).color(t.text_secondary).px(16.0).pt(8.0)); }
    let panel = panel
        .child(list.h(height.min(max)).scroll(rune::ScrollSpec::default()))
        .on_background_press(|_: &mut State| {});
    col().key("palette-scrim").absolute(0.0, 0.0).w_full().h_full().items_center().pt(size[1] * 0.12).fill(rune::Color::BLACK.alpha(if t.dark { 0.55 } else { 0.25 })).child(panel)
        .on_background_press(|s: &mut State| s.palette = None)
}
