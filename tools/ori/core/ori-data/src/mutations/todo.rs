//! Todo and query metadata for new items, and `update_todo`'s field rules (`todo-metadata.ts`, `updateTodo`).

use super::{invalid, pretty, Clock, ReferenceLookup};
use crate::engine::{io, normalize, parse_metadata};
use crate::model::*;
use crate::schedule;
use crate::text::parse_link;
use crate::Engine;
use serde_json::Value;
use std::fs;

fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn text<'a>(value: Option<&'a Value>) -> Option<&'a str> {
    value.and_then(Value::as_str)
}

fn reminder(value: Option<&Value>) -> Result<Option<Value>> {
    let Some(value) = value.filter(|v| !v.is_null()) else { return Ok(None) };
    let at = text(value.get("at")).filter(|at| schedule::is_zoned_date_time(at));
    match at {
        Some(at) => Ok(Some(serde_json::json!({ "at": at }))),
        None => Err(invalid("Invalid reminder: at must be an ISO datetime with an explicit offset or Z")),
    }
}

fn review(value: Option<&Value>) -> Result<Option<Value>> {
    let Some(value) = value.filter(|v| !v.is_null()) else { return Ok(None) };
    let ask = text(value.get("ask")).map(str::trim).filter(|ask| !ask.is_empty()).ok_or_else(|| invalid("A review ask must be nonempty"))?;
    let url = text(value.get("url")).map(str::trim).filter(|url| !url.is_empty());
    match url {
        None => Ok(Some(serde_json::json!({ "ask": ask }))),
        Some(url) => {
            let parsed = parse_link(url).ok_or_else(|| invalid(format!("Review URL is not a link: {url}")))?;
            Ok(Some(serde_json::json!({ "ask": ask, "url": parsed.uri })))
        }
    }
}

fn blocked(value: Option<&Value>) -> Result<Option<Value>> {
    let Some(value) = value.filter(|v| !v.is_null()) else { return Ok(None) };
    let Value::Object(record) = value else { return Err(invalid("Invalid blocked todo metadata")) };
    let field = |name: &str| text(record.get(name)).map(str::trim).filter(|s| !s.is_empty());
    let (reason, by) = (field("reason"), field("by"));
    if reason.is_none() && by.is_none() {
        return Err(invalid("A blocked todo needs a reason or another todo"));
    }
    let mut out = Fields::new();
    if let Some(reason) = reason {
        out.insert("reason".into(), reason.into());
    }
    if let Some(by) = by {
        out.insert("by".into(), by.into());
    }
    Ok(Some(Value::Object(out)))
}

fn identity(uri: &str) -> Result<String> {
    match parse_link(uri) {
        Some(Link { target: Some(LinkTarget::OriHeading { .. }), .. }) | None => Err(invalid(format!("Invalid agent identity URI: {uri}"))),
        Some(link) => Ok(link.uri),
    }
}

fn normalize_schedule(value: Option<&Value>, as_of: Option<&str>) -> Result<Option<Value>> {
    let Some(Value::Object(input)) = value else { return Ok(None) };
    let today = schedule::today();
    let as_of = as_of.unwrap_or(&today);
    let mut out = Fields::new();
    for field in ["from", "by"] {
        let Some(date) = text(input.get(field)).map(str::trim).filter(|d| !d.is_empty()) else { continue };
        let normalized = schedule::normalize_schedule_date(date, as_of).ok_or_else(|| invalid(format!("Invalid schedule {field}: {date}")))?;
        out.insert(field.into(), normalized.into());
    }
    if let (Some(from), Some(by)) = (text(out.get("from")), text(out.get("by"))) {
        if from > by {
            return Err(invalid("From must be on or before By"));
        }
    }
    if let Some(repeat) = text(input.get("repeat")).map(str::trim).filter(|r| !r.is_empty()) {
        let normalized = schedule::normalize_repeat(repeat).ok_or_else(|| invalid(format!("Invalid schedule repeat: {repeat}")))?;
        out.insert("repeat".into(), normalized.clone().into());
        if !out.contains_key("from") && !out.contains_key("by") {
            out.insert("from".into(), as_of.into());
            out.insert("by".into(), as_of.into());
        }
        let anchor = text(out.get("by")).or(text(out.get("from"))).unwrap().to_string();
        schedule::advance_schedule_date(&anchor, &normalized, &anchor).map_err(|e| invalid(format!("Invalid schedule repeat: {e}")))?;
    }
    if let Some(description) = text(input.get("description")).map(str::trim).filter(|d| !d.is_empty()) {
        out.insert("description".into(), description.into());
    }
    Ok((!out.is_empty()).then_some(Value::Object(out)))
}

fn string_array(value: Option<&Value>) -> Value {
    Value::Array(value.and_then(Value::as_array).map(|items| items.iter().filter(|v| v.is_string()).cloned().collect()).unwrap_or_default())
}

pub(super) fn todo_metadata(fields: Fields, title: &str, description: Option<&str>, as_of: Option<&str>) -> Result<Fields> {
    let legacy_review = text(fields.get("status")).is_some_and(|status| status.trim().eq_ignore_ascii_case("review"));
    let normalized_reminder = reminder(fields.get("reminder"))?;
    let normalized_review = review(fields.get("review"))?.or_else(|| (legacy_review && !fields.contains_key("review")).then(|| serde_json::json!({ "ask": "Review" })));
    let blocked_value = blocked(fields.get("blocked"))?;
    let status = if legacy_review { "ready".to_string() } else { text(fields.get("status")).unwrap_or("ready").to_string() };
    let order = string_array(fields.get("order"));
    let mut metadata = fields.clone();
    metadata.insert("type".into(), "todo".into());
    metadata.insert("id".into(), uuid::Uuid::new_v4().to_string().into());
    metadata.insert("title".into(), title.into());
    metadata.insert("status".into(), status.into());
    metadata.insert("createdAt".into(), now().into());
    metadata.insert("order".into(), order);
    metadata.insert("description".into(), description.unwrap_or("").into());
    if let Some(Value::String(assignee)) = fields.get("assignee") {
        metadata.insert("assignee".into(), identity(assignee)?.into());
    }
    for (key, value) in [("reminder", normalized_reminder), ("review", normalized_review), ("blocked", blocked_value)] {
        match value {
            Some(value) => {
                metadata.insert(key.into(), value);
            }
            None => {
                metadata.shift_remove(key);
            }
        }
    }
    match normalize_schedule(fields.get("schedule"), as_of)? {
        Some(schedule) => {
            metadata.insert("schedule".into(), schedule);
        }
        None => {
            metadata.shift_remove("schedule");
        }
    }
    Ok(metadata)
}

pub(super) fn query_metadata(fields: Fields) -> Result<Fields> {
    for field in ["query", "sort", "group"] {
        if let Some(value) = fields.get(field).filter(|v| !v.is_null() && v.as_str() != Some("")) {
            if !value.is_string() {
                return Err(invalid(format!("Query {field} must be text")));
            }
        }
    }
    let mut metadata = fields.clone();
    metadata.insert("order".into(), string_array(fields.get("order")));
    if !metadata.get("query").is_some_and(Value::is_string) {
        metadata.insert("query".into(), "".into());
    }
    Ok(metadata)
}

fn set_nullable(next: &mut Fields, patch: &Fields, key: &str) {
    match patch.get(key) {
        None => {}
        Some(Value::Null) => {
            next.shift_remove(key);
        }
        Some(value) => {
            next.insert(key.into(), value.clone());
        }
    }
}

pub(super) fn update_todo(engine: &Engine, path: &str, patch: &Fields, clock: &Clock, _lookup: &dyn ReferenceLookup) -> Result<Item> {
    let path = normalize(path)?;
    let backed = engine.backed(&path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {path}")))?;
    let source = match (&backed.item.item_type[..], &backed.source) {
        ("todo", Some(source)) => source.clone(),
        _ => return Err(invalid(format!("Item is not a todo: {path}"))),
    };
    let mut next = parse_metadata(&fs::read(&source).map_err(io)?, &source)?;
    let previous_assignee = text(next.get("assignee")).map(str::to_string);
    let previous_status = next.get("status").cloned();
    if let Some(title) = patch.get("title").filter(|v| !v.is_null()) {
        next.insert("title".into(), title.clone());
    }
    if let Some(description) = patch.get("description") {
        match description.as_str().map(str::trim).filter(|d| !d.is_empty()) {
            Some(description) => {
                next.insert("description".into(), description.into());
            }
            None => {
                next.shift_remove("description");
            }
        }
    }
    set_nullable(&mut next, patch, "url");
    for key in ["links", "upvotes"] {
        if let Some(value) = patch.get(key).filter(|v| !v.is_null()) {
            next.insert(key.into(), value.clone());
        }
    }
    if let Some(value) = patch.get("reminder") {
        match reminder(Some(value))? {
            Some(reminder) => {
                next.insert("reminder".into(), reminder);
                if text(next.get("id")).is_none_or(|id| id.trim().is_empty()) {
                    next.insert("id".into(), uuid::Uuid::new_v4().to_string().into());
                }
            }
            None => {
                next.shift_remove("reminder");
            }
        }
    }
    if let Some(value) = patch.get("schedule") {
        match normalize_schedule(Some(value), clock.as_of.as_deref())? {
            Some(schedule) => {
                next.insert("schedule".into(), schedule);
            }
            None => {
                next.shift_remove("schedule");
            }
        }
    }
    if let Some(events) = patch.get("events") {
        match events {
            Value::Null => {
                next.shift_remove("events");
            }
            Value::Array(items) if items.is_empty() => {
                next.shift_remove("events");
            }
            Value::Array(_) => {
                next.insert("events".into(), events.clone());
            }
            _ => return Err(invalid("Invalid events: expected a list")),
        }
    }
    if let Some(value) = patch.get("blocked") {
        match blocked(Some(value))? {
            Some(blocked) => {
                next.insert("blocked".into(), blocked);
            }
            None => {
                next.shift_remove("blocked");
            }
        }
    }
    if let Some(value) = patch.get("review") {
        match review(Some(value))? {
            Some(review) => {
                next.insert("review".into(), review);
            }
            None => {
                next.shift_remove("review");
            }
        }
    }
    match patch.get("assignee") {
        Some(Value::String(uri)) => {
            next.insert("assignee".into(), identity(uri)?.into());
        }
        Some(Value::Null) => {
            next.shift_remove("assignee");
        }
        _ => {}
    }
    set_nullable(&mut next, patch, "next");
    set_nullable(&mut next, patch, "owner");
    if let Some(status) = text(patch.get("status")) {
        let is_review = status.trim().eq_ignore_ascii_case("review");
        next.insert("status".into(), if is_review { "ready".into() } else { status.into() });
        if is_review && !patch.contains_key("review") {
            let existing = review(next.get("review"))?;
            next.insert("review".into(), existing.unwrap_or_else(|| serde_json::json!({ "ask": "Review" })));
        }
        let lowered = status.to_lowercase();
        if ["done", "closed", "completed"].contains(&lowered.as_str()) {
            if lowered == "closed" {
                if !next.contains_key("completedAt") {
                    next.insert("completedAt".into(), now().into());
                }
                next.shift_remove("reminder");
                next.shift_remove("review");
                if let Some(Value::Object(schedule)) = next.get_mut("schedule") {
                    schedule.shift_remove("laterCount");
                }
            } else {
                if let Some(previous) = previous_status {
                    next.insert("status".into(), previous);
                }
                schedule::complete_metadata(&mut next, true, clock.as_of.as_deref(), clock.time_zone.as_deref(), &now())?;
            }
        } else {
            next.shift_remove("completedAt");
        }
    }
    engine.write_metadata(&source, &pretty(&next))?;
    let current = text(next.get("assignee")).map(str::to_string);
    let normalized = |assignee: &Option<String>| assignee.as_deref().map(crate::query::normalize_link_uri);
    if normalized(&previous_assignee) != normalized(&current) {
        let (summary, body) = match &current {
            Some(assignee) => ("Assigned agent", format!("Assigned to {assignee}{}", previous_assignee.as_ref().map(|p| format!("\nPreviously assigned to {p}")).unwrap_or_default())),
            None => ("Cleared assignee", format!("Cleared assignment to {}", previous_assignee.unwrap_or_default())),
        };
        engine.add_comment(&path, summary, &body)?;
    }
    engine.get(&path)
}

/// The Later quick schedule: moves the todo's dates by 2^n days (n counts its uses) and returns the todo and the days.
pub(super) fn schedule_later(engine: &Engine, path: &str, as_of: Option<&str>) -> Result<(Item, i64)> {
    let path = normalize(path)?;
    let backed = engine.backed(&path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {path}")))?;
    let source = match (&backed.item.item_type[..], &backed.source) {
        ("todo", Some(source)) => source.clone(),
        _ => return Err(invalid(format!("Item is not a todo: {path}"))),
    };
    let mut next = parse_metadata(&fs::read(&source).map_err(io)?, &source)?;
    let today = as_of.map(str::to_string).unwrap_or_else(schedule::today);
    let current = match next.get("schedule") {
        Some(Value::Object(schedule)) => schedule.clone(),
        _ => Fields::new(),
    };
    let known = |key: &str| current.get(key).and_then(Value::as_str).filter(|value| !value.is_empty()).map(str::to_string);
    let later_count = current.get("laterCount").and_then(Value::as_u64).unwrap_or(0) + 1;
    if later_count > 26 {
        return Err(invalid("Schedule later backoff is too large"));
    }
    let days = 1i64 << later_count;
    let state = schedule::schedule_state(Some(&current));
    let on = state.from.is_some() && state.from == state.by;
    let anchor = state.by.clone().or_else(|| state.from.clone()).unwrap_or_else(|| today.clone());
    let moved = schedule::add_days(if anchor > today { &anchor } else { &today }, days)?;
    let mut schedule = Fields::new();
    for key in ["from", "by", "repeat", "description"] {
        if let Some(value) = known(key) {
            schedule.insert(key.into(), value.into());
        }
    }
    if on || !state.scheduled {
        schedule.insert("from".into(), moved.clone().into());
        schedule.insert("by".into(), moved.into());
    } else if state.by.is_none() {
        schedule.insert("from".into(), moved.into());
    } else {
        if let Some(from) = &state.from {
            schedule.insert("from".into(), from.clone().into());
        }
        let by = match &state.from {
            Some(from) if *from > moved => from.clone(),
            _ => moved,
        };
        schedule.insert("by".into(), by.into());
    }
    schedule.insert("laterCount".into(), later_count.into());
    next.insert("schedule".into(), Value::Object(schedule));
    engine.write_metadata(&source, &pretty(&next))?;
    Ok((engine.get(&path)?, days))
}
