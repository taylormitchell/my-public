//! The settings form every client draws: the workspace's display settings, the chips each row shows, and the settings each plugin declares (docs/PLUGINS.md), each with the value it holds now. A client draws the sections of `settings_form` and sends `settings_patch` of what the user changed to `/settings/update`.

use crate::plugins::{Plugins, SettingField};
use serde_json::{json, Map, Value};

/// The chip kinds the form lists, in order, with their labels (PRE-04).
const CHIP_KINDS: [(&str, &str); 13] = [
    ("error", "Error"),
    ("review", "Review ask"),
    ("decisions", "Open decisions"),
    ("overdue", "Overdue schedule"),
    ("schedule", "Schedule"),
    ("blocked", "Blocked reason"),
    ("waiting", "Waiting on"),
    ("url", "URL"),
    ("away", "Link"),
    ("agent", "Agent"),
    ("status", "Plugin status"),
    ("symlink", "Symlink"),
    ("result", "Query result's parent"),
];

/// The sections of the settings form as `{ "sections": [{ "title", "fields" }] }`. A field is `{ key, label, description?, kind, options?, default, value, target }`, where `target` names the setting it writes: `{ "display" }`, `{ "chips" }` or `{ "integrations": [plugin, key] }`.
pub fn settings_form(plugins: &Plugins, display: &Value, integrations: &Value) -> Value {
    let mut sections = vec![section("Display", display_fields(display)), section("Chips on rows", chip_fields(plugins, display))];
    sections.extend(plugins.settings.iter().map(|plugin| section(&plugin.name, plugin.fields.iter().map(|field| plugin_field(&plugin.plugin, field, integrations)).collect())));
    json!({ "sections": sections })
}

/// The `/settings/update` patch for `changes`, the `[{ "target", "value" }]` a client collected from the form. Its `display` carries the whole `chips` map, merged with the stored `display`, because `update_settings` (core/ori-data/src/mutations/state.rs) replaces `display.chips` wholesale and merges only the `display` keys the patch names; an empty chip value removes that chip. Its `integrations` merge per field, so a patch needs only the fields it changes.
pub fn settings_patch(changes: &Value, display: &Value) -> Value {
    let mut shown = Map::new();
    let mut chips = display["chips"].as_object().cloned().unwrap_or_default();
    let mut integrations = Map::new();
    for change in changes.as_array().into_iter().flatten() {
        let (target, value) = (&change["target"], &change["value"]);
        if let Some(key) = target["display"].as_str() {
            shown.insert(key.to_string(), value.clone());
        } else if let Some(key) = target["chips"].as_str() {
            if value.as_str().unwrap_or_default().is_empty() {
                chips.remove(key);
            } else {
                chips.insert(key.to_string(), value.clone());
            }
        } else if let (Some(plugin), Some(key)) = (target["integrations"][0].as_str(), target["integrations"][1].as_str()) {
            integrations.entry(plugin).or_insert_with(|| json!({}))[key] = value.clone();
        }
    }
    shown.insert("chips".into(), Value::Object(chips));
    json!({ "display": shown, "integrations": integrations })
}

fn section(title: &str, fields: Vec<Value>) -> Value {
    json!({ "title": title, "fields": fields })
}

/// The stored value, or the default when nothing is stored.
fn held(stored: &Value, default: Value) -> Value {
    if stored.is_null() { default } else { stored.clone() }
}

fn bound(mut field: Value, value: Value, target: Value) -> Value {
    field["value"] = value;
    field["target"] = target;
    field
}

fn display_fields(display: &Value) -> Vec<Value> {
    vec![
        bound(
            json!({
                "key": "unread",
                "label": "Unread updates",
                "description": "How a row shows something new from its link or assignee, such as an agent's reply.",
                "kind": "choice",
                "default": "dot",
                "options": [{ "value": "dot", "label": "Dot" }, { "value": "label", "label": "Label" }, { "value": "hidden", "label": "Hidden" }],
            }),
            held(&display["unread"], json!("dot")),
            json!({ "display": "unread" }),
        ),
        bound(
            json!({
                "key": "urlWithAssignee",
                "label": "URL chip on assigned todos",
                "description": "Show a todo's URL chip when it also has an assignee.",
                "kind": "toggle",
                "default": true,
            }),
            held(&display["urlWithAssignee"], json!(true)),
            json!({ "display": "urlWithAssignee" }),
        ),
    ]
}

fn chip_fields(plugins: &Plugins, display: &Value) -> Vec<Value> {
    let kinds = CHIP_KINDS.iter().map(|(key, label)| (key.to_string(), label.to_string())).chain(plugins.providers.iter().map(|provider| (provider.id.clone(), format!("Plugin status: {}", provider.id))));
    kinds
        .map(|(key, label)| {
            let presence = display["chips"][&key].as_str().unwrap_or_default();
            bound(
                json!({
                    "key": key,
                    "label": label,
                    "kind": "choice",
                    "default": "",
                    "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }],
                }),
                json!(presence),
                json!({ "chips": key }),
            )
        })
        .collect()
}

fn plugin_field(plugin: &str, field: &SettingField, integrations: &Value) -> Value {
    let mut spec = json!({ "key": field.key, "label": field.label, "kind": field.kind, "default": field.default });
    if let Some(description) = &field.description {
        spec["description"] = json!(description);
    }
    if !field.options.is_empty() {
        spec["options"] = json!(field.options.iter().map(|option| json!({ "value": option.value, "label": option.label })).collect::<Vec<_>>());
    }
    let value = held(&integrations[plugin][field.key.as_str()], field.default.clone());
    bound(spec, value, json!({ "integrations": [plugin, field.key.as_str()] }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_and_chips_without_plugins() {
        let form = settings_form(&Plugins::default(), &json!({}), &json!({}));
        assert_eq!(
            form,
            json!({
                "sections": [
                    {
                        "title": "Display",
                        "fields": [
                            {
                                "key": "unread",
                                "label": "Unread updates",
                                "description": "How a row shows something new from its link or assignee, such as an agent's reply.",
                                "kind": "choice",
                                "default": "dot",
                                "options": [{ "value": "dot", "label": "Dot" }, { "value": "label", "label": "Label" }, { "value": "hidden", "label": "Hidden" }],
                                "value": "dot",
                                "target": { "display": "unread" },
                            },
                            {
                                "key": "urlWithAssignee",
                                "label": "URL chip on assigned todos",
                                "description": "Show a todo's URL chip when it also has an assignee.",
                                "kind": "toggle",
                                "default": true,
                                "value": true,
                                "target": { "display": "urlWithAssignee" },
                            },
                        ],
                    },
                    {
                        "title": "Chips on rows",
                        "fields": [
                            { "key": "error", "label": "Error", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "", "target": { "chips": "error" } },
                            { "key": "review", "label": "Review ask", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "", "target": { "chips": "review" } },
                            { "key": "decisions", "label": "Open decisions", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "", "target": { "chips": "decisions" } },
                            { "key": "overdue", "label": "Overdue schedule", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "", "target": { "chips": "overdue" } },
                            { "key": "schedule", "label": "Schedule", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "", "target": { "chips": "schedule" } },
                            { "key": "blocked", "label": "Blocked reason", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "", "target": { "chips": "blocked" } },
                            { "key": "waiting", "label": "Waiting on", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "", "target": { "chips": "waiting" } },
                            { "key": "url", "label": "URL", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "", "target": { "chips": "url" } },
                            { "key": "away", "label": "Link", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "", "target": { "chips": "away" } },
                            { "key": "agent", "label": "Agent", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "", "target": { "chips": "agent" } },
                            { "key": "status", "label": "Plugin status", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "", "target": { "chips": "status" } },
                            { "key": "symlink", "label": "Symlink", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "", "target": { "chips": "symlink" } },
                            { "key": "result", "label": "Query result's parent", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "", "target": { "chips": "result" } },
                        ],
                    },
                ],
            })
        );
    }

    #[test]
    fn provider_chips_and_plugin_sections_show_stored_values() {
        let plugins: Plugins = serde_json::from_value(json!({
            "providers": [{ "id": "github", "plugin": "github", "search": true, "send": false, "markRead": false }],
            "settings": [{
                "plugin": "github",
                "name": "GitHub",
                "fields": [
                    { "key": "refresh", "label": "Refresh", "description": "Minutes between checks", "kind": "text", "default": "5" },
                    { "key": "notify", "label": "Notify", "kind": "toggle", "default": true },
                ],
            }],
        }))
        .unwrap();
        let display = json!({ "unread": "label", "chips": { "github": "standing", "overdue": "hidden" } });
        let integrations = json!({ "github": { "refresh": "10" } });
        let form = settings_form(&plugins, &display, &integrations);
        let sections = form["sections"].as_array().unwrap();

        assert_eq!(sections.len(), 3);
        assert_eq!(sections[0]["fields"][0]["value"], json!("label"));
        assert_eq!(sections[1]["fields"][3], json!({ "key": "overdue", "label": "Overdue schedule", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "hidden", "target": { "chips": "overdue" } }));
        assert_eq!(sections[1]["fields"][13], json!({ "key": "github", "label": "Plugin status: github", "kind": "choice", "default": "", "options": [{ "value": "", "label": "Default" }, { "value": "standing", "label": "Always" }, { "value": "quiet", "label": "On hover" }, { "value": "hidden", "label": "Hidden" }], "value": "standing", "target": { "chips": "github" } }));
        assert_eq!(
            sections[2],
            json!({
                "title": "GitHub",
                "fields": [
                    { "key": "refresh", "label": "Refresh", "description": "Minutes between checks", "kind": "text", "default": "5", "value": "10", "target": { "integrations": ["github", "refresh"] } },
                    { "key": "notify", "label": "Notify", "kind": "toggle", "default": true, "value": true, "target": { "integrations": ["github", "notify"] } },
                ],
            })
        );
    }

    #[test]
    fn patch_carries_the_whole_chip_map_and_changed_plugin_fields() {
        let display = json!({ "unread": "dot", "chips": { "overdue": "hidden", "error": "standing" } });
        let changes = json!([
            { "target": { "chips": "overdue" }, "value": "" },
            { "target": { "chips": "review" }, "value": "quiet" },
            { "target": { "display": "unread" }, "value": "label" },
            { "target": { "integrations": ["github", "refresh"] }, "value": "10" },
        ]);
        assert_eq!(
            settings_patch(&changes, &display),
            json!({
                "display": { "unread": "label", "chips": { "error": "standing", "review": "quiet" } },
                "integrations": { "github": { "refresh": "10" } },
            })
        );
    }
}
