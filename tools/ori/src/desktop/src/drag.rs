//! Dragging a row to reorder it, nest it or drop it in another group or another pane. At the press the worker asks `ori-view`
//! how the row drags (a flat list or the page's tree, with the rows it may land between); each move resolves the gap under the
//! pointer on the window's thread (`resolve_drop`); the release asks for the drop's structure and carries it out. Over another
//! pane's page the drag aims at that page's tree (`Incoming`), and the release moves the rows there.

use crate::app::State;
use crate::board::{self, Column};
use crate::panes::TabId;
use crate::tab::{Line, Status, Tab};
use crate::placement::{self, Candidate, Drag, Target};
use serde_json::json;
use std::collections::HashMap;
use std::rc::Rc;

/// The indentation of one level of rows, which a drag's horizontal offset counts in.
pub const INDENT: f32 = 24.0;

pub struct Dragging {
    pub uid: u64,
    key: String,
    /// The row's depth when the drag started; the pointer's horizontal travel adds to it, an indent at a time.
    depth: usize,
    /// How the row drags, once the worker has answered.
    plan: Option<Drag>,
    pub target: Option<Target>,
    /// The selection the row is in, which it carries with it.
    selection: Vec<(String, String)>,
    /// On a Kanban board: the drag moves a card or a column, which is the row's heading (LAY-27), and the indicator it shows.
    board: bool,
    column: bool,
    pub bar: Option<Bar>,
}

/// Where a board drop's indicator draws: before a card of a column or at its foot, or on one side of a column (LAY-27).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Bar { Card { column: usize, before: Option<usize> }, Column { column: usize, before: bool } }

/// A row drag from another pane's tab over this tab's page: where it would land here.
pub struct Incoming {
    from: TabId,
    key: String,
    plan: Option<Drag>,
    target: Option<Target>,
    /// Where the pointer came onto this page, which its sideways travel counts from.
    entry_x: f32,
    /// The sideways travel and height the pointer last had, for a release before the plan arrives.
    aim: (f32, f32),
}

/// Where the rows and a board's columns were drawn in the last frame, by row key and by column; the view keeps it while a drag is live.
#[derive(Default)]
pub struct Rects { pub rows: HashMap<String, [f32; 4]>, pub columns: Vec<Option<[f32; 4]>> }

/// The tree target in the gap under `y` among `candidates`, at the depth `depth` (by default the row above the gap's) plus the
/// pointer's sideways travel `dx` asks for.
fn tree_target(candidates: &[Candidate], json: &str, rects: &Rects, depth: Option<usize>, dx: f32, y: f32, page: &str) -> Option<Target> {
    let gap = candidates.iter().take_while(|candidate| rects.rows.get(&candidate.key).is_some_and(|rect| rect[1] + rect[3] / 2.0 < y)).count();
    let depth = depth.or_else(|| Some(candidates.get(gap.checked_sub(1)?)?.depth)).unwrap_or(0) as i32 + (dx / INDENT).round() as i32;
    placement::resolve(json, gap, depth, page).map(|target| Target::Tree { depth: target["depth"].as_u64().unwrap_or(0) as usize, target, gap })
}

/// Where the drop indicator goes for `target`: before the line at this index (the end when it is the number of lines), at this depth.
fn marker(tab: &Tab, plan: &Drag, target: &Target) -> Option<(usize, usize)> {
    let index_of = |key: &str| tab.lines.iter().position(|line| line.row.key == key);
    match (target, plan) {
        (Target::Tree { gap, depth, .. }, Drag::Tree { candidates, .. } | Drag::Flat { nest: candidates, .. }) => {
            let at = candidates.get(*gap).and_then(|candidate| index_of(&candidate.key)).unwrap_or(tab.lines.len());
            Some((at, *depth))
        }
        (Target::Flat { below, above, .. }, _) => {
            let at = below.as_deref().and_then(index_of).or_else(|| above.as_deref().and_then(index_of).map(|i| i + 1)).unwrap_or(tab.lines.len());
            Some((at, tab.lines.get(at).map_or(0, |line| line.row.depth)))
        }
        (Target::Section { .. }, _) => None,
    }
}

/// The drop of a drag over a board (LAY-27): a column's heading beside the column the pointer is nearest, and any other row into
/// the column under the pointer, at the gap the pointer shows, as `resolve_drop` or the flat list's neighbours give it.
fn board_drop(columns: &[Column], lines: &[Line], drag: &Dragging, rects: &Rects, x: f32, y: f32, page: &str) -> Option<(Target, Bar)> {
    let distance = |column: usize| match rects.columns.get(column).copied().flatten() {
        Some(rect) if x < rect[0] => rect[0] - x,
        Some(rect) if x > rect[0] + rect[2] => x - rect[0] - rect[2],
        Some(_) => 0.0,
        None => f32::INFINITY,
    };
    let nearest = (0..columns.len()).min_by(|a, b| distance(*a).total_cmp(&distance(*b)))?;
    if drag.column {
        let centre = |column: usize| rects.columns.get(column).copied().flatten().map(|rect| rect[0] + rect[2] / 2.0);
        let heads: Vec<(usize, usize)> = columns.iter().enumerate().filter_map(|(c, column)| column.head.map(|head| (c, head))).collect();
        let next = heads.iter().copied().find(|(c, _)| centre(*c).is_some_and(|mid| mid > x));
        let (c, head) = next.or(heads.last().copied())?;
        let row = &lines[head].row;
        let target = match next.and_then(|_| row.key.rsplit_once(":heading:")) {
            Some((_, heading)) => json!({ "parentPath": row.directory, "relativeTo": heading, "position": "above", "depth": 0, "into": null }),
            None => json!({ "parentPath": row.directory, "relativeTo": null, "position": "end", "depth": 0, "into": null }),
        };
        return Some((Target::Section { target }, Bar::Column { column: c, before: next.is_some() }));
    }
    let plan = drag.plan.as_ref()?;
    let column = &columns[nearest];
    let cards: Vec<usize> = column.cards.iter().copied().filter(|&i| lines[i].row.key != drag.key).collect();
    let before = cards.iter().copied().find(|&i| rects.rows.get(&lines[i].row.key).is_some_and(|rect| rect[1] + rect[3] / 2.0 >= y));
    let threshold = before.unwrap_or_else(|| column.cards.last().or(column.head.as_ref()).map_or(0, |&i| i + 1));
    let index: HashMap<&str, usize> = lines.iter().enumerate().map(|(i, line)| (line.row.key.as_str(), i)).collect();
    let order: Vec<&str> = match plan {
        Drag::Tree { candidates, .. } => candidates.iter().map(|candidate| candidate.key.as_str()).collect(),
        Drag::Flat { keys, .. } => keys.iter().filter(|key| **key != drag.key).map(String::as_str).collect(),
    };
    let gap = order.iter().position(|key| index.get(key).is_some_and(|&i| i >= threshold)).unwrap_or(order.len());
    let target = match plan {
        Drag::Tree { json, .. } => {
            let target = placement::resolve(json, gap, 0, page)?;
            Target::Tree { depth: target["depth"].as_u64().unwrap_or(0) as usize, target, gap }
        }
        Drag::Flat { .. } => Target::Flat { above: gap.checked_sub(1).and_then(|at| order.get(at)).map(|key| key.to_string()), below: order.get(gap).map(|key| key.to_string()), gap },
    };
    Some((target, Bar::Card { column: nearest, before }))
}

impl Tab {
    pub fn drag_start(&mut self, uid: u64) {
        let board = self.spec.layout == "kanban";
        let Some(line) = self.lines.iter().find(|line| line.uid == uid).filter(|line| !line.row.is_draft() && (!line.row.path.is_empty() || (board && matches!(line.row.kind, crate::page::Kind::Group)))) else { return };
        let (key, depth) = (line.row.key.clone(), line.row.depth);
        let column = board && board::heads(line);
        let (spec, asked) = (self.spec.clone(), key.clone());
        let selection = if self.is_selected(uid) { self.selection_names() } else { Vec::new() };
        self.drag = Some(Dragging { uid, key, depth, plan: None, target: None, selection: selection.clone(), board, column, bar: None });
        self.run("drag", move |worker| { let selection = placement::current_keys(worker, &selection); placement::start_drag(worker, &spec, &selection, &asked) }, move |s, plan, _| match plan {
            Ok(mut plan) => if let Some(drag) = s.drag.as_mut().filter(|drag| drag.uid == uid) {
                let shown: Vec<String> = s.lines.iter().map(|line| line.row.key.clone()).collect();
                if let Some(plan) = plan.as_mut() { placement::in_display_order(plan, &shown); }
                drag.plan = plan;
            },
            Err(error) => s.status = Status::error(error),
        });
    }

    /// The pointer moved `dx` across since the press and is at `x`, `y` in the window: find the gap under it and where a drop there lands.
    /// On a flat page a gap inside an expanded row's children lands there as on a tree, and any other gap along the flat list.
    /// On a board the drop is the column under the pointer (`board_drop`).
    pub fn drag_to(&mut self, dx: f32, x: f32, y: f32) {
        let page = self.spec.path.clone();
        let columns = board::columns(self);
        let rects = self.rects.borrow();
        let Some(drag) = &mut self.drag else { return };
        if drag.board {
            let found = board_drop(&columns, &self.lines, drag, &rects, x, y, &page);
            drag.bar = found.as_ref().map(|(_, bar)| *bar);
            drag.target = found.map(|(target, _)| target);
            return;
        }
        let Some(plan) = &drag.plan else { return };
        let above = |key: &str| rects.rows.get(key).is_some_and(|rect| rect[1] + rect[3] / 2.0 < y);
        drag.target = match plan {
            Drag::Tree { candidates, json } => tree_target(candidates, json, &rects, Some(drag.depth), dx, y, &page),
            Drag::Flat { keys, nest, json } => tree_target(nest, json, &rects, Some(drag.depth), dx, y, &page).filter(|target| matches!(target, Target::Tree { depth, .. } if *depth > drag.depth)).or_else(|| {
                let list: Vec<&String> = keys.iter().filter(|key| **key != drag.key).collect();
                let gap = list.iter().take_while(|key| above(key)).count();
                Some(Target::Flat { above: gap.checked_sub(1).map(|at| list[at].clone()), below: list.get(gap).map(|key| (*key).clone()), gap })
            }),
        };
    }

    /// The release: drop the row where the pointer last was, unless the drag was cancelled.
    pub fn drag_end(&mut self, cancelled: bool) {
        let Some(drag) = self.drag.take() else { return };
        let Some(target) = drag.target.filter(|_| !cancelled) else { return };
        let into = match &target {
            Target::Tree { target, .. } if target["into"]["expanded"] == false => target["into"]["key"].as_str().zip(target["into"]["path"].as_str()).map(|(key, path)| (key.to_owned(), path.to_owned())),
            _ => None,
        };
        let (uid, key, spec, selection, tab) = (drag.uid, drag.key, self.spec.clone(), drag.selection, self.id);
        if let Some(line) = self.line_mut(uid) { line.pending += 1; }
        self.run("place", move |worker| {
            let selection = placement::current_keys(worker, &selection);
            let structure = placement::ask(worker, &spec, &selection, placement::drop_request(&key, &target))?;
            if let Some(request) = crate::page::structure_request(&structure) { crate::page::predict(worker, tab, &spec, request); }
            let mut applied = placement::apply(worker, &structure)?;
            if applied.expand.is_none() && matches!(structure["kind"].as_str(), Some("move" | "view-move")) { applied.expand = into; }
            Ok(applied)
        }, move |s, applied, _| {
            s.settled(uid);
            s.placed(applied);
        });
    }

    /// Where the drop indicator goes: before the line at this index (the end when it is the number of lines), at this depth.
    pub fn drop_marker(&self) -> Option<(usize, usize)> {
        if let Some(incoming) = &self.incoming { return marker(self, incoming.plan.as_ref()?, incoming.target.as_ref()?); }
        let drag = self.drag.as_ref()?;
        marker(self, drag.plan.as_ref()?, drag.target.as_ref()?)
    }

    /// A row drag from the tab `from` is over this page: ask once where it may land here, then aim at the gap under the pointer.
    fn aim_incoming(&mut self, from: TabId, key: &str, x: f32, y: f32) {
        if self.incoming.as_ref().is_none_or(|incoming| incoming.from != from || incoming.key != key) {
            self.incoming = Some(Incoming { from, key: key.to_owned(), plan: None, target: None, entry_x: x, aim: (0.0, y) });
            let (spec, asked) = (self.spec.clone(), key.to_owned());
            self.run("drag", move |worker| placement::tree_drag(worker, &spec, &[], &asked), move |s, plan, _| match plan {
                Ok(plan) => if let Some(incoming) = s.incoming.as_mut().filter(|incoming| incoming.from == from) { incoming.plan = plan },
                Err(error) => s.status = Status::error(error),
            });
        }
        let page = self.spec.path.clone();
        let rects = self.rects.borrow();
        let Some(incoming) = self.incoming.as_mut() else { return };
        let dx = x - incoming.entry_x;
        incoming.aim = (dx, y);
        incoming.target = match &incoming.plan {
            Some(Drag::Tree { candidates, json }) => tree_target(candidates, json, &rects, None, dx, y, &page),
            _ => None,
        };
    }

    /// Drops the rows a drag from another pane's page `source` carries where it aimed on this page: they move here. A release
    /// before the worker said where rows may land here works it out then, from where the rows were drawn.
    fn drop_incoming(&mut self, incoming: Incoming, source: crate::page::Spec, selection: Vec<(String, String)>) {
        let (spec, key, (dx, y)) = (self.spec.clone(), incoming.key, incoming.aim);
        let aimed = incoming.target;
        let rects = Rects { rows: self.rects.borrow().rows.clone(), columns: Vec::new() };
        self.run("place", move |worker| {
            let target = match aimed {
                Some(target) => Some(target),
                None => match placement::tree_drag(worker, &spec, &[], &key)? {
                    Some(Drag::Tree { candidates, json }) => tree_target(&candidates, &json, &rects, None, dx, y, &spec.path),
                    _ => None,
                },
            };
            let Some(Target::Tree { target, .. }) = target else { return Ok(placement::Applied::default()) };
            let into = (target["into"]["expanded"] == false).then(|| target["into"]["key"].as_str().zip(target["into"]["path"].as_str()).map(|(key, path)| (key.to_owned(), path.to_owned()))).flatten();
            let selection = placement::current_keys(worker, &selection);
            let paths = placement::dragged(worker, &source, &selection, &key)?;
            let structure = placement::ask(worker, &spec, &[], placement::drop_paths_request(&paths, &target))?;
            let mut applied = placement::apply(worker, &structure)?;
            if applied.expand.is_none() && matches!(structure["kind"].as_str(), Some("move" | "view-move")) { applied.expand = into; }
            Ok(applied)
        }, move |s, applied, _| s.placed(applied));
    }
}

impl State {
    /// The pane whose page is drawn under `x`, `y`, as the tab it shows.
    fn tab_under(&self, x: f32, y: f32) -> Option<TabId> {
        let rects = self.rects.borrow();
        let pane = rects.panes.iter().find(|(_, rect)| x >= rect[0] && x < rect[0] + rect[2] && y >= rect[1] && y < rect[1] + rect[3])?.0;
        self.root.pane(pane)?.active_tab()
    }

    /// A row drag from the tab `from` moved to `x`, `y`, `dx` across since the press: over another pane's page of the same
    /// workspace it aims there, and anywhere else within its own page.
    pub fn row_drag_to(&mut self, from: TabId, dx: f32, x: f32, y: f32) {
        let Some(source) = self.tabs.get(&from) else { return };
        let conn = source.conn.clone();
        let carried = source.drag.as_ref().map(|drag| drag.key.clone());
        let over = self.tab_under(x, y).filter(|tab| *tab != from && self.tabs.get(tab).is_some_and(|tab| Rc::ptr_eq(&tab.conn, &conn)));
        for (id, tab) in &mut self.tabs { if Some(*id) != over { tab.incoming = None; } }
        match (over, carried) {
            (Some(over), Some(key)) => {
                if let Some(drag) = self.tabs.get_mut(&from).and_then(|tab| tab.drag.as_mut()) { drag.target = None; }
                if let Some(tab) = self.tabs.get_mut(&over) { tab.aim_incoming(from, &key, x, y); }
            }
            _ => { self.act(from, |tab| tab.drag_to(dx, x, y)); }
        }
    }

    /// The release of a row drag from the tab `from`: in another pane's page when it last aimed there, otherwise in its own.
    pub fn row_drag_end(&mut self, from: TabId, cancelled: bool) {
        let over = self.tabs.iter().find(|(_, tab)| tab.incoming.as_ref().is_some_and(|incoming| incoming.from == from)).map(|(id, _)| *id);
        let Some(over) = over else { self.act(from, |tab| tab.drag_end(cancelled)); return };
        let incoming = self.tabs.get_mut(&over).and_then(|tab| tab.incoming.take());
        let Some((drag, source)) = self.tabs.get_mut(&from).and_then(|tab| Some((tab.drag.take()?, tab.spec.clone()))) else { return };
        if cancelled { return; }
        if let Some(incoming) = incoming { self.act(over, |tab| tab.drop_incoming(incoming, source, drag.selection)); }
    }
}
