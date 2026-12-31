//! Times that are kept beside the items they are about, one file per device: when each assignee was last active (`.ori/agent-activity/<host>.json`), which makes a todo's `touchedAt` the newer of its `activityAt` and its assignee's activity, and when the user last opened each item (`.ori/opened/<device>.json`), its `openedAt`.

use crate::model::Item;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::Arc;

pub const AGENT_ACTIVITY_DIRECTORY: &str = ".ori/agent-activity";
/// Synced, so written at most once per `PUBLISH_AFTER`.
pub const OPENED_DIRECTORY: &str = ".ori/opened";
/// This device's own copy, written on every open.
pub const OPENED_CACHE: &str = ".ori/cache/opened";
const DIRECTORIES: [&str; 3] = [AGENT_ACTIVITY_DIRECTORY, OPENED_DIRECTORY, OPENED_CACHE];
const PUBLISH_AFTER: std::time::Duration = std::time::Duration::from_secs(5 * 60);
/// How many items a device remembers opening.
const OPENED_LIMIT: usize = 300;

/// Each assignee's last activity by its URI, and each item's last open by its path, in epoch milliseconds: the newest any file gives.
#[derive(Debug, Default, PartialEq)]
pub struct AgentActivity {
    assignees: HashMap<String, i64>,
    opened: HashMap<String, i64>,
}

pub(crate) type Stamp = Vec<(String, Option<(std::time::SystemTime, u64)>)>;

pub(crate) fn stamp(root: &Path) -> Stamp {
    let mut stamp: Stamp = Vec::new();
    for directory in DIRECTORIES {
        let Ok(entries) = fs::read_dir(root.join(directory)) else { continue };
        stamp.extend(
            entries
                .flatten()
                .map(|entry| (format!("{directory}/{}", entry.file_name().to_string_lossy()), entry.metadata().ok().and_then(|meta| Some((meta.modified().ok()?, meta.len())))))
                .filter(|(name, _)| name.ends_with(".json")),
        );
    }
    stamp.sort();
    stamp
}

pub(crate) fn read(root: &Path, stamp: &Stamp) -> AgentActivity {
    let mut activity = AgentActivity::default();
    for (name, _) in stamp {
        let (times, key) = if name.starts_with(AGENT_ACTIVITY_DIRECTORY) { (&mut activity.assignees, "assignees") } else { (&mut activity.opened, "opened") };
        for (id, at) in read_times(&root.join(name), key) {
            let newest = times.entry(id).or_insert(at);
            *newest = (*newest).max(at);
        }
    }
    activity
}

fn read_times(file: &Path, key: &str) -> Vec<(String, i64)> {
    let Some(file) = fs::read(file).ok().and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok()) else { return Vec::new() };
    file.get(key).and_then(Value::as_object).into_iter().flatten().filter_map(|(id, at)| Some((id.clone(), at.as_str().and_then(crate::query::parse_instant)?))).collect()
}

/// Remembers on this device that the user opened `path`.
pub(crate) fn record_open(root: &Path, device: &str, path: &str, at: i64) -> std::io::Result<()> {
    let file = root.join(OPENED_CACHE).join(format!("{device}.json"));
    let mut opened = read_times(&file, "opened");
    if opened.is_empty() {
        opened = read_times(&root.join(OPENED_DIRECTORY).join(format!("{device}.json")), "opened");
    }
    opened.retain(|(known, _)| known != path);
    opened.push((path.to_string(), at));
    opened.sort_by_key(|(_, at)| std::cmp::Reverse(*at));
    opened.truncate(OPENED_LIMIT);
    let times: serde_json::Map<String, Value> = opened.into_iter().filter_map(|(path, at)| Some((path, Value::String(iso(at)?)))).collect();
    replace(&file, format!("{:#}\n", serde_json::json!({ "opened": times })).as_bytes())
}

/// Copies this device's opens to where they sync, once they are newer than what it last copied there by `PUBLISH_AFTER`. Answers whether it wrote.
pub(crate) fn publish_opens(root: &Path, stamp: &Stamp) -> bool {
    let written = |name: &str| stamp.iter().find(|(known, _)| known == name).and_then(|(_, meta)| meta.map(|(modified, _)| modified));
    let mut published = false;
    for (name, _) in stamp.iter().filter(|(name, _)| name.starts_with(OPENED_CACHE)) {
        let shared = name.replacen(OPENED_CACHE, OPENED_DIRECTORY, 1);
        let due = written(&shared).is_none_or(|before| written(name).is_some_and(|now| now > before) && before.elapsed().is_ok_and(|age| age >= PUBLISH_AFTER));
        if due {
            published |= fs::read(root.join(name)).and_then(|text| replace(&root.join(shared), &text)).is_ok();
        }
    }
    published
}

fn replace(file: &Path, text: &[u8]) -> std::io::Result<()> {
    fs::create_dir_all(file.parent().unwrap())?;
    let temporary = file.with_extension(format!("{}.tmp", std::process::id()));
    fs::write(&temporary, text)?;
    fs::rename(temporary, file)
}

fn iso(at: i64) -> Option<String> {
    chrono::DateTime::<chrono::Utc>::from_timestamp_millis(at).map(|time| time.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
}

impl AgentActivity {
    pub fn from_assignees(assignees: impl IntoIterator<Item = (String, i64)>) -> AgentActivity {
        AgentActivity { assignees: assignees.into_iter().collect(), ..AgentActivity::default() }
    }

    /// A todo's `touchedAt`: its `activityAt` or its assignee's last activity, whichever is newer. Other links do not count: a long-lived thing linked from many todos would move them all. None for other items.
    pub fn touched_at(&self, item: &Item) -> Option<Option<String>> {
        let activity = item.activity_at.as_ref()?;
        let assigned = item.assignee.iter().filter_map(|link| self.assignees.get(&link.uri).copied());
        let newest = activity.as_deref().and_then(crate::query::parse_instant).into_iter().chain(assigned).max();
        Some(match newest {
            Some(at) if activity.as_deref().and_then(crate::query::parse_instant) != Some(at) => iso(at),
            _ => activity.clone(),
        })
    }
}

/// Sets `openedAt`, and on a todo `touchedAt`, from `activity`.
pub(crate) fn touch(item: &mut Item, activity: &Arc<AgentActivity>) {
    item.touched_at = activity.touched_at(item);
    item.opened_at = activity.opened.get(&item.path).copied().and_then(iso);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_assignee_uris() {
        let root = std::env::temp_dir().join(format!("ori-activity-{}", std::process::id()));
        let directory = root.join(AGENT_ACTIVITY_DIRECTORY);
        fs::create_dir_all(&directory).unwrap();
        fs::write(directory.join("a.json"), r#"{"assignees": {"https://agent.test/1": "2026-01-02T00:00:00.000Z"}}"#).unwrap();
        let activity = read(&root, &stamp(&root));
        fs::remove_dir_all(&root).unwrap();
        assert_eq!(activity.assignees.get("https://agent.test/1").copied(), crate::query::parse_instant("2026-01-02T00:00:00.000Z"));
    }
}
