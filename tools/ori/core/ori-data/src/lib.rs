//! Ori's data layer: a workspace's files read into items, listings and todo state, and todo writes.

pub mod model;
pub use model::*;

#[cfg(feature = "fs")]
pub mod agent_activity;
mod engine;
#[cfg(feature = "fs")]
pub mod index;
#[cfg(feature = "fs")]
pub mod query;
#[cfg(feature = "fs")]
mod schedule;
#[cfg(feature = "fs")]
pub use schedule::{normalize_repeat, normalize_schedule_date};
#[cfg(feature = "fs")]
mod text;
#[cfg(feature = "fs")]
pub use text::{link_file_text, parse_link_file_text};
#[cfg(feature = "fs")]
mod visibility;
#[cfg(feature = "fs")]
mod moved;

#[cfg(feature = "fs")]
pub use engine::Engine;

#[cfg(feature = "fs")]
pub mod history;
#[cfg(feature = "fs")]
pub use history::{History, HistoryResult};
#[cfg(feature = "fs")]
pub mod mutations;
#[cfg(feature = "fs")]
pub mod trash;
#[cfg(feature = "fs")]
pub use index::{Checkpoint, IndexReferences, IndexStatus};
#[cfg(feature = "fs")]
pub use query::{ListOptions, QueryOptions, INDEX_BUILDING};
