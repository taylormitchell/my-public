//! `/view/remove`: Remove on rows, as one undo step (ORG-04, QRY-12, QRY-13). Each row deletes the link or item it is,
//! and takes away from a query match the fact `ori_view::remove::unmatch` picks, which this reads again from the query.

use super::placement::query_clock;
use super::*;
use crate::query::{has_query, Clock as QueryClock, Matcher, Query, Subject};
use crate::schedule;
use ori_view::remove::{self, Effect, Moving, Outcome, Removal, Unmatch};

impl Engine {
    /// `command` is Remove, or Cut, whose trash records a later Paste moves back out (CLP-08).
    pub fn view_remove(&self, rows: &[Removal], command: &str, targets: Option<&[CapturedTarget]>, clock: &Clock, lookup: &dyn ReferenceLookup) -> Result<Value> {
        let dates = query_clock(clock.as_of.as_deref(), clock.time_zone.as_deref())?;
        let clock = Clock { as_of: Some(clock.as_of.clone().map_or_else(|| dates.today().map(str::to_string), Ok)?), time_zone: clock.time_zone.clone() };
        let deleted: Vec<String> = rows.iter().filter_map(|row| row.delete.clone()).collect();
        if let Some(targets) = targets {
            self.check_targets(&deleted, targets)?;
        }
        for found in rows.iter().filter_map(|row| row.unmatch.as_ref()) {
            self.refuse_in_todo(&self.absolute(&found.path))?;
        }
        let mut outcomes = vec![];
        for row in rows {
            let shown = row.delete.as_deref().or(row.unmatch.as_ref().map(|found| found.path.as_str())).unwrap_or_default();
            let item = self.get(shown)?;
            let mut outcome = Outcome { title: item.title.clone().filter(|title| !title.trim().is_empty()).unwrap_or_else(|| item.name.clone()), effects: vec![], date: None };
            if row.delete.is_some() {
                outcome.effects.push(if row.link { Effect::DeleteLink } else { Effect::DeleteItem });
            }
            if let Some(found) = &row.unmatch {
                match self.unmatch(&found.path, &found.query, &dates, &clock, lookup)? {
                    Some((effect, date)) => {
                        outcome.effects.push(effect);
                        outcome.date = date;
                    }
                    None if row.delete.is_none() => return Err(invalid(format!("Nothing takes {} off {}; it is left in place", outcome.title, found.query))),
                    None => {}
                }
            }
            outcomes.push(outcome);
        }
        let removal = if deleted.is_empty() { crate::trash::Removal { results: vec![], records: vec![], failures: vec![] } } else { self.remove(&deleted, command, lookup)? };
        Ok(serde_json::json!({ "results": removal.results, "failures": removal.failures, "records": removal.records, "outcomes": outcomes, "message": remove::message(&outcomes) }))
    }

    /// `/view/move` (ORI-213): Move as one undo step. Rows inside their page move into `parent_path`; every other row is
    /// linked there, and a query match then loses the fact its query selects it by, as Remove takes it away. Never deletes.
    pub fn view_move(&self, rows: &[Moving], parent_path: &str, placement: &Placement, clock: &Clock, lookup: &dyn ReferenceLookup) -> Result<Value> {
        let dates = query_clock(clock.as_of.as_deref(), clock.time_zone.as_deref())?;
        let clock = Clock { as_of: Some(clock.as_of.clone().map_or_else(|| dates.today().map(str::to_string), Ok)?), time_zone: clock.time_zone.clone() };
        let title = |path: &str| self.get(path).map(|item| item.title.clone().filter(|title| !title.trim().is_empty()).unwrap_or_else(|| if path.is_empty() { "workspace".into() } else { item.name.clone() }));
        let destination = title(parent_path)?;
        for found in rows.iter().filter_map(|row| row.unmatch.as_ref()) {
            self.refuse_in_todo(&self.absolute(&found.path))?;
        }
        let moved: Vec<String> = rows.iter().filter_map(|row| row.moved.clone()).collect();
        let linked: Vec<PasteItem> = rows.iter().filter_map(|row| row.link.as_ref()).map(|path| PasteItem { kind: Some("entry".into()), paste: Some("link".into()), path: Some(path.clone()), target_path: Some(path.clone()), ..PasteItem::default() }).collect();
        let mut parts: Vec<String> = vec![];
        if !moved.is_empty() {
            self.move_many(&moved, parent_path, placement, lookup)?;
        }
        if !linked.is_empty() {
            self.paste_many(parent_path, &linked, placement)?;
        }
        for row in rows {
            let shown = row.moved.as_deref().or(row.link.as_deref()).unwrap_or_default();
            let name = title(row.moved.as_ref().map_or(shown, |_| shown)).unwrap_or_else(|_| shown.rsplit('/').next().unwrap_or(shown).to_string());
            let mut part = if row.moved.is_some() { format!("Moved {name} to {destination}") } else { format!("Linked {name} in {destination}") };
            if let Some(found) = &row.unmatch {
                if let Some((effect, _)) = self.unmatch(&found.path, &found.query, &dates, &clock, lookup)? {
                    part.push_str(&format!(" · {} in {}", effect.label(), title(&found.query)?));
                }
            }
            parts.push(part);
        }
        let message = match parts.as_slice() {
            [one] => one.clone(),
            _ => format!("Moved {} rows to {destination} ({} moved, {} linked)", rows.len(), moved.len(), linked.len()),
        };
        Ok(serde_json::json!({ "message": message }))
    }

    /// Takes away the fact `query`'s query selects `path` by, and answers what it did and, for Later, the date it moved to.
    fn unmatch(&self, path: &str, query: &str, dates: &QueryClock, clock: &Clock, lookup: &dyn ReferenceLookup) -> Result<Option<(Effect, Option<String>)>> {
        let host = self.get(query)?;
        if !has_query(&host) {
            return Err(invalid(format!("Item is not a query: {query}")));
        }
        let expression = host.frontmatter.get("query").and_then(Value::as_str).unwrap_or_default().to_string();
        let item = self.get(path)?;
        let Some(found) = remove::unmatch(&expression, &serde_json::to_value(&item).map_err(|error| invalid(error.to_string()))?) else { return Ok(None) };
        if found.effect == Effect::Later {
            return self.defer(path, &expression, &found, dates, clock, lookup).map(|date| Some((Effect::Later, date)));
        }
        if found.effect == Effect::SetReady {
            let mut patch = Fields::new();
            patch.insert("status".into(), "ready".into());
            self.update_todo(path, &patch, clock, lookup)?;
            return Ok(Some((found.effect, None)));
        }
        let field = remove::cleared_field(&found).ok_or_else(|| invalid(format!("{} clears no field", found.effect.label())))?;
        if found.effect == Effect::RemoveTag {
            let absolute = self.absolute(path);
            let (mut frontmatter, body) = parse_document(&fs::read_to_string(&absolute).map_err(io)?);
            frontmatter.shift_remove(field);
            self.write_atomic(&absolute, serialize_document(&frontmatter, &body).as_bytes())?;
            return Ok(Some((found.effect, None)));
        }
        let mut patch = Fields::new();
        patch.insert(field.into(), Value::Null);
        self.update_todo(path, &patch, clock, lookup)?;
        Ok(Some((found.effect, None)))
    }

    /// Later, then, while the todo still matches, the first date after the predicate's bound; a reminder dated
    /// inside the bound moves the same number of days, as a repeat moves it.
    fn defer(&self, path: &str, expression: &str, found: &Unmatch, dates: &QueryClock, clock: &Clock, lookup: &dyn ReferenceLookup) -> Result<Option<String>> {
        let before = self.get(path)?;
        let anchor = |item: &Item| {
            let state = schedule::schedule_state(item.frontmatter.get("schedule").and_then(Value::as_object));
            state.by.or(state.from)
        };
        let old_anchor = anchor(&before);
        super::todo::schedule_later(self, path, clock.as_of.as_deref())?;
        let query = Query::parse(expression)?;
        let relations = self.relations(&query)?;
        let bound = dates.resolve(&found.value)?;
        let later = self.get(path)?;
        if Matcher::new(&query, &relations, dates)?.matches(&Subject::of(&later, None))? {
            let after = if found.op == "<" { bound.clone() } else { schedule::add_days(&bound, 1)? };
            let current = later.frontmatter.get("schedule").and_then(Value::as_object).cloned().unwrap_or_default();
            let state = schedule::schedule_state(Some(&current));
            let mut next = current.clone();
            match (&state.from, &state.by) {
                (Some(from), Some(by)) if from != by => {
                    next.insert("by".into(), if *from > after { from.clone() } else { after.clone() }.into());
                }
                (Some(_), None) => {
                    next.insert("from".into(), after.clone().into());
                }
                _ => {
                    next.insert("from".into(), after.clone().into());
                    next.insert("by".into(), after.clone().into());
                }
            }
            let mut patch = Fields::new();
            patch.insert("schedule".into(), Value::Object(next));
            self.update_todo(path, &patch, clock, lookup)?;
        }
        let moved = self.get(path)?;
        let new_anchor = anchor(&moved);
        let reminder = moved.frontmatter.get("reminder").and_then(|reminder| reminder.get("at")).and_then(Value::as_str).map(str::to_string);
        if let (Some(at), Some(old), Some(new)) = (reminder, &old_anchor, &new_anchor) {
            let inside = crate::query::parse_instant(&at).map(|ms| dates.local_date(ms)).transpose()?.is_some_and(|day| day <= bound);
            let days = schedule::days_between(old, new)?;
            if inside && days > 0 {
                let mut patch = Fields::new();
                patch.insert("reminder".into(), serde_json::json!({ "at": schedule::advance_reminder(&at, days, clock.time_zone.as_deref())? }));
                self.update_todo(path, &patch, clock, lookup)?;
            }
        }
        Ok(new_anchor)
    }
}
