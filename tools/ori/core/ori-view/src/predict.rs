//! What a mutation's result looks like before the service answers (ASY-01): the items, listings and query orders a client shows
//! in the meantime, computed from what it holds, so every client predicts the same thing. What only the service knows, such as a
//! repeating todo's next date, is not predicted; those paths come back as `pending` (ASY-02).

use crate::dates::{add_days, days_from_civil, parse_date};
use crate::json::{frontmatter, get, item_type, parent_path, text};
use crate::rows::{merge_order, order_key};
use crate::store::{Entry, Listing, Query, Store};
use crate::todo::{read_schedule, schedule_state};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case", rename_all_fields = "camelCase")]
enum Request {
    /// Complete or reopen; without `completed`, each todo toggles. `beat` shows a repeating todo done while the client holds the completion beat.
    Complete { paths: Vec<String>, completed: Option<bool>, #[serde(default)] beat: bool },
    Status { paths: Vec<String>, status: String },
    Schedule { paths: Vec<String>, action: String, today: String },
    Rename { path: String, title: String, #[serde(default)] field: Option<String> },
    Reorder { host_kind: String, host_path: String, paths: Vec<String>, relative_to: Option<String>, position: Option<String> },
    Move { paths: Vec<String>, parent_path: String, relative_to: Option<String>, position: Option<String> },
    Remove { paths: Vec<String> },
    MarkRead { link: Value },
}

/// Replaced items, listing orders and query orders, as the client applies them to what it holds.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Prediction {
    pub items: Vec<PredictedItem>,
    pub listings: Vec<PredictedListing>,
    pub queries: Vec<PredictedQuery>,
    /// Rows whose outcome only the service knows: shown as pending until it answers.
    pub pending: Vec<String>,
    /// Rows hidden until the service answers (the row options' `pendingRemovals`).
    pub removals: Vec<String>,
    /// Entries a listing prediction placed, which a client reveals from under collapsed headings.
    pub placed: Vec<String>,
}

#[derive(Serialize, Deserialize)]
pub struct PredictedItem {
    pub path: String,
    pub item: Value,
}

/// A listing's entries in their predicted order, by path; `added` are the entries it did not hold.
#[derive(Serialize, Deserialize)]
pub struct PredictedListing {
    pub path: String,
    pub entries: Vec<String>,
    pub added: Vec<Value>,
}

/// A query's predicted manual `order` and its own entries in that order, by path.
#[derive(Serialize, Deserialize)]
pub struct PredictedQuery {
    pub path: String,
    pub order: Vec<String>,
    pub children: Vec<String>,
}

pub fn predict(store: &Store, request: &str) -> Result<String, String> {
    let request: Request = serde_json::from_str(request).map_err(|error| error.to_string())?;
    serde_json::to_string(&run(store, request)).map_err(|error| error.to_string())
}

fn run(store: &Store, request: Request) -> Prediction {
    let mut prediction = Prediction::default();
    match request {
        Request::Complete { paths, completed, beat } => {
            for path in unique(paths) {
                let Some(item) = held_item(store, &path) else { continue };
                if item_type(&item) != "todo" {
                    continue;
                }
                let completing = completed.unwrap_or_else(|| !finished(&status_of(&item)));
                set_status(&mut prediction, &path, &item, if completing { "done" } else { "ready" }, completing && beat);
            }
        }
        Request::Status { paths, status } => {
            for path in unique(paths) {
                let Some(item) = held_item(store, &path) else { continue };
                if item_type(&item) == "todo" && status_of(&item) != status {
                    set_status(&mut prediction, &path, &item, &status, false);
                }
            }
        }
        Request::Schedule { paths, action, today } => {
            for path in unique(paths) {
                let Some(item) = held_item(store, &path) else { continue };
                if item_type(&item) != "todo" {
                    continue;
                }
                match quick_schedule(get(frontmatter(&item), "schedule"), &action, &today) {
                    Some(schedule) => prediction.items.push(PredictedItem { item: with_frontmatter(&item, "schedule", Value::Object(schedule)), path }),
                    None => prediction.pending.push(path),
                }
            }
        }
        Request::Rename { path, title, field } => {
            if let Some(item) = held_item(store, &path) {
                let mut next = (*item).clone();
                if field.as_deref() == Some("name") {
                    next["name"] = Value::String(title);
                } else {
                    next["title"] = Value::String(title.clone());
                    if next.get("frontmatter").and_then(|fields| fields.get("title")).is_some() {
                        next["frontmatter"]["title"] = Value::String(title);
                    }
                }
                prediction.items.push(PredictedItem { path, item: next });
            }
        }
        Request::Reorder { host_kind, host_path, paths, relative_to, position } => {
            let position = position.as_deref().unwrap_or("end");
            if host_kind == "query" {
                if let Some(query) = store.queries.get(&host_path) {
                    prediction.queries.push(query_placed(&host_path, query, &paths, relative_to.as_deref(), position));
                }
            } else if let Some(listing) = store.listings.get(&host_path).filter(|_| host_kind == "listing") {
                let order = listing.entries.iter().map(|entry| entry.path.clone()).collect::<Vec<_>>();
                prediction.listings.push(PredictedListing { path: host_path, entries: moved(order, &paths, relative_to.as_deref(), position), added: vec![] });
                prediction.placed = paths;
            }
        }
        Request::Move { paths, parent_path: destination, relative_to, position } => {
            let paths = unique(paths);
            let position = position.as_deref().unwrap_or("end");
            let moving: HashSet<&str> = paths.iter().map(String::as_str).collect();
            let mut found: HashMap<&str, Arc<Entry>> = HashMap::new();
            let mut sources: Vec<&str> = vec![];
            for path in &paths {
                let source = parent_path(path);
                let Some(entry) = store.listings.get(source).and_then(|listing| listing.entries.iter().find(|entry| entry.path == *path)) else { continue };
                found.insert(path, entry.clone());
                if source != destination && !sources.contains(&source) {
                    sources.push(source);
                }
            }
            for source in sources {
                let listing = &store.listings[source];
                prediction.listings.push(PredictedListing { path: source.into(), entries: listing.entries.iter().filter(|entry| !moving.contains(entry.path.as_str())).map(|entry| entry.path.clone()).collect(), added: vec![] });
            }
            if let Some(listing) = store.listings.get(&destination) {
                let placed: Vec<String> = paths.iter().filter(|path| found.contains_key(path.as_str())).cloned().collect();
                if !placed.is_empty() {
                    let held: HashSet<&str> = listing.entries.iter().map(|entry| entry.path.as_str()).collect();
                    let mut order: Vec<String> = listing.entries.iter().filter(|entry| !moving.contains(entry.path.as_str())).map(|entry| entry.path.clone()).collect();
                    order.extend(placed.iter().cloned());
                    let added = placed.iter().filter(|path| !held.contains(path.as_str())).map(|path| (*found[path.as_str()].value).clone()).collect();
                    prediction.listings.push(PredictedListing { path: destination, entries: moved(order, &placed, relative_to.as_deref(), position), added });
                    prediction.placed = placed;
                }
            }
        }
        Request::Remove { paths } => prediction.removals = unique(paths),
        Request::MarkRead { link } => mark_read(store, &link, &mut prediction),
    }
    prediction
}

fn unique(paths: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    paths.into_iter().filter(|path| seen.insert(path.clone())).collect()
}

/// The item the client shows for `path`: its own copy, else the first listing entry, query entry or query result with that path.
fn held_item(store: &Store, path: &str) -> Option<Arc<Value>> {
    if let Some(item) = store.items.get(path) {
        return Some(item.clone());
    }
    let parent = parent_path(path);
    let entry = |entries: &[Arc<Entry>]| entries.iter().find(|entry| entry.path == path).map(|entry| entry.value.clone());
    store.listings.get(parent).and_then(|listing| entry(&listing.entries))
        .or_else(|| store.queries.values().find_map(|query| entry(&query.children).or_else(|| query.items.iter().find(|item| crate::json::path(item) == path).cloned())))
}

fn status_of(item: &Value) -> String {
    text(frontmatter(item), "status").map_or_else(|| "ready".into(), str::to_lowercase)
}

fn finished(status: &str) -> bool {
    matches!(status, "done" | "closed" | "completed")
}

fn repeats(item: &Value) -> bool {
    text(get(frontmatter(item), "schedule"), "repeat").is_some_and(|repeat| !repeat.trim().is_empty())
}

/// A repeating todo marked done advances instead, which only the service computes (ASY-01); `beat` still shows it done.
fn set_status(prediction: &mut Prediction, path: &str, item: &Value, status: &str, beat: bool) {
    if status == "done" && repeats(item) && !beat {
        prediction.pending.push(path.into());
        return;
    }
    prediction.items.push(PredictedItem { path: path.into(), item: with_frontmatter(item, "status", Value::String(status.into())) });
}

fn with_frontmatter(item: &Value, key: &str, value: Value) -> Value {
    let mut next = item.clone();
    if !next.get("frontmatter").is_some_and(Value::is_object) {
        next["frontmatter"] = Value::Object(Map::new());
    }
    next["frontmatter"][key] = value;
    next
}

/// The schedule a quick schedule action writes (`quickSchedule` in `src/shared/todo.ts`, SCH-04); None when it cannot be computed.
fn quick_schedule(schedule: &Value, action: &str, today: &str) -> Option<Map<String, Value>> {
    parse_date(today)?;
    let item = serde_json::json!({ "frontmatter": { "schedule": schedule } });
    let parsed = read_schedule(&item);
    let current = schedule_state(parsed.as_ref(), today);
    let on = current.from.is_some() && current.from == current.by;
    let scheduled = parsed.as_ref().is_some_and(|parsed| parsed.from.is_some() || parsed.by.is_some());
    let mut rest = schedule.as_object().cloned().unwrap_or_default();
    let later_count = rest.shift_remove("laterCount").and_then(|count| count.as_f64()).unwrap_or(0.0);
    let set = |rest: &mut Map<String, Value>, key: &str, value: Option<String>| match value {
        Some(value) => drop(rest.insert(key.into(), Value::String(value))),
        None => drop(rest.shift_remove(key)),
    };
    match action {
        "today" | "tomorrow" => {
            let date = if action == "today" { today.to_string() } else { add_days(today, 1)? };
            set(&mut rest, "from", Some(date.clone()));
            set(&mut rest, "by", Some(date));
        }
        "this-weekend" | "next-week" => {
            let (year, month, day) = parse_date(today)?;
            let weekday = (days_from_civil(year, month, day) + 4).rem_euclid(7);
            let sunday = add_days(today, (7 - weekday) % 7)?;
            if action == "this-weekend" {
                let saturday = add_days(&sunday, -1)?;
                set(&mut rest, "from", Some(if saturday.as_str() > today { saturday } else { today.to_string() }));
                set(&mut rest, "by", Some(sunday));
            } else {
                let next_sunday = add_days(&sunday, 7)?;
                let from = if on { None } else { current.from.clone() };
                let by = match &from { Some(from) if *from > next_sunday => from.clone(), _ => next_sunday };
                set(&mut rest, "from", from);
                set(&mut rest, "by", Some(by));
            }
        }
        "later" => {
            let count = later_count + 1.0;
            if count.fract() != 0.0 || !(1.0..=26.0).contains(&count) {
                return None;
            }
            let anchor = current.by.clone().or_else(|| current.from.clone()).unwrap_or_else(|| today.to_string());
            let moved = add_days(if anchor.as_str() > today { &anchor } else { today }, 1 << count as i64)?;
            if on || !scheduled {
                set(&mut rest, "from", Some(moved.clone()));
                set(&mut rest, "by", Some(moved));
            } else if current.by.is_none() {
                set(&mut rest, "from", Some(moved));
            } else {
                let by = match &current.from { Some(from) if *from > moved => from.clone(), _ => moved };
                set(&mut rest, "from", current.from.clone());
                set(&mut rest, "by", Some(by));
            }
            rest.insert("laterCount".into(), serde_json::json!(count as i64));
        }
        _ => return None,
    }
    Some(rest)
}

/// `keys` taken out of `order` and put together at the placement (`withEntriesMoved`): `top`, `end`, or `above` and `below`
/// an anchor, the end when the anchor is not there.
fn moved(order: Vec<String>, keys: &[String], relative_to: Option<&str>, position: &str) -> Vec<String> {
    let moving: HashSet<&str> = keys.iter().map(String::as_str).collect();
    let taken: Vec<String> = order.iter().filter(|key| moving.contains(key.as_str())).cloned().collect();
    let mut remaining: Vec<String> = order.into_iter().filter(|key| !moving.contains(key.as_str())).collect();
    let anchor = relative_to.and_then(|anchor| remaining.iter().position(|key| key == anchor));
    let index = match (position, anchor) {
        ("top", _) => 0,
        ("above", Some(anchor)) => anchor,
        ("below", Some(anchor)) => anchor + 1,
        _ => remaining.len(),
    };
    remaining.splice(index..index, taken);
    remaining
}

/// `placeKeys`: like `moved`, with the keys in the order given, whether or not `order` held them.
fn place_keys(existing: Vec<String>, keys: Vec<String>, relative_to: Option<String>, position: &str) -> Vec<String> {
    let selected: HashSet<&String> = keys.iter().collect();
    let mut remaining: Vec<String> = existing.iter().filter(|key| !selected.contains(key)).cloned().collect();
    let anchor = relative_to.and_then(|anchor| remaining.iter().position(|key| *key == anchor));
    let index = match (position, anchor) {
        ("top", _) => 0,
        ("above", Some(anchor)) => anchor,
        ("below", Some(anchor)) => anchor + 1,
        _ => remaining.len(),
    };
    remaining.splice(index..index, keys);
    remaining
}

/// The manual order a query records when `paths` are placed, as the server records it, keeping slots not shown now (`placeQueryOrder`).
fn query_placed(host: &str, query: &Query, paths: &[String], relative_to: Option<&str>, position: &str) -> PredictedQuery {
    let entry_paths: Vec<&str> = query.children.iter().map(|entry| entry.path.as_str()).collect();
    let result_paths: Vec<&str> = query.items.iter().map(|item| crate::json::path(item)).collect();
    let layout: Vec<String> = merge_order(&entry_paths, &result_paths, &query.order).into_iter().map(|slot| order_key(slot.path(), &entry_paths)).collect();
    let mut full: Vec<String> = vec![];
    for key in &query.order {
        if !full.contains(key) {
            full.push(key.clone());
        }
    }
    let mut previous: Option<&String> = None;
    for key in &layout {
        if !full.contains(key) {
            let at = previous.and_then(|previous| full.iter().position(|slot| slot == previous)).map_or(0, |at| at + 1);
            full.insert(at, key.clone());
        }
        previous = Some(key);
    }
    let keys = paths.iter().map(|path| order_key(path, &entry_paths)).collect();
    let order = place_keys(full, keys, relative_to.map(|anchor| order_key(anchor, &entry_paths)), position);
    let rank: HashMap<&str, usize> = order.iter().enumerate().map(|(index, key)| (key.as_str(), index)).collect();
    let mut children: Vec<&str> = entry_paths.clone();
    children.sort_by_key(|path| rank.get(order_key(path, &entry_paths).as_str()).copied().unwrap_or(rank.len()));
    PredictedQuery { path: host.into(), children: children.into_iter().map(str::to_string).collect(), order }
}

/// Marks a session's reply read on every item that links to it with a reply no newer than this one (`sessionWithReplyRead`).
fn mark_read(store: &Store, link: &Value, prediction: &mut Prediction) {
    let session = get(link, "session");
    if text(session, "state") != Some("replied") {
        return;
    }
    let target = get(link, "target");
    let read_at = get(get(session, "reply"), "at").as_f64().unwrap_or(f64::INFINITY);
    let same = |other: &Value| {
        let other_target = get(other, "target");
        let other_session = get(other, "session");
        other_target.is_object() && text(other_target, "kind") == text(target, "kind") && get(other_target, "sessionId") == get(target, "sessionId")
            && text(other_session, "state") == Some("replied") && get(get(other_session, "reply"), "at").as_f64().unwrap_or(read_at) <= read_at
    };
    let read = |other: &mut Value| {
        if !same(other) {
            return;
        }
        let session = other["session"].as_object_mut().unwrap();
        let reply = session.get("reply").cloned().unwrap_or(Value::Null);
        session.insert("state".into(), get(&reply, "state").as_str().map_or_else(|| "idle".into(), Value::from));
        session.insert("activity".into(), get(&reply, "activity").as_str().map_or_else(|| "Idle".into(), Value::from));
        session.insert("reply".into(), Value::Null);
    };
    let mut visit = |item: &Value| {
        let links = ["link", "assignee", "reviewLink"].iter().any(|key| same(get(item, key))) || get(item, "sessionLinks").as_array().is_some_and(|links| links.iter().any(same));
        if !links {
            return;
        }
        let mut next = item.clone();
        for key in ["link", "assignee", "reviewLink"] {
            if let Some(other) = next.get_mut(key) {
                read(other);
            }
        }
        if let Some(Value::Array(links)) = next.get_mut("sessionLinks") {
            links.iter_mut().for_each(read);
        }
        prediction.items.push(PredictedItem { path: crate::json::path(item).into(), item: next });
    };
    let mut paths: Vec<&String> = store.items.keys().collect();
    paths.sort();
    for path in paths {
        visit(&store.items[path]);
    }
    let mut seen: HashSet<String> = store.items.keys().cloned().collect();
    let mut hosts: Vec<(&String, &Listing)> = store.listings.iter().collect();
    hosts.sort_by(|a, b| a.0.cmp(b.0));
    for (_, listing) in hosts {
        for entry in &listing.entries {
            if seen.insert(entry.path.clone()) {
                visit(&entry.value);
            }
        }
    }
}

/// What applying a prediction replaced, so `settle` can take back what nothing has replaced since.
pub struct Applied {
    changes: Vec<(&'static str, String, u64, Option<Previous>)>,
}

enum Previous {
    Item(Arc<Value>),
    Listing(Listing),
    Query(Query),
}

/// Applies a prediction to what a native client keeps in its `View` (the web applies it to its own store).
pub fn apply(store: &mut Store, prediction: &str) -> Result<Applied, String> {
    let prediction: Prediction = serde_json::from_str(prediction).map_err(|error| error.to_string())?;
    let mut changes = vec![];
    for PredictedItem { path, item } in prediction.items {
        let previous = store.items.insert(path.clone(), Arc::new(item)).map(Previous::Item);
        changes.push(("item", path.clone(), store.touch("item", &path), previous));
    }
    for PredictedListing { path, entries, added } in prediction.listings {
        let Some(listing) = store.listings.get(&path) else { continue };
        let mut by_path: HashMap<String, Arc<Entry>> = listing.entries.iter().map(|entry| (entry.path.clone(), entry.clone())).collect();
        by_path.extend(added.into_iter().map(Entry::parse).map(|entry| (entry.path.clone(), entry)));
        let next = Listing { entries: entries.iter().filter_map(|path| by_path.get(path).cloned()).collect(), ..listing.clone() };
        let previous = store.listings.insert(path.clone(), next).map(Previous::Listing);
        changes.push(("listing", path.clone(), store.touch("listing", &path), previous));
    }
    for PredictedQuery { path, order, children } in prediction.queries {
        let Some(query) = store.queries.get(&path) else { continue };
        let by_path: HashMap<&str, &Arc<Entry>> = query.children.iter().map(|entry| (entry.path.as_str(), entry)).collect();
        let next = Query { order, children: children.iter().filter_map(|path| by_path.get(path.as_str()).map(|entry| (*entry).clone())).collect(), ..query.clone() };
        let previous = store.queries.insert(path.clone(), next).map(Previous::Query);
        changes.push(("query", path.clone(), store.touch("query", &path), previous));
    }
    Ok(Applied { changes })
}

pub fn settle(store: &mut Store, applied: Applied) {
    for (kind, key, version, previous) in applied.changes.into_iter().rev() {
        if store.version(kind, &key) != version {
            continue;
        }
        match previous {
            Some(Previous::Item(item)) => drop(store.items.insert(key.clone(), item)),
            Some(Previous::Listing(listing)) => drop(store.listings.insert(key.clone(), listing)),
            Some(Previous::Query(query)) => drop(store.queries.insert(key.clone(), query)),
            None => store.remove(kind, &key),
        }
        store.touch(kind, &key);
    }
}
