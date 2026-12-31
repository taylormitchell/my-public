//! The records `list` and `get` return. Serialized, they match the TypeScript API's JSON.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

pub type Fields = Map<String, Value>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EntryKind {
    File,
    Directory,
    Symlink,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum LinkTarget {
    OriHeading { directory_path: String, entry_path: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Link {
    pub uri: String,
    pub target: Option<LinkTarget>,
    /// A link file's `# key: value` comments, in file order (LNK-12).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub metadata: Vec<LinkMetadata>,
}

/// One key of a link file's metadata; a value of several lines is written as one comment line per line.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LinkMetadata {
    pub key: String,
    pub value: String,
}

/// An assignee, review link or link of a todo. A provider's live details are hydrated by the host, never here.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LinkedItem {
    pub uri: String,
    pub target: Option<LinkTarget>,
    pub title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LatestComment {
    pub created_at: Option<String>,
    pub summary: Option<String>,
    pub title: Option<String>,
    pub author: Option<String>,
}

/// A field that is absent, null or set: `None`, `Some(None)`, `Some(Some(_))`.
mod present {
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn serialize<T: Serialize, S: Serializer>(value: &Option<Option<T>>, serializer: S) -> Result<S::Ok, S::Error> {
        match value {
            Some(inner) => inner.serialize(serializer),
            None => serializer.serialize_none(),
        }
    }

    pub fn deserialize<'de, T: Deserialize<'de>, D: Deserializer<'de>>(deserializer: D) -> Result<Option<Option<T>>, D::Error> {
        Option::<T>::deserialize(deserializer).map(Some)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub path: String,
    pub name: String,
    /// `folder`, `todo`, `symlink`, `link`, `error`, or a file's extension (`md`, `json`) or `file`.
    #[serde(rename = "type")]
    pub item_type: String,
    pub entry_kind: EntryKind,
    pub target_path: Option<String>,
    pub title: Option<String>,
    pub frontmatter: Fields,
    pub link: Option<Link>,
    pub assignee: Option<LinkedItem>,
    pub review_link: Option<LinkedItem>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub link_items: Vec<LinkedItem>,
    pub owner: Option<String>,
    /// Todos only: the newest of creation, completion, metadata write and comment. Absent on other items, null when a todo has none.
    #[serde(default, skip_serializing_if = "Option::is_none", with = "present")]
    pub activity_at: Option<Option<String>>,
    /// Todos only: the newer of `activity_at` and the last activity of its assignee (`agent_activity`). Absent on other items.
    #[serde(default, skip_serializing_if = "Option::is_none", with = "present")]
    pub touched_at: Option<Option<String>>,
    /// When the user last opened the item's page in an Ori client, on any device.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opened_at: Option<String>,
    /// Todos only: the newest comment.
    #[serde(default, skip_serializing_if = "Option::is_none", with = "present")]
    pub latest_comment: Option<Option<LatestComment>>,
    /// Decisions only: the body read as questions and options. Absent on other items and on a file too large to read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decision: Option<ori_view::decision::Decision>,
    /// Todos only: how many open decisions sit directly in it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub open_decisions: Option<usize>,
    pub has_children: bool,
    pub editable_source: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Presentation {
    Heading,
    Text,
    Entry,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    #[serde(flatten)]
    pub item: Item,
    pub is_result: bool,
    pub presentation_kind: Presentation,
    pub rendered_text: String,
    pub raw_text: Option<String>,
    pub target: Option<Item>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemDisplay {
    Content,
    File,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct DirectoryDisplay {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<ItemDisplay>,
    pub items: std::collections::BTreeMap<String, ItemDisplay>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GroupHeading {
    pub key: String,
    pub label: String,
}

/// A listing's saved `group`: the headings in order and the heading each entry's path sits under.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ListingGroups {
    pub field: String,
    pub groups: Vec<GroupHeading>,
    pub keys: Fields,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub directory: Item,
    pub entries: Vec<Entry>,
    pub display: DirectoryDisplay,
    pub hidden_paths: Vec<String>,
    pub filtered_paths: Vec<String>,
    pub truncated: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<ListingGroups>,
    #[serde(default)]
    pub notices: Vec<String>,
}

/// What `complete` returns: the todo item as `get` would now return it, and whether a repeat moved it forward.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Completion {
    pub item: Item,
    pub advanced: bool,
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    NotFound(String),
    #[error("{0}")]
    Invalid(String),
    /// A request that is right but cannot apply to what is there now (HTTP 409).
    #[error("{0}")]
    Conflict(String),
    #[error("{0}")]
    Io(String),
}

pub type Result<T> = std::result::Result<T, Error>;

/// A text file's content as a preview reads it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
    pub path: String,
    pub body: Option<String>,
    pub truncated: bool,
    pub media_type: String,
}
