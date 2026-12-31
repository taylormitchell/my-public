//! The query language's syntax: whitespace-separated predicates `field<op>value`, each optionally negated with `-`.

use crate::model::{Error, Result};
use regex::Regex;
use std::sync::LazyLock;

static PREDICATE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(-?)([a-zA-Z0-9_][a-zA-Z0-9_.-]*)(!=|<=|>=|:|<|>)([^\s:<>!=][^\s]*)$").unwrap());

const FIELDS: &[&str] = &[
    "type", "path", "name", "title", "id", "description", "status", "createdAt", "completedAt", "activityAt", "touchedAt", "openedAt", "answeredAt", "deliveredAt", "upvotes", "assignee", "owner", "next", "url", "links", "author", "tag", "about",
    "schedule", "schedule.from", "schedule.by", "schedule.next", "schedule.repeat", "schedule.description", "schedule.laterCount", "reminder.at", "blocked.reason", "blocked.by", "review.ask",
    "query", "sort", "group", "order", "blocked", "review", "actionable", "due", "assigned", "owned", "scheduled", "reminder", "booked", "dot", "log", "directory", "linked-from",
];

const FLAGS: &[&str] = &["blocked", "review", "actionable", "assigned", "owned", "scheduled", "reminder", "booked", "dot", "log"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Eq,
    Ne,
    Le,
    Ge,
    Lt,
    Gt,
}

/// What a predicate reads of an item: a stored field, or one the index derives.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Field {
    Type,
    Path,
    Name,
    Status,
    Blocked,
    Review,
    Actionable,
    Due,
    ScheduleNext,
    ScheduleFrom,
    ScheduleBy,
    Assigned,
    Assignee,
    Author,
    Owned,
    Scheduled,
    Reminder,
    Booked,
    Dot,
    Log,
    ActivityAt,
    TouchedAt,
    OpenedAt,
    Directory,
    LinkedFrom,
    /// A dotted path into the item's frontmatter.
    Stored(String),
}

fn is_retired(key: &str) -> bool {
    key.split('.').any(|segment| segment == "tags" || segment == "checklist")
}

/// Whether this engine has no such field and it is not a retired one: a newer engine may know it.
pub fn is_unknown_field(key: &str) -> bool {
    !is_retired(key) && !FIELDS.contains(&key)
}

/// What a saved view says of a field this engine does not know yet, shown as a notice in place of an error.
pub fn unknown_field_notice(key: &str) -> String {
    format!("This view uses {key}, which this app version doesn't know yet")
}

impl Field {
    /// The field a key names, or the error for an unknown or retired one.
    pub fn parse(key: &str) -> Result<Field> {
        if is_retired(key) {
            return Err(Error::Invalid(format!("Retired query field: {key}")));
        }
        if !FIELDS.contains(&key) {
            return Err(Error::Invalid(format!("Unknown query field: {key}")));
        }
        Ok(match key {
            "type" => Field::Type,
            "path" => Field::Path,
            "name" => Field::Name,
            "status" => Field::Status,
            "blocked" => Field::Blocked,
            "review" => Field::Review,
            "actionable" => Field::Actionable,
            "due" => Field::Due,
            "schedule.next" => Field::ScheduleNext,
            "schedule.from" => Field::ScheduleFrom,
            "schedule.by" => Field::ScheduleBy,
            "assigned" => Field::Assigned,
            "assignee" => Field::Assignee,
            "author" => Field::Author,
            "owned" => Field::Owned,
            "scheduled" => Field::Scheduled,
            "reminder" => Field::Reminder,
            "booked" => Field::Booked,
            "dot" => Field::Dot,
            "log" => Field::Log,
            "activityAt" => Field::ActivityAt,
            "touchedAt" => Field::TouchedAt,
            "openedAt" => Field::OpenedAt,
            "directory" => Field::Directory,
            "linked-from" => Field::LinkedFrom,
            other => Field::Stored(other.to_string()),
        })
    }

    /// The key as written in a query.
    pub fn key(&self) -> &str {
        match self {
            Field::Type => "type",
            Field::Path => "path",
            Field::Name => "name",
            Field::Status => "status",
            Field::Blocked => "blocked",
            Field::Review => "review",
            Field::Actionable => "actionable",
            Field::Due => "due",
            Field::ScheduleNext => "schedule.next",
            Field::ScheduleFrom => "schedule.from",
            Field::ScheduleBy => "schedule.by",
            Field::Assigned => "assigned",
            Field::Assignee => "assignee",
            Field::Author => "author",
            Field::Owned => "owned",
            Field::Scheduled => "scheduled",
            Field::Reminder => "reminder",
            Field::Booked => "booked",
            Field::Dot => "dot",
            Field::Log => "log",
            Field::ActivityAt => "activityAt",
            Field::TouchedAt => "touchedAt",
            Field::OpenedAt => "openedAt",
            Field::Directory => "directory",
            Field::LinkedFrom => "linked-from",
            Field::Stored(key) => key,
        }
    }

    fn is_flag(&self) -> bool {
        FLAGS.contains(&self.key())
    }

    fn is_relation(&self) -> bool {
        matches!(self, Field::Directory | Field::LinkedFrom)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Predicate {
    pub negated: bool,
    pub field: Field,
    pub op: Op,
    pub value: String,
}

/// A parsed expression: every predicate must match. The empty query matches everything.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Query {
    pub predicates: Vec<Predicate>,
}

impl Query {
    pub fn parse(expression: &str) -> Result<Query> {
        let predicates = expression.split_whitespace().map(parse_predicate).collect::<Result<_>>()?;
        Ok(Query { predicates })
    }

    /// Parses a saved expression for an engine that may be older than the view: a predicate on a field it does not know is left out, so it filters nothing, and its field is named in the second element.
    pub fn parse_known(expression: &str) -> Result<(Query, Vec<String>)> {
        let mut unknown = Vec::new();
        let mut predicates = Vec::new();
        for token in expression.split_whitespace() {
            match PREDICATE.captures(token).map(|caps| caps[2].to_string()).filter(|key| is_unknown_field(key)) {
                Some(key) => {
                    if !unknown.contains(&key) {
                        unknown.push(key);
                    }
                }
                None => predicates.push(parse_predicate(token)?),
            }
        }
        Ok((Query { predicates }, unknown))
    }

    /// Comments are results only of a query that asks for them with a positive `type:comment`.
    pub fn asks_for_comments(&self) -> bool {
        self.predicates.iter().any(|p| p.field == Field::Type && p.op == Op::Eq && p.value == "comment" && !p.negated)
    }

    pub fn is_empty(&self) -> bool {
        self.predicates.is_empty()
    }

    /// The values of every `directory:` predicate.
    pub fn directories(&self) -> Vec<&str> {
        self.relation_values(&Field::Directory)
    }

    /// The values of every `linked-from:` predicate.
    pub fn linked_from(&self) -> Vec<&str> {
        self.relation_values(&Field::LinkedFrom)
    }

    fn relation_values(&self, field: &Field) -> Vec<&str> {
        let mut values: Vec<&str> = self.predicates.iter().filter(|p| &p.field == field).map(|p| p.value.as_str()).collect();
        values.dedup();
        values
    }
}

fn parse_predicate(token: &str) -> Result<Predicate> {
    let caps = PREDICATE.captures(token).ok_or_else(|| Error::Invalid(format!("Malformed query predicate: {token}. Use field:value or field<=value.")))?;
    let field = Field::parse(&caps[2]).map_err(|error| Error::Invalid(format!("{error} in predicate {token}")))?;
    let op = match &caps[3] {
        ":" => Op::Eq,
        "!=" => Op::Ne,
        "<=" => Op::Le,
        ">=" => Op::Ge,
        "<" => Op::Lt,
        _ => Op::Gt,
    };
    if field.is_relation() && op != Op::Eq {
        return Err(Error::Invalid(format!("Predicate {token} requires the : operator; prefix with - to negate it.")));
    }
    if field.is_flag() && &caps[4] != "true" && &caps[4] != "false" {
        return Err(Error::Invalid(format!("Predicate {token} requires true or false.")));
    }
    Ok(Predicate { negated: &caps[1] == "-", field, op, value: caps[4].to_string() })
}

/// Checks a field named outside a predicate, as `sort` and `group` do.
pub fn validate_field(key: &str) -> Result<Field> {
    Field::parse(key)
}
