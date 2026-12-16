//! What plugins add (docs/PLUGINS.md): the commands they register and what each link provider can do, as the server's `/plugins/commands` answers. A client puts that answer in the `View` as `plugins`.

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct Plugins {
    pub commands: Vec<PluginCommand>,
    pub providers: Vec<Provider>,
    pub settings: Vec<PluginSettings>,
}

/// The settings a plugin declares for the settings form (`settings_form.rs`), as `/plugins/commands` lists them.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct PluginSettings {
    pub plugin: String,
    pub name: String,
    pub fields: Vec<SettingField>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct SettingField {
    pub key: String,
    pub label: String,
    pub description: Option<String>,
    /// `toggle`, `choice` or `text`.
    pub kind: String,
    pub default: Value,
    pub options: Vec<SettingOption>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct SettingOption {
    pub value: String,
    pub label: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Provider {
    pub id: String,
    pub plugin: String,
    pub search: bool,
    pub send: bool,
    pub mark_read: bool,
}

/// A command a plugin registered. `when` says where it applies, so `ori-view` decides its availability like any command's; what running it does is the client's, through the server.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct PluginCommand {
    pub id: String,
    pub plugin: String,
    pub name: String,
    pub group: Option<String>,
    /// The submenu of row and selection menus it sits in, with the other commands that name the same one.
    pub submenu: Option<String>,
    pub icon: Option<String>,
    pub when: When,
    /// The fields of the form the command asks for before it runs; empty for a command that runs at once.
    pub input: Vec<Value>,
}

/// `selection` is `none` (no row), `todo` (one todo), `optional-todo` (no row or one todo), `item` (one item) or `items` (one or more items). `provider` is the provider the selected item's link or assignee must belong to; `field` a frontmatter field every selected item must have (`present`) or lack.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct When {
    pub selection: String,
    pub provider: Option<String>,
    pub field: Option<FieldWhen>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct FieldWhen {
    pub name: String,
    pub present: bool,
}

impl Plugins {
    fn provider(&self, id: Option<&str>) -> Option<&Provider> {
        self.providers.iter().find(|provider| Some(provider.id.as_str()) == id)
    }

    /// Whether the provider `id` can be sent to.
    pub fn sends(&self, id: Option<&str>) -> bool {
        self.provider(id).is_some_and(|provider| provider.send)
    }

    /// Whether some provider can search, for the picker of Link from.
    pub fn searches(&self) -> bool {
        self.providers.iter().any(|provider| provider.search)
    }

    /// Whether some provider can search and be sent to, which is what an assignee is: the picker of Assign.
    pub fn assigns(&self) -> bool {
        self.providers.iter().any(|provider| provider.search && provider.send)
    }
}
