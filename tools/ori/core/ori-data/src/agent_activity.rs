//! When each assignee was last active, as the hosts that run agents record it in `.ori/agent-activity/<host>.json`, and a todo's `touchedAt`, the newer of its `activityAt` and its assignee's activity.

use crate::model::{Item, LinkTarget};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::Arc;

pub const AGENT_ACTIVITY_DIRECTORY: &str = ".ori/agent-activity";

/// Each assignee's last activity in epoch milliseconds, the newest any file gives, by assignee URI; files from before URIs keyed it give session ids too.
#[derive(Debug, Default, PartialEq)]
pub struct AgentActivity(HashMap<String, i64>);

pub(crate) type Stamp = Vec<(String, Option<(std::time::SystemTime, u64)>)>;

pub(crate) fn stamp(root: &Path) -> Stamp {
    let Ok(entries) = fs::read_dir(root.join(AGENT_ACTIVITY_DIRECTORY)) else { return Vec::new() };
    let mut stamp: Stamp = entries
        .flatten()
        .map(|entry| (entry.file_name().to_string_lossy().into_owned(), entry.metadata().ok().and_then(|meta| Some((meta.modified().ok()?, meta.len())))))
        .filter(|(name, _)| name.ends_with(".json"))
        .collect();
    stamp.sort();
    stamp
}

pub(crate) fn read(root: &Path, stamp: &Stamp) -> AgentActivity {
    let mut sessions = HashMap::new();
    for (name, _) in stamp {
        let Some(file) = fs::read(root.join(AGENT_ACTIVITY_DIRECTORY).join(name)).ok().and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok()) else { continue };
        for key in ["assignees", "sessions"] {
            let Some(recorded) = file.get(key).and_then(Value::as_object) else { continue };
            for (id, at) in recorded {
                let Some(at) = at.as_str().and_then(crate::query::parse_instant) else { continue };
                let newest = sessions.entry(id.clone()).or_insert(at);
                *newest = (*newest).max(at);
            }
        }
    }
    AgentActivity(sessions)
}

impl AgentActivity {
    pub fn from_sessions(sessions: impl IntoIterator<Item = (String, i64)>) -> AgentActivity {
        AgentActivity(sessions.into_iter().collect())
    }

    /// A todo's `touchedAt`: its `activityAt` or its assignee's last activity, whichever is newer. Other links do not count: a long-lived session linked from many todos would move them all. None for other items.
    pub fn touched_at(&self, item: &Item) -> Option<Option<String>> {
        let activity = item.activity_at.as_ref()?;
        let sessions = item.assignee.iter().filter_map(|link| match &link.target {
            Some(LinkTarget::OpencodeSession { session_id }) => self.0.get(&link.uri).or_else(|| self.0.get(session_id)).copied(),
            _ => self.0.get(&link.uri).copied(),
        });
        let newest = activity.as_deref().and_then(crate::query::parse_instant).into_iter().chain(sessions).max();
        Some(match newest {
            Some(at) if activity.as_deref().and_then(crate::query::parse_instant) != Some(at) => chrono::DateTime::<chrono::Utc>::from_timestamp_millis(at).map(|time| time.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)),
            _ => activity.clone(),
        })
    }
}

/// Sets `touchedAt` on a todo from `activity`.
pub(crate) fn touch(item: &mut Item, activity: &Arc<AgentActivity>) {
    item.touched_at = activity.touched_at(item);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_assignee_uris_and_older_session_ids() {
        let root = std::env::temp_dir().join(format!("ori-activity-{}", std::process::id()));
        let directory = root.join(AGENT_ACTIVITY_DIRECTORY);
        fs::create_dir_all(&directory).unwrap();
        fs::write(directory.join("a.json"), r#"{"assignees": {"https://agent.test/1": "2026-01-02T00:00:00.000Z"}}"#).unwrap();
        fs::write(directory.join("b.json"), r#"{"sessions": {"ses_1": "2026-01-01T00:00:00.000Z"}}"#).unwrap();
        let activity = read(&root, &stamp(&root));
        fs::remove_dir_all(&root).unwrap();
        assert_eq!(activity.0.get("https://agent.test/1").copied(), crate::query::parse_instant("2026-01-02T00:00:00.000Z"));
        assert_eq!(activity.0.get("ses_1").copied(), crate::query::parse_instant("2026-01-01T00:00:00.000Z"));
    }
}
