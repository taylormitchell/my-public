//! What a predicate reads of an item, and whether an item matches a query.

use super::clock::{parse_instant, Clock};
use super::parse::{Field, Op, Predicate, Query};
use crate::model::{EntryKind, Fields, Item, Result};
use crate::schedule::{is_zoned_date_time, schedule_state};
use crate::text::{comment_directory_path, is_comment_folder_path, parse_link};
use serde_json::Value;
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

/// The item a predicate judges, with what the item alone does not say. `path` is where it is placed (an entry's own path, never its link target's), which is what `dot` reads. `blocked` is the index's verdict
/// including an open blocker; an item read from a directory has none, and only its own reason counts.
pub struct Subject<'a> {
    pub item: &'a Item,
    pub path: &'a str,
    pub blocked: Option<bool>,
}

impl<'a> Subject<'a> {
    pub fn of(item: &'a Item, blocked: Option<bool>) -> Subject<'a> {
        Subject { item, path: &item.path, blocked }
    }
}

/// The paths the `directory:` and `linked-from:` predicates of a query name, each with the targets it holds.
#[derive(Debug, Default)]
pub struct Relations {
    pub directories: HashMap<String, HashSet<String>>,
    pub linked_from: HashMap<String, HashSet<String>>,
}

/// A query ready to judge items: its values resolved against the client's dates once.
pub struct Matcher<'a> {
    query: &'a Query,
    expected: Vec<String>,
    relations: &'a Relations,
    clock: &'a Clock,
}

impl<'a> Matcher<'a> {
    pub fn new(query: &'a Query, relations: &'a Relations, clock: &'a Clock) -> Result<Matcher<'a>> {
        let expected = query
            .predicates
            .iter()
            .map(|predicate| match predicate.field {
                Field::Assignee | Field::Author => Ok(normalize_link_uri(&predicate.value)),
                _ => clock.resolve(&predicate.value),
            })
            .collect::<Result<_>>()?;
        Ok(Matcher { query, expected, relations, clock })
    }

    pub fn matches(&self, subject: &Subject) -> Result<bool> {
        for (predicate, expected) in self.query.predicates.iter().zip(&self.expected) {
            if self.predicate_matches(subject, predicate, expected)? == predicate.negated {
                return Ok(false);
            }
        }
        Ok(true)
    }

    fn predicate_matches(&self, subject: &Subject, predicate: &Predicate, expected: &str) -> Result<bool> {
        let relation = match predicate.field {
            Field::Directory => Some(&self.relations.directories),
            Field::LinkedFrom => Some(&self.relations.linked_from),
            _ => None,
        };
        if let Some(relation) = relation {
            return Ok(relation.get(&predicate.value).is_some_and(|paths| paths.contains(&subject.item.path)));
        }
        if predicate.field == Field::Type && expected == DOCUMENT && matches!(predicate.op, Op::Eq | Op::Ne) {
            return Ok(is_document(subject.item) == (predicate.op == Op::Eq));
        }
        let actual = field_value(subject, &predicate.field, self.clock)?;
        let actual = actual.as_deref();
        let against = |wanted: &[Ordering]| actual.is_some_and(|actual| wanted.contains(&compare_utf16(actual, expected)));
        Ok(match predicate.op {
            Op::Eq => actual == Some(expected),
            Op::Ne => actual != Some(expected),
            Op::Le => against(&[Ordering::Less, Ordering::Equal]),
            Op::Ge => against(&[Ordering::Greater, Ordering::Equal]),
            Op::Lt => against(&[Ordering::Less]),
            Op::Gt => against(&[Ordering::Greater]),
        })
    }
}

/// JavaScript compares strings by UTF-16 code unit.
pub fn compare_utf16(left: &str, right: &str) -> Ordering {
    if left.is_ascii() && right.is_ascii() { left.cmp(right) } else { left.encode_utf16().cmp(right.encode_utf16()) }
}

/// `normalizeLinkUri`: an identity URI as the item model reads it.
pub fn normalize_link_uri(uri: &str) -> String {
    parse_link(uri).map_or_else(|| uri.to_string(), |link| link.uri)
}

/// `type:document` matches every file a person reads, whatever its format.
const DOCUMENT: &str = "document";

/// A note, page, table, plain text, picture, PDF, recording or video, and not a comment, a decision or a todo's file.
fn is_document(item: &Item) -> bool {
    use ori_view::files::Viewer::*;
    item.entry_kind == EntryKind::File
        && !matches!(item.item_type.as_str(), "comment" | "decision")
        && !item.name.ends_with(".todo.md")
        && matches!(ori_view::file_kind(&item.name).viewer, Markdown | Html | Text | Table | Image | Pdf | Audio | Video)
}

/// A field's value as queries compare it: text, with booleans as `true` and `false`; none when absent.
pub fn field_value(subject: &Subject, field: &Field, clock: &Clock) -> Result<Option<String>> {
    let item = subject.item;
    let todo = item.item_type == "todo";
    Ok(match field {
        Field::Type => Some(item.item_type.clone()),
        Field::Path if item.item_type == "comment" => Some(comment_directory_path(&item.path).to_string()),
        Field::Path => Some(item.path.clone()),
        Field::Name => Some(item.name.clone()),
        Field::Status if review_asked(item) => Some("review".into()),
        Field::Blocked => Some(blocked(subject).to_string()),
        Field::Review => Some(review_asked(item).to_string()),
        Field::Actionable => Some(actionable(subject, clock)?.to_string()),
        Field::Due if todo => due(item, clock)?,
        Field::Due => None,
        Field::ScheduleNext if todo => next_date(item, clock)?,
        Field::ScheduleNext => None,
        Field::ScheduleFrom => schedule_state(schedule_of(item)).from,
        Field::ScheduleBy => schedule_state(schedule_of(item)).by,
        Field::Assigned => Some((todo && item.assignee.is_some()).to_string()),
        Field::Assignee | Field::Author => match stored(item, field.key()) {
            Some(Value::String(uri)) => Some(normalize_link_uri(uri)),
            Some(other) => comparable(other),
            None => None,
        },
        Field::Owned => Some((todo && matches!(item.frontmatter.get("owner"), Some(Value::String(_)))).to_string()),
        Field::Scheduled => Some((todo && schedule_state(schedule_of(item)).scheduled).to_string()),
        Field::Reminder => Some((todo && reminder_at(item).is_some()).to_string()),
        Field::Booked => Some((todo && booked(item, clock)?).to_string()),
        Field::Dot => Some(is_dot_path(subject.path).to_string()),
        Field::Log => Some(is_log_directory(item).to_string()),
        Field::ActivityAt => todo.then(|| item.activity_at.clone().flatten()).flatten(),
        Field::TouchedAt => todo.then(|| item.touched_at.clone().flatten()).flatten(),
        Field::OpenedAt => item.opened_at.clone(),
        Field::Status | Field::Directory | Field::LinkedFrom | Field::Stored(_) => stored(item, field.key()).and_then(comparable),
    })
}

/// Text as JavaScript's `String(value)` makes it, which is how every stored value is compared.
fn comparable(value: &Value) -> Option<String> {
    match value {
        Value::Null => None,
        Value::Bool(flag) => Some(flag.to_string()),
        Value::String(text) => Some(text.clone()),
        Value::Number(number) => Some(number.to_string()),
        Value::Array(items) => Some(items.iter().map(|item| comparable(item).unwrap_or_default()).collect::<Vec<_>>().join(",")),
        Value::Object(_) => Some("[object Object]".into()),
    }
}

fn stored<'a>(item: &'a Item, key: &str) -> Option<&'a Value> {
    let mut parts = key.split('.');
    let mut value = item.frontmatter.get(parts.next()?)?;
    for part in parts {
        value = value.as_object()?.get(part)?;
    }
    Some(value)
}

fn nested_string<'a>(item: &'a Item, parent: &str, child: &str) -> Option<&'a str> {
    item.frontmatter.get(parent)?.as_object()?.get(child)?.as_str().filter(|text| !text.is_empty())
}

fn schedule_of(item: &Item) -> Option<&Fields> {
    item.frontmatter.get("schedule").and_then(Value::as_object)
}

fn reminder_at(item: &Item) -> Option<&str> {
    nested_string(item, "reminder", "at")
}

fn review_asked(item: &Item) -> bool {
    item.item_type == "todo" && nested_string(item, "review", "ask").is_some_and(|ask| !ask.trim().is_empty())
}

pub fn is_dot_path(path: &str) -> bool {
    path.split('/').any(|part| part.starts_with('.') && part != ".")
}

pub fn is_log_directory(item: &Item) -> bool {
    item.entry_kind == EntryKind::Directory && item.item_type == "folder" && is_comment_folder_path(&item.path)
}

/// A todo is blocked by its own reason, or by a blocker that is still open when the index says so.
fn blocked(subject: &Subject) -> bool {
    subject.blocked.unwrap_or_else(|| has_blocked_reason(subject.item))
}

pub fn has_blocked_reason(item: &Item) -> bool {
    item.frontmatter.get("blocked").and_then(parse_blocked).is_some_and(|(reason, _)| reason.is_some())
}

/// A todo's `blocked` as the contract reads it: an object with a reason, a blocker todo's id, or both, none of them blank. Anything else is not a blocked state.
pub fn parse_blocked(value: &Value) -> Option<(Option<String>, Option<String>)> {
    let blocked = value.as_object()?;
    let part = |key: &str| match blocked.get(key) {
        None => Some(None),
        Some(Value::String(text)) if !text.trim().is_empty() => Some(Some(text.trim().to_string())),
        Some(_) => None,
    };
    let (reason, by) = (part("reason")?, part("by")?);
    (reason.is_some() || by.is_some()).then_some((reason, by))
}

fn actionable(subject: &Subject, clock: &Clock) -> Result<bool> {
    let item = subject.item;
    if item.item_type != "todo" {
        return Ok(false);
    }
    let status = item.frontmatter.get("status").and_then(Value::as_str).map(|status| status.trim().to_lowercase()).unwrap_or_default();
    if status != "ready" && status != "active" || blocked(subject) || review_asked(item) {
        return Ok(false);
    }
    let today = clock.today()?;
    Ok(!schedule_state(schedule_of(item)).from.is_some_and(|from| from.as_str() > today))
}

/// `schedule.next`: From when From is ahead of today, otherwise By.
pub fn next_date(item: &Item, clock: &Clock) -> Result<Option<String>> {
    let state = schedule_state(schedule_of(item));
    let today = clock.today()?;
    Ok(match state.from {
        Some(from) if from.as_str() > today => Some(from),
        _ => state.by,
    })
}

/// `due`: the earlier of By and the calendar date of the reminder in the client's time zone.
fn due(item: &Item, clock: &Clock) -> Result<Option<String>> {
    clock.today()?;
    let by = schedule_state(schedule_of(item)).by;
    let reminder = match reminder_at(item).and_then(parse_instant) {
        Some(instant) => Some(clock.local_date(instant)?),
        None => None,
    };
    Ok(match (by, reminder) {
        (Some(by), Some(reminder)) => Some(if by <= reminder { by } else { reminder }),
        (by, reminder) => by.or(reminder),
    })
}

/// A linked calendar event that starts today or later in the client's time zone.
fn booked(item: &Item, clock: &Clock) -> Result<bool> {
    let today = clock.today()?;
    let Some(Value::Array(events)) = item.frontmatter.get("events") else { return Ok(false) };
    for event in events {
        let Some(event) = event.as_object() else { continue };
        let text = |key: &str| event.get(key).and_then(Value::as_str);
        let named = |key: &str| text(key).is_some_and(|value| !value.trim().is_empty());
        let (Some(start), Some(end)) = (text("start"), text("end")) else { continue };
        if !named("calendarId") || !named("id") || !is_zoned_date_time(start) || !is_zoned_date_time(end) {
            continue;
        }
        let (Some(started), Some(ended)) = (parse_instant(start), parse_instant(end)) else { continue };
        if ended >= started && clock.local_date(started)?.as_str() >= today {
            return Ok(true);
        }
    }
    Ok(false)
}
