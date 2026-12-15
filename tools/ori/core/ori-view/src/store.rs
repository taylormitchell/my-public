//! What a client has loaded: items, listings, queries, file contents and comment pages, kept by path so a page build sends only what changed.

use crate::chips::DisplaySettings;
use crate::json::{filled, get, string, text};
use crate::plugins::Plugins;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

pub struct Entry {
    pub path: String,
    pub name: String,
    pub entry_kind: String,
    pub raw_text: Option<String>,
    pub target: Option<Arc<Value>>,
    pub value: Arc<Value>,
}

impl Entry {
    pub(crate) fn parse(value: Value) -> Arc<Entry> {
        Arc::new(Entry {
            path: string(&value, "path").to_string(),
            name: string(&value, "name").to_string(),
            entry_kind: string(&value, "entryKind").to_string(),
            raw_text: text(&value, "rawText").map(str::to_string),
            target: value.get("target").filter(|target| target.is_object()).map(|target| Arc::new(target.clone())),
            value: Arc::new(value),
        })
    }
}

/// The entries under `key`, taken out of `value`.
fn entries(value: &mut Value, key: &str) -> Vec<Arc<Entry>> {
    match value.get_mut(key).map(Value::take) {
        Some(Value::Array(list)) => list.into_iter().map(Entry::parse).collect(),
        _ => vec![],
    }
}

fn paths(value: &Value, key: &str) -> HashSet<String> {
    get(value, key).as_array().map(|list| list.iter().filter_map(|path| path.as_str().map(str::to_string)).collect()).unwrap_or_default()
}

#[derive(Default, Clone)]
pub struct Display {
    pub default: Option<String>,
    pub items: HashMap<String, String>,
}

#[derive(Clone)]
pub struct Listing {
    pub entries: Vec<Arc<Entry>>,
    pub display: Display,
    pub hidden: HashSet<String>,
    pub filtered: HashSet<String>,
    pub truncated: bool,
}

#[derive(Clone)]
pub struct Query {
    pub item: Arc<Value>,
    pub children: Vec<Arc<Entry>>,
    pub items: Vec<Arc<Value>>,
    pub hidden: HashSet<String>,
    pub filtered: HashSet<String>,
    pub order: Vec<String>,
    pub expression: Option<String>,
    pub grouped: bool,
}

pub struct Content {
    pub body: Option<String>,
    pub truncated: bool,
    pub media_type: String,
}

pub struct Comments {
    pub total: usize,
    pub paths: Vec<String>,
    /// Each comment as the item its row stands for (`commentItem` in `src/client/comments.ts`), by path.
    pub items: HashMap<String, Arc<Value>>,
}

#[derive(Default)]
pub struct Store {
    pub items: HashMap<String, Arc<Value>>,
    pub listings: HashMap<String, Listing>,
    pub queries: HashMap<String, Query>,
    pub contents: HashMap<String, Content>,
    pub comments: HashMap<String, Comments>,
    pub plugins: Plugins,
    /// The workspace's display settings, from the `/config` answer a client puts as `config`.
    pub display: DisplaySettings,
    versions: HashMap<(String, String), u64>,
    clock: u64,
}

impl Store {
    pub fn put(&mut self, kind: &str, key: &str, json: &str) -> Result<(), String> {
        self.touch(kind, key);
        let mut value: Value = serde_json::from_str(json).map_err(|error| error.to_string())?;
        let key = key.to_string();
        match kind {
            "item" => {
                self.items.insert(key, Arc::new(value));
            }
            "listing" => {
                let display = get(&value, "display");
                let items = get(display, "items").as_object().map(|map| map.iter().filter_map(|(name, mode)| mode.as_str().map(|mode| (name.clone(), mode.to_string()))).collect()).unwrap_or_default();
                let listing = Listing { entries: vec![], display: Display { default: text(display, "default").map(str::to_string), items }, hidden: paths(&value, "hiddenPaths"), filtered: paths(&value, "filteredPaths"), truncated: get(&value, "truncated").as_bool().unwrap_or(false) };
                self.listings.insert(key, Listing { entries: entries(&mut value, "entries"), ..listing });
            }
            "query" => {
                let order = get(get(get(&value, "query"), "frontmatter"), "order").as_array().map(|order| order.iter().filter_map(|slot| slot.as_str().map(str::to_string)).collect()).unwrap_or_default();
                self.queries.insert(key, Query {
                    item: Arc::new(get(&value, "query").clone()),
                    children: entries(&mut value, "children"),
                    items: get(&value, "items").as_array().map(|list| list.iter().map(|item| Arc::new(item.clone())).collect()).unwrap_or_default(),
                    hidden: paths(&value, "hiddenPaths"),
                    filtered: paths(&value, "filteredPaths"),
                    order,
                    expression: text(&value, "expression").map(str::to_string),
                    grouped: filled(get(&value, "group")).is_some() || get(&value, "group").is_object(),
                });
            }
            "content" => {
                self.contents.insert(key, Content { body: text(&value, "body").map(str::to_string), truncated: get(&value, "truncated").as_bool().unwrap_or(false), media_type: string(&value, "mediaType").to_string() });
            }
            "comments" => {
                let entries = get(&value, "entries").as_array().cloned().unwrap_or_default();
                let list = entries.iter().map(|comment| string(comment, "path").to_string()).collect();
                let items = entries.iter().map(|comment| (string(comment, "path").to_string(), Arc::new(comment_item(comment)))).collect();
                self.comments.insert(key, Comments { total: get(&value, "total").as_u64().unwrap_or(0) as usize, paths: list, items });
            }
            "plugins" => self.plugins = serde_json::from_value(value).map_err(|error| error.to_string())?,
            "config" => self.display = DisplaySettings::read(get(&value, "display")),
            other => return Err(format!("Unknown kind {other}")),
        }
        Ok(())
    }

    pub fn remove(&mut self, kind: &str, key: &str) {
        self.touch(kind, key);
        match kind {
            "item" => drop(self.items.remove(key)),
            "listing" => drop(self.listings.remove(key)),
            "query" => drop(self.queries.remove(key)),
            "content" => drop(self.contents.remove(key)),
            "comments" => drop(self.comments.remove(key)),
            "plugins" => self.plugins = Plugins::default(),
            "config" => self.display = DisplaySettings::default(),
            _ => {}
        }
    }
}

impl Store {
    /// Records that the object of `kind` at `key` changed, and returns its new version.
    pub fn touch(&mut self, kind: &str, key: &str) -> u64 {
        self.clock += 1;
        self.versions.insert((kind.to_string(), key.to_string()), self.clock);
        self.clock
    }

    pub fn version(&self, kind: &str, key: &str) -> u64 {
        self.versions.get(&(kind.to_string(), key.to_string())).copied().unwrap_or(0)
    }
}

/// A comment as an item (`commentItem` in `src/client/comments.ts`): a file of type `comment` titled by its summary.
fn comment_item(comment: &Value) -> Value {
    let mut frontmatter = serde_json::Map::new();
    for field in ["createdAt", "summary", "author", "tag", "about"] {
        if let Some(value) = comment.get(field).filter(|value| !value.is_null() && value.as_str() != Some("")) { frontmatter.insert(field.to_string(), value.clone()); }
    }
    let mut item = serde_json::json!({ "path": get(comment, "path"), "name": get(comment, "name"), "type": "comment", "entryKind": "file", "targetPath": null, "title": get(comment, "title"), "frontmatter": frontmatter, "link": null, "assignee": null, "hasChildren": false, "editableSource": true });
    if let Some(author) = comment.get("authorTitle").filter(|value| value.is_string()) { item["authorTitle"] = author.clone(); }
    item
}
