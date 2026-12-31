//! What a view makes of a todo created in it (QRY-13, QRY-14): `viewFill` in `src/shared/view-fill.ts`, the plan of
//! `src/server/view-fill.ts`, and the creation that follows the plan, in the Todos destination when the todo fits the view.

use super::ops::ReorderHost;
use super::placement::query_clock;
use super::*;
use crate::query::{has_query, Clock as QueryClock, Matcher, Op, Predicate, Query, Relations, Subject};
use chrono::{Duration, NaiveDate};

const WRITABLE_STATUSES: [&str; 5] = ["ready", "active", "backlog", "done", "closed"];
const BY_FIELDS: [&str; 3] = ["schedule.by", "schedule.next", "due"];
const FLAGS_WITHOUT_VALUE: [&str; 6] = ["assigned", "owned", "blocked", "review", "booked", "reminder"];

/// The group of a grouped page that a todo is made under.
#[derive(Debug, Clone, Deserialize)]
pub struct ViewGroup {
    pub field: String,
    pub key: String,
}

/// The view an item is made in: the query page it sits on and the group it is under.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewContext {
    pub query_path: Option<String>,
    pub group: Option<ViewGroup>,
}

/// The todo fields a view can write, and the folder it can choose.
#[derive(Debug, Default, Clone)]
struct FillValues {
    status: Option<String>,
    from: Option<String>,
    by: Option<String>,
    assignee: Option<String>,
    owner: Option<String>,
    folder: Option<String>,
}

impl FillValues {
    fn write(&mut self, next: FillValues) {
        fn fill(slot: &mut Option<String>, value: Option<String>) {
            if slot.is_none() {
                *slot = value;
            }
        }
        fill(&mut self.status, next.status);
        fill(&mut self.from, next.from);
        fill(&mut self.by, next.by);
        fill(&mut self.assignee, next.assignee);
        fill(&mut self.owner, next.owner);
        fill(&mut self.folder, next.folder);
    }

    /// The schedule an explicit write to `by` or `from` leaves, with From never later than By (SCH-01).
    fn schedule(&self) -> Fields {
        let (mut from, mut by) = (self.from.clone(), self.by.clone());
        if let (Some(start), Some(end)) = (&from, &by) {
            if start > end {
                from = by.clone();
            }
        }
        let mut schedule = Fields::new();
        if let Some(from) = from {
            schedule.insert("from".into(), from.into());
        }
        if let Some(by) = by.take() {
            schedule.insert("by".into(), by.into());
        }
        schedule
    }
}

enum Written {
    Nothing,
    Unwritable,
    Values(FillValues),
}

fn is_date(text: &str) -> bool {
    text.len() == 10 && NaiveDate::parse_from_str(text, "%Y-%m-%d").is_ok()
}

fn add_days(date: &str, days: i64) -> Option<String> {
    NaiveDate::parse_from_str(date, "%Y-%m-%d").ok().map(|date| (date + Duration::days(days)).format("%Y-%m-%d").to_string())
}

fn group_values(group: &ViewGroup) -> Option<FillValues> {
    let key = group.key.as_str();
    let mut values = FillValues::default();
    match group.field.as_str() {
        "status" if WRITABLE_STATUSES.contains(&key) => values.status = Some(key.into()),
        "schedule.next" | "schedule.by" if is_date(key) => values.by = Some(key.into()),
        "schedule.from" if is_date(key) => values.from = Some(key.into()),
        "assignee" if !key.is_empty() && key != "(none)" => values.assignee = Some(key.into()),
        "owner" if !key.is_empty() && key != "(none)" => values.owner = Some(key.into()),
        "parent" => values.folder = Some(key.strip_suffix('/').unwrap_or(key).into()),
        _ => return None,
    }
    Some(values)
}

fn op_text(op: &Op) -> &'static str {
    match op {
        Op::Eq => ":",
        Op::Ne => "!=",
        Op::Le => "<=",
        Op::Ge => ">=",
        Op::Lt => "<",
        Op::Gt => ">",
    }
}

fn nearest_date(op: &Op, date: &str) -> Option<String> {
    if !is_date(date) {
        return None;
    }
    match op {
        Op::Lt => add_days(date, -1),
        Op::Gt => add_days(date, 1),
        Op::Ne => None,
        _ => Some(date.to_string()),
    }
}

fn predicate_values(predicate: &Predicate, clock: &QueryClock) -> Result<Written> {
    if predicate.negated {
        return Ok(Written::Nothing);
    }
    let key = predicate.field.key();
    let value = predicate.value.as_str();
    let mut values = FillValues::default();
    if key == "status" {
        if !matches!(predicate.op, Op::Eq) || value == "ready" {
            return Ok(Written::Nothing);
        }
        if !WRITABLE_STATUSES.contains(&value) {
            return Ok(Written::Unwritable);
        }
        values.status = Some(value.into());
    } else if BY_FIELDS.contains(&key) || key == "schedule.from" {
        let Some(date) = nearest_date(&predicate.op, &clock.resolve(value)?) else { return Ok(Written::Nothing) };
        if key == "schedule.from" { values.from = Some(date) } else { values.by = Some(date) }
    } else if key == "scheduled" {
        if value != "true" {
            return Ok(Written::Nothing);
        }
        values.by = Some(clock.resolve("today")?);
    } else if key == "assignee" || key == "owner" {
        if !matches!(predicate.op, Op::Eq) {
            return Ok(Written::Nothing);
        }
        if key == "assignee" { values.assignee = Some(value.into()) } else { values.owner = Some(value.into()) }
    } else if FLAGS_WITHOUT_VALUE.contains(&key) || key == "reminder.at" {
        return Ok(if value == "false" || matches!(predicate.op, Op::Ne) { Written::Nothing } else { Written::Unwritable });
    } else {
        return Ok(Written::Nothing);
    }
    Ok(Written::Values(values))
}

struct ViewFill {
    values: FillValues,
    unwritable: Vec<String>,
}

/// The group's value first, then what each predicate can write into the fields still empty (QRY-13).
fn view_fill(predicates: &[Predicate], group: Option<&ViewGroup>, clock: &QueryClock) -> Result<ViewFill> {
    let mut values = FillValues::default();
    let mut unwritable = vec![];
    if let Some(group) = group {
        match group_values(group) {
            Some(written) => values.write(written),
            None => unwritable.push(format!("group {}", group.field)),
        }
    }
    for predicate in predicates {
        match predicate_values(predicate, clock)? {
            Written::Unwritable => unwritable.push(format!("{}{}{}", predicate.field.key(), op_text(&predicate.op), predicate.value)),
            Written::Values(written) => values.write(written),
            Written::Nothing => {}
        }
    }
    Ok(ViewFill { values, unwritable })
}

struct ViewPlan {
    fill: FillValues,
    placement: Option<(String, String)>,
}

fn candidate_todo(folder: &str, title: &str, values: &FillValues) -> Item {
    let name = Some(slugify(title)).filter(|name| !name.is_empty()).unwrap_or_else(|| "todo".into());
    let schedule = values.schedule();
    let mut frontmatter = Fields::new();
    frontmatter.insert("title".into(), title.into());
    frontmatter.insert("status".into(), values.status.clone().unwrap_or_else(|| "ready".into()).into());
    if !schedule.is_empty() {
        frontmatter.insert("schedule".into(), Value::Object(schedule));
    }
    if let Some(assignee) = &values.assignee {
        frontmatter.insert("assignee".into(), assignee.clone().into());
    }
    if let Some(owner) = &values.owner {
        frontmatter.insert("owner".into(), owner.clone().into());
    }
    Item {
        path: join(folder, &name),
        name,
        item_type: "todo".into(),
        entry_kind: EntryKind::Directory,
        target_path: None,
        title: Some(title.into()),
        frontmatter,
        link: None,
        assignee: values.assignee.as_ref().map(|uri| LinkedItem { uri: uri.clone(), target: None, title: None }),
        review_link: None,
        link_items: vec![],
        owner: values.owner.clone(),
        activity_at: Some(Some(chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true))),
        touched_at: Some(Some(chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true))),
        opened_at: None,
        latest_comment: Some(None),
        decision: None,
        open_decisions: None,
        has_children: false,
        editable_source: true,
    }
}

impl Engine {
    /// Fills the empty fields of a todo made in `view` and decides whether it fits the view's query, by checking the todo as it would sit in its destination with the query's own matching. A todo with a query fills and relocates nothing.
    fn plan_todo_in_view(&self, view: &ViewContext, title: &str, todo_parent: &str, clock: &QueryClock) -> Result<Option<ViewPlan>> {
        let host = match &view.query_path {
            Some(path) => self.backed(path).ok().flatten().map(|backed| backed.item),
            None => None,
        };
        if host.as_ref().is_some_and(|host| host.item_type == "todo") {
            return Ok(None);
        }
        let query = match host.as_ref().filter(|host| has_query(host)) {
            Some(host) => Some((host.path.clone(), Query::parse(host.frontmatter.get("query").and_then(Value::as_str).unwrap_or_default())?)),
            None => None,
        };
        let predicates = query.as_ref().map_or(&[][..], |(_, query)| &query.predicates[..]);
        let fill = view_fill(predicates, view.group.as_ref(), clock)?;
        let Some((query_path, query)) = &query else { return Ok(Some(ViewPlan { fill: fill.values, placement: None })) };
        let folder = fill.values.folder.clone().unwrap_or_else(|| todo_parent.to_string());
        let group_unwritable = view.group.as_ref().is_some_and(|group| fill.unwritable.contains(&format!("group {}", group.field)));
        let candidate = candidate_todo(&folder, title, &fill.values);
        let relations = self.relations(query).unwrap_or_else(|_| Relations::default());
        let fits = !group_unwritable && Matcher::new(query, &relations, clock)?.matches(&Subject::of(&candidate, None))?;
        Ok(Some(ViewPlan { placement: fits.then(|| (query_path.clone(), folder)), fill: fill.values }))
    }

    /// Creates a todo, filling its empty fields from the view it is made in and, when it fits that view's query, creating it in the Todos destination as a result placed beside its anchor (QRY-13, QRY-14).
    pub fn create_todo_in_view(&self, mut input: CreateInput, view: Option<&ViewContext>, todo_parent: &str, time_zone: Option<&str>) -> Result<Item> {
        let clock = query_clock(input.as_of.as_deref(), time_zone)?;
        if input.as_of.is_none() && time_zone.is_some() {
            input.as_of = Some(clock.today()?.to_string());
        }
        let own = view.is_none_or(|view| view.query_path.as_deref().is_none_or(|path| path == input.parent_path));
        let plan = match view.filter(|_| own) {
            Some(view) => self.plan_todo_in_view(view, &input.title, todo_parent, &clock)?,
            None => None,
        };
        if let Some(plan) = &plan {
            let fields = input.fields.get_or_insert_with(Fields::new);
            let keeps_status = fields.get("status").and_then(Value::as_str).is_some_and(|status| !status.is_empty() && status != "ready");
            if let (false, Some(status)) = (keeps_status, &plan.fill.status) {
                fields.insert("status".into(), status.clone().into());
            }
            let schedule = plan.fill.schedule();
            if fields.get("schedule").is_none_or(Value::is_null) && !schedule.is_empty() {
                fields.insert("schedule".into(), Value::Object(schedule));
            }
            for (key, value) in [("assignee", &plan.fill.assignee), ("owner", &plan.fill.owner)] {
                if let (true, Some(value)) = (fields.get(key).is_none_or(Value::is_null), value) {
                    fields.insert(key.into(), value.clone().into());
                }
            }
        }
        if let Some(fields) = input.fields.take() {
            const ORDER: [&str; 10] = ["status", "schedule", "blocked", "review", "assignee", "owner", "next", "url", "links", "reminder"];
            let mut ordered = Fields::new();
            for key in ORDER {
                if let Some(value) = fields.get(key) {
                    ordered.insert(key.into(), value.clone());
                }
            }
            for (key, value) in fields {
                ordered.entry(key).or_insert(value);
            }
            input.fields = Some(ordered);
        }
        let anchor = input.placement.clone();
        let Some((query_path, folder)) = plan.and_then(|plan| plan.placement) else { return self.create(input) };
        input.parent_path = folder;
        input.create_parent = true;
        input.placement = Placement { relative_to: None, position: Some(Position::End) };
        let created = self.create(input)?;
        self.index_refresh(&[created.path.clone()])?;
        let position = match (anchor.position, &anchor.relative_to) {
            (Some(Position::Top), _) => Position::Top,
            (Some(Position::Above), Some(_)) => Position::Above,
            (_, Some(_)) => Position::Below,
            _ => Position::End,
        };
        let placement = Placement { relative_to: anchor.relative_to, position: Some(position) };
        let dates = super::Clock { as_of: clock.context().as_of.clone(), time_zone: clock.context().time_zone.clone() };
        self.reorder_items(ReorderHost::Query, &query_path, &[created.path.clone()], &placement, &dates)?;
        self.get(&created.path)
    }
}

/// `writtenSchedule`: the schedule an explicit write to `by` or `from` leaves on top of an existing one, with From never later than By (SCH-01).
fn written_schedule(existing: &Fields, values: &FillValues) -> Fields {
    let text = |key: &str| existing.get(key).and_then(Value::as_str).filter(|value| !value.is_empty()).map(str::to_string);
    let (mut from, mut by) = (values.from.clone().or_else(|| text("from")), values.by.clone().or_else(|| text("by")));
    if let (Some(start), Some(end)) = (&from, &by) {
        if start > end {
            if values.by.is_some() {
                from = by.clone();
            } else {
                by = from.clone();
            }
        }
    }
    let mut schedule = Fields::new();
    for (key, value) in [("from", from), ("by", by)] {
        if let Some(value) = value {
            schedule.insert(key.into(), value.into());
        }
    }
    schedule
}

/// `readSchedule`: the parts of a stored schedule the clients know, in their order.
fn read_schedule(stored: Option<&Value>) -> Fields {
    let mut schedule = Fields::new();
    let Some(Value::Object(stored)) = stored else { return schedule };
    for key in ["from", "by", "repeat", "description"] {
        if let Some(value) = stored.get(key).filter(|value| value.as_str().is_some_and(|text| !text.is_empty())) {
            schedule.insert(key.into(), value.clone());
        }
    }
    if let Some(count) = stored.get("laterCount").filter(|count| count.is_number()) {
        schedule.insert("laterCount".into(), count.clone());
    }
    schedule
}

impl Engine {
    /// `/view/drop`: rows dropped on a group of a grouped page get the group's value written (a status, a date, an assignee or owner, or a folder to move into) and are placed as one action (QRY-13).
    #[allow(clippy::too_many_arguments)]
    pub fn view_drop(&self, paths: &[String], group: &ViewGroup, host_kind: ReorderHost, host_path: &str, placement: &Placement, clock: &Clock, lookup: &dyn ReferenceLookup) -> Result<Vec<String>> {
        let values = group_values(group).ok_or_else(|| invalid(format!("A {} group's value cannot be written", group.field)))?;
        if self.backed(host_path)?.is_some_and(|host| host.item.item_type == "todo" && has_query(&host.item)) {
            return Err(invalid("A todo's groups only arrange its listing, so rows cannot be dropped on them"));
        }
        let dates = query_clock(clock.as_of.as_deref(), clock.time_zone.as_deref())?;
        let as_of = Some(clock.as_of.clone().map_or_else(|| dates.today().map(|today| today.to_string()), Ok)?);
        let clock = Clock { as_of, time_zone: clock.time_zone.clone() };
        let mut selected: Vec<String> = vec![];
        for path in paths {
            if !selected.contains(path) {
                selected.push(path.clone());
            }
        }
        if let Some(folder) = &values.folder {
            for path in &selected {
                self.refuse_move_into(path, folder)?;
            }
        }
        for path in &selected {
            if let Some(folder) = &values.folder {
                self.move_item(path, folder, &Placement { relative_to: None, position: Some(Position::End) }, lookup)?;
                continue;
            }
            let item = self.get(path)?;
            if item.item_type != "todo" {
                continue;
            }
            let mut patch = Fields::new();
            if let Some(status) = values.status.as_ref().filter(|status| *status != "done") {
                patch.insert("status".into(), status.clone().into());
            }
            if values.by.is_some() || values.from.is_some() {
                let existing = read_schedule(item.frontmatter.get("schedule"));
                let mut schedule = existing.clone();
                for (key, value) in written_schedule(&existing, &values) {
                    schedule.insert(key, value);
                }
                patch.insert("schedule".into(), Value::Object(schedule));
            }
            for (key, value) in [("assignee", &values.assignee), ("owner", &values.owner)] {
                if let Some(value) = value {
                    patch.insert(key.into(), value.clone().into());
                }
            }
            if !patch.is_empty() {
                self.update_todo(path, &patch, &clock, lookup)?;
            }
            if values.status.as_deref() == Some("done") {
                self.complete(path, true, clock.as_of.as_deref(), clock.time_zone.as_deref())?;
            }
        }
        if values.folder.is_none() {
            self.index_refresh(&selected)?;
            let placed: Vec<String> = match host_kind {
                ReorderHost::Query => {
                    let layout = self.query_layout(host_path, &dates)?.ok_or_else(|| invalid(format!("Item is not a query: {host_path}")))?;
                    selected.iter().filter(|path| layout.results.contains(path) || path.rfind('/').map(|index| &path[..index]) == Some(host_path)).cloned().collect()
                }
                ReorderHost::Listing => selected.clone(),
            };
            if !placed.is_empty() {
                self.reorder_items(host_kind, host_path, &placed, placement, &clock)?;
            }
        }
        Ok(selected)
    }
}
