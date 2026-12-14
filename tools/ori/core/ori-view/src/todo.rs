//! What a todo or session item looks like: its display state (TDO-02), the agent's state when it shows in place of it, dimming, and their labels.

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
    let blocked = match get(fields, "__oriComputedBlocked") {
        Value::Bool(computed) => *computed,
        _ => blocked_reason(item).is_some() || blocked_by(item).is_some(),
    };
    if blocked {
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

/// A session as it shows beside its unread reply: the state and activity it returns to once the reply is read.
fn read_session(session: &Value) -> (&str, Option<&str>) {
    if text(session, "state") != Some("replied") {
        return (text(session, "state").unwrap_or(""), text(session, "activity"));
    }
    let reply = get(session, "reply");
    (text(reply, "state").unwrap_or("idle"), Some(text(reply, "activity").unwrap_or("Idle")))
}

fn is_session_target(target: &Value) -> bool {
    matches!(text(target, "kind"), Some("opencode-session"))
}

pub fn has_session_link(item: &Value) -> bool {
    is_session_target(get(get(item, "link"), "target"))
}

/// The live state that shows in place of the todo's own, by TDO-02's priority: its assigned agent's, else what a link provider says about its `url` or `links` (docs/PLUGINS.md).
pub fn agent_state(item: &Value, today: &str) -> Option<&'static str> {
    if matches!(display_state(item, today), "done" | "closed") {
        return None;
    }
    assigned_state(item).or_else(|| link_state(item))
}

fn assigned_state(item: &Value) -> Option<&'static str> {
    let live = get(get(item, "assignee"), "session");
    if text(live, "availability") != Some("available") {
        return None;
    }
    match read_session(live).0 {
        "permission" | "blocked" => Some("permission"),
        "question" => Some("question"),
        "working" => Some("working"),
        "watching" => Some("watching"),
        "failed" => Some("failed"),
        _ => None,
    }
}

/// The Agent grouping's group for an item: its session link's or assignee's live session, whatever the todo's own state.
pub fn agent_group(item: &Value, today: &str) -> &'static str {
    let link = if has_session_link(item) {
        get(item, "link")
    } else if item_type(item) == "todo" && is_session_target(get(get(item, "assignee"), "target")) {
        get(item, "assignee")
    } else {
        return "none";
    };
    let session = get(link, "session");
    match text(session, "availability") {
        Some("missing") => return "none",
        Some("available") => {}
        _ => return "unknown",
    }
    if unread_reply(item, today) {
        return "needs";
    }
    match read_session(session).0 {
        "working" | "watching" => "working",
        "permission" | "blocked" | "question" => "needs",
        "failed" => "failed",
        "idle" => "idle",
        _ => "unknown",
    }
}

/// A link provider's state as the agent state that draws the same: working spins, attention shows `!`, failed shows ×.
fn link_state(item: &Value) -> Option<&'static str> {
    match text(get(item, "linkDetails"), "state") {
        Some("working") => Some("working"),
        Some("attention") => Some("permission"),
        Some("failed") => Some("failed"),
        _ => None,
    }
}

fn link_label(state: &str) -> &'static str {
    match state {
        "working" => "In progress",
        "permission" => "Needs attention",
        "failed" => "Failed",
        _ => "",
    }
}

/// A link's glyph tooltip: its title and the provider's words for its state.
fn link_title(details: &Value, state: &str) -> String {
    [filled(get(details, "title")), filled(get(details, "stateLabel")).or(Some(link_label(state)).filter(|label| !label.is_empty()))].into_iter().flatten().collect::<Vec<_>>().join(": ")
}

/// A link provider's signal for a link file, in the session links' vocabulary.
fn link_signal(details: &Value) -> Option<&'static str> {
    match text(details, "state") {
        Some("working") => Some("working"),
        Some("attention") => Some("attention"),
        Some("failed") => Some("failed"),
        _ => None,
    }
}

/// What a reachable session is doing that is worth showing.
pub fn session_signal(live: &Value) -> Option<&'static str> {
    if text(live, "availability") != Some("available") {
        return None;
    }
    match read_session(live).0 {
        "permission" | "question" | "blocked" => Some("attention"),
        "working" => Some("working"),
        "failed" => Some("failed"),
        _ => None,
    }
}

/// Whether the item shows an unread reply: a session link's own session, or an open todo's assignee.
pub fn unread_reply(item: &Value, today: &str) -> bool {
    if matches!(visual_state(item, today), Some("done" | "closed")) {
        return false;
    }
    let link = if has_session_link(item) {
        get(item, "link")
    } else if is_session_target(get(get(item, "assignee"), "target")) {
        get(item, "assignee")
    } else {
        return false;
    };
    let session = get(link, "session");
    text(session, "availability") == Some("available") && text(session, "state") == Some("replied")
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoState {
    pub display: &'static str,
    pub label: &'static str,
    pub agent: Option<&'static str>,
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
    /// A session link's signal.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signal: Option<&'static str>,
    /// What a reachable session link is doing, as it reads once an unread reply is read.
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
        let session = get(get(item, "assignee"), "session");
        let activity = if matches!(agent, Some("permission" | "question")) || !session.is_object() { None } else { read_session(session).1.filter(|activity| !activity.is_empty()) };
        let title = match agent {
            None => state_label(display).to_string(),
            Some(agent) if assigned => [Some(agent_label(agent)), activity].into_iter().flatten().collect::<Vec<_>>().join(": "),
            Some(agent) => link_title(get(item, "linkDetails"), agent),
        };
        TodoState {
            display,
            label: state_label(display),
            agent,
            agent_label: agent.map(|agent| if assigned { agent_label(agent) } else { link_label(agent) }),
            title,
            deferred: matches!(display, "blocked" | "scheduled" | "backlog") && agent.is_none(),
        }
    });
    let live = get(get(item, "link"), "session");
    let details = get(item, "linkDetails");
    let linked = item_type(item) != "todo" && details.is_object();
    let activity = if live.is_object() { read_session(live).1.map(str::to_string) } else if linked { filled(get(details, "stateLabel")).map(str::to_string) } else { None };
    let signal = if live.is_object() { session_signal(live) } else if linked { link_signal(details) } else { None };
    let decision = (item_type(item) == "decision").then(|| crate::decision::status_value(item));
    ItemState { todo, signal, activity, reply: unread_reply(item, today), decision }
}
