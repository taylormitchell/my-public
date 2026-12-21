//! Selection (ORI-176), as on web desktop: a mode apart from editing. Escape in a field, Shift-Up or Down past a
//! field's text, a click on the drag handle or a rubber band from a row's margin starts it; Shift-click and Shift-Up or Down
//! extend it from the anchor within the anchor's host, and Cmd-A selects every row of that host. A plain cursor move, a
//! plain click on a row, starting to edit or Escape ends it. Cmd-click opens a row in a new tab and never selects.
//!
//! The selection's rules are `ori_view::selection`'s; this module maps the tab's lines and state to the machine's request
//! and takes its answer back. The selection's keys go to `ori-view` with every command and placement it is asked
//! (`with_selection`), so the selection's menu and a dragged run are its rules.

use crate::page::Kind;
use crate::tab::{Status, Tab};
use ori_view::selection::{Answer, Event, Line, Selection, apply};
use serde_json::{Value, json};

/// The page's options with the tab's selection, which `ori-view`'s selection rules and a dragged run read.
pub fn with_selection(options: &str, keys: &[String]) -> String {
    if keys.is_empty() { return options.to_owned(); }
    let mut value: Value = serde_json::from_str(options).unwrap_or_default();
    value["selectionActive"] = json!(true);
    value["selectionRowKeys"] = json!(keys);
    value.to_string()
}

/// A rubber band being drawn: where the press was and where the pointer is, in window coordinates.
#[derive(Clone, Copy, Debug)]
pub struct Band { pub from: [f32; 2], pub to: [f32; 2] }

impl Tab {
    /// A line's id in the machine's requests.
    pub fn sid(&self, i: usize) -> String { self.lines[i].uid.to_string() }

    pub fn is_selected(&self, uid: u64) -> bool { self.selected.contains(&uid) }

    /// The selected rows' keys and names, for the worker to resolve as the rows are named when it runs.
    pub fn selection_names(&self) -> Vec<(String, String)> {
        self.lines.iter().filter(|line| self.selected.contains(&line.uid)).map(|line| (line.row.key.clone(), line.id())).collect()
    }

    /// Sends `event` to the selection machine with the row being edited, if any, and takes its state, error and message.
    pub fn select_editing(&mut self, event: Event, editing: Option<u64>) -> Answer {
        let lines: Vec<Line> = self.lines.iter().map(|line| Line {
            id: line.uid.to_string(),
            depth: line.row.depth,
            selectable: match &line.row.kind { Kind::Text { .. } => true, Kind::Item { comment, .. } => !comment, _ => false },
            stop: !matches!(line.row.kind, Kind::Properties { .. }),
            heading: match line.row.kind { Kind::Text { heading, .. } => heading, _ => None },
            blank: matches!(line.row.kind, Kind::Text { .. }) && line.row.text.trim().is_empty(),
            directory: line.row.directory.clone(),
        }).collect();
        let id = |uid: u64| uid.to_string();
        let state = Selection { cursor: self.cursor.and_then(|i| self.lines.get(i)).map(|line| id(line.uid)), selected: self.selected.iter().map(|uid| id(*uid)).collect(), anchor: self.anchor.map(id), editing: editing.map(id) };
        let answer = apply(&lines, state, event);
        let uid = |id: &String| id.parse::<u64>().ok();
        self.cursor = answer.state.cursor.as_ref().and_then(uid).and_then(|uid| self.index_of_uid(uid));
        self.selected = answer.state.selected.iter().filter_map(uid).collect();
        self.anchor = answer.state.anchor.as_ref().and_then(uid);
        if let Some(error) = &answer.error { self.status = Status::error(error.clone()); }
        if let Some(message) = &answer.message { self.status = message.clone().into(); }
        answer
    }

    /// `select_editing` with the row whose field has focus.
    pub fn select(&mut self, event: Event) -> Answer {
        let editing = self.focused().map(|i| self.lines[i].uid);
        self.select_editing(event, editing)
    }

    pub fn clear_selection(&mut self) { self.select(Event::Clear); }

    pub fn extend_selection(&mut self, step: i32) -> Answer { self.select(Event::Extend { step }) }

    pub fn select_all(&mut self) { self.select(Event::SelectAll); }

    /// Select or Deselect (`selection.row`).
    pub fn toggle_picked(&mut self, i: usize) { let id = self.sid(i); self.select(Event::Toggle { id }); }

    /// Select through (`selection.through`): Shift-click on line `i`.
    pub fn select_through(&mut self, i: usize) { let id = self.sid(i); self.select(Event::Click { id, shift: true, cmd: false }); }

    /// Select section (`selection.section`): unfolds the heading first, and takes the section once the unfolded rows are built.
    pub fn select_section(&mut self, i: usize) {
        let key = self.lines[i].row.key.clone();
        if self.spec.collapsed_headings.contains(&key) {
            self.toggle_expanded(i);
            self.run("select", |_| Ok::<_, String>(()), move |tab, _, _| if let Some(i) = tab.lines.iter().position(|line| line.row.key == key) { tab.select_section(i) });
            return;
        }
        let id = self.sid(i);
        self.select(Event::Section { id });
    }

    /// The rubber band moved: the rows whose rects, from the last frame, it touches.
    pub fn band_to(&mut self, band: Band) {
        self.band = Some(band);
        let (top, bottom) = (band.from[1].min(band.to[1]), band.from[1].max(band.to[1]));
        let rects = self.rects.borrow();
        let ids = self.lines.iter().filter(|line| rects.rows.get(&line.row.key).is_some_and(|rect| rect[1] < bottom && rect[1] + rect[3] > top)).map(|line| line.uid.to_string()).collect();
        drop(rects);
        self.select(Event::Band { ids });
    }

    pub fn band_end(&mut self) { self.band = None; }

    /// A primary press on an entry's row, before the part pressed acts: a selecting press makes the field it lands on give focus back.
    pub fn row_press(&mut self, uid: u64, shift: bool, cmd: bool) {
        self.press_selects = self.select(Event::Click { id: uid.to_string(), shift, cmd }).blur;
    }

    /// A click on the drag handle: selects its row, unless it is in the selection already, and opens the menu.
    pub fn handle_click(&mut self, uid: u64) {
        self.select(Event::HandleClick { id: uid.to_string() });
        self.open_menu(uid, crate::commands::At::Anchor(format!("handle:{uid}")));
    }

    /// Whether the press that just focused a field was a selecting one, which the field answers by giving focus back.
    pub fn take_press_selects(&mut self) -> bool { std::mem::take(&mut self.press_selects) }
}
