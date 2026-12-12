//! A query's results in order: the saved sort, then the manual order slots that pin results and place them among a directory's own entries.

use super::clock::Clock;
use super::collate;
use super::eval::{field_value, Subject};
use super::parse::{is_unknown_field, Field};
use crate::model::{EntryKind, Item, Result};
use crate::text::plain_title_text;
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

/// A saved sort: a field, descending when written with a leading `-`. Missing values come after present ones either way.
pub struct Sort {
    field: Field,
    descending: bool,
}

impl Sort {
    pub fn parse(sort: Option<&str>) -> Result<Option<Sort>> {
        let Some(sort) = sort.filter(|sort| !sort.is_empty()) else { return Ok(None) };
        let (descending, field) = match sort.strip_prefix('-') {
            Some(field) => (true, field),
            None => (false, sort),
        };
        Ok(Some(Sort { field: Field::parse(field)?, descending }))
    }
}

impl Sort {
    /// Parses a saved sort for an engine that may be older than the view: a field it does not know gives no sort, so results keep the default order, and the field is returned.
    pub fn parse_known(sort: Option<&str>) -> Result<(Option<Sort>, Option<String>)> {
        let Some(sort) = sort.filter(|sort| !sort.is_empty()) else { return Ok((None, None)) };
        let key = sort.strip_prefix('-').unwrap_or(sort);
        if is_unknown_field(key) {
            return Ok((None, Some(key.to_string())));
        }
        Ok((Sort::parse(Some(sort))?, None))
    }
}

/// Sorts subjects by `sort` then by title, as the index's results are. `read` gives the subject of each element.
pub fn sort_items<T>(items: Vec<T>, read: impl Fn(&T) -> Subject, sort: Option<&Sort>, clock: &Clock) -> Result<Vec<T>> {
    struct Keyed<T> {
        value: Option<String>,
        title: String,
        item: T,
    }
    let mut keyed = items
        .into_iter()
        .map(|item| {
            let subject = read(&item);
            let value = match sort {
                Some(sort) => field_value(&subject, &sort.field, clock)?,
                None => None,
            };
            Ok(Keyed { value, title: display_title(subject.item), item })
        })
        .collect::<Result<Vec<_>>>()?;
    let descending = sort.is_some_and(|sort| sort.descending);
    keyed.sort_by(|left, right| {
        if left.value != right.value {
            return match (&left.value, &right.value) {
                (None, _) => Ordering::Greater,
                (_, None) => Ordering::Less,
                (Some(left), Some(right)) => {
                    let result = collate::compare(left, right);
                    if descending { result.reverse() } else { result }
                }
            };
        }
        collate::compare(&left.title, &right.title)
    });
    Ok(keyed.into_iter().map(|keyed| keyed.item).collect())
}

fn display_title(item: &Item) -> String {
    let title = if item.entry_kind == EntryKind::Directory || item.item_type == "comment" { item.title.as_deref() } else { None };
    title.map(|title| plain_title_text(title).trim().to_string()).filter(|title| !title.is_empty()).unwrap_or_else(|| item.name.clone())
}

/// Moves the results a query's order names to the front, in the order's sequence.
pub fn pin_results<T>(items: Vec<T>, path: impl Fn(&T) -> &str, pinned: &[&str]) -> Vec<T> {
    if pinned.is_empty() {
        return items;
    }
    let index: HashMap<String, usize> = items.iter().enumerate().map(|(position, item)| (path(item).to_string(), position)).collect();
    let mut slots: Vec<Option<T>> = items.into_iter().map(Some).collect();
    let mut front = Vec::new();
    for wanted in pinned {
        if let Some(item) = index.get(*wanted).and_then(|position| slots[*position].take()) {
            front.push(item);
        }
    }
    front.extend(slots.into_iter().flatten());
    front
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SlotKind {
    Entry,
    Result,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Slot {
    pub kind: SlotKind,
    pub path: String,
}

/// The key a slot has in an `order` array: an own entry's file name, or a result's workspace path with a leading slash.
pub fn order_key(path: &str, entry_paths: &[String]) -> String {
    if entry_paths.iter().any(|entry| entry == path) { path.rsplit('/').next().unwrap_or(path).to_string() } else { format!("/{path}") }
}

/// A query page's arrangement: what `order` places stays where it says; anything unplaced comes first, own entries and then results.
pub fn merge_order(entry_paths: &[String], result_paths: &[String], order: &[String]) -> Vec<Slot> {
    let own: HashSet<&String> = entry_paths.iter().collect();
    let entries: Vec<Slot> = entry_paths.iter().map(|path| Slot { kind: SlotKind::Entry, path: path.clone() }).collect();
    let results: Vec<Slot> = result_paths.iter().filter(|path| !own.contains(path)).map(|path| Slot { kind: SlotKind::Result, path: path.clone() }).collect();
    let by_key: HashMap<String, &Slot> = entries.iter().chain(&results).map(|slot| (order_key(&slot.path, entry_paths), slot)).collect();
    let mut placed = HashSet::new();
    let mut slots = Vec::new();
    for key in order {
        let Some(slot) = by_key.get(key) else { continue };
        if placed.insert(slot.path.clone()) {
            slots.push((*slot).clone());
        }
    }
    let unplaced = |slots: &Vec<Slot>| slots.iter().filter(|slot| !placed.contains(&slot.path)).cloned().collect::<Vec<_>>();
    let mut merged = unplaced(&entries);
    merged.extend(unplaced(&results));
    merged.extend(slots);
    merged
}
