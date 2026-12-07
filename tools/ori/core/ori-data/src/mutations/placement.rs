//! Placement beside the results of a query folder (QRY-05) and reordering inside a query: the manual order a query records
//! when entries are placed, retaining slots that are not currently shown or matching (`placeQueryOrder` in `src/shared/query-order.ts`).

use super::ops::{place_keys, ReorderHost};
use super::*;
use crate::query::{has_query, merge_order, order_key, stored_order, Clock as QueryClock, DateContext};
use std::collections::HashSet;

/// A query folder as its order slots see it: its own entries, the results it matches and the stored `order`.
pub(crate) struct QueryLayout {
    pub entries: Vec<String>,
    pub results: Vec<String>,
    pub order: Vec<String>,
}

pub(crate) fn query_clock(as_of: Option<&str>, time_zone: Option<&str>) -> Result<QueryClock> {
    QueryClock::checked(DateContext { as_of: as_of.map(str::to_string), time_zone: time_zone.map(str::to_string) })
}

pub(crate) fn place_query_order(layout: &QueryLayout, paths: &[String], relative_to: Option<&str>, position: Position) -> Vec<String> {
    let keys_of = |slots: Vec<String>| slots.into_iter().map(|path| order_key(&path, &layout.entries)).collect::<Vec<_>>();
    let arranged = keys_of(merge_order(&layout.entries, &layout.results, &layout.order).into_iter().map(|slot| slot.path).collect());
    let mut full: Vec<String> = vec![];
    for key in &layout.order {
        if !full.contains(key) {
            full.push(key.clone());
        }
    }
    let mut previous: Option<&String> = None;
    for key in &arranged {
        if !full.contains(key) {
            let at = previous.and_then(|previous| full.iter().position(|entry| entry == previous)).map_or(0, |index| index + 1);
            full.insert(at, key.clone());
        }
        previous = Some(key);
    }
    let keys = keys_of(paths.to_vec());
    let anchor = relative_to.map(|anchor| order_key(anchor, &layout.entries));
    place_keys(full, &keys, anchor.as_deref(), position)
}

impl Engine {
    /// The layout of a folder or todo that has a query, or `None` for any other directory.
    pub(crate) fn query_layout(&self, host_path: &str, clock: &QueryClock) -> Result<Option<QueryLayout>> {
        let Some(host) = self.backed(host_path)? else { return Ok(None) };
        if host.item.entry_kind != EntryKind::Directory || !has_query(&host.item) {
            return Ok(None);
        }
        let metadata = self.metadata_fields(&host.absolute);
        let entries: Vec<String> = crate::engine::place(self.children(&host)?, &metadata).into_iter().map(|child| child.item.path).collect();
        let own: HashSet<String> = entries.iter().cloned().collect();
        let (items, _, _) = self.query_results(&host.item, &metadata, &own, clock, None)?;
        Ok(Some(QueryLayout { entries, results: items.into_iter().map(|item| item.path).collect(), order: stored_order(&metadata) }))
    }

    /// The order a query records when `paths` are placed beside one of its results; `None` when the anchor is not a result.
    pub(crate) fn result_anchored_order(&self, parent_path: &str, paths: &[String], placement: &Placement) -> Result<Option<Vec<String>>> {
        let position = placement.position.unwrap_or(Position::End);
        let Some(anchor) = placement.relative_to.as_deref().filter(|_| !matches!(position, Position::End | Position::Top)) else { return Ok(None) };
        if self.is_own_entry(parent_path, anchor) {
            return Ok(None);
        }
        let Some(layout) = self.query_layout(parent_path, &query_clock(None, None)?)? else { return Ok(None) };
        if !layout.results.iter().any(|result| result == anchor) {
            return Ok(None);
        }
        Ok(Some(place_query_order(&layout, paths, Some(anchor), position)))
    }

    /// An anchor that is one of the directory's own entries is never a result, so placing beside it needs no query (a saved query that does not parse must not stop a restore or a move placed beside a sibling).
    fn is_own_entry(&self, parent_path: &str, anchor: &str) -> bool {
        self.child_names(parent_path).is_ok_and(|names| names.iter().any(|name| join(parent_path, name) == anchor))
    }

    pub(crate) fn anchored_on_result(&self, parent_path: &str, anchor: &str) -> Result<bool> {
        if self.is_own_entry(parent_path, anchor) {
            return Ok(false);
        }
        Ok(self.query_layout(parent_path, &query_clock(None, None)?)?.is_some_and(|layout| layout.results.iter().any(|result| result == anchor)))
    }

    fn write_query_order(&self, host_path: &str, order: Vec<String>, keys: &[String]) -> Result<()> {
        self.note_placed(host_path, keys);
        self.update_container_metadata(host_path, |metadata| set_order(metadata, order))
    }

    /// Reorders entries of a listing, or of a query's page (own entries and results).
    pub fn reorder_items(&self, host: ReorderHost, host_path: &str, paths: &[String], placement: &Placement, clock: &super::Clock) -> Result<Vec<Item>> {
        let host_path = normalize(host_path)?;
        self.require_directory(&host_path)?;
        let mut selected: Vec<String> = vec![];
        for path in paths {
            if !selected.contains(path) {
                selected.push(path.clone());
            }
        }
        let position = placement.position.unwrap_or(Position::End);
        let dates = query_clock(clock.as_of.as_deref(), clock.time_zone.as_deref())?;
        match host {
            ReorderHost::Query => {
                let layout = self.query_layout(&host_path, &dates)?.ok_or_else(|| invalid(format!("Item is not a query: {host_path}")))?;
                let shown: Vec<String> = merge_order(&layout.entries, &layout.results, &layout.order).into_iter().map(|slot| slot.path).collect();
                let anchored = placement.relative_to.as_deref().is_some_and(|anchor| shown.iter().any(|path| path == anchor));
                if selected.iter().any(|path| !shown.contains(path)) || (!matches!(position, Position::End | Position::Top) && !anchored) {
                    return Err(invalid("Reorder selection must share one query"));
                }
                let keys: Vec<String> = selected.iter().map(|path| order_key(path, &layout.entries)).collect();
                self.write_query_order(&host_path, place_query_order(&layout, &selected, placement.relative_to.as_deref(), position), &keys)?;
            }
            ReorderHost::Listing => {
                let children = self.child_placements(&host_path)?;
                self.validate_placement(&host_path, placement)?;
                if selected.iter().any(|path| !children.contains(path)) {
                    return Err(invalid("Reorder selection must share one listing"));
                }
                if let Some(layout) = self.query_layout(&host_path, &dates)? {
                    let keys: Vec<String> = selected.iter().map(|path| order_key(path, &layout.entries)).collect();
                    self.write_query_order(&host_path, place_query_order(&layout, &selected, placement.relative_to.as_deref(), position), &keys)?;
                } else {
                    let names = self.child_names(&host_path)?;
                    let keys: Vec<String> = selected.iter().map(|path| basename(path).to_string()).collect();
                    let relative = placement.relative_to.as_deref().filter(|anchor| children.iter().any(|child| child == anchor)).map(|anchor| basename(anchor).to_string());
                    self.note_placed(&host_path, &keys);
                    self.update_container_metadata(&host_path, |metadata| {
                        let order = append_missing_order_entries(metadata.get("order"), &names);
                        set_order(metadata, place_keys(order, &keys, relative.as_deref(), position));
                    })?;
                }
            }
        }
        selected.iter().map(|path| self.get(path)).collect()
    }
}
