//! The row cursor and selection of a page, for every client (ORI-176): a mode apart from editing. Escape in an editor, Shift-Up or Down past a field's text, a click on the drag handle or a rubber band starts it; Shift-click and Shift-Up or Down extend it from the anchor within the anchor's host, and Cmd-A selects every row of that host. A plain cursor move, a plain click on a row, starting to edit or Escape ends it. Cmd-click opens a row in a new tab, ends a selection and never selects. A selection that ends forgets its anchor.
//! A row's host is the row whose contents it is among (the nearest shallower line above it), or the page's top level, so a query's own entries and its results are one host.
//! Stateless: a client sends the rows as it shows them, the state it holds and one event, and takes the state that answers. Ids are the client's own opaque line ids, so a selection survives a rename or a move.

use serde::{Deserialize, Serialize};

/// A row as the client shows it, in order. `heading` and `directory` matter only to `section`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub id: String,
    #[serde(default)]
    pub depth: usize,
    #[serde(default)]
    pub selectable: bool,
    /// Whether the row cursor can rest on the row with Up and Down: a row that draws something. The drawer's seam under an item's fields and any row a collapsed section hides draw nothing and are not stops.
    #[serde(default)]
    pub stop: bool,
    #[serde(default)]
    pub heading: Option<usize>,
    #[serde(default)]
    pub blank: bool,
    #[serde(default)]
    pub directory: String,
}

/// `cursor` is the row cursor, `selected` the selected rows in page order, `anchor` where a Shift-click extends from, and `editing` the row whose text is being edited.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub selected: Vec<String>,
    #[serde(default)]
    pub anchor: Option<String>,
    #[serde(default)]
    pub editing: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum Event {
    /// A primary press on an entry's row, before the part pressed acts: Shift extends the selection to it, Cmd ends the selection and leaves the anchor, any other press ends the selection and anchors the next Shift-click there.
    Click { id: String, shift: bool, cmd: bool },
    /// A click on a row's drag handle: selects the row, unless it is in the selection already; the client opens the menu.
    HandleClick { id: String },
    /// Escape in an editor, and Shift-Up or Down past its text, and Cmd-A over all of its text: the edited row is selected, or nothing when it is gone; otherwise Escape ends a selection.
    Escape,
    /// Shift-Up (`-1`) or Shift-Down (`1`) on the row cursor; with no row cursor nothing happens.
    Extend { step: i32 },
    /// Shift-Up or Down to a row `id` the client chose, as in a grid where the next line is by position: the run from the anchor to it, within the cursor's host.
    ExtendTo { id: String },
    /// Select through here: the rows from the anchor (or only `id`, with none) join the selection, within `id`'s host.
    Through { id: String },
    /// Cmd-A on the row cursor: every row of its host.
    SelectAll,
    /// A plain cursor move to `id`.
    Move { id: String },
    /// Up (`-1`) or Down (`1`) on the row cursor, or a half page of them: the cursor moves over `step` stops, never resting on a line that is not one; with no row cursor nothing happens.
    Step { step: i32 },
    /// The row `id` starts being edited.
    Edit { id: String },
    StopEditing,
    /// Select or Deselect (`selection.row`); a row of another host leaves the selection as it is and answers an error.
    Toggle { id: String },
    /// Select section (`selection.section`), on a heading already unfolded.
    Section { id: String },
    /// A rubber band moved: the lines it touches, from the client's own hit test.
    Band { ids: Vec<String> },
    Clear,
}

#[derive(Deserialize)]
struct Request {
    lines: Vec<Line>,
    #[serde(default)]
    state: Selection,
    event: Event,
}

/// `state` is the new state. `error` is a message to show (`Selection must stay in one host`). `focus` is the row to scroll into view, when a keyboard event moved the cursor. `blur` says the client takes focus from any text field, for a press or key that selected. `message` is a status to show (`3 selected`).
#[derive(Debug, Default, Serialize)]
pub struct Answer {
    pub state: Selection,
    pub error: Option<String>,
    pub focus: Option<String>,
    pub blur: bool,
    pub message: Option<String>,
}

const ONE_HOST: &str = "Selection must stay in one host";

struct Machine<'a> {
    lines: &'a [Line],
    state: Selection,
    answer: Answer,
}

impl Machine<'_> {
    fn index(&self, id: &str) -> Option<usize> {
        self.lines.iter().position(|line| line.id == id)
    }

    fn id_of(&self, i: usize) -> String {
        self.lines[i].id.clone()
    }

    fn selectable(&self, i: usize) -> bool {
        self.lines[i].selectable
    }

    fn host_of(&self, i: usize) -> Option<usize> {
        let depth = self.lines[i].depth;
        self.lines[..i].iter().rposition(|line| line.depth < depth)
    }

    fn is_selected(&self, id: &str) -> bool {
        self.state.selected.iter().any(|picked| picked == id)
    }

    fn ids(&self, rows: impl Iterator<Item = usize>) -> Vec<String> {
        rows.map(|j| self.id_of(j)).collect()
    }

    // A selection that ends forgets its anchor, so the next Shift-click starts from its own target.
    fn end_selection(&mut self) {
        if self.state.selected.is_empty() { return; }
        self.state.selected.clear();
        self.state.anchor = None;
    }

    fn select_only(&mut self, i: usize) {
        if !self.selectable(i) { return; }
        let id = self.id_of(i);
        self.state.selected = vec![id.clone()];
        self.state.anchor = Some(id.clone());
        self.state.cursor = Some(id);
    }

    // Two rows of one host have no shallower row between them, so the run is the rows between at their depth.
    fn select_to(&mut self, i: usize) {
        if !self.selectable(i) { return; }
        let host = self.host_of(i);
        let Some(from) = self.state.anchor.as_deref().and_then(|id| self.index(id)).filter(|from| self.selectable(*from) && self.host_of(*from) == host) else { return self.select_only(i) };
        let depth = self.lines[i].depth;
        self.state.selected = self.ids((from.min(i)..=from.max(i)).filter(|j| self.lines[*j].depth == depth && self.selectable(*j)));
        self.state.cursor = Some(self.id_of(i));
    }

    fn same_host(&self, a: usize, b: usize) -> bool {
        self.lines[a].depth == self.lines[b].depth && self.host_of(a) == self.host_of(b)
    }

    fn extend_to(&mut self, id: &str) {
        let Some(cursor) = self.state.cursor.as_deref().and_then(|id| self.index(id)) else { return };
        let Some(i) = self.index(id) else { return };
        if !self.is_selected(&self.lines[cursor].id) {
            self.select_only(cursor);
            if self.state.selected.is_empty() { return; }
        }
        if self.same_host(cursor, i) {
            self.select_to(i);
            self.answer.message = Some(format!("{} selected", self.state.selected.len()));
        } else {
            self.answer.error = Some(ONE_HOST.into());
        }
        self.answer.focus = self.state.cursor.clone();
    }

    fn through(&mut self, i: usize) {
        if !self.selectable(i) { return; }
        if self.state.selected.first().and_then(|first| self.index(first)).is_some_and(|first| !self.same_host(first, i)) { return self.answer.error = Some(ONE_HOST.into()); }
        let from = self.state.anchor.as_deref().and_then(|id| self.index(id)).filter(|from| self.selectable(*from) && self.same_host(*from, i)).unwrap_or(i);
        let depth = self.lines[i].depth;
        let mut picked = self.state.selected.clone();
        picked.extend(self.ids((from.min(i)..=from.max(i)).filter(|j| self.lines[*j].depth == depth && self.selectable(*j))));
        self.state.selected = self.lines.iter().filter(|line| picked.contains(&line.id)).map(|line| line.id.clone()).collect();
        self.state.anchor = Some(self.id_of(from));
        self.state.cursor = Some(self.id_of(i));
    }

    fn extend(&mut self, step: i32) {
        let Some(cursor) = self.state.cursor.as_deref().and_then(|id| self.index(id)) else { return };
        if !self.is_selected(&self.lines[cursor].id) {
            self.select_only(cursor);
            if self.state.selected.is_empty() { return; }
        }
        let depth = self.lines[cursor].depth;
        let mut j = cursor as isize + step as isize;
        while j >= 0 && (j as usize) < self.lines.len() {
            let line = &self.lines[j as usize];
            if line.depth < depth { self.answer.error = Some(ONE_HOST.into()); break; }
            if line.depth == depth && line.selectable { self.select_to(j as usize); break; }
            j += step as isize;
        }
        self.answer.focus = self.state.cursor.clone();
    }

    fn step(&mut self, step: i32) {
        let Some(cursor) = self.state.cursor.as_deref().and_then(|id| self.index(id)) else { return };
        let direction = step.signum() as isize;
        let (mut at, mut left, mut j) = (cursor, step.unsigned_abs(), cursor as isize + direction);
        while left > 0 && j >= 0 && (j as usize) < self.lines.len() {
            if self.lines[j as usize].stop {
                at = j as usize;
                left -= 1;
            }
            j += direction;
        }
        self.end_selection();
        self.state.cursor = Some(self.id_of(at));
        self.answer.focus = self.state.cursor.clone();
    }

    fn toggle(&mut self, i: usize) {
        if !self.selectable(i) { return; }
        let id = self.id_of(i);
        if self.is_selected(&id) { self.state.selected.retain(|picked| *picked != id); return; }
        if self.state.selected.first().and_then(|first| self.index(first)).is_some_and(|first| !self.same_host(first, i)) { return self.answer.error = Some(ONE_HOST.into()); }
        self.state.selected.push(id.clone());
        let picked = self.state.selected.clone();
        self.state.selected = self.lines.iter().filter(|line| picked.contains(&line.id)).map(|line| line.id.clone()).collect();
        self.state.anchor = Some(id.clone());
        self.state.cursor = Some(id);
    }

    fn section(&mut self, i: usize) {
        let Some(level) = self.lines[i].heading else { return };
        let (depth, directory) = (self.lines[i].depth, &self.lines[i].directory);
        let mut end = (i + 1..self.lines.len()).find(|j| {
            let row = &self.lines[*j];
            row.depth < depth || row.depth == depth && row.directory == *directory && row.heading.is_some_and(|other| other <= level)
        }).unwrap_or(self.lines.len());
        while end > i + 1 && self.lines[end - 1].blank && self.lines[end - 1].depth == depth && self.lines[end - 1].directory == *directory {
            end -= 1;
        }
        self.state.selected = self.ids((i..end).filter(|j| self.lines[*j].depth == depth && self.selectable(*j)));
        self.state.anchor = Some(self.id_of(i));
        self.state.cursor = Some(self.id_of(i));
        self.answer.message = Some(format!("{} selected", self.state.selected.len()));
    }

    fn select_all(&mut self) {
        let Some(at) = self.state.cursor.as_deref().or(self.state.anchor.as_deref()).and_then(|id| self.index(id)) else { return };
        let depth = self.lines[at].depth;
        let start = (0..at).rev().find(|j| self.lines[*j].depth < depth).map_or(0, |j| j + 1);
        let end = (at + 1..self.lines.len()).find(|j| self.lines[*j].depth < depth).unwrap_or(self.lines.len());
        self.state.selected = self.ids((start..end).filter(|j| self.lines[*j].depth == depth && self.selectable(*j)));
        if self.state.anchor.as_ref().is_none_or(|id| !self.state.selected.contains(id)) { self.state.anchor = self.state.selected.first().cloned(); }
    }

    // The first touched row's host, at its depth.
    fn band(&mut self, ids: &[String]) {
        let mut touched: Vec<usize> = ids.iter().filter_map(|id| self.index(id)).filter(|i| self.selectable(*i)).collect();
        touched.sort_unstable();
        let Some(first) = touched.first().copied() else { return self.end_selection() };
        let (depth, host) = (self.lines[first].depth, self.host_of(first));
        self.state.selected = self.ids(touched.into_iter().filter(|i| self.lines[*i].depth == depth && self.host_of(*i) == host));
        self.state.anchor = Some(self.id_of(first));
        self.state.cursor = Some(self.id_of(first));
    }

    fn apply(&mut self, event: Event) {
        match event {
            Event::Click { id, shift, cmd } => {
                let Some(i) = self.index(&id) else { return };
                if shift && !cmd {
                    self.select_to(i);
                    self.answer.blur = true;
                } else {
                    self.end_selection();
                    if !cmd { self.state.anchor = Some(id); }
                }
            }
            Event::HandleClick { id } => if let Some(i) = self.index(&id) { if !self.is_selected(&id) { self.select_only(i); } },
            Event::Escape => match self.state.editing.take() {
                Some(id) => {
                    if let Some(i) = self.index(&id) { self.state.cursor = Some(id); self.select_only(i); }
                    self.answer.blur = true;
                }
                None => self.end_selection(),
            },
            Event::Extend { step } => self.extend(step),
            Event::ExtendTo { id } => self.extend_to(&id),
            Event::Through { id } => if let Some(i) = self.index(&id) { self.through(i) },
            Event::SelectAll => self.select_all(),
            Event::Move { id } => {
                if self.index(&id).is_none() { return; }
                self.end_selection();
                self.answer.focus = Some(id.clone());
                self.state.cursor = Some(id);
            }
            Event::Step { step } => self.step(step),
            Event::Edit { id } => {
                self.state.editing = Some(id);
                self.state.cursor = None;
                self.end_selection();
            }
            Event::StopEditing => self.state.editing = None,
            Event::Toggle { id } => if let Some(i) = self.index(&id) { self.toggle(i) },
            Event::Section { id } => if let Some(i) = self.index(&id) { self.section(i) },
            Event::Band { ids } => self.band(&ids),
            Event::Clear => self.end_selection(),
        }
    }
}

/// What `event` does to `state` on `lines`: the typed entry for a client that links this crate; ids not in `lines` are dropped from the state first.
pub fn apply(lines: &[Line], mut state: Selection, event: Event) -> Answer {
    let known = |id: &String| lines.iter().any(|line| line.id == *id);
    let selecting = !state.selected.is_empty();
    state.selected.retain(known);
    if selecting && state.selected.is_empty() { state.anchor = None; }
    state.cursor = state.cursor.filter(known);
    state.anchor = state.anchor.filter(known);
    let mut machine = Machine { lines, state, answer: Answer::default() };
    machine.apply(event);
    machine.answer.state = machine.state;
    machine.answer
}

pub fn run(request: &str) -> Result<String, String> {
    let Request { lines, state, event } = serde_json::from_str(request).map_err(|error| error.to_string())?;
    serde_json::to_string(&apply(&lines, state, event)).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::run;
    use serde_json::{json, Value};

    // a, b, f, g are top-level rows; c, d, e are b's children.
    fn lines() -> Value {
        json!([
            { "id": "a", "depth": 0, "selectable": true },
            { "id": "b", "depth": 0, "selectable": true },
            { "id": "c", "depth": 1, "selectable": true },
            { "id": "d", "depth": 1, "selectable": true },
            { "id": "e", "depth": 1, "selectable": true },
            { "id": "f", "depth": 0, "selectable": true },
            { "id": "g", "depth": 0, "selectable": true }
        ])
    }

    fn ask(state: Value, event: Value) -> Value {
        serde_json::from_str(&run(&json!({ "lines": lines(), "state": state, "event": event }).to_string()).unwrap()).unwrap()
    }

    #[test]
    fn shift_click_runs_within_a_host_and_falls_back_across_hosts() {
        let from = json!({ "cursor": "a", "selected": ["a"], "anchor": "a" });
        let run = ask(from.clone(), json!({ "kind": "click", "id": "f", "shift": true, "cmd": false }));
        assert_eq!(run["state"], json!({ "cursor": "f", "selected": ["a", "b", "f"], "anchor": "a", "editing": null }));
        let across = ask(from, json!({ "kind": "click", "id": "d", "shift": true, "cmd": false }));
        assert_eq!(across["state"], json!({ "cursor": "d", "selected": ["d"], "anchor": "d", "editing": null }));
        let plain = ask(run["state"].clone(), json!({ "kind": "click", "id": "g", "shift": false, "cmd": false }));
        assert_eq!(plain["state"], json!({ "cursor": "f", "selected": [], "anchor": "g", "editing": null }));
    }

    #[test]
    fn extend_stops_at_the_host_edge() {
        let at_d = json!({ "cursor": "d", "selected": ["d"], "anchor": "d" });
        let down = ask(at_d.clone(), json!({ "kind": "extend", "step": 1 }));
        assert_eq!(down["state"]["selected"], json!(["d", "e"]));
        assert_eq!(down["focus"], "e");
        let past = ask(down["state"].clone(), json!({ "kind": "extend", "step": 1 }));
        assert_eq!(past["state"]["selected"], json!(["d", "e"]));
        assert_eq!(past["error"], "Selection must stay in one host");
        let back = ask(down["state"].clone(), json!({ "kind": "extend", "step": -1 }));
        assert_eq!(back["state"]["selected"], json!(["d"]));
        let out = ask(json!({ "cursor": "c", "selected": ["c"], "anchor": "c" }), json!({ "kind": "extend", "step": -1 }));
        assert_eq!(out["error"], "Selection must stay in one host");
        let fresh = ask(json!({ "cursor": "a" }), json!({ "kind": "extend", "step": 1 }));
        assert_eq!(fresh["state"]["selected"], json!(["a", "b"]));
    }

    #[test]
    fn select_all_takes_the_cursor_rows_host() {
        let nested = ask(json!({ "cursor": "d", "selected": ["d"], "anchor": "d" }), json!({ "kind": "select-all" }));
        assert_eq!(nested["state"]["selected"], json!(["c", "d", "e"]));
        let top = ask(json!({ "cursor": "b", "selected": ["b"], "anchor": "b" }), json!({ "kind": "select-all" }));
        assert_eq!(top["state"]["selected"], json!(["a", "b", "f", "g"]));
    }

    #[test]
    fn escape_edit_handle_move_and_clear() {
        let editing = ask(json!({ "cursor": null }), json!({ "kind": "edit", "id": "c" }));
        assert_eq!(editing["state"], json!({ "cursor": null, "selected": [], "anchor": null, "editing": "c" }));
        let escaped = ask(editing["state"].clone(), json!({ "kind": "escape" }));
        assert_eq!(escaped["state"], json!({ "cursor": "c", "selected": ["c"], "anchor": "c", "editing": null }));
        assert_eq!(escaped["blur"], true);
        let cleared = ask(escaped["state"].clone(), json!({ "kind": "escape" }));
        assert_eq!(cleared["state"]["selected"], json!([]));
        let kept = ask(json!({ "cursor": "a", "selected": ["a", "b"], "anchor": "a" }), json!({ "kind": "handle-click", "id": "b" }));
        assert_eq!(kept["state"]["selected"], json!(["a", "b"]));
        let alone = ask(json!({ "cursor": "a", "selected": ["a", "b"], "anchor": "a" }), json!({ "kind": "handle-click", "id": "f" }));
        assert_eq!(alone["state"]["selected"], json!(["f"]));
        let moved = ask(json!({ "cursor": "a", "selected": ["a", "b"], "anchor": "a" }), json!({ "kind": "move", "id": "g" }));
        assert_eq!(moved["state"], json!({ "cursor": "g", "selected": [], "anchor": null, "editing": null }));
        assert_eq!(moved["focus"], "g");
        // An expanded todo `p` with its metadata closed has only the drawer's seam between it and its first child `c`, and the seam is no stop.
        let page = json!([
            { "id": "p", "depth": 0, "selectable": true, "stop": true },
            { "id": "seam", "depth": 1 },
            { "id": "c", "depth": 1, "selectable": true, "stop": true },
            { "id": "d", "depth": 1, "selectable": true, "stop": true },
            { "id": "q", "depth": 0, "selectable": true, "stop": true }
        ]);
        let step = |from: &str, step: i32| -> Value {
            let request = json!({ "lines": page, "state": { "cursor": from, "selected": ["d"], "anchor": "d" }, "event": { "kind": "step", "step": step } });
            serde_json::from_str(&run(&request.to_string()).unwrap()).unwrap()
        };
        let up = step("c", -1);
        assert_eq!(up["state"], json!({ "cursor": "p", "selected": [], "anchor": null, "editing": null }));
        assert_eq!(up["focus"], "p");
        assert_eq!(step("p", 1)["state"]["cursor"], "c");
        assert_eq!(step("c", -10)["state"]["cursor"], "p");
        assert_eq!(step("d", 10)["state"]["cursor"], "q");
    }

    #[test]
    fn an_ended_selection_forgets_its_anchor() {
        let from = json!({ "cursor": "a", "selected": ["a", "b"], "anchor": "a" });
        let escaped = ask(from.clone(), json!({ "kind": "escape" }));
        assert_eq!(escaped["state"]["anchor"], json!(null));
        let again = ask(escaped["state"].clone(), json!({ "kind": "click", "id": "f", "shift": true, "cmd": false }));
        assert_eq!(again["state"], json!({ "cursor": "f", "selected": ["f"], "anchor": "f", "editing": null }));
        let cleared = ask(from.clone(), json!({ "kind": "clear" }));
        assert_eq!(cleared["state"]["anchor"], json!(null));
        let pruned = ask(json!({ "cursor": "a", "selected": ["x"], "anchor": "a" }), json!({ "kind": "clear" }));
        assert_eq!(pruned["state"]["anchor"], json!(null));
        let clicked = ask(json!({ "anchor": "a" }), json!({ "kind": "click", "id": "f", "shift": true, "cmd": false }));
        assert_eq!(clicked["state"]["selected"], json!(["a", "b", "f"]));
    }

    #[test]
    fn cmd_click_ends_a_selection_and_leaves_the_anchor() {
        let ended = ask(json!({ "cursor": "a", "selected": ["a", "b"], "anchor": "a" }), json!({ "kind": "click", "id": "g", "shift": false, "cmd": true }));
        assert_eq!(ended["state"], json!({ "cursor": "a", "selected": [], "anchor": null, "editing": null }));
        let kept = ask(json!({ "anchor": "b" }), json!({ "kind": "click", "id": "g", "shift": false, "cmd": true }));
        assert_eq!(kept["state"]["anchor"], "b");
        assert_eq!(kept["state"]["selected"], json!([]));
    }

    #[test]
    fn escape_from_a_vanished_row_selects_nothing_and_extend_needs_a_cursor() {
        let gone = ask(json!({ "editing": "zz" }), json!({ "kind": "escape" }));
        assert_eq!(gone["state"], json!({ "cursor": null, "selected": [], "anchor": null, "editing": null }));
        assert_eq!(gone["blur"], true);
        let none = ask(json!({}), json!({ "kind": "extend", "step": 1 }));
        assert_eq!(none["state"], json!({ "cursor": null, "selected": [], "anchor": null, "editing": null }));
        assert_eq!(none["focus"], json!(null));
    }

    #[test]
    fn through_adds_a_run_and_extend_to_follows_the_client_s_row() {
        let from = json!({ "cursor": "a", "selected": ["a", "f"], "anchor": "f" });
        let added = ask(from.clone(), json!({ "kind": "through", "id": "g" }));
        assert_eq!(added["state"], json!({ "cursor": "g", "selected": ["a", "f", "g"], "anchor": "f", "editing": null }));
        let alone = ask(json!({}), json!({ "kind": "through", "id": "f" }));
        assert_eq!(alone["state"]["selected"], json!(["f"]));
        let across = ask(from, json!({ "kind": "through", "id": "d" }));
        assert_eq!(across["state"]["selected"], json!(["a", "f"]));
        assert_eq!(across["error"], "Selection must stay in one host");
        let grid = ask(json!({ "cursor": "a" }), json!({ "kind": "extend-to", "id": "f" }));
        assert_eq!(grid["state"]["selected"], json!(["a", "b", "f"]));
        assert_eq!(grid["focus"], "f");
        let out = ask(json!({ "cursor": "a" }), json!({ "kind": "extend-to", "id": "d" }));
        assert_eq!(out["error"], "Selection must stay in one host");
    }

    #[test]
    fn band_toggle_and_section() {
        let band = ask(json!({}), json!({ "kind": "band", "ids": ["d", "e", "f"] }));
        assert_eq!(band["state"], json!({ "cursor": "d", "selected": ["d", "e"], "anchor": "d", "editing": null }));
        let top = ask(json!({}), json!({ "kind": "band", "ids": ["g", "b", "c"] }));
        assert_eq!(top["state"]["selected"], json!(["b", "g"]));
        let picked = ask(json!({ "cursor": "g", "selected": ["g"], "anchor": "g" }), json!({ "kind": "toggle", "id": "a" }));
        assert_eq!(picked["state"]["selected"], json!(["a", "g"]));
        let dropped = ask(picked["state"].clone(), json!({ "kind": "toggle", "id": "g" }));
        assert_eq!(dropped["state"]["selected"], json!(["a"]));
        let across = ask(json!({ "cursor": "g", "selected": ["g"], "anchor": "g" }), json!({ "kind": "toggle", "id": "d" }));
        assert_eq!(across["state"]["selected"], json!(["g"]));
        assert_eq!(across["error"], "Selection must stay in one host");
        let lines = json!([
            { "id": "h1", "depth": 0, "selectable": true, "heading": 1, "directory": "x" },
            { "id": "t", "depth": 0, "selectable": true, "directory": "x" },
            { "id": "h2", "depth": 0, "selectable": true, "heading": 2, "directory": "x" },
            { "id": "u", "depth": 1, "selectable": true, "directory": "x" },
            { "id": "h1b", "depth": 0, "selectable": true, "heading": 1, "directory": "x" }
        ]);
        let section: Value = serde_json::from_str(&run(&json!({ "lines": lines, "event": { "kind": "section", "id": "h1" } }).to_string()).unwrap()).unwrap();
        assert_eq!(section["state"]["selected"], json!(["h1", "t", "h2"]));
        assert_eq!(section["message"], "3 selected");
    }
}
