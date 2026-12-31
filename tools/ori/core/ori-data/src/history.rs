//! Undo and redo. A `History` is an in-memory value a host owns (one per client session): the steps its `Engine::apply_in` calls
//! recorded, as effects (`mutations::Effect`) with the state before and after. `Engine::undo` reverses the latest step's effects,
//! newest first, each only if its target is still as the step left it (compare-and-set); one that is not is reported as a
//! conflict and left alone, and so is everything that depended on an entry that could not be reversed. What was reversed becomes
//! the redo step. Nothing is stored on disk, as in the TypeScript server (UND-01).

use crate::engine::io;
use crate::model::*;
use crate::mutations::{Effect, NoReferences};
use crate::Engine;
use serde::Serialize;
use serde_json::Value;
use crate::trash::TrashContext;
use std::collections::HashMap;
use std::fs;
use std::path::Path;

struct Step {
    id: u64,
    label: String,
    effects: Vec<Effect>,
    residual: Vec<String>,
}

#[derive(Default)]
pub struct History {
    undo: Vec<Step>,
    redo: Vec<Step>,
    next_id: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct StepInfo {
    pub id: u64,
    pub label: String,
}

/// The steps Undo and Redo would act on, the next one first.
#[derive(Debug, Clone, Serialize)]
pub struct HistoryList {
    pub undo: Vec<StepInfo>,
    pub redo: Vec<StepInfo>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Conflict {
    pub effect: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryResult {
    pub label: String,
    pub direction: &'static str,
    /// The step that was reversed, and the one that reverses it again (`None` when nothing of it applied).
    pub step: u64,
    pub next: Option<u64>,
    pub applied: Vec<String>,
    pub conflicts: Vec<Conflict>,
    pub residual_effects: Vec<String>,
    pub changed_paths: Vec<String>,
}

impl History {
    pub fn new() -> History {
        History::default()
    }

    /// Steps are receipts: any of them can be reversed while its effects are as it left them, and a step stays until it is reversed or released. A host with one stack of steps calls `discard_redo` after each new change.
    pub(crate) fn record(&mut self, label: String, effects: Vec<Effect>, residual: Vec<String>) {
        if effects.is_empty() {
            return;
        }
        let id = self.take_id();
        self.undo.push(Step { id, label, effects, residual });
    }

    /// Adds one more save of a file to the last step, if that step is the file's save before it, and answers whether it did.
    pub(crate) fn extend(&mut self, effects: &[Effect]) -> bool {
        let [Effect::File { path, before, after, reference: false }] = effects else { return false };
        let Some([Effect::File { path: last_path, after: last_after, reference: false, .. }]) = self.undo.last_mut().map(|step| step.effects.as_mut_slice()) else { return false };
        if last_path != path || last_after != before { return false; }
        *last_after = after.clone();
        true
    }

    /// Changes whenever a step is recorded or reversed.
    pub fn version(&self) -> u64 {
        self.next_id
    }

    /// A new change discards the steps Redo could have reapplied.
    pub fn discard_redo(&mut self) {
        self.redo.clear();
    }

    /// Forgets steps, as a client releases the receipts of a step it no longer offers.
    pub fn release(&mut self, ids: &[u64]) {
        self.undo.retain(|step| !ids.contains(&step.id));
        self.redo.retain(|step| !ids.contains(&step.id));
    }

    fn take_id(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }

    pub fn list(&self) -> HistoryList {
        let info = |steps: &[Step]| steps.iter().rev().map(|step| StepInfo { id: step.id, label: step.label.clone() }).collect();
        HistoryList { undo: info(&self.undo), redo: info(&self.redo) }
    }
}

struct MetaPlan {
    content: Option<Vec<u8>>,
    current: Option<Vec<u8>>,
    applied: Vec<String>,
    conflicts: Vec<Conflict>,
}

struct Reversed {
    inverse: Option<Effect>,
    applied: Vec<String>,
    conflicts: Vec<Conflict>,
}

fn basename(path: &str) -> &str {
    let name = path.rsplit('/').next().unwrap_or(path);
    if name.is_empty() { "workspace root" } else { name }
}

fn directory_of_metadata(path: &str) -> &str {
    let directory = path.strip_suffix("/.ori/meta.json").or_else(|| path.strip_suffix("/.ori.json")).unwrap_or("");
    basename(directory)
}

fn metadata_directory(path: &str) -> &str {
    path.strip_suffix("/.ori/meta.json").or_else(|| path.strip_suffix("/.ori.json")).unwrap_or("")
}

/// A metadata key is its own change in the history, labelled as the TypeScript history does: `directory order`, `item display`, else `<directory>:<field>`.
fn field_label(path: &str, key: &str) -> String {
    if is_settings(path) {
        return format!("setting {key}");
    }
    match key {
        "order" => "directory order".to_string(),
        "display" => "item display".to_string(),
        _ => format!("{}:{key}", metadata_directory(path)),
    }
}

fn field_reason(key: &str) -> String {
    match key {
        "order" => "Directory order changed elsewhere".to_string(),
        "display" => "Item display changed elsewhere".to_string(),
        _ => format!("Field {key} changed elsewhere"),
    }
}

/// The keys a metadata change touched, in the order they were written (`id` is identity, not a change).
/// Settings are undone a setting at a time, and the OpenCode servers are one of them although the file nests them: `flat` lifts them to `opencodeServers`, `nested` puts them back.
fn flat_settings(mut fields: Fields) -> Fields {
    let servers = fields.get_mut("integrations").and_then(Value::as_object_mut).and_then(|integrations| integrations.get_mut("opencode")).and_then(Value::as_object_mut).and_then(|opencode| opencode.shift_remove("servers"));
    if let Some(servers) = servers {
        fields.insert("opencodeServers".into(), servers);
    }
    fields
}

fn nested_settings(mut fields: Fields) -> Fields {
    if let Some(servers) = fields.shift_remove("opencodeServers") {
        if let Some(opencode) = fields.get_mut("integrations").and_then(Value::as_object_mut).and_then(|integrations| integrations.get_mut("opencode")).and_then(Value::as_object_mut) {
            let mut next = Fields::new();
            next.insert("servers".into(), servers);
            next.extend(std::mem::take(opencode));
            *opencode = next;
        }
    }
    fields
}

fn changed_keys(path: &str, before: &Option<Vec<u8>>, after: &Option<Vec<u8>>) -> Vec<String> {
    let read = |bytes: &Option<Vec<u8>>| {
        let fields = bytes.as_deref().and_then(object).unwrap_or_default();
        if is_settings(path) { flat_settings(crate::mutations::parsed_settings(&fields)) } else { fields }
    };
    let (earlier, later) = (read(before), read(after));
    let mut keys: Vec<&String> = earlier.keys().collect();
    keys.extend(later.keys().filter(|key| !earlier.contains_key(*key)));
    keys.into_iter().filter(|key| *key != "id" && earlier.get(*key) != later.get(*key)).cloned().collect()
}

/// The entries a slot list puts before and after `name`, skipping query-result slots (`/path`).
fn nearest<'a>(slots: &'a [String], name: &str) -> (Option<&'a String>, Option<&'a String>) {
    let entries: Vec<&String> = slots.iter().filter(|slot| !slot.starts_with('/')).collect();
    match entries.iter().position(|slot| *slot == name) {
        Some(at) => (at.checked_sub(1).map(|at| entries[at]), entries.get(at + 1).copied()),
        None => (None, None),
    }
}

/// Whether `name`, placed by a step that left the order `after`, is still between the neighbours it had there (the TypeScript history's rule for reversing a move or reorder).
fn between_neighbours(after: &[String], present: &[String], name: &str) -> bool {
    let index = |slot: &String| present.iter().position(|candidate| candidate == slot);
    let Some(at) = index(&name.to_string()) else { return true };
    let (previous, next) = nearest(after, name);
    !(previous.and_then(index).is_some_and(|previous| at <= previous) || next.and_then(index).is_some_and(|next| at >= next))
}

fn order_slots(value: Option<&Value>) -> Option<Vec<String>> {
    value.map_or(Some(vec![]), |value| value.as_array()?.iter().map(|slot| slot.as_str().map(str::to_string)).collect())
}

/// Takes a step's change to a directory's `order` back inside an order that moved on: the slots the step added go, each slot it removed returns after the neighbour it had (else before the next one) that is still there, and each entry it placed (`placed`) returns before the next neighbour it had if that is still there, else after the previous one, else to the end, unless it is no longer between the neighbours the step gave it. A step that only rearranged slots it did not place has nothing to merge.
fn merge_order(before: Option<&Value>, after: Option<&Value>, present: Option<&Value>, placed: &[String]) -> std::result::Result<Option<Vec<String>>, String> {
    let (Some(before), Some(after), Some(present)) = (order_slots(before), order_slots(after), order_slots(present)) else { return Ok(None) };
    let removed: Vec<&String> = before.iter().filter(|slot| !after.contains(slot)).collect();
    let added: Vec<&String> = after.iter().filter(|slot| !before.contains(slot)).collect();
    let movers: Vec<&String> = before.iter().filter(|slot| placed.contains(slot) && after.contains(slot) && nearest(&before, slot) != nearest(&after, slot)).collect();
    if removed.is_empty() && added.is_empty() && movers.is_empty() {
        return Ok(None);
    }
    if movers.iter().any(|mover| !between_neighbours(&after, &present, mover)) {
        return Err("Entry was reordered elsewhere".into());
    }
    let mut merged: Vec<String> = present.into_iter().filter(|slot| !added.contains(&slot)).collect();
    for slot in removed {
        if merged.contains(slot) {
            continue;
        }
        let Some(index) = before.iter().position(|candidate| candidate == slot) else { return Ok(None) };
        let after_previous = before[..index].iter().rev().find_map(|neighbour| merged.iter().position(|candidate| candidate == neighbour)).map(|at| at + 1);
        let before_next = before[index + 1..].iter().find_map(|neighbour| merged.iter().position(|candidate| candidate == neighbour));
        merged.insert(after_previous.or(before_next).unwrap_or(merged.len()), slot.clone());
    }
    for mover in movers {
        let Some(at) = merged.iter().position(|slot| slot == mover) else { continue };
        merged.remove(at);
        let (previous, next) = nearest(&before, mover);
        let position = |neighbour: Option<&String>| neighbour.and_then(|neighbour| merged.iter().position(|slot| slot == neighbour));
        let at = position(next).or_else(|| position(previous).map(|at| at + 1)).unwrap_or(merged.len());
        merged.insert(at, mover.clone());
    }
    Ok(Some(merged))
}

fn labels(effect: &Effect) -> Vec<String> {
    match effect {
        Effect::Meta { path, before, after, .. } => {
            let keys = changed_keys(path, before, after);
            if keys.is_empty() { vec![label(effect)] } else { keys.iter().map(|key| field_label(path, key)).collect() }
        }
        Effect::File { path, before, after, .. } if is_settings(path) => {
            let keys = changed_keys(path, before, after);
            if keys.is_empty() { vec![label(effect)] } else { keys.iter().map(|key| format!("setting {key}")).collect() }
        }
        _ => vec![label(effect)],
    }
}

fn is_settings(path: &str) -> bool {
    path == ".ori/settings.json"
}

fn label(effect: &Effect) -> String {
    match effect {
        Effect::Appeared { path, .. } | Effect::Vanished { path, .. } if crate::text::is_comment_path(path) => "comment".to_string(),
        Effect::Appeared { path, .. } | Effect::Vanished { path, .. } => basename(path).to_string(),
        Effect::Moved { from, .. } => basename(from).to_string(),
        Effect::File { reference: true, .. } => "reference source".to_string(),
        Effect::File { path, .. } => format!("{} text", basename(path)),
        Effect::Meta { path, .. } => format!("{} fields", directory_of_metadata(path)),
        Effect::Link { path, .. } => format!("link {}", basename(path)),
        Effect::Dir { path, .. } => format!("folder {}", basename(path)),
    }
}

fn reason(error: impl ToString) -> String {
    error.to_string()
}

fn object(bytes: &[u8]) -> Option<Fields> {
    match serde_json::from_slice::<Value>(bytes) {
        Ok(Value::Object(fields)) => Some(fields),
        _ => None,
    }
}

impl Engine {
    /// Reverses the step at the top of the undo stack; `None` when there is nothing to undo.
    pub fn undo(&self, history: &mut History) -> Result<Option<HistoryResult>> {
        self.walk_history(history, true, None)
    }

    /// Reapplies the step at the top of the redo stack; `None` when there is nothing to redo.
    pub fn redo(&self, history: &mut History) -> Result<Option<HistoryResult>> {
        self.walk_history(history, false, None)
    }

    /// Reverses the undo step `id`, whatever was recorded after it.
    pub fn undo_step(&self, history: &mut History, id: u64) -> Result<HistoryResult> {
        self.walk_history(history, true, Some(id))?.ok_or_else(|| Error::NotFound(format!("Unknown history step: {id}")))
    }

    pub fn redo_step(&self, history: &mut History, id: u64) -> Result<HistoryResult> {
        self.walk_history(history, false, Some(id))?.ok_or_else(|| Error::NotFound(format!("Unknown history step: {id}")))
    }

    /// Takes back what a mutation did before it failed, as Undo would, so a command that cannot apply changes nothing (the interaction model's rule). Returns the paths the reversal wrote.
    pub(crate) fn roll_back(&self, effects: Vec<Effect>) -> Vec<String> {
        self.begin_recording();
        self.reverse_step(&Step { id: 0, label: String::new(), effects, residual: vec![] });
        self.end_recording().paths
    }

    /// Refuses a step whose reversal would write an old-format todo, before any of it is reversed; the step is dropped, so Undo goes on to older ones.
    fn refuse_reversal(&self, effect: &Effect) -> Result<()> {
        match effect {
            Effect::Meta { path, before, .. } | Effect::File { path, before, .. } => {
                for content in before.iter().chain(self.current_bytes(path).iter()) {
                    self.refuse_todo_write(path, content)?;
                }
                if crate::text::is_comment_path(path) {
                    self.refuse_in_todo(&self.absolute(&crate::text::comment_directory_path(path)))?;
                }
                Ok(())
            }
            Effect::Moved { from, to, .. } => {
                self.refuse_in_todo(&self.absolute(crate::mutations::parent_item_path(from)))?;
                self.refuse_arrival(&self.absolute(to), from)
            }
            Effect::Vanished { id, path, .. } => {
                let Some(trash_path) = self.trash_record(id).ok().and_then(|record| record.trash_path) else { return Ok(()) };
                self.refuse_in_todo(&self.absolute(crate::mutations::parent_item_path(path)))?;
                self.refuse_arrival(&self.absolute(&trash_path), path)
            }
            Effect::Appeared { .. } | Effect::Link { .. } | Effect::Dir { .. } => Ok(()),
        }
    }

    fn walk_history(&self, history: &mut History, undo: bool, id: Option<u64>) -> Result<Option<HistoryResult>> {
        let steps = if undo { &mut history.undo } else { &mut history.redo };
        let index = match id {
            Some(id) => steps.iter().position(|step| step.id == id),
            None => steps.len().checked_sub(1),
        };
        let Some(step) = index.map(|index| steps.remove(index)) else { return Ok(None) };
        let _writing = self.write_lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if self.todos_moved() {
            step.effects.iter().try_for_each(|effect| self.refuse_reversal(effect))?;
        }
        self.begin_recording();
        let (applied, conflicts, inverses) = self.reverse_step(&step);
        let recorded = self.end_recording();
        self.refresh_index(&recorded.paths);
        let next = (!inverses.is_empty()).then(|| {
            let id = history.take_id();
            let next = Step { id, label: step.label.clone(), effects: inverses, residual: step.residual.clone() };
            if undo { history.redo.push(next) } else { history.undo.push(next) }
            id
        });
        Ok(Some(HistoryResult { label: step.label, direction: if undo { "undo" } else { "redo" }, step: step.id, next, applied, conflicts, residual_effects: step.residual, changed_paths: recorded.paths }))
    }

    fn reverse_step(&self, step: &Step) -> (Vec<String>, Vec<Conflict>, Vec<Effect>) {
        // Entries are checked first, all against the state the step left. Everything else is checked when its turn comes, because
        // its path is where the entry was when the effect happened, which is true only once the later effects were reversed.
        let mut failed: Vec<Option<String>> = step.effects.iter().map(|effect| if effect.is_structural() { self.check_effect(effect, &step.effects).err().or_else(|| self.reordered_since(step, effect)) } else { None }).collect();
        if failed.iter().any(Option::is_some) {
            for (effect, failure) in step.effects.iter().zip(failed.iter_mut()) {
                if !effect.is_structural() {
                    *failure = Some("Its target placement could not be reversed".into());
                }
            }
        }
        let mut contexts = HashMap::new();
        for (effect, failure) in step.effects.iter().zip(&failed) {
            if let (Effect::Appeared { path, .. }, None) = (effect, failure) {
                if let Ok(context) = self.trash_context(path) {
                    contexts.insert(path.clone(), context);
                }
            }
        }
        let (mut applied, mut conflicts, mut inverses, mut dependents) = (vec![], vec![], vec![], vec![]);
        for (index, effect) in step.effects.iter().enumerate().rev() {
            let name = label(effect);
            if let Some(why) = &failed[index] {
                (if effect.is_structural() { &mut conflicts } else { &mut dependents }).push(Conflict { effect: name, reason: why.clone() });
                continue;
            }
            if let Some(why) = (!effect.is_structural()).then(|| self.check_effect(effect, &step.effects).err()).flatten() {
                conflicts.extend(self.conflicts_of(effect, name, why));
                continue;
            }
            match self.reverse_effect(effect, &contexts) {
                Ok(done) => {
                    conflicts.extend(done.conflicts);
                    if let Some(inverse) = done.inverse {
                        applied.extend(if done.applied.is_empty() { labels(effect) } else { done.applied });
                        inverses.push(inverse);
                    }
                }
                Err(why) => conflicts.extend(self.conflicts_of(effect, name, why)),
            }
        }
        conflicts.extend(dependents);
        for inverse in inverses.iter_mut() {
            match inverse {
                Effect::Appeared { path, signature, .. } => *signature = self.signature(path),
                _ => {}
            }
        }
        (applied, conflicts, inverses)
    }

    /// A moved entry whose place among its new siblings was changed since: the TypeScript history does not move it back ("Entry was reordered elsewhere").
    fn reordered_since(&self, step: &Step, effect: &Effect) -> Option<String> {
        let Effect::Moved { to, .. } = effect else { return None };
        let directory = to.rsplit_once('/').map_or("", |(directory, _)| directory);
        step.effects.iter().find_map(|candidate| match candidate {
            Effect::Meta { path, after, .. } if metadata_directory(path) == directory => {
                let (after, present) = (object(after.as_deref()?)?.get("order").and_then(|order| order_slots(Some(order)))?, object(&self.current_bytes(path)?)?.get("order").and_then(|order| order_slots(Some(order)))?);
                (after != present && !between_neighbours(&after, &present, basename(to))).then(|| "Entry was reordered elsewhere".to_string())
            }
            _ => None,
        })
    }

    /// A refused metadata change reports each of its fields; any other refusal is one conflict.
    fn conflicts_of(&self, effect: &Effect, name: String, why: String) -> Vec<Conflict> {
        match effect {
            Effect::Meta { path, before, after, placed } => match self.meta_plan(path, before, after, placed) {
                Err(refused) => refused,
                Ok(_) => vec![Conflict { effect: name, reason: why }],
            },
            Effect::File { path, .. } if is_settings(path) => labels(effect)
                .into_iter()
                .map(|effect| Conflict { reason: effect.strip_prefix("setting ").map_or_else(|| why.clone(), |key| format!("The {key} setting changed elsewhere")), effect })
                .collect(),
            _ => vec![Conflict { effect: name, reason: why }],
        }
    }

    fn current_bytes(&self, path: &str) -> Option<Vec<u8>> {
        fs::read(self.absolute(path)).ok()
    }

    fn current_link(&self, path: &str) -> Option<String> {
        fs::read_link(self.absolute(path)).ok().map(|target| target.to_string_lossy().to_string())
    }

    fn present(&self, path: &str) -> bool {
        fs::symlink_metadata(self.absolute(path)).is_ok()
    }

    /// Whether the effect's target is still as the step left it, without changing anything.
    fn check_effect(&self, effect: &Effect, step: &[Effect]) -> std::result::Result<(), String> {
        match effect {
            Effect::Appeared { path, shape, signature, .. } => match self.shape(path) {
                None => Err("Entry moved elsewhere".into()),
                Some(found) if !shape.is_empty() && found != *shape => Err("Entry identity or location changed elsewhere".into()),
                Some(_) if !signature.is_empty() && self.signature(path) != *signature => Err("Entry contents changed elsewhere".into()),
                Some(_) => Ok(()),
            },
            Effect::Vanished { id, path, .. } => match self.restore_preflight(id, path, false).map(|_| ()).map_err(reason) {
                Err(why) if why.contains("occupied") && step.iter().any(|other| matches!(other, Effect::Moved { to, .. } if to == path)) => Ok(()),
                other => other,
            },
            Effect::Moved { from, to, .. } => {
                if !self.present(to) {
                    Err("Entry moved elsewhere".into())
                } else if self.present(from) && !step.iter().any(|other| matches!(other, Effect::Appeared { path, .. } if path == from)) {
                    Err(format!("{from} is occupied"))
                } else {
                    Ok(())
                }
            }
            Effect::File { path, after, .. } => if self.current_bytes(path) == *after { Ok(()) } else { Err(format!("{} changed elsewhere", basename(path))) },
            Effect::Link { path, after, .. } => if self.current_link(path) == *after { Ok(()) } else { Err(format!("{} changed elsewhere", basename(path))) },
            Effect::Meta { path, before, after, placed } => self.meta_plan(path, before, after, placed).map(|_| ()).map_err(|refused| refused.iter().map(|conflict| conflict.reason.clone()).collect::<Vec<_>>().join("; ")),
            Effect::Dir { path, created: true } => if self.present(path) { Ok(()) } else { Err(format!("{} was removed elsewhere", basename(path))) },
            Effect::Dir { path, created: false } => if self.present(path) { Err(format!("{path} is occupied")) } else { Ok(()) },
        }
    }

    /// The content a metadata file takes when the step's change to it is taken back: all of `before` when the file is as the step left it, else only the keys still as the step left them.
    fn meta_plan(&self, path: &str, before: &Option<Vec<u8>>, after: &Option<Vec<u8>>, placed: &[String]) -> std::result::Result<MetaPlan, Vec<Conflict>> {
        let current = self.current_bytes(path);
        if current == *after {
            let applied = changed_keys(path, before, after).iter().rev().map(|key| field_label(path, key)).collect();
            return Ok(MetaPlan { content: before.clone(), current, applied, conflicts: vec![] });
        }
        let refuse_all = || labels(&Effect::Meta { path: path.to_string(), before: before.clone(), after: after.clone(), placed: vec![] }).into_iter().map(|effect| Conflict { effect, reason: format!("{} changed elsewhere", directory_of_metadata(path)) }).collect::<Vec<_>>();
        let empty = || Some(Fields::new());
        let Some(bytes) = &current else { return Err(refuse_all()) };
        let (Some(mut present), Some(earlier), Some(later)) = (object(bytes), before.as_deref().map_or_else(empty, object), after.as_deref().map_or_else(empty, object)) else { return Err(refuse_all()) };
        let settings = is_settings(path);
        let (earlier, later) = if settings { (flat_settings(crate::mutations::parsed_settings(&earlier)), flat_settings(crate::mutations::parsed_settings(&later))) } else { (earlier, later) };
        if settings {
            present = flat_settings(present);
        }
        let (mut conflicts, mut applied) = (vec![], vec![]);
        for key in changed_keys(path, before, after).into_iter().rev() {
            let (was, became) = (earlier.get(&key), later.get(&key));
            if present.get(&key) != became {
                if key == "order" {
                    match merge_order(was, became, present.get(&key), placed) {
                        Ok(Some(merged)) => {
                            present.insert(key.clone(), Value::Array(merged.into_iter().map(Value::String).collect()));
                            applied.push(field_label(path, &key));
                            continue;
                        }
                        Err(reason) => {
                            conflicts.push(Conflict { effect: field_label(path, &key), reason });
                            continue;
                        }
                        Ok(None) => {}
                    }
                }
                conflicts.push(Conflict { effect: field_label(path, &key), reason: if is_settings(path) { format!("The {key} setting changed elsewhere") } else { field_reason(&key) } });
                continue;
            }
            match was {
                Some(value) => {
                    present.insert(key.clone(), value.clone());
                }
                None => {
                    present.shift_remove(&key);
                }
            }
            applied.push(field_label(path, &key));
        }
        if applied.is_empty() && !conflicts.is_empty() {
            return Err(conflicts);
        }
        Ok(MetaPlan { content: Some(crate::mutations::pretty(&if settings { nested_settings(present) } else { present }).into_bytes()), current, applied, conflicts })
    }

    fn put(&self, path: &str, content: &Option<Vec<u8>>) -> Result<()> {
        let absolute = self.absolute(path);
        match content {
            Some(bytes) => self.write_atomic(&absolute, bytes),
            None => self.remove_file(&absolute).map_err(io),
        }
    }

    fn reverse_effect(&self, effect: &Effect, contexts: &HashMap<String, TrashContext>) -> std::result::Result<Reversed, String> {
        let done = |inverse| Ok(Reversed { inverse: Some(inverse), applied: vec![], conflicts: vec![] });
        match effect {
            Effect::Appeared { path, trash_id, .. } => {
                let link = self.current_link(path);
                let returning = trash_id.as_ref().filter(|id| self.trash_record(id).is_ok_and(|record| record.state == crate::trash::TrashState::Restored));
                let id = match returning {
                    Some(id) => {
                        self.return_to_trash_with(id, path, &NoReferences, false).map_err(reason)?;
                        id.clone()
                    }
                    None => {
                        let removal = self.remove_with(&[path.clone()], "Undo", &NoReferences, false, contexts).map_err(reason)?;
                        match removal.records.first() {
                            Some(record) => record.id.clone(),
                            None => return Err(removal.failures.first().map_or("Entry could not be moved to trash".into(), |failure| failure.error.clone())),
                        }
                    }
                };
                done(Effect::Vanished { id, path: path.clone(), link })
            }
            Effect::Vanished { id, path, link } => {
                self.restore_exact(id, path).map_err(reason)?;
                if let Some(raw) = link.as_ref().filter(|raw| self.current_link(path).as_ref() != Some(raw)) {
                    self.replace_symlink(&self.absolute(path), raw).map_err(reason)?;
                }
                done(Effect::Appeared { path: path.clone(), shape: self.shape(path).unwrap_or_default(), signature: String::new(), trash_id: Some(id.clone()) })
            }
            Effect::Moved { from, to, link } => {
                let (source, destination) = (self.absolute(to), self.absolute(from));
                let current = link.as_ref().and_then(|_| self.current_link(to));
                match link {
                    Some(raw) => {
                        self.make_symlink(raw, &destination).map_err(reason)?;
                        self.remove_file(&source).map_err(reason)?;
                    }
                    None => self.rename_path(&source, &destination).map_err(reason)?,
                }
                done(Effect::Moved { from: to.clone(), to: from.clone(), link: current })
            }
            Effect::File { path, before, after, reference } => {
                self.put(path, before).map_err(reason)?;
                done(Effect::File { path: path.clone(), before: after.clone(), after: before.clone(), reference: *reference })
            }
            Effect::Link { path, before, after } => {
                match before {
                    Some(target) => {
                        if self.present(path) {
                            self.remove_file(&self.absolute(path)).map_err(reason)?;
                        }
                        self.make_symlink(target, &self.absolute(path)).map_err(reason)?;
                    }
                    None => self.remove_file(&self.absolute(path)).map_err(reason)?,
                }
                done(Effect::Link { path: path.clone(), before: after.clone(), after: before.clone() })
            }
            Effect::Meta { path, before, after, placed } => {
                let MetaPlan { content, current, applied, conflicts } = self.meta_plan(path, before, after, placed).map_err(|refused| refused.iter().map(|conflict| conflict.reason.clone()).collect::<Vec<_>>().join("; "))?;
                if content == current {
                    return Ok(Reversed { inverse: None, applied: vec![], conflicts });
                }
                self.put(path, &content).map_err(reason)?;
                Ok(Reversed { inverse: Some(Effect::Meta { path: path.clone(), before: current, after: content, placed: placed.clone() }), applied, conflicts })
            }
            Effect::Dir { path, created } => {
                let absolute = self.absolute(path);
                if *created {
                    let empty = fs::read_dir(&absolute).map(|mut entries| entries.next().is_none()).unwrap_or(true);
                    // A copied todo's own `.ori` and comment folders still hold what the copy brought; the entry's return to trash takes them.
                    let storage = path == ".ori" || path.ends_with("/.ori") || path.ends_with("/.ori/comments") || path.ends_with("/log");
                    if !empty && storage {
                        return Ok(Reversed { inverse: None, applied: vec![], conflicts: vec![] });
                    }
                    if !empty {
                        return Err(format!("{} is not empty", basename(path)));
                    }
                    self.remove_dir(&absolute).map_err(reason)?;
                } else {
                    self.make_dir_all(Path::new(&absolute)).map_err(reason)?;
                }
                done(Effect::Dir { path: path.clone(), created: !created })
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mutations::{Mutation, WalkReferences};
    use std::collections::BTreeMap;

    fn tree(root: &Path) -> BTreeMap<String, String> {
        fn visit(root: &Path, directory: &Path, out: &mut BTreeMap<String, String>) {
            for entry in fs::read_dir(directory).unwrap().flatten() {
                let path = entry.path();
                let relative = path.strip_prefix(root).unwrap().to_string_lossy().to_string();
                if relative == ".ori" {
                    continue;
                }
                if path.is_dir() {
                    out.insert(format!("{relative}/"), String::new());
                    visit(root, &path, out);
                } else {
                    out.insert(relative, fs::read_to_string(&path).unwrap_or_default());
                }
            }
        }
        let mut out = BTreeMap::new();
        visit(root, root, &mut out);
        out
    }

    fn mutation(json: serde_json::Value) -> Mutation {
        serde_json::from_value(json).unwrap()
    }

    #[test]
    fn undo_and_redo_return_the_tree_to_before_and_after_each_step() {
        let root = std::env::temp_dir().join(format!("ori-history-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("a")).unwrap();
        fs::create_dir_all(root.join("b")).unwrap();
        fs::write(root.join("a/f.md"), "see [g](g.md)\n").unwrap();
        fs::write(root.join("a/g.md"), "back to [f](f.md) and [x](../b/x.md)\n").unwrap();
        let engine = Engine::open(&root).unwrap();
        let mut history = History::new();
        let steps = [
            serde_json::json!({ "op": "create", "parentPath": "a", "title": "Plan", "type": "todo", "fields": { "status": "ready" } }),
            serde_json::json!({ "op": "move", "path": "a/f.md", "parentPath": "b" }),
            serde_json::json!({ "op": "rename", "path": "b", "title": "c", "field": "name" }),
            serde_json::json!({ "op": "update-todo", "path": "a/plan", "patch": { "status": "active", "next": "go" } }),
            serde_json::json!({ "op": "add-comment", "path": "a/plan", "body": "hello" }),
            serde_json::json!({ "op": "remove", "paths": ["a/g.md"] }),
        ];
        let mut after = vec![tree(&root)];
        for step in steps {
            engine.apply_in(&mut history, mutation(step), &WalkReferences(&engine)).unwrap();
            after.push(tree(&root));
        }
        assert_eq!(history.list().undo.len(), 6);
        for expected in after.iter().rev().skip(1) {
            let result = engine.undo(&mut history).unwrap().unwrap();
            assert!(result.conflicts.is_empty(), "{:?}", result.conflicts);
            assert_eq!(&tree(&root), expected, "after undoing {}", result.label);
        }
        assert!(engine.undo(&mut history).unwrap().is_none());
        for expected in after.iter().skip(1) {
            let result = engine.redo(&mut history).unwrap().unwrap();
            assert!(result.conflicts.is_empty(), "{:?}", result.conflicts);
            assert_eq!(&tree(&root), expected, "after redoing {}", result.label);
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn redo_of_move_and_leave_links_on_a_symlink_puts_the_link_back_after_moving_the_entry() {
        let root = std::env::temp_dir().join(format!("ori-history-leave-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("a")).unwrap();
        fs::create_dir_all(root.join("b")).unwrap();
        fs::write(root.join("target.md"), "t\n").unwrap();
        std::os::unix::fs::symlink("../target.md", root.join("a/norm.md")).unwrap();
        let engine = Engine::open(&root).unwrap();
        let mut history = History::new();
        engine.apply_in(&mut history, mutation(serde_json::json!({ "op": "move-and-leave-links", "paths": ["a/norm.md"], "parentPath": "b" })), &WalkReferences(&engine)).unwrap();
        let after = tree(&root);
        let undone = engine.undo(&mut history).unwrap().unwrap();
        assert!(undone.conflicts.is_empty(), "{:?}", undone.conflicts);
        let redone = engine.redo(&mut history).unwrap().unwrap();
        assert!(redone.conflicts.is_empty(), "{:?}", redone.conflicts);
        assert_eq!(tree(&root), after);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_step_whose_file_changed_since_is_reported_and_left_alone() {
        let root = std::env::temp_dir().join(format!("ori-history-conflict-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("note.md"), "one\n").unwrap();
        let engine = Engine::open(&root).unwrap();
        let mut history = History::new();
        engine.apply_in(&mut history, mutation(serde_json::json!({ "op": "write-file", "path": "note.md", "body": "two" })), &WalkReferences(&engine)).unwrap();
        fs::write(root.join("note.md"), "three\n").unwrap();
        let result = engine.undo(&mut history).unwrap().unwrap();
        assert_eq!(result.conflicts.len(), 1);
        assert!(result.applied.is_empty());
        assert_eq!(fs::read_to_string(root.join("note.md")).unwrap(), "three\n");
        assert!(engine.redo(&mut history).unwrap().is_none());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn the_saves_of_one_editing_are_one_step() {
        let root = std::env::temp_dir().join(format!("ori-history-saves-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("note.md"), "one\n").unwrap();
        let engine = Engine::open(&root).unwrap();
        let mut history = History::new();
        let mut save = |body: &str, continues: bool| {
            engine.apply_in(&mut history, mutation(serde_json::json!({ "op": "write-file", "path": "note.md", "body": body, "continues": continues })), &WalkReferences(&engine)).unwrap();
            history.list().undo.len()
        };
        assert_eq!([save("two\n", false), save("three\n", true), save("four\n", true)], [1, 1, 1]);
        fs::write(root.join("note.md"), "elsewhere\n").unwrap();
        assert_eq!([save("elsewhere, five\n", true), save("elsewhere, six\n", true)], [2, 2]);
        for left in ["elsewhere\n", "elsewhere\n"] {
            engine.undo(&mut history).unwrap().unwrap();
            assert_eq!(fs::read_to_string(root.join("note.md")).unwrap(), left);
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn an_older_step_is_undone_while_a_later_one_stays_and_redo_names_the_reversal() {
        let root = std::env::temp_dir().join(format!("ori-history-older-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "a1\n").unwrap();
        fs::write(root.join("b.md"), "b1\n").unwrap();
        let engine = Engine::open(&root).unwrap();
        let mut history = History::new();
        for (path, body) in [("a.md", "a2"), ("b.md", "b2")] {
            engine.apply_in(&mut history, mutation(serde_json::json!({ "op": "write-file", "path": path, "body": body })), &WalkReferences(&engine)).unwrap();
        }
        let steps = history.list().undo;
        let older = steps.last().unwrap().id;
        let undone = engine.undo_step(&mut history, older).unwrap();
        assert!(undone.conflicts.is_empty(), "{:?}", undone.conflicts);
        assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "a1\n");
        assert_eq!(fs::read_to_string(root.join("b.md")).unwrap(), "b2");
        assert_eq!(history.list().undo.len(), 1);
        let redone = engine.redo_step(&mut history, undone.next.unwrap()).unwrap();
        assert!(redone.conflicts.is_empty());
        assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "a2");
        assert!(engine.undo_step(&mut history, 99).is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
