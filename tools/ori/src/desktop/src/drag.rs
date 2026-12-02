//! Dragging a row to reorder it, nest it or drop it in another group. At the press the worker asks `ori-view` how the row
//! drags (a flat list or the page's tree, with the rows it may land between); each move resolves the gap under the pointer
//! on the window's thread (`resolve_drop`); the release asks for the drop's structure and carries it out.

use crate::tab::{Status, Tab};
use crate::placement::{self, Drag, Target};
use std::collections::HashMap;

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
}

/// Where the rows were drawn in the last frame, by row key; the view keeps it while a drag is live.
#[derive(Default)]
pub struct Rects { pub rows: HashMap<String, [f32; 4]> }

impl Tab {
    pub fn drag_start(&mut self, uid: u64) {
        let Some(line) = self.lines.iter().find(|line| line.uid == uid).filter(|line| line.draft.is_none() && !line.row.path.is_empty()) else { return };
        let (key, depth) = (line.row.key.clone(), line.row.depth);
        let (spec, asked) = (self.spec.clone(), key.clone());
        let selection = if self.is_selected(uid) { self.selection_names() } else { Vec::new() };
        self.drag = Some(Dragging { uid, key, depth, plan: None, target: None, selection: selection.clone() });
        self.run("drag", move |worker| { let selection = placement::current_keys(worker, &selection); placement::start_drag(worker, &spec, &selection, &asked) }, move |s, plan, _| match plan {
            Ok(plan) => if let Some(drag) = s.drag.as_mut().filter(|drag| drag.uid == uid) { drag.plan = plan },
            Err(error) => s.status = Status::error(error),
        });
    }

    /// The pointer moved `dx` across since the press and is at `y` in the window: find the gap under it and where a drop there lands.
    pub fn drag_to(&mut self, dx: f32, y: f32) {
        let page = self.spec.path.clone();
        let rects = self.rects.borrow();
        let Some(drag) = &mut self.drag else { return };
        let Some(plan) = &drag.plan else { return };
        let above = |key: &str| rects.rows.get(key).is_some_and(|rect| rect[1] + rect[3] / 2.0 < y);
        drag.target = match plan {
            Drag::Tree { candidates, json } => {
                let gap = candidates.iter().take_while(|candidate| above(&candidate.key)).count();
                let depth = drag.depth as i32 + (dx / INDENT).round() as i32;
                placement::resolve(json, gap, depth, &page).map(|target| Target::Tree { depth: target["depth"].as_u64().unwrap_or(0) as usize, target, gap })
            }
            Drag::Flat { keys } => {
                let list: Vec<&String> = keys.iter().filter(|key| **key != drag.key).collect();
                let gap = list.iter().take_while(|key| above(key)).count();
                Some(Target::Flat { above: gap.checked_sub(1).map(|at| list[at].clone()), below: list.get(gap).map(|key| (*key).clone()), gap })
            }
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
            if applied.expand.is_none() && structure["kind"] == "move" { applied.expand = into; }
            Ok(applied)
        }, move |s, applied, _| {
            s.settled(uid);
            s.placed(applied);
        });
    }

    /// Where the drop indicator goes: before the line at this index (the end when it is the number of lines), at this depth.
    pub fn drop_marker(&self) -> Option<(usize, usize)> {
        let drag = self.drag.as_ref()?;
        let index_of = |key: &str| self.lines.iter().position(|line| line.row.key == key);
        match (drag.target.as_ref()?, drag.plan.as_ref()?) {
            (Target::Tree { gap, depth, .. }, Drag::Tree { candidates, .. }) => {
                let at = candidates.get(*gap).and_then(|candidate| index_of(&candidate.key)).unwrap_or(self.lines.len());
                Some((at, *depth))
            }
            (Target::Flat { below, above, .. }, _) => {
                let at = below.as_deref().and_then(index_of).or_else(|| above.as_deref().and_then(index_of).map(|i| i + 1)).unwrap_or(self.lines.len());
                Some((at, self.lines.get(at).map_or(0, |line| line.row.depth)))
            }
            _ => None,
        }
    }
}
