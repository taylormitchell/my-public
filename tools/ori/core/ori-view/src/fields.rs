//! The rows of an item's metadata: the fields with a value, in the item's stored order and then the default order, then what it lists (TDO-05, DIS-13).

use crate::json::{self, filled, frontmatter, get, has_query_source, saved_listing_field, text};
use crate::rows::{ItemRef, Options, Row};
use crate::store::Store;
use crate::todo::{blocked_by, blocked_reason, read_schedule, review_ask};
use serde::Serialize;
use serde_json::{Map, Value};
use std::sync::{Arc, LazyLock};

const FIELD_ORDER: [&str; 18] = [
    "location", "status", "schedule", "reminder", "calendar", "description", "next", "url", "links", "blocked", "review", "assignee", "upvotes", "expression", "sort", "group", "order", "filters",
];
const LISTING_FIELDS: [&str; 5] = ["expression", "sort", "group", "order", "filters"];
const SETTABLE: [&str; 11] = ["schedule", "reminder", "description", "next", "url", "links", "blocked", "review", "assignee", "sort", "group"];
const TYPED: [&str; 7] = ["description", "next", "url", "links", "blocked", "review", "assignee"];

fn label(name: &str) -> &'static str {
    match name {
        "location" => "Location",
        "status" => "Status",
        "schedule" => "Schedule",
        "reminder" => "Reminder",
        "calendar" => "Calendar",
        "description" => "Description",
        "next" => "Next action",
        "url" => "URL",
        "links" => "Links",
        "blocked" => "Blocked",
        "review" => "Review ask",
        "assignee" => "Assignee",
        "upvotes" => "Upvotes",
        "expression" => "Expression",
        "sort" => "Sort",
        "group" => "Group",
        "order" => "Manual order",
        "filters" => "Filters",
        _ => "",
    }
}

fn static_name(name: &str) -> &'static str {
    FIELD_ORDER.iter().find(|candidate| **candidate == name).copied().unwrap_or("")
}

pub struct FieldCtx<'a> {
    pub store: &'a Store,
    pub options: &'a Options,
    pub own_query: Option<&'a Vec<String>>,
}

impl FieldCtx<'_> {
    /// The order slots of the query at `path`, when it is loaded.
    fn query_order(&self, path: &str) -> Option<&Vec<String>> {
        self.store.queries.get(path).map(|query| &query.order).or(self.own_query)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldBlock {
    pub rows: Vec<Row>,
    pub unset: Vec<&'static str>,
    pub names: Vec<&'static str>,
}

static ISO: LazyLock<regex_lite::Regex> = LazyLock::new(|| regex_lite::Regex::new(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,}))?)?(Z|[+-]\d{2}:?\d{2})$").unwrap());

/// An ISO date-time with an explicit UTC designator or numeric offset, as epoch milliseconds.
pub(crate) fn instant_ms(value: &str) -> Option<i64> {
    let caps = ISO.captures(value)?;
    let number = |index: usize| caps.get(index).map_or(0, |part| part.as_str().parse::<i64>().unwrap_or(0));
    let (year, month, day, hour, minute, second) = (number(1) as i32, number(2) as u32, number(3) as u32, number(4), number(5), number(6));
    if !(1..=12).contains(&month) || day < 1 || day > crate::dates::days_in_month(year, month) || hour > 23 || minute > 59 || second > 59 {
        return None;
    }
    let zone = &caps[8];
    let offset = if zone == "Z" {
        0
    } else {
        let digits = zone[1..].replace(':', "");
        let (zone_hour, zone_minute): (i64, i64) = (digits[..2].parse().ok()?, digits[2..4].parse().ok()?);
        if zone_hour > 23 || zone_minute > 59 {
            return None;
        }
        (zone_hour * 60 + zone_minute) * if zone.starts_with('-') { -1 } else { 1 }
    };
    let millis = caps.get(7).map_or(0, |part| format!("{:0<3}", part.as_str())[..3].parse::<i64>().unwrap_or(0));
    Some(((crate::dates::days_from_civil(year, month, day) * 24 + hour) * 60 + minute - offset) * 60_000 + second * 1000 + millis)
}

/// Valid stored events, earliest first; malformed entries are ignored.
pub fn todo_events(item: &Value) -> Vec<Value> {
    let mut events: Vec<(i64, Value)> = get(frontmatter(item), "events")
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|event| {
                    let calendar_id = filled(get(event, "calendarId"))?;
                    let id = filled(get(event, "id"))?;
                    let start = text(event, "start")?;
                    let end = text(event, "end")?;
                    let (start_ms, end_ms) = (instant_ms(start)?, instant_ms(end)?);
                    if end_ms < start_ms {
                        return None;
                    }
                    let mut map = Map::new();
                    map.insert("calendarId".into(), calendar_id.into());
                    map.insert("id".into(), id.into());
                    map.insert("start".into(), start.into());
                    map.insert("end".into(), end.into());
                    if let Some(url) = filled(get(event, "url")) {
                        map.insert("url".into(), url.into());
                    }
                    Some((start_ms, Value::Object(map)))
                })
                .collect()
        })
        .unwrap_or_default();
    events.sort_by_key(|(start, _)| *start);
    events.into_iter().map(|(_, event)| event).collect()
}

pub(crate) fn string_fields(value: &Value) -> Vec<&str> {
    value.as_array().map(|list| list.iter().filter_map(Value::as_str).collect()).unwrap_or_default()
}

fn field_text<'a>(item: &'a Value, name: &str) -> &'a str {
    text(frontmatter(item), name).unwrap_or("")
}

fn manual_order_count(fc: &FieldCtx, item: &Value) -> usize {
    if !has_query_source(item) {
        return 0;
    }
    fc.query_order(json::path(item)).map_or(0, |order| order.iter().filter(|key| key.starts_with('/')).count())
}

fn is_set(fc: &FieldCtx, item: &Value, name: &str) -> bool {
    let fields = frontmatter(item);
    let path = json::path(item);
    match name {
        "location" => false,
        "status" => true,
        "schedule" => read_schedule(item).is_some(),
        "reminder" => text(get(fields, "reminder"), "at").map(str::trim).is_some_and(|at| instant_ms(at).is_some()),
        "calendar" => !todo_events(item).is_empty(),
        "description" | "next" | "url" => !field_text(item, name).trim().is_empty(),
        "links" => !string_fields(get(fields, "links")).is_empty(),
        "blocked" => blocked_reason(item).is_some() || blocked_by(item).is_some(),
        "review" => review_ask(item).is_some(),
        "assignee" => !get(item, "assignee").is_null() && get(item, "assignee") != &Value::Bool(false),
        "upvotes" => get(fields, "upvotes").as_f64().is_some_and(|count| count != 0.0),
        "expression" => has_query_source(item) && (fc.query_order(path).is_some() || fc.options.query_errors_by_path.contains_key(path)),
        "sort" | "group" => saved_listing_field(item, name).is_some(),
        "order" => manual_order_count(fc, item) > 0,
        "filters" => has_query_source(item) && fc.query_order(path).is_some(),
        _ => false,
    }
}

/// Shown fields in the item's stored order, then the rest in default order (TDO-05).
fn shown_in_order(item: &Value, shown: Vec<&'static str>) -> Vec<&'static str> {
    let mut stored: Vec<&str> = vec![];
    for name in string_fields(get(frontmatter(item), "fieldOrder")) {
        if !stored.contains(&name) {
            stored.push(name);
        }
    }
    let listed: Vec<&'static str> = stored.iter().filter_map(|name| shown.iter().find(|candidate| **candidate == *name).copied()).collect();
    let rest: Vec<&'static str> = shown.iter().filter(|name| !listed.contains(name)).copied().collect();
    listed.into_iter().chain(rest).collect()
}

/// A Links field value as it reads and opens: a session by its live title, a web page by its short address.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct FieldLink {
    pub link: String,
    pub label: String,
    /// `session`, `web` or `other`.
    pub kind: &'static str,
    /// What opens it outside Ori: a session's `opencode://` address or a web address; empty for `other`.
    pub open: String,
}

static SESSION_LINK: LazyLock<regex_lite::Regex> = LazyLock::new(|| regex_lite::Regex::new(r"^(?:opencode://(?:[^/]+/)?session/|opencode-session://[^/]+/)(ses_[A-Za-z0-9]+)$").unwrap());

fn session_id(link: &str) -> Option<&str> {
    SESSION_LINK.captures(link).and_then(|caps| caps.get(1)).map(|id| id.as_str())
}

/// A web address as a link shows it: without the scheme and `www.`, and the bare host for `/`; None for anything but http and https.
pub fn short_url(url: &str) -> Option<String> {
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"))?;
    let rest = rest.strip_prefix("www.").unwrap_or(rest);
    Some(rest.strip_suffix('/').filter(|rest| !rest.contains('/') && !rest.contains('?') && !rest.contains('#')).unwrap_or(rest).to_owned())
}

/// One link of a Links field, given the sessions it names as (`opencode://` address, title).
pub fn field_link(link: &str, sessions: &[(&str, &str)]) -> FieldLink {
    if let Some(id) = session_id(link) {
        let found = sessions.iter().find(|(uri, _)| session_id(uri) == Some(id));
        let title = found.map(|(_, title)| title.trim()).filter(|title| !title.is_empty());
        return FieldLink { link: link.into(), label: title.map_or_else(|| format!("Session {}", &id[..id.len().min(16)]), str::to_owned), kind: "session", open: found.map_or(link, |(uri, _)| uri).into() };
    }
    match short_url(link) {
        Some(label) => FieldLink { link: link.into(), label, kind: "web", open: link.into() },
        None => FieldLink { link: link.into(), label: link.into(), kind: "other", open: String::new() },
    }
}

/// The links of an item's Links field, with the titles of the sessions among them.
pub fn field_links(item: &Value) -> Vec<FieldLink> {
    let sessions: Vec<(&str, &str)> = get(item, "sessionLinks").as_array().into_iter().flatten().filter_map(|link| Some((text(link, "uri")?, text(link, "title").unwrap_or("")))).collect();
    string_fields(get(frontmatter(item), "links")).into_iter().map(|link| field_link(link, &sessions)).collect()
}

fn link_row_key(field: &str, links: &[&str], index: usize) -> String {
    let repeat = links[..index].iter().filter(|link| **link == links[index]).count();
    format!("{field}:{}{}", links[index], if repeat > 0 { format!("#{repeat}") } else { String::new() })
}

/// The field rows of an item the client holds itself, read with no store (the opened item's drawer).
pub fn detached_block(item: &Arc<Value>, options: &Options, base: &str, depth: usize, away: bool) -> FieldBlock {
    let store = Store::default();
    let fc = FieldCtx { store: &store, options, own_query: options.field_query_order.as_ref() };
    field_block(&fc, item, &ItemRef::given(), base, depth, away)
}

pub fn field_block(fc: &FieldCtx, item: &Arc<Value>, item_ref: &ItemRef, base: &str, depth: usize, away: bool) -> FieldBlock {
    let mut rows = vec![];
    let mut unset = vec![];
    let mut shown = vec![];
    let todo = json::item_type(item) == "todo";
    let adding = fc.options.adding_field.as_ref().filter(|adding| adding.base == base).map(|adding| adding.name.as_str());
    for name in FIELD_ORDER {
        if !todo && !LISTING_FIELDS.contains(&name) && name != "location" {
            continue;
        }
        let present = if name == "location" { away } else { is_set(fc, item, name) || (adding == Some(name) && TYPED.contains(&name)) };
        if present {
            shown.push(name);
        } else if SETTABLE.contains(&name) {
            unset.push(name);
        }
    }
    let names = shown_in_order(item, shown);
    for name in &names {
        let name = static_name(name);
        let key = format!("{base}:{name}");
        let choosing = adding == Some(name) && TYPED.contains(&name);
        if name == "calendar" {
            for (index, event) in todo_events(item).iter().enumerate() {
                rows.push(Row::FieldValue {
                    key: format!("{key}:{}:{}", json::string(event, "calendarId"), json::string(event, "id")),
                    item: item_ref.clone(),
                    name: "calendar",
                    field: key.clone(),
                    index,
                    value: event.to_string(),
                    label: if index == 0 { label("calendar") } else { "" },
                    depth,
                    editing: None,
                });
            }
            continue;
        }
        let expanded = fc.options.expanded_metadata_fields.contains(&key);
        rows.push(Row::Field { key: key.clone(), item: item_ref.clone(), name, label: label(name), depth, expanded, adding: choosing, away });
        if name == "links" && expanded && !choosing {
            let links = string_fields(get(frontmatter(item), "links"));
            let editing = fc.options.editing_link.as_ref().filter(|editing| editing.field == key);
            let link_row = |index: usize, value: &str, row_key: String, edit: Option<&'static str>| Row::FieldValue { key: row_key, item: item_ref.clone(), name: "links", field: key.clone(), index, value: value.into(), label: "", depth, editing: edit };
            for (index, link) in links.iter().enumerate() {
                if editing.is_some_and(|editing| !editing.replace && editing.index == index) {
                    rows.push(link_row(index, "", format!("{key}:+"), Some("insert")));
                }
                let edit = editing.filter(|editing| editing.replace && editing.index == index).map(|_| "replace");
                rows.push(link_row(index, link, link_row_key(&key, &links, index), edit));
            }
            if editing.is_some_and(|editing| !editing.replace && editing.index >= links.len()) {
                rows.push(link_row(links.len(), "", format!("{key}:+"), Some("insert")));
            }
        }
    }
    FieldBlock { rows, unset, names }
}
