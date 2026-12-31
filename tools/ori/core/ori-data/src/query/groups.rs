//! A listing's saved `group`: the headings its rows sort under and the heading each row sits in, as the web client groups the same rows.

use super::collate;
use crate::model::{Fields, GroupHeading, ListingGroups};
use crate::schedule::schedule_state;
use chrono::{Datelike, NaiveDate};
use serde_json::{Map, Value};

const NO_VALUE: &str = "(none)";
const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/// A row of a listing as grouping reads it. Text and headings have no fields, so they have no value.
pub struct GroupRow<'a> {
    pub path: &'a str,
    pub frontmatter: Option<&'a Fields>,
    pub activity_at: Option<&'a str>,
    pub touched_at: Option<&'a str>,
    pub opened_at: Option<&'a str>,
    pub own: bool,
}

/// The groups of `rows`, given in the page's order. An own entry with no value stays with the row before it, so text written among results reads where it was written. Groups follow the query's sort when it is on the same field, then the order they first appear, with no value last.
pub fn listing_groups(rows: &[GroupRow], field: &str, sort: Option<&str>, today: &str) -> ListingGroups {
    struct Group {
        key: String,
        label: String,
        paths: Vec<String>,
    }
    let mut groups: Vec<Group> = Vec::new();
    let mut previous: Option<usize> = None;
    for row in rows {
        let key = row.frontmatter.map_or_else(|| NO_VALUE.to_string(), |frontmatter| group_key(frontmatter, derived_time(row, field), field, today));
        let index = match (previous, groups.iter().position(|group| group.key == key)) {
            (Some(previous), _) if key == NO_VALUE && row.own => previous,
            (_, Some(existing)) => existing,
            _ => {
                let label = if field == "status" { status_label(&key) } else { date_group_label(&key, today) };
                groups.push(Group { key, label, paths: Vec::new() });
                groups.len() - 1
            }
        };
        groups[index].paths.push(row.path.to_string());
        previous = Some(index);
    }
    if sort.map(|sort| sort.strip_prefix('-').unwrap_or(sort)) == Some(field) {
        let descending = sort.is_some_and(|sort| sort.starts_with('-'));
        groups.sort_by(|left, right| {
            let result = collate::compare(&left.key, &right.key);
            if descending { result.reverse() } else { result }
        });
    }
    let (empty, present): (Vec<Group>, Vec<Group>) = groups.into_iter().partition(|group| group.key == NO_VALUE);
    let ordered: Vec<Group> = present.into_iter().chain(empty).collect();
    let mut keys = Map::new();
    for group in &ordered {
        for path in &group.paths {
            keys.insert(path.clone(), Value::String(group.key.clone()));
        }
    }
    ListingGroups { field: field.to_string(), groups: ordered.into_iter().map(|group| GroupHeading { key: group.key, label: group.label }).collect(), keys }
}

/// A derived timestamp the row carries outside its frontmatter.
fn derived_time<'a>(row: &GroupRow<'a>, field: &str) -> Option<&'a str> {
    match field {
        "activityAt" => row.activity_at,
        "touchedAt" => row.touched_at,
        "openedAt" => row.opened_at,
        _ => None,
    }
}

fn group_key(frontmatter: &Fields, derived: Option<&str>, field: &str, today: &str) -> String {
    match group_value(frontmatter, derived, field, today) {
        None | Some(Value::Null) => NO_VALUE.to_string(),
        Some(Value::String(text)) => text,
        Some(Value::Array(items)) => items.iter().map(|item| if let Value::String(text) = item { text.clone() } else if item.is_null() { String::new() } else { item.to_string() }).collect::<Vec<_>>().join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
        Some(other) => other.to_string(),
    }
}

fn group_value(frontmatter: &Fields, derived: Option<&str>, field: &str, today: &str) -> Option<Value> {
    let schedule = || schedule_state(frontmatter.get("schedule").and_then(Value::as_object));
    match field {
        "schedule.next" => {
            let state = schedule();
            return match state.from {
                Some(from) if from.as_str() > today => Some(Value::String(from)),
                _ => state.by.map(Value::String),
            };
        }
        "schedule.from" => return schedule().from.map(Value::String),
        "schedule.by" => return schedule().by.map(Value::String),
        "status" if frontmatter.get("review").and_then(Value::as_object).and_then(|review| review.get("ask")).and_then(Value::as_str).is_some_and(|ask| !ask.trim().is_empty()) => {
            return Some(Value::String("review".into()))
        }
        _ => {}
    }
    let mut value = derived.map(|at| Value::String(at.to_string()));
    if value.is_none() {
        let mut parts = field.split('.');
        let mut current = frontmatter.get(parts.next()?);
        for part in parts {
            current = current?.as_object()?.get(part);
        }
        value = current.cloned();
    }
    match (&value, field) {
        (Some(Value::String(text)), "createdAt" | "activityAt" | "touchedAt" | "openedAt" | "answeredAt" | "deliveredAt") => Some(Value::String(normalize_date(text).unwrap_or_else(|| text.clone()))),
        _ => value,
    }
}

fn normalize_date(input: &str) -> Option<String> {
    crate::schedule::normalize_schedule_date(input, &crate::schedule::today())
}

pub fn status_label(status: &str) -> String {
    match status.trim().to_lowercase().as_str() {
        "active" => "In progress".into(),
        "review" => "Your move".into(),
        _ => {
            let mut chars = status.chars();
            chars.next().map_or_else(String::new, |first| first.to_uppercase().chain(chars).collect())
        }
    }
}

/// A group heading: ISO dates become "Today", "Wed, Nov 4", "Nov 12" or "Jan 3, 2027"; other labels pass through.
pub fn date_group_label(label: &str, today: &str) -> String {
    let (Some(date), Some(today_date)) = (iso_date(label), iso_date(today)) else { return label.to_string() };
    let days = (date - today_date).num_days();
    let same_year = date.year() == today_date.year();
    if days > 1 && days < 7 {
        return format_date(date, if same_year { "weekday-day" } else { "weekday-year" });
    }
    match days {
        0 => "Today".into(),
        1 => "Tomorrow".into(),
        -1 => "Yesterday".into(),
        _ => format_date(date, if same_year { "day" } else { "year" }),
    }
}

fn iso_date(text: &str) -> Option<NaiveDate> {
    (text.len() == 10 && text.as_bytes()[4] == b'-' && text.as_bytes()[7] == b'-').then(|| NaiveDate::parse_from_str(text, "%Y-%m-%d").ok()).flatten()
}

fn format_date(date: NaiveDate, kind: &str) -> String {
    let weekday = WEEKDAYS[date.weekday().num_days_from_sunday() as usize];
    let day = format!("{} {}", MONTHS[date.month0() as usize], date.day());
    match kind {
        "weekday-day" => format!("{weekday}, {day}"),
        "weekday-year" => format!("{weekday}, {day}, {}", date.year()),
        "year" => format!("{day}, {}", date.year()),
        _ => day,
    }
}
