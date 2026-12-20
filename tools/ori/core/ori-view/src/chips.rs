//! A row's chips (PRE-04): which show, their text, whether they stand or stay quiet until hover, and what a click does. Today is an input, so the answer is the same on every client.

use crate::dates::schedule_date_label;
use crate::json::{self, frontmatter, get, item_type, string, text};
use crate::rows::{display_title, parent_label, Row};
use crate::store::Store;
use crate::todo::{blocked_by, blocked_reason, detailed, display_state, read_schedule, review_ask, schedule_state, state_label, unread_reply, Schedule};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ChipKind {
    Error,
    Reply,
    Review,
    /// A todo's open decisions.
    Decisions,
    /// An open decision's question count.
    Questions,
    /// An answered decision's answer in short.
    Answered,
    /// A withdrawn decision's reason.
    Withdrawn,
    /// Who asked a decision, an icon like a todo's agent.
    Author,
    Overdue,
    Schedule,
    Blocked,
    Waiting,
    Url,
    Away,
    Agent,
    /// A link provider's state, badge or action (docs/PLUGINS.md), drawn in its tone.
    Status,
    Symlink,
    Result,
}

/// What clicking a chip does. A chip with no action is only a label.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum ChipAction {
    /// Open a web page or another app's URI.
    Url { url: String },
    /// Open what the item's `link` or `assignee` names through its provider, which marks an unread update read.
    Link { field: String },
    /// The assignee's main action; `url` is where it opens for a client without agent actions.
    Agent { url: String },
    /// Reveal a symlink's target in its folder.
    Reveal { path: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chip {
    pub kind: ChipKind,
    /// What the chip reads; empty for an icon-only chip (URL, away link, agent) and for an unread update shown as a dot.
    pub text: String,
    /// The tooltip.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Shows without hover (an error, a reply, an overdue date, a review ask the checkbox does not show).
    pub standing: bool,
    /// The accessible name of a chip that acts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<ChipAction>,
    /// A schedule that repeats, which draws a repeat marker.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub repeat: bool,
    /// An agent its provider cannot reach.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unavailable: bool,
    /// A status chip's tone: `neutral`, `good`, `warn` or `bad`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tone: Option<String>,
}

impl Chip {
    fn new(kind: ChipKind, text: impl Into<String>, standing: bool) -> Self {
        Chip { kind, text: text.into(), title: None, standing, label: None, action: None, repeat: false, unavailable: false, tone: None }
    }

    fn title(mut self, title: impl Into<String>) -> Self {
        self.title = Some(title.into());
        self
    }

    fn acts(mut self, label: impl Into<String>, action: ChipAction) -> Self {
        self.label = Some(label.into());
        self.action = Some(action);
        self
    }
}

/// How a row shows an unread update (PRE-04): a dot, the word Unread, or nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Unread {
    #[default]
    Dot,
    Label,
    Hidden,
}

/// How a chip shows when the workspace's `chips` display setting names it: always, only on hover, or never.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Presence {
    Standing,
    Quiet,
    Hidden,
}

/// The workspace's display settings, `display` in `.ori/settings.json`. A value Ori does not know reads as its default.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplaySettings {
    pub unread: Unread,
    /// Whether a todo with an assignee also shows its URL chip.
    pub url_with_assignee: bool,
    /// A presence by chip kind (`review`, `url`, `status`, ...) or by link provider (`github`), which wins over `status` for that provider's chips (PRE-04).
    pub chips: std::collections::BTreeMap<String, Presence>,
}

impl Default for DisplaySettings {
    fn default() -> Self {
        DisplaySettings { unread: Unread::Dot, url_with_assignee: true, chips: Default::default() }
    }
}

impl DisplaySettings {
    pub fn read(value: &Value) -> Self {
        let defaults = DisplaySettings::default();
        DisplaySettings {
            unread: serde_json::from_value(get(value, "unread").clone()).unwrap_or(defaults.unread),
            url_with_assignee: get(value, "urlWithAssignee").as_bool().unwrap_or(defaults.url_with_assignee),
            chips: get(value, "chips").as_object().into_iter().flatten().filter_map(|(key, presence)| Some((key.clone(), Presence::deserialize(presence).ok()?))).collect(),
        }
    }
}

/// one date when the todo starts and is due the same day, `by` a due date, a span, or `from` a later start.
pub fn schedule_label(schedule: Option<&Schedule>, today: &str) -> String {
    let state = schedule_state(schedule, today);
    let label = |date: &str| schedule_date_label(date, today);
    match (state.from.as_deref(), state.by.as_deref()) {
        (Some(from), Some(by)) if from == by => label(by),
        (Some(from), Some(by)) if from > today => format!("{} to {}", label(from), label(by)),
        (_, Some(by)) => format!("by {}", label(by)),
        (Some(from), None) if from > today => format!("from {}", label(from)),
        _ => String::new(),
    }
}

fn http(uri: &str) -> bool {
    uri.get(..7).is_some_and(|start| start.eq_ignore_ascii_case("http://")) || uri.get(..8).is_some_and(|start| start.eq_ignore_ascii_case("https://"))
}

/// Where a review ask's link opens: where its provider says, or a web page.
fn review_url(link: &Value) -> Option<String> {
    if !link.is_object() {
        return None;
    }
    let uri = string(link, "uri");
    let open = text(get(link, "details"), "open");
    (get(link, "target").is_null() && (open.is_some() || http(uri))).then(|| open.unwrap_or(uri).to_string())
}

/// The title of the todo `id` names: a loaded todo with that id, else the blocker the service sent.
fn blocker_title(store: &Store, item: &Value, id: &str) -> Option<String> {
    let loaded = store.items.values().find(|candidate| item_type(candidate) == "todo" && text(frontmatter(candidate), "id") == Some(id));
    if let Some(loaded) = loaded {
        return Some(display_title(loaded));
    }
    let sent = get(item, "blocker");
    let path = text(sent, "path")?;
    Some(text(sent, "title").map_or_else(|| json::base_name(path).to_string(), str::to_string))
}

/// The chips of the item a row shows. PA-47: web desktop shows a todo row's error, its agent's unread reply, a review ask its checkbox does not show and an overdue date at the row's end; a review ask its checkbox shows as Your move, its schedule date, blocker, URL and assignee link show on hover; no agent activity, reminder, calendar, symlink or parent chip on a todo (ORI-111, ORI-112, ORI-143, ORI-157, ORI-206, ORI-236). Reason: a hover cluster has room for few chips, and a todo that lives elsewhere already says so at rest by the alias mark on its checkbox, so the home chip stays off todos. `symlink` is whether the row's entry is a symlink, `result_parent` a query result's home.
pub fn item_chips(store: &Store, item: &Value, symlink: bool, result_parent: Option<&str>, today: &str) -> Vec<Chip> {
    let todo = item_type(item) == "todo";
    let fields = frontmatter(item);
    let done = todo && matches!(display_state(item, today), "done" | "closed");
    let mut chips = vec![];
    if let Some(error) = text(fields, "error").filter(|error| !error.is_empty()) {
        chips.push(Chip::new(ChipKind::Error, format!("Error: {error}"), true));
    }
    if let Some((field, details)) = detailed(item).filter(|_| unread_reply(item, today) && store.display.unread != Unread::Hidden) {
        let link = get(item, field);
        let activity = text(get(details, "unread"), "label").filter(|label| !label.is_empty()).unwrap_or("Unread");
        let named = if todo { text(get(item, "assignee"), "title") } else { text(item, "title") };
        let name = named.map(str::trim).filter(|name| !name.is_empty()).unwrap_or(string(link, "uri"));
        let shown = if store.display.unread == Unread::Label { "Unread" } else { "" };
        chips.push(Chip::new(ChipKind::Reply, shown, true).title(activity).acts(format!("Open {name}"), ChipAction::Link { field: field.into() }));
    }
    if let Some(ask) = review_ask(item).filter(|_| todo && !done) {
        let title = format!("{}: {ask}", state_label("review"));
        let chip = Chip::new(ChipKind::Review, "Review", display_state(item, today) != "review").title(&title);
        chips.push(match review_url(get(item, "reviewLink")) {
            Some(url) => chip.acts(format!("Open {title}"), ChipAction::Url { url }),
            None => chip,
        });
    }
    if let Some(open) = get(item, "openDecisions").as_u64().filter(|open| todo && !done && *open > 0) {
        chips.push(Chip::new(ChipKind::Decisions, format!("{open} decision{}", if open == 1 { "" } else { "s" }), true).title("Open decisions need your answer"));
    }
    if item_type(item) == "decision" {
        chips.extend(decision_chips(item));
    }
    let schedule = if todo { read_schedule(item) } else { None };
    let label = schedule_label(schedule.as_ref(), today);
    if !label.is_empty() {
        let overdue = !done && schedule_state(schedule.as_ref(), today).overdue;
        let mut chip = Chip::new(if overdue { ChipKind::Overdue } else { ChipKind::Schedule }, &label, overdue);
        if let Some(repeat) = text(get(fields, "schedule"), "repeat").filter(|repeat| !repeat.is_empty()) {
            chip = chip.title(format!("{label}, repeats {repeat}"));
            chip.repeat = true;
        }
        chips.push(chip);
    }
    let blocked = if todo { blocked_reason(item) } else { None };
    if let Some(reason) = blocked {
        chips.push(Chip::new(ChipKind::Blocked, reason, false).title(format!("Blocked: {reason}")));
    }
    if let Some(id) = blocked_by(item).filter(|_| todo && blocked.is_none() && get(fields, "__oriComputedBlocked") != &Value::Bool(false)) {
        let waiting = blocker_title(store, item, id).unwrap_or_else(|| "another todo".into());
        chips.push(Chip::new(ChipKind::Waiting, &waiting, false).title(format!("Waiting on: {waiting}")));
    }
    let assigned = get(item, "assignee").is_object();
    if let Some(url) = text(fields, "url").map(str::trim).filter(|url| todo && http(url) && (store.display.url_with_assignee || !assigned)) {
        chips.push(Chip::new(ChipKind::Url, "", false).title(url).acts(format!("Open {url}"), ChipAction::Url { url: url.to_string() }));
    }
    let details = get(item, "linkDetails");
    if details.is_object() {
        chips.extend(link_chips(details));
    }
    let link = get(item, "link");
    let provided = get(link, "details").is_object();
    let uri = text(details, "open").filter(|_| item_type(item) == "link").unwrap_or(string(link, "uri"));
    if provided || (item_type(item) == "link" && (uri.starts_with("http://") || uri.starts_with("https://"))) {
        let title = display_title(item);
        let action = if provided { ChipAction::Link { field: "link".into() } } else { ChipAction::Url { url: uri.to_string() } };
        chips.push(Chip::new(ChipKind::Away, "", false).title(&title).acts(format!("Open {title}"), action));
    }
    let assignee = get(item, "assignee");
    if todo && assignee.is_object() {
        let name = text(assignee, "title").map(str::trim).filter(|name| !name.is_empty()).unwrap_or(string(assignee, "uri"));
        let away = match text(get(assignee, "details"), "unavailable") {
            Some(why) => format!(" ({})", text(get(assignee, "details"), "stateLabel").unwrap_or(if why == "missing" { "missing" } else { "unavailable" }).to_lowercase()),
            None => String::new(),
        };
        let url = string(assignee, "uri").to_string();
        let mut chip = Chip::new(ChipKind::Agent, "", false).title(format!("Agent: {name}{away}")).acts(format!("Open agent {name}{away}"), ChipAction::Agent { url });
        chip.unavailable = !away.is_empty();
        chips.push(chip);
    }
    if symlink && !todo {
        let path = json::path(item);
        let parent = if path.is_empty() { display_title(item) } else { parent_label(store, path) };
        chips.push(Chip::new(ChipKind::Symlink, &parent, false).title(format!("Reveal target in {parent}")).acts(format!("Reveal target in {parent}"), ChipAction::Reveal { path: path.to_string() }));
    }
    if let Some(parent) = result_parent.filter(|_| !todo && item_type(item) != "decision") {
        chips.push(Chip::new(ChipKind::Result, parent, false).title("Query result"));
    }
    chips
}

/// A link provider's chips (docs/PLUGINS.md): its state in its own words and its badges, standing unless neutral, then its actions and a failed refresh on hover. Each opens where the provider says.
fn link_chips(details: &Value) -> Vec<Chip> {
    let open = text(details, "open").unwrap_or(string(details, "uri"));
    let tooltip = [text(details, "title"), text(details, "subtitle")].into_iter().flatten().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(" · ");
    let status = |label: &str, tone: &str, url: &str| {
        let mut chip = Chip::new(ChipKind::Status, label, tone != "neutral").acts(format!("Open {label}"), ChipAction::Url { url: url.to_string() });
        if !tooltip.is_empty() {
            chip = chip.title(&tooltip);
        }
        chip.tone = Some(tone.to_string());
        chip
    };
    let mut chips = vec![];
    if let Some(label) = json::filled(get(details, "stateLabel")) {
        let tone = match text(details, "state") {
            Some("failed") => "bad",
            Some("attention") => "warn",
            Some("done") => "good",
            _ => "neutral",
        };
        chips.push(status(label, tone, open));
    }
    for badge in get(details, "badges").as_array().into_iter().flatten() {
        if let Some(label) = json::filled(get(badge, "label")) {
            chips.push(status(label, text(badge, "tone").unwrap_or("neutral"), open));
        }
    }
    for action in get(details, "actions").as_array().into_iter().flatten() {
        if let (Some(label), Some(url)) = (json::filled(get(action, "label")), json::filled(get(action, "url"))) {
            chips.push(status(label, "neutral", url));
        }
    }
    if let Some(error) = json::filled(get(details, "error")) {
        let mut chip = Chip::new(ChipKind::Status, "Not refreshed", false).title(error);
        chip.tone = Some("warn".into());
        chips.push(chip);
    }
    chips
}

/// A decision's chips (DCN-05): what it waits on while open, its answer once answered, why it was withdrawn, and who asked.
fn decision_chips(item: &Value) -> Vec<Chip> {
    let fields = frontmatter(item);
    let decision: Option<crate::decision::Decision> = serde_json::from_value(get(item, "decision").clone()).ok();
    let mut chips = vec![];
    if let Some(error) = text(fields, "deliveryError").filter(|error| !error.is_empty()) {
        chips.push(Chip::new(ChipKind::Error, "Not delivered", true).title(error));
    }
    match text(fields, "status") {
        Some("answered") => {
            let summary = decision.as_ref().map(|decision| decision.answer_summary()).unwrap_or_default();
            chips.push(Chip::new(ChipKind::Answered, if summary.is_empty() { "Answered".into() } else { format!("Answered: {summary}") }, true));
        }
        Some("withdrawn") => {
            let reason = text(fields, "withdrawnReason").filter(|reason| !reason.is_empty());
            chips.push(Chip::new(ChipKind::Withdrawn, reason.map_or_else(|| "Withdrawn".into(), |reason| format!("Withdrawn: {}", crate::decision::cut(reason, 48))), true));
        }
        _ => {
            let count = decision.as_ref().map_or(0, |decision| decision.questions.len());
            if count > 0 {
                chips.push(Chip::new(ChipKind::Questions, format!("{count} question{}", if count == 1 { "" } else { "s" }), true));
            }
        }
    }
    if let Some(author) = text(fields, "author").filter(|author| !author.trim().is_empty()) {
        let name = text(item, "authorTitle").map(str::trim).filter(|name| !name.is_empty()).unwrap_or(author);
        chips.push(Chip::new(ChipKind::Author, "", false).title(format!("Asked by {name}")).acts(format!("Open {name}"), ChipAction::Url { url: author.to_string() }));
    }
    chips
}

/// Applies the `chips` display setting to an item's chips; a status chip may also be set by its provider.
fn present(store: &Store, item: &Value, chips: &mut Vec<Chip>) {
    let presences = &store.display.chips;
    if presences.is_empty() {
        return;
    }
    let provider = text(get(item, "linkDetails"), "provider");
    chips.retain_mut(|chip| {
        let kind = serde_json::to_value(chip.kind).ok();
        let by_provider = provider.filter(|_| chip.kind == ChipKind::Status).and_then(|provider| presences.get(provider));
        match by_provider.or_else(|| presences.get(kind.as_ref().and_then(Value::as_str)?)) {
            Some(Presence::Hidden) => false,
            Some(presence) => {
                chip.standing = *presence == Presence::Standing;
                true
            }
            None => true,
        }
    });
}

/// Puts each item row's chips on it, once the rows are final (a grouping by parent has dropped the parent of its results).
/// A comment shows its own tag, author and place instead (COM-12).
pub fn attach(store: &Store, today: &str, rows: &mut [Row]) {
    for row in rows {
        if let Row::Item { value, symlink, result_parent, chips, comments_of: None, .. } = row {
            if item_type(value) == "comment" {
                continue;
            }
            *chips = item_chips(store, value, *symlink, result_parent.as_deref(), today);
            present(store, value, chips);
        }
    }
}
