//! The query language: parsing, evaluation against items, and the order and grouping of results. See `docs/QUERIES.md`.

mod clock;
mod collate;
mod engine;
mod eval;
mod groups;
mod order;
mod parse;

pub use engine::{validate_group, ListOptions, QueryOptions, INDEX_BUILDING};
pub(crate) use engine::{has_query, stored_order};
pub use clock::{parse_instant, Clock, DateContext};
pub use collate::compare as collate_compare;
pub use eval::{field_value, has_blocked_reason, parse_blocked, is_dot_path, is_log_directory, normalize_link_uri, Matcher, Relations, Subject};
pub use groups::{listing_groups, GroupRow};
pub use order::{merge_order, order_key, pin_results, sort_items, Slot, SlotKind, Sort};
pub use parse::{is_unknown_field, unknown_field_notice, validate_field, Field, Op, Predicate, Query};
