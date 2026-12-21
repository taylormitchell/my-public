//! What a todo or link item looks like: its display state (TDO-02), the agent's state when it shows in place of it, dimming, and their labels.

use crate::json::{filled, frontmatter, get, item_type, text};
use serde::Serialize;
use serde_json::Value;

pub const STATE_LABELS: [(&str, &str); 8] = [
    ("ready", "Ready"),
    ("backlog", "Backlog"),
    ("active", "In progress"),
    ("review", "Your move"),
    ("blocked", "Blocked"),
    ("scheduled", "Scheduled"),
    ("done", "Done"),
    ("closed", "Closed"),
];

pub fn state_label(state: &str) -> &'static str {
    STATE_LABELS.iter().find(|(name, _)| *name == state).map_or("", |(_, label)| label)
}

fn agent_label(agent: &str) -> &'static str {
    match agent {
        "working" => "Agent working",
        "watching" => "Agent watching",
        "permission" => "Agent needs permission",
        "question" => "Agent has a question",
        "failed" => "Agent failed",
        _ => "",
    }
}

pub struct Schedule {
    pub from: Option<String>,
    pub by: Option<String>,
}

/// The schedule field when it is an object; its `from` and `by` count only as non-empty strings.
pub fn read_schedule(item: &Value) -> Option<Schedule> {
    let schedule = get(frontmatter(item), "schedule");
    if !schedule.is_object() {
        return None;
    }
    let field = |key: &str| text(schedule, key).filter(|value| !value.is_empty()).map(str::to_string);
    Some(Schedule { from: field("from"), by: field("by") })
}

pub struct ScheduleState {
    pub state: &'static str,
    pub overdue: bool,
    pub from: Option<String>,
    pub by: Option<String>,
}

pub fn schedule_state(schedule: Option<&Schedule>, today: &str) -> ScheduleState {
    let by = schedule.and_then(|schedule| schedule.by.clone());
    let from = schedule.and_then(|schedule| schedule.from.clone()).map(|from| match &by {
        Some(by) if from > *by => by.clone(),
        _ => from,
    });
    let future = from.as_deref().is_some_and(|from| from > today);
    let overdue = by.as_deref().is_some_and(|by| by < today);
    let state = if overdue { "overdue" } else if future { "scheduled" } else if by.as_deref() == Some(today) { "due" } else { "available" };
    ScheduleState { state, overdue, from, by }
}

fn status_category(status: &str) -> &'static str {
    match status {
        "backlog" => "backlog",
        "active" => "active",
        "done" => "done",
        "closed" => "closed",
        _ => "ready",
    }
}

pub fn review_ask(item: &Value) -> Option<&str> {
    filled(get(get(frontmatter(item), "review"), "ask"))
}

pub fn blocked_reason(item: &Value) -> Option<&str> {
    filled(get(get(frontmatter(item), "blocked"), "reason"))
}

pub fn blocked_by(item: &Value) -> Option<&str> {
    filled(get(get(frontmatter(item), "blocked"), "by"))
}

/// Whether nobody can move the todo forward: it has a reason, or it waits on a todo that is not finished. A todo's `blocker` is what the service knows of the todo it waits on; a blocker the service could not find, sent as null, waits on nothing, and no word at all keeps it waiting.
pub fn is_blocked(item: &Value) -> bool {
    blocked_reason(item).is_some()
        || blocked_by(item).is_some() && match item.get("blocker") {
            Some(Value::Null) => false,
            Some(blocker) => blocker["terminal"].as_bool() != Some(true),
            None => true,
        }
}

/// One state per todo, in the priority order of TDO-02; None for an item that is not a todo.
pub fn visual_state(item: &Value, today: &str) -> Option<&'static str> {
    if item_type(item) != "todo" {
        return None;
    }
    let fields = frontmatter(item);
    let category = status_category(&text(fields, "status").map(str::to_lowercase).unwrap_or_default());
    if category == "done" || category == "closed" {
        return Some(category);
    }
    if is_blocked(item) {
        return Some("blocked");
    }
    if review_ask(item).is_some() {
        return Some("review");
    }
    if schedule_state(read_schedule(item).as_ref(), today).state == "scheduled" {
        return Some("scheduled");
    }
    Some(category)
}

pub fn display_state(item: &Value, today: &str) -> &'static str {
    visual_state(item, today).unwrap_or("ready")
}

/// Whether the item is a link file that a provider recognises.
pub fn has_link_details(item: &Value) -> bool {
    get(get(item, "link"), "details").is_object()
}

/// Whether a provider can reach what the details describe.
fn reachable(details: &Value) -> bool {
    details.is_object() && text(details, "unavailable").is_none()
}

/// The link object of an item that carries a provider's details, with its field: the item's own link, else a todo's assignee.
pub fn detailed(item: &Value) -> Option<(&'static str, &Value)> {
    let own = get(get(item, "link"), "details");
    if own.is_object() {
        return Some(("link", own));
    }
    let assignee = get(get(item, "assignee"), "details");
    (item_type(item) == "todo" && assignee.is_object()).then_some(("assignee", assignee))
}

/// The state glyph a provider's state draws, in the agent glyphs' words.
fn agent_glyph(state: Option<&str>) -> Option<&'static str> {
    match state {
        Some("working") => Some("working"),
        Some("watching") => Some("watching"),
        Some("attention") => Some("permission"),
        Some("question") => Some("question"),
        Some("failed") => Some("failed"),
        _ => None,
    }
}

/// The marks a provider may draw in place of its state's shape (docs/PLUGINS.md); a name outside them draws the state's own.
const MARKS: [&str; 3] = ["merge", "queue", "review"];

/// The live state that shows in place of the todo's own, by TDO-02's priority: its assignee's, which when the todo is blocked shows only if it needs the owner (permission or a question), else, unless it is blocked, what a link provider says about its `url` or `links` (docs/PLUGINS.md).
pub fn agent_state(item: &Value, today: &str) -> Option<&'static str> {
    live_details(item, today).map(|(state, _)| state)
}

/// The live state that shows and the details it comes from.
fn live_details<'a>(item: &'a Value, today: &str) -> Option<(&'static str, &'a Value)> {
    let display = display_state(item, today);
    if matches!(display, "done" | "closed") {
        return None;
    }
    let assignee = get(get(item, "assignee"), "details");
    let link = get(item, "linkDetails");
    let blocked = display == "blocked";
    assigned_state(item).filter(|state| !blocked || matches!(*state, "permission" | "question")).map(|state| (state, assignee)).or_else(|| link_state(item).filter(|_| !blocked).map(|state| (state, link)))
}

fn assigned_state(item: &Value) -> Option<&'static str> {
    let details = get(get(item, "assignee"), "details");
    agent_glyph(text(details, "state").filter(|_| reachable(details)))
}

/// The mark the provider of the live state draws in its place.
fn live_mark(item: &Value, today: &str) -> Option<&'static str> {
    let (_, details) = live_details(item, today)?;
    let mark = text(details, "mark")?;
    MARKS.into_iter().find(|known| *known == mark)
}

/// The Agent grouping's group for an item: its link's or assignee's details, whatever the todo's own state.
pub fn agent_group(item: &Value, today: &str) -> &'static str {
    let Some((_, details)) = detailed(item) else {
        return if item_type(item) == "todo" && get(item, "assignee").is_object() { "unknown" } else { "none" };
    };
    match text(details, "unavailable") {
        Some("missing") => return "none",
        Some(_) => return "unknown",
        None => {}
    }
    if unread_reply(item, today) {
        return "needs";
    }
    match text(details, "state") {
        Some("working" | "watching") => "working",
        Some("attention" | "question") => "needs",
        Some("failed") => "failed",
        Some("idle" | "done" | "closed") => "idle",
        _ => "unknown",
    }
}

/// A link provider's state as the agent state that draws the same.
fn link_state(item: &Value) -> Option<&'static str> {
    agent_glyph(text(get(item, "linkDetails"), "state"))
}

fn link_label(state: &str) -> &'static str {
    match state {
        "working" => "In progress",
        "watching" => "Watching",
        "permission" => "Needs attention",
        "question" => "Has a question",
        "failed" => "Failed",
        _ => "",
    }
}

/// A link's glyph tooltip: its title and the provider's words for its state.
fn link_title(details: &Value, state: &str) -> String {
    [filled(get(details, "title")), filled(get(details, "stateLabel")).or(Some(link_label(state)).filter(|label| !label.is_empty()))].into_iter().flatten().collect::<Vec<_>>().join(": ")
}

/// What a reachable link is doing that is worth showing.
fn link_signal(details: &Value) -> Option<&'static str> {
    if !reachable(details) {
        return None;
    }
    match text(details, "state") {
        Some("working") => Some("working"),
        Some("attention" | "question") => Some("attention"),
        Some("failed") => Some("failed"),
        _ => None,
    }
}

/// Whether the item shows an unread update: its own link's details, or an open todo's assignee's.
pub fn unread_reply(item: &Value, today: &str) -> bool {
    if matches!(visual_state(item, today), Some("done" | "closed")) {
        return false;
    }
    detailed(item).is_some_and(|(_, details)| reachable(details) && get(details, "unread").is_object())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoState {
    pub display: &'static str,
    pub label: &'static str,
    pub agent: Option<&'static str>,
    /// What the agent state's provider draws in place of its shape, such as `merge`.
    pub mark: Option<&'static str>,
    pub agent_label: Option<&'static str>,
    /// The state glyph's tooltip: the agent's label and activity, else the state's label.
    pub title: String,
    /// Dimmed: blocked, scheduled or in the backlog, with no agent state showing in its place.
    pub deferred: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemState {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub todo: Option<TodoState>,
    /// A link's signal.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signal: Option<&'static str>,
    /// What a reachable link is doing, as it reads once an unread update is read.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub activity: Option<String>,
    pub reply: bool,
    /// A decision's status, which its glyph shows: `open`, `answered` or `withdrawn` (DCN-05).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decision: Option<&'static str>,
}

pub fn item_state(item: &Value, today: &str) -> ItemState {
    let todo = (item_type(item) == "todo").then(|| {
        let display = display_state(item, today);
        let agent = agent_state(item, today);
        let assigned = assigned_state(item).is_some();
        let assignee = get(get(item, "assignee"), "details");
        let activity = if matches!(agent, Some("permission" | "question")) || !assignee.is_object() { None } else { filled(get(assignee, "stateLabel")) };
        let title = match agent {
            None => state_label(display).to_string(),
            Some(agent) if assigned => [Some(agent_label(agent)), activity].into_iter().flatten().collect::<Vec<_>>().join(": "),
            Some(agent) => link_title(get(item, "linkDetails"), agent),
        };
        TodoState {
            display,
            label: state_label(display),
            agent,
            mark: live_mark(item, today),
            agent_label: agent.map(|agent| if assigned { agent_label(agent) } else { link_label(agent) }),
            title,
            deferred: matches!(display, "blocked" | "scheduled" | "backlog") && agent.is_none(),
        }
    });
    let own = get(get(item, "link"), "details");
    let details = if own.is_object() { own } else { get(item, "linkDetails") };
    let linked = item_type(item) != "todo" && details.is_object();
    let activity = if linked { filled(get(details, "stateLabel")).map(str::to_string) } else { None };
    let signal = if linked { link_signal(details) } else { None };
    let decision = (item_type(item) == "decision").then(|| crate::decision::status_value(item));
    ItemState { todo, signal, activity, reply: unread_reply(item, today), decision }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn todo_assigned(details: Value) -> Value {
        json!({ "path": "t", "type": "todo", "entryKind": "directory", "frontmatter": { "status": "ready" }, "assignee": { "uri": "https://agent.test/a", "target": null, "title": "Fix login", "details": details } })
    }

    fn details(state: &str, extra: Value) -> Value {
        let mut details = json!({ "provider": "agents", "uri": "https://agent.test/a", "title": "Fix login", "state": state, "updatedAt": null, "error": null });
        details.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        details
    }

    #[test]
    fn an_assignee_s_details_draw_the_agent_glyph() {
        for (state, agent) in [("working", "working"), ("watching", "watching"), ("attention", "permission"), ("question", "question"), ("failed", "failed")] {
            let state = item_state(&todo_assigned(details(state, json!({}))), "2026-12-14").todo.unwrap();
            assert_eq!(state.agent, Some(agent));
        }
        let idle = item_state(&todo_assigned(details("idle", json!({}))), "2026-12-14").todo.unwrap();
        assert_eq!(idle.agent, None);
        let gone = item_state(&todo_assigned(details("working", json!({ "unavailable": "unreachable" }))), "2026-12-14").todo.unwrap();
        assert_eq!(gone.agent, None);
    }

    #[test]
    fn blocked_outranks_an_agent_that_does_not_need_the_owner() {
        let blocked = |state: &str| {
            let mut item = todo_assigned(details(state, json!({})));
            item["frontmatter"]["blocked"] = json!({ "reason": "Waiting on the quote" });
            let todo = item_state(&item, "2026-12-14").todo.unwrap();
            (todo.display, todo.agent, todo.deferred)
        };
        assert_eq!(blocked("working"), ("blocked", None, true));
        assert_eq!(blocked("watching"), ("blocked", None, true));
        assert_eq!(blocked("failed"), ("blocked", None, true));
        assert_eq!(blocked("question"), ("blocked", Some("question"), false));
        assert_eq!(blocked("attention"), ("blocked", Some("permission"), false));
    }

    #[test]
    fn a_todo_waits_on_a_blocker_until_it_is_finished_or_gone() {
        let waiting = |blocker: Option<Value>| {
            let mut item = json!({ "path": "t", "type": "todo", "entryKind": "directory", "frontmatter": { "status": "ready", "blocked": { "by": "other" } } });
            if let Some(blocker) = blocker {
                item["blocker"] = blocker;
            }
            display_state(&item, "2026-12-14")
        };
        assert_eq!(waiting(None), "blocked");
        assert_eq!(waiting(Some(json!({ "id": "other", "path": "o", "title": null, "terminal": false }))), "blocked");
        assert_eq!(waiting(Some(json!({ "id": "other", "path": "o", "title": null, "terminal": true }))), "ready");
        assert_eq!(waiting(Some(Value::Null)), "ready");
    }

    #[test]
    fn a_provider_s_mark_draws_in_place_of_its_state_s_shape() {
        let mark = |item: Value| item_state(&item, "2026-12-14").todo.unwrap().mark;
        assert_eq!(mark(todo_assigned(details("watching", json!({ "mark": "merge" })))), Some("merge"));
        assert_eq!(mark(todo_assigned(details("watching", json!({ "mark": "sparkles" })))), None);
        assert_eq!(mark(todo_assigned(details("idle", json!({ "mark": "merge" })))), None);
        let linked = json!({ "path": "t", "type": "todo", "entryKind": "directory", "frontmatter": { "status": "ready" }, "linkDetails": details("working", json!({ "mark": "queue" })) });
        assert_eq!(mark(linked), Some("queue"));
        let blocked = item_state(&json!({ "path": "t", "type": "todo", "entryKind": "directory", "frontmatter": { "status": "ready", "blocked": { "reason": "Waiting on review" } }, "linkDetails": details("failed", json!({})) }), "2026-12-14").todo.unwrap();
        assert_eq!((blocked.display, blocked.agent, blocked.deferred), ("blocked", None, true));
    }

    #[test]
    fn an_unread_update_is_a_reply_and_needs_you() {
        let item = todo_assigned(details("watching", json!({ "stateLabel": "Watching bun test", "unread": { "at": 20, "label": "Replied while watching bun test" } })));
        let state = item_state(&item, "2026-12-14");
        assert!(state.reply);
        assert_eq!(agent_group(&item, "2026-12-14"), "needs");
        assert_eq!(state.todo.unwrap().title, "Agent watching: Watching bun test");
    }

    #[test]
    fn the_agent_group_follows_details_and_availability() {
        let group = |details| agent_group(&todo_assigned(details), "2026-12-14");
        assert_eq!(group(details("working", json!({}))), "working");
        assert_eq!(group(details("question", json!({}))), "needs");
        assert_eq!(group(details("failed", json!({}))), "failed");
        assert_eq!(group(details("idle", json!({}))), "idle");
        assert_eq!(group(details("unknown", json!({ "unavailable": "missing" }))), "none");
        assert_eq!(group(details("unknown", json!({ "unavailable": "unreachable" }))), "unknown");
        let unknown = json!({ "path": "t", "type": "todo", "entryKind": "directory", "frontmatter": {}, "assignee": { "uri": "https://example.com/pr/1", "target": null } });
        assert_eq!(agent_group(&unknown, "2026-12-14"), "unknown");
        let unassigned = json!({ "path": "t", "type": "todo", "entryKind": "directory", "frontmatter": {}, "assignee": null });
        assert_eq!(agent_group(&unassigned, "2026-12-14"), "none");
    }

    #[test]
    fn a_link_signals_from_its_details() {
        let link = |state: &str, extra: Value| json!({ "path": "l", "type": "link", "entryKind": "file", "link": { "uri": "https://agent.test/a", "target": null, "details": details(state, extra) } });
        assert_eq!(item_state(&link("working", json!({ "stateLabel": "Running tests" })), "2026-12-14").signal, Some("working"));
        assert_eq!(item_state(&link("question", json!({})), "2026-12-14").signal, Some("attention"));
        assert_eq!(item_state(&link("watching", json!({})), "2026-12-14").signal, None);
        let unavailable = item_state(&link("unknown", json!({ "unavailable": "unreachable", "stateLabel": "Server unavailable" })), "2026-12-14");
        assert_eq!((unavailable.signal, unavailable.activity.as_deref()), (None, Some("Server unavailable")));
    }
}
