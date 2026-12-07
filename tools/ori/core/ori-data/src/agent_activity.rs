//! When each agent session was last active, as the hosts that run OpenCode record it in `.ori/agent-activity/<server>.json`, and a todo's `touchedAt`, the newer of its `activityAt` and its sessions' activity.

use crate::model::{Item, LinkTarget};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::Arc;

pub const AGENT_ACTIVITY_DIRECTORY: &str = ".ori/agent-activity";

/// Each session's last activity in epoch milliseconds, the newest any file gives.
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
        let Some(recorded) = file.get("sessions").and_then(Value::as_object) else { continue };
        for (id, at) in recorded {
            let Some(at) = at.as_str().and_then(crate::query::parse_instant) else { continue };
            let newest = sessions.entry(id.clone()).or_insert(at);
            *newest = (*newest).max(at);
        }
    }
    AgentActivity(sessions)
}

impl AgentActivity {
    pub fn from_sessions(sessions: impl IntoIterator<Item = (String, i64)>) -> AgentActivity {
        AgentActivity(sessions.into_iter().collect())
    }

    /// A todo's `touchedAt`: its `activityAt` or its assignee's last activity, whichever is newer. Session links do not count: a long-lived session linked from many todos would move them all. None for other items.
    pub fn touched_at(&self, item: &Item) -> Option<Option<String>> {
        let activity = item.activity_at.as_ref()?;
        let sessions = item.assignee.iter().filter_map(|link| match &link.target {
            Some(LinkTarget::OpencodeSession { session_id }) => self.0.get(session_id).copied(),
            _ => None,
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
