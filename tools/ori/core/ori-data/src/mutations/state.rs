//! Workspace state and a directory's listing fields: `.ori/settings.json` (`updateWorkspaceSettings` in `settings.ts`), `.ori/view-state.json`
//! (`view-state.ts`), and a folder's or todo's saved query, sort, group, field order and result order (`updateListingField`, `setFieldOrder`,
//! `removeQuery`, `clearQueryResultOrder`).

use super::{invalid, pretty, string_array};
use crate::engine::{normalize, DEFAULT_FILTER, DEFAULT_HIDDEN};
use crate::model::*;
use crate::query::{validate_field, Query};
use crate::Engine;
use serde_json::{json, Value};
use std::fs;

const DESTINATIONS: [&str; 4] = ["defaultParent", "todoParent", "viewParent", "notesParent"];
const SETTING_FIELDS: [&str; 10] = ["hidden", "filter", "defaultParent", "todoParent", "viewParent", "notesParent", "favourites", "opencodeServers", "ignore", "gitignore"];
const SETTINGS_SHAPE: [&str; 13] = ["hidden", "filter", "globalFilter", "globalFilterPredicates", "defaultParent", "todoParent", "viewParent", "notesParent", "favourites", "ignore", "gitignore", "display", "integrations"];
const VIEW_STATE: &str = ".ori/view-state.json";
const SETTINGS: &str = ".ori/settings.json";

/// `WorkspaceItemPathSchema`: the root, or an exact root-relative path.
fn exact_path(value: &str) -> bool {
    value.is_empty() || (!value.starts_with('/') && !value.contains('\\') && !value.contains('\0') && value.split('/').all(|part| !matches!(part, "" | "." | "..")))
}

fn text_list(value: &Value, trim: bool) -> Result<Vec<String>> {
    let items = value.as_array().ok_or_else(|| invalid("Expected array"))?;
    items
        .iter()
        .map(|item| {
            let text = item.as_str().ok_or_else(|| invalid("Expected string"))?;
            let text = if trim { text.trim() } else { text };
            if text.is_empty() {
                return Err(invalid("String must contain at least 1 character(s)"));
            }
            Ok(text.to_string())
        })
        .collect()
}

fn unique(values: Vec<String>) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    values.into_iter().filter(|value| seen.insert(value.clone())).collect()
}

fn strings(values: Vec<String>) -> Value {
    Value::Array(values.into_iter().map(Value::from).collect())
}

/// What the settings schema reads: its defaults filled in and its known keys in the schema's order, then the keys it does not know.
pub(crate) fn parsed_settings(stored: &Fields) -> Fields {
    let mut out = Fields::new();
    for key in SETTINGS_SHAPE {
        match key {
            "hidden" => drop(out.insert(key.into(), stored.get(key).cloned().unwrap_or_else(|| json!(DEFAULT_HIDDEN)))),
            "defaultParent" => drop(out.insert(key.into(), stored.get(key).cloned().unwrap_or_else(|| json!("")))),
            "integrations" => {
                let integrations = stored.get(key).and_then(Value::as_object).cloned().unwrap_or_default();
                let opencode = integrations.get("opencode").and_then(Value::as_object).cloned().unwrap_or_default();
                let mut parsed = Fields::new();
                parsed.insert("servers".into(), strings(unique(text_list(opencode.get("servers").unwrap_or(&json!([])), true).unwrap_or_default())));
                parsed.insert("connections".into(), opencode.get("connections").cloned().unwrap_or_else(|| json!({})));
                for (name, value) in &opencode {
                    if name != "servers" && name != "connections" {
                        parsed.insert(name.clone(), value.clone());
                    }
                }
                let mut next = Fields::new();
                next.insert("opencode".into(), Value::Object(parsed));
                for (name, value) in &integrations {
                    if name != "opencode" {
                        next.insert(name.clone(), value.clone());
                    }
                }
                out.insert(key.into(), Value::Object(next));
            }
            _ => {
                if let Some(value) = stored.get(key) {
                    out.insert(key.into(), value.clone());
                }
            }
        }
    }
    for (key, value) in stored {
        if !SETTINGS_SHAPE.contains(&key.as_str()) {
            out.insert(key.clone(), value.clone());
        }
    }
    out
}

/// A setting as the resolved settings hold it (`resolveSettings`), for the `expected` check.
fn resolved_setting(parsed: &Fields, field: &str) -> Value {
    let text = |key: &str| parsed.get(key).and_then(Value::as_str);
    match field {
        "hidden" => json!(text("hidden").unwrap_or(DEFAULT_HIDDEN).trim()),
        "filter" => json!(text("filter").or(text("globalFilter")).unwrap_or(DEFAULT_FILTER).trim()),
        "defaultParent" => json!(text("defaultParent").unwrap_or("")),
        "todoParent" | "viewParent" | "notesParent" => json!(text(field).or(text("defaultParent")).unwrap_or("")),
        "favourites" => strings(unique(string_array(parsed.get("favourites")))),
        "opencodeServers" => parsed["integrations"]["opencode"]["servers"].clone(),
        "ignore" => strings(string_array(parsed.get("ignore"))),
        _ => json!(parsed.get("gitignore").and_then(Value::as_bool).unwrap_or(true)),
    }
}

/// A `display` patch: `unread` is `dot`, `label` or `hidden`, `urlWithAssignee` a boolean, and `chips` a presence (`standing`, `quiet` or `hidden`) by chip kind or link provider.
fn display_patch(value: &Value) -> Result<Value> {
    let fields = value.as_object().ok_or_else(|| invalid("Expected object"))?;
    for (key, setting) in fields {
        let valid = match key.as_str() {
            "unread" => setting.as_str().is_some_and(|unread| matches!(unread, "dot" | "label" | "hidden")),
            "urlWithAssignee" => setting.is_boolean(),
            "chips" => setting.as_object().is_some_and(|chips| chips.iter().all(|(chip, presence)| !chip.trim().is_empty() && matches!(presence.as_str(), Some("standing" | "quiet" | "hidden")))),
            other => return Err(invalid(format!("Unrecognized display setting: \"{other}\""))),
        };
        if !valid {
            return Err(invalid(format!("Invalid display setting {key}")));
        }
    }
    Ok(value.clone())
}

/// Sets each key of `patch` in `target`, one level deeper for `nested` (an integration's settings), so a patch never drops a setting it does not name.
fn merge(target: &mut Value, patch: Value, nested: bool) {
    if !target.is_object() {
        *target = json!({});
    }
    for (key, value) in patch.as_object().cloned().unwrap_or_default() {
        if nested {
            merge(&mut target[&key], value, false);
        } else {
            target[&key] = value;
        }
    }
}

impl Engine {
    fn workspace_state(&self, path: &str) -> Fields {
        fs::read_to_string(self.absolute(path)).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok()).and_then(|value| value.as_object().cloned()).unwrap_or_default()
    }

    /// `updateWorkspaceSettings`: the patch merged into `.ori/settings.json` without dropping what the file holds that Ori does not know. `expected` holds the values the caller last saw; any that differ now make it a conflict.
    pub fn update_settings(&self, patch: &Fields, expected: &Fields) -> Result<()> {
        let mut fields = Fields::new();
        for (key, value) in patch {
            let checked = match key.as_str() {
                "hidden" | "filter" => json!(value.as_str().ok_or_else(|| invalid("Expected string"))?),
                "defaultParent" | "todoParent" | "viewParent" | "notesParent" => {
                    let path = value.as_str().filter(|path| exact_path(path)).ok_or_else(|| invalid("Expected an exact root-relative item path"))?;
                    json!(path)
                }
                "favourites" => {
                    let paths = text_list(value, false)?;
                    if paths.iter().any(|path| !exact_path(path)) {
                        return Err(invalid("Expected an exact root-relative item path"));
                    }
                    strings(paths)
                }
                "opencodeServers" | "ignore" => strings(text_list(value, true)?),
                "gitignore" => json!(value.as_bool().ok_or_else(|| invalid("Expected boolean"))?),
                "display" => display_patch(value)?,
                "integrations" => {
                    let sections = value.as_object().ok_or_else(|| invalid("Expected object"))?;
                    if sections.values().any(|section| !section.is_object()) {
                        return Err(invalid("Expected each integration's settings as an object"));
                    }
                    value.clone()
                }
                other => return Err(invalid(format!("Unrecognized key: \"{other}\""))),
            };
            fields.insert(key.clone(), checked);
        }
        for field in ["hidden", "filter"] {
            if let Some(expression) = fields.get(field).and_then(Value::as_str) {
                Query::parse(expression).map_err(|error| invalid(format!("Invalid {field}: {error}")))?;
            }
        }
        for field in DESTINATIONS {
            let Some(path) = fields.get(field).and_then(Value::as_str) else { continue };
            let container = self.backed(path)?.is_some_and(|backed| backed.item.entry_kind == EntryKind::Directory);
            if !container {
                return Err(invalid(format!("Invalid {field} destination: {} is not a container", if path.is_empty() { "workspace root" } else { path })));
            }
        }
        let stored = parsed_settings(&self.workspace_state(SETTINGS));
        for field in SETTING_FIELDS {
            if let Some(before) = expected.get(field) {
                if resolved_setting(&stored, field).to_string() != before.to_string() {
                    return Err(Error::Conflict(format!("The {field} setting changed elsewhere; reload before saving")));
                }
            }
        }
        let mut next = stored;
        for (key, value) in fields {
            if key == "opencodeServers" {
                next["integrations"]["opencode"]["servers"] = value;
            } else if key == "display" || key == "integrations" {
                let nested = key == "integrations";
                merge(next.entry(key).or_insert_with(|| json!({})), value, nested);
            } else {
                next.insert(key, value);
            }
        }
        self.write_atomic(&self.absolute(SETTINGS), pretty(&next).as_bytes())
    }

    /// `/view-state`: the shared disclosure preferences, or the empty state when the file is missing, malformed or contradicts itself.
    pub fn view_state(&self) -> Value {
        let state = self.workspace_state(VIEW_STATE);
        let entries: Vec<Value> = state
            .get("entries")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|entry| entry["path"].as_str().is_some_and(exact_path) && entry["hostPath"].as_str().is_some_and(exact_path) && matches!(entry["hostKind"].as_str(), Some("directory" | "query")))
            .map(|entry| json!({ "hostKind": entry["hostKind"], "hostPath": entry["hostPath"], "path": entry["path"], "expanded": entry["expanded"] == true, "folded": entry["folded"] == true }))
            .collect();
        if entries.iter().any(|entry| entry["expanded"] == true && entry["folded"] == true) {
            return json!({ "version": 1, "entries": [], "collapsedMetadata": [], "expandedMetadata": [] });
        }
        let collapsed = state.get("collapsedMetadata").map(|value| string_array(Some(value))).unwrap_or_default();
        let opened = state.get("expandedMetadata").map(|value| string_array(Some(value))).unwrap_or_default();
        json!({ "version": 1, "entries": entries, "collapsedMetadata": collapsed, "expandedMetadata": opened })
    }

    /// `updateViewState`: sets or clears disclosures (`entries`) and records each metadata block (`metadata`) as opened or closed. Not an undoable step.
    pub fn update_view_state(&self, patch: &Value) -> Result<Value> {
        let flag = |entry: &Value, key: &str| match entry.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Bool(flag)) => Ok(Some(*flag)),
            Some(_) => Err(invalid(format!("Expected boolean: {key}"))),
        };
        if let Some(unknown) = patch.as_object().and_then(|object| object.keys().find(|key| !matches!(key.as_str(), "entries" | "metadata"))) {
            return Err(invalid(format!("Unrecognized key: \"{unknown}\"")));
        }
        let mut entries = vec![];
        for entry in patch["entries"].as_array().into_iter().flatten() {
            let kind = entry["hostKind"].as_str().filter(|kind| matches!(*kind, "directory" | "query")).ok_or_else(|| invalid("Invalid enum value: hostKind"))?;
            let host = entry["hostPath"].as_str().filter(|path| exact_path(path)).ok_or_else(|| invalid("Expected an exact root-relative item path"))?;
            let path = entry["path"].as_str().filter(|path| exact_path(path)).ok_or_else(|| invalid("Expected an exact root-relative item path"))?;
            if path.is_empty() {
                return Err(invalid("Disclosure needs a non-root entry"));
            }
            entries.push((kind.to_string(), host.to_string(), path.to_string(), flag(entry, "expanded")?, flag(entry, "folded")?));
        }
        let mut metadata = vec![];
        for item in patch["metadata"].as_array().into_iter().flatten() {
            let path = item["path"].as_str().filter(|path| exact_path(path)).ok_or_else(|| invalid("Expected an exact root-relative item path"))?;
            metadata.push((path.to_string(), item["expanded"].as_bool().ok_or_else(|| invalid("Expected boolean: expanded"))?));
        }
        let _writing = self.write_lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut state = self.view_state();
        let stored = state["entries"].as_array_mut().unwrap();
        for (kind, host, path, expanded, folded) in entries {
            let index = stored.iter().position(|entry| entry["hostKind"] == kind.as_str() && entry["hostPath"] == host.as_str() && entry["path"] == path.as_str());
            let existing = index.map(|index| stored.remove(index));
            let current = |key: &str| existing.as_ref().is_some_and(|entry| entry[key] == true);
            let (expanded, folded) = (expanded.unwrap_or_else(|| current("expanded")), folded.unwrap_or_else(|| current("folded")));
            if expanded && folded {
                return Err(invalid("A disclosure cannot be expanded and folded at once"));
            }
            if expanded || folded {
                let entry = json!({ "hostKind": kind, "hostPath": host, "path": path, "expanded": expanded, "folded": folded });
                stored.push(entry);
            }
        }
        let mut collapsed = string_array(state.get("collapsedMetadata"));
        let mut opened = string_array(state.get("expandedMetadata"));
        for (path, expanded) in metadata {
            collapsed.retain(|candidate| *candidate != path);
            opened.retain(|candidate| *candidate != path);
            if expanded { opened.push(path) } else { collapsed.push(path) }
        }
        state["collapsedMetadata"] = strings(collapsed);
        state["expandedMetadata"] = strings(opened);
        self.write_atomic(&self.absolute(VIEW_STATE), pretty(state.as_object().unwrap()).as_bytes())?;
        Ok(state)
    }

    /// A moved or renamed path keeps its disclosure state (`remapWorkspacePathStates`): entries, hosts and opened and closed metadata follow it.
    pub(crate) fn remap_view_state(&self, mappings: &[super::PathMapping]) -> Result<()> {
        if !self.absolute(VIEW_STATE).is_file() {
            return Ok(());
        }
        let state = self.view_state();
        let mapping_for = |path: &str| mappings.iter().find(|mapping| path == mapping.old_path || path.starts_with(&format!("{}/", mapping.old_path)));
        let remap = |path: &str, mapping: Option<&super::PathMapping>| match mapping {
            Some(mapping) if mapping.new_path.is_empty() => path[mapping.old_path.len()..].trim_start_matches('/').to_string(),
            Some(mapping) => format!("{}{}", mapping.new_path, &path[mapping.old_path.len()..]),
            None => path.to_string(),
        };
        let mut changed = false;
        let mut entries = vec![];
        for entry in state["entries"].as_array().into_iter().flatten() {
            let (old_path, old_host) = (entry["path"].as_str().unwrap_or_default(), entry["hostPath"].as_str().unwrap_or_default());
            let path_mapping = mapping_for(old_path);
            let path = remap(old_path, path_mapping);
            let moved_entry = path_mapping.is_some_and(|mapping| old_path == mapping.old_path) && old_host == super::parent_item_path(old_path);
            let host = if moved_entry { super::parent_item_path(&path).to_string() } else { remap(old_host, mapping_for(old_host)) };
            changed |= path != old_path || host != old_host;
            let mut next = entry.clone();
            next["path"] = json!(path);
            next["hostPath"] = json!(host);
            entries.push(next);
        }
        let moved = |key: &str| -> (Vec<String>, bool) {
            let paths: Vec<String> = string_array(state.get(key)).iter().map(|path| remap(path, mapping_for(path))).collect();
            let differs = paths != string_array(state.get(key));
            (paths, differs)
        };
        let ((collapsed, collapsed_changed), (opened, opened_changed)) = (moved("collapsedMetadata"), moved("expandedMetadata"));
        changed |= collapsed_changed || opened_changed;
        if changed {
            let next = json!({ "version": 1, "entries": entries, "collapsedMetadata": collapsed, "expandedMetadata": opened });
            self.write_atomic(&self.absolute(VIEW_STATE), pretty(next.as_object().unwrap()).as_bytes())?;
        }
        Ok(())
    }

    fn require_listing_host(&self, path: &str) -> Result<(String, Item)> {
        let path = normalize(path)?;
        let backed = self.backed(&path)?.ok_or_else(|| self.not_found(&path))?;
        if backed.item.entry_kind != EntryKind::Directory {
            return Err(invalid(format!("Item is not a folder or todo: {path}")));
        }
        Ok((path, backed.item))
    }

    /// `updateListingField`: a folder's or todo's saved `query`, `sort` or `group`; empty clears it (a query becomes the empty query).
    pub fn update_listing_field(&self, path: &str, field: &str, value: Option<&str>) -> Result<Item> {
        let (path, _) = self.require_listing_host(path)?;
        let value = value.map(str::trim).filter(|value| !value.is_empty());
        match (field, value) {
            ("query", value) => drop(Query::parse(value.unwrap_or(""))?),
            ("sort", Some(value)) => {
                let name = value.strip_prefix('-').unwrap_or(value);
                if name.is_empty() {
                    return Err(invalid("Sort needs a query field"));
                }
                validate_field(name)?;
            }
            ("group", Some(value)) => crate::query::validate_group(value)?,
            ("sort" | "group", None) => {}
            (other, _) => return Err(invalid(format!("Invalid listing field: {other}"))),
        }
        self.update_container_metadata(&path, |metadata| match value {
            Some(value) => drop(metadata.insert(field.into(), json!(value))),
            None if field == "query" => drop(metadata.insert("query".into(), json!(""))),
            None => drop(metadata.shift_remove(field)),
        })?;
        self.get(&path)
    }

    /// `setFieldOrder`: the order a folder's or todo's drawer lists its fields in (`fieldOrder`; none is no key).
    pub fn set_field_order(&self, path: &str, names: &[String]) -> Result<Item> {
        let (path, _) = self.require_listing_host(path)?;
        let names = unique(names.to_vec());
        self.update_container_metadata(&path, |metadata| {
            metadata.shift_remove("fieldOrder");
            if !names.is_empty() {
                metadata.insert("fieldOrder".into(), strings(names));
            }
        })?;
        self.get(&path)
    }

    fn require_query(&self, path: &str) -> Result<(String, Item)> {
        let path = normalize(path)?;
        let backed = self.backed(&path)?.ok_or_else(|| self.not_found(&path))?;
        let has_query = backed.item.entry_kind == EntryKind::Directory && backed.item.frontmatter.get("query").is_some_and(Value::is_string);
        if !has_query {
            return Err(invalid(format!("Item has no query: {path}")));
        }
        Ok((path, backed.item))
    }

    /// `removeQuery`: drops a folder's or todo's query and its result slots (`/path` keys of `order`).
    pub fn remove_query(&self, path: &str) -> Result<Item> {
        let (path, _) = self.require_query(path)?;
        self.update_container_metadata(&path, |metadata| {
            metadata.shift_remove("query");
            metadata.shift_remove("resultOrder");
            if metadata.get("type").and_then(Value::as_str) == Some("query") {
                metadata.shift_remove("type");
            }
            let order: Vec<String> = string_array(metadata.get("order")).into_iter().filter(|key| !key.starts_with('/')).collect();
            if order.is_empty() {
                metadata.shift_remove("order");
            } else {
                metadata.insert("order".into(), strings(order));
            }
        })?;
        self.get(&path)
    }

    /// `clearQueryResultOrder`: keeps a query's own entries in `order` and drops its result slots.
    pub fn clear_query_result_order(&self, path: &str) -> Result<Item> {
        let (path, _) = self.require_query(path).map_err(|error| match error {
            Error::Invalid(message) => Error::Invalid(message.replace("Item has no query", "Item is not a query")),
            other => other,
        })?;
        self.update_container_metadata(&path, |metadata| {
            let order: Vec<String> = string_array(metadata.get("order")).into_iter().filter(|key| !key.starts_with('/')).collect();
            metadata.insert("order".into(), strings(order));
        })?;
        self.get(&path)
    }
}
