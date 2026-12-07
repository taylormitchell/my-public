//! The index's items in memory, in path order, with each todo's blocked state worked out against the others.

use crate::agent_activity::{touch, AgentActivity};
use crate::model::Item;
use crate::query::parse_blocked;
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

pub struct Snapshot {
    pub generation: i64,
    items: BTreeMap<String, Item>,
    /// The status of each todo by its id, and what each todo waits for (a reason, or the id of a blocker todo), kept as items change so a patch does not look at every item.
    status_by_id: HashMap<String, String>,
    waiting: HashMap<String, (bool, Option<String>)>,
    /// What each todo's `touchedAt` was worked out from.
    activity: Arc<AgentActivity>,
}

fn is_terminal(status: &str) -> bool {
    matches!(status.trim().to_lowercase().as_str(), "done" | "closed" | "completed" | "cancelled" | "canceled")
}

impl Snapshot {
    pub fn new(generation: i64, items: Vec<Item>, activity: Arc<AgentActivity>) -> Snapshot {
        let mut snapshot = Snapshot { generation, items: BTreeMap::new(), status_by_id: HashMap::new(), waiting: HashMap::new(), activity };
        for item in items {
            snapshot.put(item);
        }
        snapshot
    }

    pub fn get(&self, path: &str) -> Option<&Item> {
        self.items.get(path)
    }

    /// Every item, in path order.
    pub fn items(&self) -> impl Iterator<Item = &Item> {
        self.items.values()
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    /// Whether a todo has a blocked reason, or names a blocker todo that is not finished.
    pub fn is_blocked(&self, path: &str) -> bool {
        self.waiting.get(path).is_some_and(|(reason, by)| *reason || by.as_ref().is_some_and(|by| self.status_by_id.get(by).is_some_and(|status| !is_terminal(status))))
    }

    /// Works out every todo's `touchedAt` again when the sessions' activity has changed since.
    pub fn set_activity(&mut self, activity: &Arc<AgentActivity>) {
        if Arc::ptr_eq(&self.activity, activity) {
            return;
        }
        self.activity = activity.clone();
        for item in self.items.values_mut() {
            touch(item, activity);
        }
    }

    fn put(&mut self, mut item: Item) {
        touch(&mut item, &self.activity);
        self.take(&item.path);
        if item.item_type == "todo" {
            if let Some(id) = item.frontmatter.get("id").and_then(|id| id.as_str()).filter(|id| !id.trim().is_empty()) {
                self.status_by_id.insert(id.to_string(), item.frontmatter.get("status").and_then(|status| status.as_str()).unwrap_or("ready").to_string());
            }
            if let Some((reason, by)) = item.frontmatter.get("blocked").and_then(parse_blocked) {
                self.waiting.insert(item.path.clone(), (reason.is_some(), by));
            }
        }
        self.items.insert(item.path.clone(), item);
    }

    fn take(&mut self, path: &str) {
        let Some(item) = self.items.remove(path) else { return };
        if item.item_type == "todo" {
            if let Some(id) = item.frontmatter.get("id").and_then(|id| id.as_str()) {
                self.status_by_id.remove(id);
            }
            self.waiting.remove(path);
        }
    }

    /// Replaces what a refresh rewrote: every item under `prefixes`, and each of `changed` (none when its path is gone).
    pub fn patch(&mut self, generation: i64, prefixes: &[String], changed: Vec<(String, Option<Item>)>) {
        for prefix in prefixes {
            let from = format!("{prefix}/");
            let upper = format!("{prefix}0");
            let doomed: Vec<String> = self.items.range(from..upper).map(|(path, _)| path.clone()).collect();
            for path in doomed {
                self.take(&path);
            }
        }
        for (path, item) in changed {
            match item {
                Some(item) => self.put(item),
                None => self.take(&path),
            }
        }
        self.generation = generation;
    }
}
