//! What a client's write wrote, which answers that makes stale, and how a targeted read of only the entries it wrote is
//! merged into the listing or query the store holds.

use crate::Resource;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// The paths a write wrote, the paths it replaced (a rename or move: old path to new), and where it placed what it created.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Written {
    pub paths: Vec<String>,
    pub replaces: Vec<(String, String)>,
    pub placement: Option<Placement>,
}

/// Where a creation's new entries go in `parent`'s listing: `top`, `end`, or `above` or `below` `relative_to`.
#[derive(Clone, Debug, PartialEq)]
pub struct Placement {
    pub parent: String,
    pub relative_to: Option<String>,
    pub position: String,
}

pub(crate) enum Effect {
    None,
    Entries(Vec<String>),
    Whole,
}

fn parent(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(parent, _)| parent)
}

impl Written {
    /// Reads `{paths, replaces?: {old: new}, placement?: {parentPath, relativeTo?, position}}`.
    pub fn from_json(value: &Value) -> Written {
        let strings = |value: &Value| value.as_array().into_iter().flatten().filter_map(|path| Some(path.as_str()?.to_owned())).collect();
        let replaces = value["replaces"].as_object().into_iter().flatten().filter_map(|(old, new)| Some((old.clone(), new.as_str()?.to_owned()))).collect();
        let placement = value["placement"]["parentPath"].as_str().map(|parent| Placement {
            parent: parent.to_owned(),
            relative_to: value["placement"]["relativeTo"].as_str().map(str::to_owned),
            position: value["placement"]["position"].as_str().unwrap_or("end").to_owned(),
        });
        Written { paths: strings(&value["paths"]), replaces, placement }
    }

    fn touched(&self) -> impl Iterator<Item = &str> {
        self.paths.iter().map(String::as_str).chain(self.replaces.iter().flat_map(|(old, new)| [old.as_str(), new.as_str()]))
    }

    /// The entries of `held` (a listing's or query's own entries) that link to a written path, or wait on a todo at one (its `blocker`), whose rows show what was written.
    fn links(&self, held: &Value) -> Vec<String> {
        let held = held.as_array().into_iter().flatten();
        let wrote = |path: &Value| path.as_str().is_some_and(|path| self.touched().any(|touched| touched == path));
        held.filter(|entry| wrote(&entry["target"]["path"]) || wrote(&entry["blocker"]["path"])).filter_map(|entry| Some(entry["path"].as_str()?.to_owned())).collect()
    }

    /// What this write did to `held`, an answer held for `resource`. An item is stale when it or a child was written (its
    /// folder's summary), a listing's entries are those written in it, holding what was written or linking to it, and a
    /// query's are every written path, since any may have joined or left its results, and its entries linking to one; a
    /// rename or move reads a query whole.
    pub(crate) fn effect(&self, resource: &Resource, held: &Value) -> Effect {
        let wrote = |path: &str| self.touched().any(|touched| touched == path);
        match resource {
            Resource::Item(path) => if self.touched().any(|touched| touched == path || parent(touched) == path || held["blocker"]["path"] == touched) { Effect::Whole } else { Effect::None },
            Resource::Content(path) => if wrote(path) { Effect::Whole } else { Effect::None },
            Resource::Listing(path) => {
                if wrote(path) {
                    return Effect::Whole;
                }
                let mut named: Vec<String> = self.touched().flat_map(|touched| [touched, parent(touched)]).filter(|entry| !entry.is_empty() && parent(entry) == path).map(str::to_owned).collect();
                named.extend(self.links(&held["entries"]));
                named.sort();
                named.dedup();
                if named.is_empty() { Effect::None } else { Effect::Entries(named) }
            }
            Resource::Query(path) => {
                if wrote(path) || !self.replaces.is_empty() {
                    Effect::Whole
                } else if self.paths.is_empty() {
                    Effect::None
                } else {
                    Effect::Entries(self.paths.iter().cloned().chain(self.links(&held["children"])).collect())
                }
            }
            Resource::Comments(path) => if self.touched().any(|touched| path.is_empty() || touched == path || touched.starts_with(&format!("{path}/"))) { Effect::Whole } else { Effect::None },
            Resource::ViewState => Effect::None,
        }
    }
}

fn by_path(entries: &Value) -> HashMap<&str, &Value> {
    entries.as_array().into_iter().flatten().filter(|entry| entry["isResult"] != true).filter_map(|entry| Some((entry["path"].as_str()?, entry))).collect()
}

/// `held`'s list of paths without `named`, plus what `answer` lists.
fn paths_merged(held: &Value, answer: &Value, named: &HashSet<&str>) -> Value {
    let mut paths: Vec<Value> = held.as_array().into_iter().flatten().filter(|path| !path.as_str().is_some_and(|path| named.contains(path))).cloned().collect();
    paths.extend(answer.as_array().into_iter().flatten().cloned());
    Value::Array(paths)
}

/// `held` with the entries `answer` read in place of the `named` ones (the entries a targeted read asked for): a named entry
/// the answer lacks is gone, one that replaced a listed path takes its slot, and one new to the listing goes where its
/// write placed it. None when the answer cannot be placed without a whole read.
pub(crate) fn merge_listing(held: &Value, answer: &Value, named: &[String], writes: &[&Written], path: &str) -> Option<Value> {
    let fresh = by_path(&answer["entries"]);
    let named_set: HashSet<&str> = named.iter().map(String::as_str).collect();
    let replaced: HashMap<&str, &str> = writes.iter().flat_map(|written| &written.replaces).map(|(old, new)| (old.as_str(), new.as_str())).collect();
    let mut placed: HashSet<&str> = HashSet::new();
    let mut entries = Vec::new();
    for entry in held["entries"].as_array()? {
        let entry_path = entry["path"].as_str().unwrap_or_default();
        if !named_set.contains(entry_path) {
            entries.push(entry.clone());
        } else if let Some(fresh) = fresh.get(entry_path) {
            placed.insert(entry_path);
            entries.push((*fresh).clone());
        } else if let Some(fresh) = replaced.get(entry_path).and_then(|new| fresh.get(new)) {
            placed.insert(replaced[entry_path]);
            entries.push((*fresh).clone());
        }
    }
    for written in writes {
        let new: Vec<&str> = written.paths.iter().map(String::as_str).filter(|new| fresh.contains_key(new) && !placed.contains(new) && parent(new) == path).collect();
        if new.is_empty() {
            continue;
        }
        let placement = written.placement.as_ref().filter(|placement| placement.parent == path)?;
        let anchor = match &placement.relative_to {
            Some(anchor) => Some(entries.iter().position(|entry| entry["path"] == anchor.as_str())?),
            None => None,
        };
        let at = match (placement.position.as_str(), anchor) {
            ("top", _) => 0,
            ("above", Some(anchor)) => anchor,
            ("below", Some(anchor)) => anchor + 1,
            _ => entries.len(),
        };
        let inserted: Vec<Value> = new.iter().map(|new| fresh[new].clone()).collect();
        placed.extend(new);
        entries.splice(at..at, inserted);
    }
    if fresh.keys().any(|path| !placed.contains(path)) {
        return None;
    }
    let mut merged = held.clone();
    merged["entries"] = Value::Array(entries);
    merged["display"] = answer["display"].clone();
    if answer["directory"].is_object() {
        merged["directory"] = answer["directory"].clone();
    }
    merged["hiddenPaths"] = paths_merged(&held["hiddenPaths"], &answer["hiddenPaths"], &named_set);
    merged["filteredPaths"] = paths_merged(&held["filteredPaths"], &answer["filteredPaths"], &named_set);
    Some(merged)
}

/// Whether `fresh` sorts where `held` did among a query's results: the title or name it falls back to, and the field it
/// sorts by, are unchanged.
fn same_place(held: &Value, fresh: &Value, sort: Option<&str>) -> bool {
    held["title"] == fresh["title"] && held["name"] == fresh["name"] && sort.is_none_or(|field| held[field] == fresh[field] && held["frontmatter"][field] == fresh["frontmatter"][field])
}

/// `held` with a targeted read of the `named` paths merged: a named result or own entry the answer lacks has left, one it
/// has keeps its place. None when one joined the results or may sort elsewhere, which only a whole read places.
pub(crate) fn merge_query(held: &Value, answer: &Value, named: &[String]) -> Option<Value> {
    let named_set: HashSet<&str> = named.iter().map(String::as_str).collect();
    let sort = held["sort"].as_str().map(|sort| sort.trim_start_matches('-').split('.').next().unwrap_or_default()).filter(|sort| !sort.is_empty());
    let merge = |key: &str, keep_place: bool| -> Option<Value> {
        let fresh = by_path(&answer[key]);
        let mut kept = HashSet::new();
        let mut list = Vec::new();
        for entry in held[key].as_array().into_iter().flatten() {
            let entry_path = entry["path"].as_str().unwrap_or_default();
            if !named_set.contains(entry_path) {
                list.push(entry.clone());
            } else if let Some(fresh) = fresh.get(entry_path) {
                if keep_place && !same_place(entry, fresh, sort) {
                    return None;
                }
                kept.insert(entry_path);
                list.push((*fresh).clone());
            }
        }
        fresh.keys().all(|path| kept.contains(path)).then_some(Value::Array(list))
    };
    let mut merged = held.clone();
    merged["children"] = merge("children", false)?;
    merged["items"] = merge("items", true)?;
    for key in ["query", "display", "generation"] {
        if !answer[key].is_null() {
            merged[key] = answer[key].clone();
        }
    }
    merged["hiddenPaths"] = paths_merged(&held["hiddenPaths"], &answer["hiddenPaths"], &named_set);
    merged["filteredPaths"] = paths_merged(&held["filteredPaths"], &answer["filteredPaths"], &named_set);
    Some(merged)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn entries(effect: Effect) -> Vec<String> {
        match effect {
            Effect::Entries(paths) => paths,
            Effect::Whole => vec!["whole".into()],
            Effect::None => vec![],
        }
    }

    #[test]
    fn a_write_to_a_blocker_reads_the_entries_waiting_on_it() {
        let waiting = json!({ "path": "a/one", "frontmatter": { "blocked": { "by": "id-two" } }, "blocker": { "id": "id-two", "path": "a/two", "title": "Two", "terminal": false } });
        let other = json!({ "path": "a/three", "frontmatter": {} });
        let written = Written::from_json(&json!({ "paths": ["a/two"] }));
        let mut named = entries(written.effect(&Resource::Listing("a".into()), &json!({ "entries": [waiting.clone(), other, json!({ "path": "a/two" })] })));
        named.sort();
        assert_eq!(named, ["a/one", "a/two"]);
        assert_eq!(entries(written.effect(&Resource::Item("a/one".into()), &waiting)), ["whole"]);
    }
}
