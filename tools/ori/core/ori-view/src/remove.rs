//! What Remove does to a row (ORG-04, QRY-12, QRY-13): it undoes the reason the row is on its page. A link placed there
//! is deleted, an item that lives there is deleted, and a query match loses the fact the query selects it by, chosen by
//! the mirror of the view fill's table. The commands answer reads it for labels; the engine reads it again to write.

use crate::dates::format_calendar_date;
use crate::json::{frontmatter, get, item_type, path as item_path, text};
use crate::rows::Row;
use crate::store::Store;
use regex_lite::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::LazyLock;

static PREDICATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(-?)([a-zA-Z0-9_][a-zA-Z0-9_.-]*)(!=|<=|>=|:|<|>)([^\s:<>!=][^\s]*)$").unwrap());

/// What Remove does to one reason a row is on its page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Effect {
    DeleteLink,
    DeleteItem,
    Later,
    ClearSchedule,
    ClearReminder,
    Unassign,
    Unblock,
    SetReady,
    RemoveTag,
}

impl Effect {
    /// The effect as a Remove label names it: Remove (Later).
    pub fn label(self) -> &'static str {
        match self {
            Effect::DeleteLink => "Delete link",
            Effect::DeleteItem => "Delete item",
            Effect::Later => "Later",
            Effect::ClearSchedule => "Clear schedule",
            Effect::ClearReminder => "Clear reminder",
            Effect::Unassign => "Unassign",
            Effect::Unblock => "Unblock",
            Effect::SetReady => "Set ready",
            Effect::RemoveTag => "Remove tag",
        }
    }

    /// The short text an iOS swipe button shows.
    pub fn short(self) -> &'static str {
        match self {
            Effect::DeleteItem => "Delete",
            other => other.label(),
        }
    }

    pub fn deletes(self) -> bool {
        matches!(self, Effect::DeleteLink | Effect::DeleteItem)
    }
}

/// The predicate a query match loses and how: `key`, `op` and `value` as written, for the engine to resolve the bound.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Unmatch {
    pub effect: Effect,
    pub key: String,
    pub op: String,
    pub value: String,
}

/// What Remove takes away from `item`, a match of `expression`: the first positive predicate on a fact that can be
/// cleared or deferred on an item of its type. None when nothing can be taken away, so the item is deleted. It never
/// adds a fact, so negations, `false` flags and fields nothing writes are skipped.
pub fn unmatch(expression: &str, item: &Value) -> Option<Unmatch> {
    let todo = item_type(item) == "todo";
    let comment = item_type(item) == "comment";
    expression.split_whitespace().find_map(|token| {
        let caps = PREDICATE.captures(token)?;
        if &caps[1] == "-" {
            return None;
        }
        let (key, op, value) = (&caps[2], &caps[3], &caps[4]);
        let upper = matches!(op, "<=" | "<" | ":");
        let lower = matches!(op, ">=" | ">");
        let effect = match key {
            "due" | "schedule.by" | "schedule.next" | "schedule.from" if todo && upper => Effect::Later,
            "due" | "schedule.by" | "schedule.next" | "schedule.from" if todo && lower => Effect::ClearSchedule,
            "scheduled" if todo && value == "true" => Effect::ClearSchedule,
            "reminder" if todo && value == "true" => Effect::ClearReminder,
            "reminder.at" if todo && op != "!=" => Effect::ClearReminder,
            "assigned" | "owned" if todo && value == "true" => Effect::Unassign,
            "assignee" | "owner" if todo && op == ":" => Effect::Unassign,
            "blocked" | "review" if todo && value == "true" => Effect::Unblock,
            "status" if todo && op == ":" && matches!(value, "active" | "backlog") => Effect::SetReady,
            "tag" | "about" if comment && op == ":" => Effect::RemoveTag,
            _ => return None,
        };
        Some(Unmatch { effect, key: key.to_string(), op: op.to_string(), value: value.to_string() })
    })
}

/// The field a todo effect clears, for the effects that clear one.
pub fn cleared_field(unmatch: &Unmatch) -> Option<&'static str> {
    Some(match (unmatch.effect, unmatch.key.as_str()) {
        (Effect::ClearSchedule, _) => "schedule",
        (Effect::ClearReminder, _) => "reminder",
        (Effect::Unassign, "owned" | "owner") => "owner",
        (Effect::Unassign, _) => "assignee",
        (Effect::Unblock, "review") => "review",
        (Effect::Unblock, _) => "blocked",
        (Effect::RemoveTag, "about") => "about",
        (Effect::RemoveTag, _) => "tag",
        _ => return None,
    })
}

/// One row's removal as the client sends it: the entry to delete, and the match to take a fact from.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Removal {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delete: Option<String>,
    /// Whether `delete` is a symlink or link entry, so its target is untouched.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub link: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unmatch: Option<Match>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Match {
    pub path: String,
    /// The query folder whose query the item matches.
    pub query: String,
}

/// What one row's Remove did, as the engine answers it: the effects in order, the row's title, and a date Later moved it to.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub title: String,
    pub effects: Vec<Effect>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
}

/// The label a Remove of rows with these effects gets: Remove (Later), Remove (Delete link, Later), Remove 3 (2 Later, 1 Delete link).
pub fn label(rows: &[Vec<Effect>]) -> String {
    if rows.len() == 1 {
        return format!("Remove ({})", rows[0].iter().map(|effect| effect.label()).collect::<Vec<_>>().join(", "));
    }
    let mut counts: Vec<(String, usize)> = vec![];
    for effects in rows {
        let name = effects.iter().map(|effect| effect.label()).collect::<Vec<_>>().join(", ");
        match counts.iter_mut().find(|(seen, _)| *seen == name) {
            Some((_, count)) => *count += 1,
            None => counts.push((name, 1)),
        }
    }
    if counts.len() == 1 {
        return format!("Remove {} ({})", rows.len(), counts[0].0);
    }
    format!("Remove {} ({})", rows.len(), counts.iter().map(|(name, count)| format!("{count} {name}")).collect::<Vec<_>>().join(", "))
}

/// The feedback after a Remove: what happened to each row, by name for one row and counted for several.
pub fn message(outcomes: &[Outcome]) -> String {
    if let [one] = outcomes {
        let title = &one.title;
        let parts: Vec<String> = one.effects.iter().enumerate().map(|(index, effect)| {
            let it = if index == 0 { title.as_str() } else { "it" };
            match effect {
                Effect::DeleteLink => format!("deleted link to {it}"),
                Effect::DeleteItem => format!("deleted {it}"),
                Effect::Later => match &one.date {
                    Some(date) => format!("moved {it} to {}", format_calendar_date(date, "weekday-day")),
                    None => format!("moved {it} later"),
                },
                Effect::ClearSchedule => format!("cleared the schedule of {it}"),
                Effect::ClearReminder => format!("cleared the reminder of {it}"),
                Effect::Unassign => format!("unassigned {it}"),
                Effect::Unblock => format!("unblocked {it}"),
                Effect::SetReady => format!("set {it} to Ready"),
                Effect::RemoveTag => format!("removed the tag from {it}"),
            }
        }).collect();
        let joined = parts.join(" and ");
        let mut chars = joined.chars();
        return chars.next().map(|first| first.to_uppercase().collect::<String>() + chars.as_str()).unwrap_or_default();
    }
    let rows: Vec<Vec<Effect>> = outcomes.iter().map(|outcome| outcome.effects.clone()).collect();
    label(&rows).replacen("Remove", "Removed", 1)
}

/// Whether `item` is a link: a symlink or a link entry, whose target Remove and Delete leave alone.
pub fn is_link(item: &Value, symlink: bool) -> bool {
    symlink || text(item, "entryKind") == Some("symlink") || item_type(item) == "link"
}

/// The query a folder holds, from its item when the query answer is not loaded.
pub fn expression_of(item: &Value) -> Option<String> {
    match get(frontmatter(item), "query") {
        Value::String(query) => Some(query.clone()),
        _ => None,
    }
}

/// Which command a row's plan is for. Delete acts on the file or folder the row is; Remove on why the row is on its page,
/// also taking away the fact a link's target matches the page's query by; Cut as Remove does where a query match has a
/// fact to take away, else as Delete does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Command {
    Remove,
    Delete,
    Cut,
}

/// Whether a placement in `directory` lies inside `page`, the folder being viewed: in it, or in a folder below it shown
/// by expanding a row. Rows shown through a query match or a link to somewhere else are not.
pub(crate) fn inside(directory: &str, page: &str) -> bool {
    page.is_empty() || directory == page || directory.strip_prefix(page).is_some_and(|rest| rest.starts_with('/'))
}

/// What Remove, Delete and Cut do to a row. A row that is physically inside the page acts on its file or folder under all
/// three: an item or text that lives here is deleted, a link placed here is deleted without its target, and the opened
/// item and a comment are deleted. On any other row Remove acts on its place in the view: a query match loses the fact
/// its query selects it by, and Cut does the same. Delete deletes the item the row is, and so does Cut where Remove has
/// nothing to take away. None only for Remove there, such as on a match of a query that selects on nothing Remove can
/// change, or a row shown inside an expanded match or link.
pub(crate) fn of_row(store: &Store, row: &Row, page: &str, command: Command) -> Option<(Removal, Vec<Effect>)> {
    let deleted = |path: &str, link: bool| (Removal { delete: Some(path.to_string()), link, unmatch: None }, vec![if link { Effect::DeleteLink } else { Effect::DeleteItem }]);
    let query_expression = |path: &str| store.queries.get(path).and_then(|query| query.expression.clone()).or_else(|| store.items.get(path).and_then(|item| expression_of(item)));
    match row {
        Row::TextItem { entry_path, directory_path, .. } => (!entry_path.is_empty() && (command != Command::Remove || inside(directory_path, page))).then(|| deleted(entry_path, false)),
        Row::Item { directory_path, entry_path, value, symlink, result_of, .. } => {
            if entry_path.is_empty() {
                return None;
            }
            if let Some(directory) = directory_path.as_deref().filter(|_| entry_path != page) {
                if !inside(directory, page) {
                    return (command != Command::Remove).then(|| deleted(entry_path, is_link(value, *symlink)));
                }
                if !is_link(value, *symlink) {
                    return Some(deleted(entry_path, false));
                }
                let (mut removal, mut effects) = deleted(entry_path, true);
                if command != Command::Remove {
                    return Some((removal, effects));
                }
                let target = text(value, "targetPath").unwrap_or_else(|| item_path(value));
                let matched = store.queries.get(directory).and_then(|query| query.items.iter().find(|item| item_path(item) == target));
                if let Some(found) = matched.and_then(|item| query_expression(directory).and_then(|expression| unmatch(&expression, item))) {
                    effects.push(found.effect);
                    removal.unmatch = Some(Match { path: target.to_string(), query: directory.to_string() });
                }
                return Some((removal, effects));
            }
            let Some(query) = result_of else { return Some(deleted(entry_path, false)) };
            let found = if command == Command::Delete { None } else { query_expression(query).and_then(|expression| unmatch(&expression, value)) };
            match found {
                Some(found) => Some((Removal { delete: None, link: false, unmatch: Some(Match { path: item_path(value).to_string(), query: query.clone() }) }, vec![found.effect])),
                None => (command != Command::Remove).then(|| deleted(entry_path, is_link(value, *symlink))),
            }
        }
        _ => None,
    }
}

/// What Move does to one row (ORI-213), as the client sends it to `/view/move`: a row inside the page moves its entry (a
/// link moves the link); any other row is linked at the destination, and a query match also loses the fact its query
/// selects it by, as Remove takes it away.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Moving {
    #[serde(rename = "move", skip_serializing_if = "Option::is_none")]
    pub moved: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unmatch: Option<Match>,
}

impl Moving {
    /// Whether this row's Move touches only where its own entry lives, as a plain move does.
    pub fn moves_only(&self) -> bool {
        self.link.is_none() && self.unmatch.is_none()
    }
}

/// What Move does to a row on `page`; None for a row Move does not take, such as a comment.
pub(crate) fn move_of_row(store: &Store, row: &Row, page: &str) -> Option<Moving> {
    let moved = |path: &str| (!path.is_empty()).then(|| Moving { moved: Some(path.to_string()), ..Moving::default() });
    let linked = |path: &str| (!path.is_empty()).then(|| Moving { link: Some(path.to_string()), ..Moving::default() });
    match row {
        Row::TextItem { entry_path, directory_path, .. } => if inside(directory_path, page) { moved(entry_path) } else { linked(entry_path) },
        Row::Item { comments_of: Some(_), .. } => None,
        Row::Item { value, .. } if item_type(value) == "comment" => None,
        Row::Item { directory_path, entry_path, value, symlink, result_of, .. } => {
            if entry_path == page {
                return moved(entry_path);
            }
            if let Some(directory) = directory_path {
                if inside(directory, page) {
                    return moved(entry_path);
                }
                return linked(if is_link(value, *symlink) { text(value, "targetPath").unwrap_or_else(|| item_path(value)) } else { item_path(value) });
            }
            let mut moving = linked(item_path(value))?;
            if result_of.is_some() {
                moving.unmatch = of_row(store, row, page, Command::Remove).and_then(|(removal, _)| removal.unmatch);
            }
            Some(moving)
        }
        _ => None,
    }
}

/// Why Remove (`verb`) can't take a row: it is on the page through a query or another row, and nothing about that can be
/// taken away, so the target is left alone. None for a row the commands never take.
pub(crate) fn refusal(row: &Row, page: &str, verb: &str) -> Option<String> {
    let (title, query) = match row {
        Row::TextItem { entry_path, directory_path, .. } if !inside(directory_path, page) => (crate::json::base_name(entry_path).to_string(), false),
        Row::Item { directory_path: Some(directory), entry_path, value, .. } if entry_path != page && !inside(directory, page) => (title_of(value), false),
        Row::Item { directory_path: None, result_of: Some(_), value, .. } => (title_of(value), true),
        _ => return None,
    };
    let why = if query { "this page's query selects it by nothing that can be taken away" } else { "it lives in another folder" };
    Some(format!("Can't {verb} {title} here: {why}. Delete deletes the item itself."))
}

fn title_of(item: &Value) -> String {
    text(item, "title").filter(|title| !title.trim().is_empty()).or_else(|| text(item, "name")).map(str::to_string).unwrap_or_else(|| crate::json::base_name(item_path(item)).to_string())
}

/// What a swipe button shows for Remove on one row: its effect's short text, whether it deletes, and whether Delete differs from it.
#[derive(Debug, Clone, Serialize)]
pub struct Swipe {
    pub short: String,
    pub deletes: bool,
    pub differs: bool,
}

impl Swipe {
    /// The swipe for a row whose Remove has `effects` and whose Delete has `deleted`.
    pub fn of(effects: &[Effect], deleted: Option<&[Effect]>) -> Swipe {
        Swipe { short: effects.iter().map(|effect| effect.short()).collect::<Vec<_>>().join(", "), deletes: effects.iter().any(|effect| effect.deletes()), differs: deleted.is_some_and(|deleted| deleted != effects) }
    }
}

/// Sets each item row's `remove`, as `chips::attach` sets its chips.
pub fn attach(store: &Store, page: &str, rows: &mut [Row]) {
    for index in 0..rows.len() {
        let deleted = of_row(store, &rows[index], page, Command::Delete).map(|(_, effects)| effects);
        let swipe = of_row(store, &rows[index], page, Command::Remove).map(|(_, effects)| Swipe::of(&effects, deleted.as_deref()));
        if let Row::Item { remove, .. } = &mut rows[index] {
            *remove = swipe;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn todo() -> Value {
        json!({ "type": "todo", "path": "drawer/a" })
    }

    #[test]
    fn takes_the_first_fact_it_can() {
        let today = "type:todo owned:false due<=today -booked:true -status:done -status:closed";
        assert_eq!(unmatch(today, &todo()).map(|found| found.effect), Some(Effect::Later));
        assert_eq!(unmatch("type:todo owned:false -status:done schedule.next>=today", &todo()).map(|found| found.effect), Some(Effect::ClearSchedule));
        assert_eq!(unmatch("type:todo status:active actionable:true", &todo()).map(|found| found.effect), Some(Effect::SetReady));
        assert_eq!(unmatch("type:todo blocked:true -status:done", &todo()).map(|found| found.effect), Some(Effect::Unblock));
        assert_eq!(unmatch("type:todo assigned:true", &todo()).map(|found| found.effect), Some(Effect::Unassign));
        assert_eq!(unmatch("type:todo -status:done activityAt>=today-7d", &todo()), None);
        assert_eq!(unmatch("type:decision status:open", &json!({ "type": "decision" })), None);
        assert_eq!(unmatch("due<=today", &json!({ "type": "folder" })), None);
    }

    #[test]
    fn labels_and_messages() {
        assert_eq!(label(&[vec![Effect::Later]]), "Remove (Later)");
        assert_eq!(label(&[vec![Effect::DeleteLink, Effect::Later]]), "Remove (Delete link, Later)");
        assert_eq!(label(&[vec![Effect::Later], vec![Effect::DeleteLink], vec![Effect::Later]]), "Remove 3 (2 Later, 1 Delete link)");
        assert_eq!(label(&[vec![Effect::Later], vec![Effect::Later]]), "Remove 2 (Later)");
        let moved = Outcome { title: "Call Sunlife".into(), effects: vec![Effect::Later], date: Some("2026-12-14".into()) };
        assert_eq!(message(&[moved]), "Moved Call Sunlife to Mon, Dec 14");
        let link = Outcome { title: "Buy Home Depot".into(), effects: vec![Effect::DeleteLink], date: None };
        assert_eq!(message(&[link]), "Deleted link to Buy Home Depot");
    }
}
