//! Selection (INT-05, ORI-176), as on web desktop: a mode apart from editing. Escape in a field, Shift-Up or Down past a
//! field's text, a click on the drag handle or a rubber band from a row's margin starts it; Shift-click and Shift-Up or Down
//! extend it from the anchor within the anchor's host, and Cmd-A selects every row of that host. A plain cursor move, a
//! plain click on a row, starting to edit or Escape ends it. Cmd-click opens a row in a new tab and never selects.
//!
//! A row's host is the row whose contents it is among (the nearest shallower line above it), or the page's top level, so a
//! query's own entries and its results are one host (INT-02). The selection's keys go to `ori-view` with every command and
//! placement it is asked (`with_selection`), so the selection's menu and a dragged run are its rules.

use crate::page::Kind;
use crate::tab::Tab;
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
    /// Whether line `i` can be selected: an entry's row that is not a comment or a draft.
    pub fn selectable(&self, i: usize) -> bool {
        let line = &self.lines[i];
        line.draft.is_none() && match &line.row.kind { Kind::Text { .. } => true, Kind::Item { comment, .. } => !comment, _ => false }
    }

    fn host_of(&self, i: usize) -> Option<u64> {
        let depth = self.lines[i].row.depth;
        self.lines[..i].iter().rev().find(|line| line.row.depth < depth).map(|line| line.uid)
    }

    pub fn is_selected(&self, uid: u64) -> bool { self.selected.contains(&uid) }

    /// The selected rows' keys and names, for the worker to resolve as the rows are named when it runs.
    pub fn selection_names(&self) -> Vec<(String, String)> {
        self.lines.iter().filter(|line| self.selected.contains(&line.uid)).map(|line| (line.row.key.clone(), line.id())).collect()
    }

    pub fn clear_selection(&mut self) { self.selected.clear(); }

    /// Selects line `i` alone and anchors there.
    pub fn select_only(&mut self, i: usize) {
        if !self.selectable(i) { return; }
        self.selected = vec![self.lines[i].uid];
        self.anchor = Some(self.lines[i].uid);
        self.cursor = Some(i);
    }

    /// Shift-click: the run from the anchor to line `i`; with no anchor in `i`'s host, line `i` alone. Two rows of one host
    /// have no shallower row between them, so the run is the rows between at their depth.
    pub fn select_to(&mut self, i: usize) {
        if !self.selectable(i) { return; }
        let host = self.host_of(i);
        let Some(from) = self.anchor.and_then(|uid| self.index_of_uid(uid)).filter(|from| self.selectable(*from) && self.host_of(*from) == host) else { return self.select_only(i) };
        let depth = self.lines[i].row.depth;
        self.selected = (from.min(i)..=from.max(i)).filter(|j| self.lines[*j].row.depth == depth && self.selectable(*j)).map(|j| self.lines[j].uid).collect();
        self.cursor = Some(i);
    }

    /// Shift-Up or Down on the row cursor: grows or shrinks the run by the next row of its host, starting one at the cursor.
    pub fn extend_selection(&mut self, step: isize) {
        let Some(cursor) = self.cursor.filter(|i| *i < self.lines.len()) else { return };
        if self.selected.is_empty() || !self.is_selected(self.lines[cursor].uid) {
            self.select_only(cursor);
            if self.selected.is_empty() { return; }
        }
        let depth = self.lines[cursor].row.depth;
        let mut j = cursor as isize + step;
        while j >= 0 && (j as usize) < self.lines.len() {
            let line = &self.lines[j as usize];
            if line.row.depth < depth { self.status = crate::tab::Status::error("Selection must stay in one host"); return; }
            if line.row.depth == depth && self.selectable(j as usize) { return self.select_to(j as usize); }
            j += step;
        }
    }

    /// Select or Deselect (`selection.row`): line `i` joins or leaves the selection; a row of another host starts a new one.
    pub fn toggle_picked(&mut self, i: usize) {
        if !self.selectable(i) { return; }
        let uid = self.lines[i].uid;
        if self.is_selected(uid) { self.selected.retain(|picked| *picked != uid); return; }
        let same_host = self.selected.first().and_then(|first| self.index_of_uid(*first)).is_some_and(|first| self.host_of(first) == self.host_of(i) && self.lines[first].row.depth == self.lines[i].row.depth);
        if !same_host { return self.select_only(i); }
        self.selected.push(uid);
        let order: Vec<u64> = self.lines.iter().map(|line| line.uid).filter(|uid| self.selected.contains(uid)).collect();
        self.selected = order;
        self.anchor = Some(uid);
        self.cursor = Some(i);
    }

    /// Select section (`selection.section`): the heading at `i` and its section's rows, as web's `sectionKeys`, unfolding it
    /// first; the run is taken once the unfolded rows are built.
    pub fn select_section(&mut self, i: usize) {
        let key = self.lines[i].row.key.clone();
        if self.spec.collapsed_headings.contains(&key) {
            self.toggle_expanded(i);
            self.run("select", |_| Ok::<_, String>(()), move |tab, _, _| if let Some(i) = tab.lines.iter().position(|line| line.row.key == key) { tab.select_section(i) });
            return;
        }
        let Kind::Text { heading: Some(level), .. } = self.lines[i].row.kind else { return };
        let (depth, directory) = (self.lines[i].row.depth, self.lines[i].row.directory.clone());
        let end = (i + 1..self.lines.len()).find(|j| {
            let row = &self.lines[*j].row;
            row.depth < depth || row.depth == depth && row.directory == directory && matches!(row.kind, Kind::Text { heading: Some(other), .. } if other <= level)
        }).unwrap_or(self.lines.len());
        self.selected = (i..end).filter(|j| self.lines[*j].row.depth == depth && self.selectable(*j)).map(|j| self.lines[j].uid).collect();
        self.anchor = Some(self.lines[i].uid);
        self.cursor = Some(i);
        self.status = format!("{} selected", self.selected.len()).into();
    }

    /// Cmd-A: every row of the cursor row's host.
    pub fn select_all(&mut self) {
        let Some(at) = self.cursor.or_else(|| self.anchor.and_then(|uid| self.index_of_uid(uid))).filter(|i| *i < self.lines.len()) else { return };
        let depth = self.lines[at].row.depth;
        let start = (0..at).rev().find(|j| self.lines[*j].row.depth < depth).map_or(0, |j| j + 1);
        let end = (at + 1..self.lines.len()).find(|j| self.lines[*j].row.depth < depth).unwrap_or(self.lines.len());
        self.selected = (start..end).filter(|j| self.lines[*j].row.depth == depth && self.selectable(*j)).map(|j| self.lines[j].uid).collect();
        if self.anchor.is_none_or(|uid| !self.selected.contains(&uid)) { self.anchor = self.selected.first().copied(); }
    }

    /// The rubber band moved: the touched rows of the first touched row's host, from the rects the view drew last frame.
    pub fn band_to(&mut self, band: Band) {
        self.band = Some(band);
        let (top, bottom) = (band.from[1].min(band.to[1]), band.from[1].max(band.to[1]));
        let rects = self.rects.borrow();
        let touched: Vec<usize> = (0..self.lines.len()).filter(|i| self.selectable(*i) && rects.rows.get(&self.lines[*i].row.key).is_some_and(|rect| rect[1] < bottom && rect[1] + rect[3] > top)).collect();
        drop(rects);
        let Some(first) = touched.first().copied() else { self.selected.clear(); return };
        let (depth, host) = (self.lines[first].row.depth, self.host_of(first));
        self.selected = touched.into_iter().filter(|i| self.lines[*i].row.depth == depth && self.host_of(*i) == host).map(|i| self.lines[i].uid).collect();
        self.anchor = Some(self.lines[first].uid);
        self.cursor = Some(first);
    }

    pub fn band_end(&mut self) { self.band = None; }

    /// A primary press on an entry's row, before the part pressed acts: Shift extends the selection to it, and the field it
    /// lands on gives focus back; any other press ends the selection and anchors the next Shift-click there (INT-08).
    pub fn row_press(&mut self, uid: u64, shift: bool, cmd: bool) {
        let Some(i) = self.index_of_uid(uid) else { return };
        if shift && !cmd {
            self.select_to(i);
            self.press_selects = true;
            return;
        }
        self.selected.clear();
        self.anchor = Some(uid);
    }

    /// A click on the drag handle: selects its row, unless it is in the selection already, and opens the menu.
    pub fn handle_click(&mut self, uid: u64) {
        let Some(i) = self.index_of_uid(uid) else { return };
        if !self.is_selected(uid) { self.select_only(i); }
        self.open_menu(uid, crate::commands::At::Anchor(format!("handle:{uid}")));
    }

    /// Whether the press that just focused a field was a selecting one, which the field answers by giving focus back.
    pub fn take_press_selects(&mut self) -> bool { std::mem::take(&mut self.press_selects) }
}
