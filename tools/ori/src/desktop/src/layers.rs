//! Disclosure across the page: Expand next layer, Collapse deepest layer, Expand all, Collapse all and Show N layers (DIS-05,
//! DIS-06), Show hidden items, and zooming into a heading's section (NAV-07). Which of these apply is `ori-view`'s; which rows
//! each pass opens or closes is web client logic (`expandLayers`, `collapseLayerAction`, `showLayersAction` in
//! `src/client/actions.ts`) that `ori-view` does not own yet, copied small here as a stub until it does.

use crate::client::Result;
use crate::page::{self, Kind, Row, Spec, Zoom};
use crate::service::Worker;
use crate::tab::{Status, Tab};
use std::collections::BTreeMap;

/// Expanding stops at this many layers or rows, so a symlink cycle or a huge tree stays usable (web's `EXPAND_MAX_*`).
const MAX_LAYERS: usize = 12;
const MAX_ROWS: usize = 2000;

#[derive(Clone, Copy, Debug)]
pub enum Layers { Expand(usize), CollapseDeepest, CollapseAll, Show(usize) }

impl Layers {
    /// The layer command a command id names.
    pub fn of(id: &str) -> Option<Layers> {
        match id {
            "view.expand-layer" => Some(Layers::Expand(1)),
            "view.expand-all" => Some(Layers::Expand(MAX_LAYERS)),
            "view.collapse-layer" => Some(Layers::CollapseDeepest),
            "view.collapse-all" => Some(Layers::CollapseAll),
            _ => id.strip_prefix("view.expand-to-layers.").and_then(|count| count.parse().ok()).map(Layers::Show),
        }
    }
}

/// Folders and todos are the layers; files, queries and links reveal content instead (DIS-06).
fn is_layer(row: &Row) -> bool {
    matches!(&row.kind, Kind::Item { item, comment: false, .. } if page::is_directory(item) && matches!(item["type"].as_str(), Some("folder" | "todo")))
}

fn item_path(row: &Row) -> &str { row.item().and_then(|item| item["path"].as_str()).unwrap_or_default() }

/// The collapsed folders and todos with entries to show, shallower than `below`; one already open higher in its chain, as
/// through a symlink to an ancestor, stays closed.
fn collapsed<'a>(rows: &'a [Row], page: &str, below: usize) -> Vec<&'a Row> {
    let mut outer: Vec<&Row> = Vec::new();
    let mut found = Vec::new();
    for row in rows.iter().filter(|row| matches!(row.kind, Kind::Item { comment: false, .. } | Kind::Text { .. })) {
        while outer.last().is_some_and(|last| last.depth >= row.depth) { outer.pop(); }
        let inside = outer.iter().any(|candidate| candidate.item().is_some() && item_path(candidate) == item_path(row));
        outer.push(row);
        let fresh = is_layer(row) && !row.expanded && row.item().is_some_and(|item| item["hasChildren"] == true);
        if fresh && item_path(row) != page && !inside && row.depth < below { found.push(row); }
    }
    found
}

/// Opens `passes` layers on the page, each pass every collapsed layer row it then shows, rebuilding between passes.
fn expand(worker: &mut Worker, spec: &mut Spec, passes: usize, below: usize) -> Result<(usize, Option<&'static str>)> {
    let mut total = 0;
    for _ in 0..passes {
        let built = page::load(worker, spec)?;
        let next: Vec<(String, String)> = collapsed(&built.rows, &spec.path, below).iter().map(|row| (row.key.clone(), row.target().unwrap_or_else(|| row.path.clone()))).collect();
        if next.is_empty() { return Ok((total, None)); }
        if built.rows.len() >= MAX_ROWS { return Ok((total, Some("rows"))); }
        total += next.len();
        spec.expanded.extend(next);
    }
    let more = passes == MAX_LAYERS && !collapsed(&page::load(worker, spec)?.rows, &spec.path, below).is_empty();
    Ok((total, more.then_some("layers")))
}

/// Closes the expanded layer rows `pick` chooses among the ones the page shows; how many it closed.
fn collapse(worker: &mut Worker, spec: &mut Spec, pick: impl Fn(&[&Row]) -> Vec<String>) -> Result<usize> {
    let built = page::load(worker, spec)?;
    let open: Vec<&Row> = built.rows.iter().filter(|row| is_layer(row) && row.expanded).collect();
    let keys = pick(&open);
    for key in &keys { spec.expanded.remove(key); }
    Ok(keys.len())
}

/// Runs a layer command on the page on the worker: the expanded rows it leaves, and what it did, in web's words.
fn run(worker: &mut Worker, mut spec: Spec, op: Layers) -> Result<(BTreeMap<String, String>, String)> {
    let keys = |rows: &[&Row]| rows.iter().map(|row| row.key.clone()).collect::<Vec<_>>();
    let status = match op {
        Layers::Expand(passes) => match expand(worker, &mut spec, passes, usize::MAX)? {
            (0, _) => "Nothing to expand".to_owned(),
            (total, Some("rows")) => format!("Expanded {total} items (stopped at {MAX_ROWS} rows)"),
            (total, Some(_)) => format!("Expanded {total} items (stopped at {MAX_LAYERS} layers)"),
            (total, None) => format!("Expanded {total} items"),
        },
        Layers::CollapseDeepest | Layers::CollapseAll => {
            let deepest = matches!(op, Layers::CollapseDeepest);
            let count = collapse(worker, &mut spec, |open| {
                let depth = open.iter().map(|row| row.depth).max().unwrap_or(0);
                keys(&open.iter().copied().filter(|row| !deepest || row.depth == depth).collect::<Vec<_>>())
            })?;
            format!("Collapsed {count} items")
        }
        Layers::Show(count) => {
            let collapsed = collapse(worker, &mut spec, |open| keys(&open.iter().copied().filter(|row| row.depth >= count).collect::<Vec<_>>()))?;
            let (total, _) = expand(worker, &mut spec, count, count)?;
            let change = if total > 0 || collapsed > 0 { format!(" (+{total} −{collapsed})") } else { String::new() };
            format!("Showing {count} {}{change}", if count == 1 { "layer" } else { "layers" })
        }
    };
    Ok((spec.expanded, status))
}

impl Tab {
    /// A layer command on the page; the page rebuilds with the rows it opened or closed.
    pub fn layers(&mut self, op: Layers) {
        let spec = self.spec.clone();
        let path = spec.path.clone();
        self.run("layers", move |worker| run(worker, spec, op), move |tab, done, _| match done {
            Ok((expanded, status)) if tab.spec.path == path => { tab.spec.expanded = expanded; tab.status = status.into(); tab.reload(); }
            Ok(_) => {}
            Err(error) => tab.status = Status::error(error),
        });
    }

    /// Show hidden items, or hide them again (`H`).
    pub fn toggle_hidden(&mut self) {
        self.spec.show_hidden = !self.spec.show_hidden;
        self.status = (if self.spec.show_hidden { "Showing hidden items" } else { "Hiding hidden items" }).into();
        self.reload();
    }

    /// Zoom into section on a row (`.`): a heading's section page, a text item's file, or what the row opens. A heading inside
    /// an expanded folder or todo opens that one's section page, so Up returns to it and Back to this page.
    pub fn zoom_into(&mut self, i: usize) {
        let row = self.lines[i].row.clone();
        let Kind::Text { heading: Some(level), as_file: false } = row.kind else {
            if matches!(row.kind, Kind::Text { .. }) { self.open(&row.path); } else { self.activate(i); }
            return;
        };
        let scope = Zoom { directory_path: row.directory.clone(), entry_path: row.path.clone(), level, text: self.lines[i].edit.text.clone() };
        if scope.directory_path == self.spec.path {
            let mut zoom = self.spec.zoom.clone();
            zoom.push(scope);
            self.zoom_to(zoom);
        } else if self.pinned {
            self.open(&scope.directory_path);
        } else {
            self.open(&scope.directory_path);
            self.zoom_to(vec![scope]);
            self.back.pop();
        }
    }
}
