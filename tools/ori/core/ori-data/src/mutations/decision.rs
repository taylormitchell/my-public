//! Decision writes (DCN-02, DCN-03): asking writes a new `<slug>.decision.md`, and each answer, send, reopen, withdrawal and delivery
//! record is an edit of that file made by `ori_view::decision`, so the file stays what every client and editor reads.

use super::{invalid, slugify, CreateInput, CreateKind, Placement, Position};
use crate::engine::{io, normalize};
use crate::model::*;
use crate::Engine;
use ori_view::decision::{self, Change, ChangeError, NewDecision};
use std::fs;

pub(super) fn label(change: &Change, name: &str) -> String {
    match change {
        Change::Choose { .. } | Change::Note { .. } => format!("Answer {name}"),
        Change::Send { .. } | Change::AcceptRecommendations { .. } => format!("Send {name}"),
        Change::Reopen => format!("Reopen {name}"),
        Change::Withdraw { .. } => format!("Withdraw {name}"),
        Change::Delivered { .. } | Change::DeliveryFailed { .. } => format!("Record delivery of {name}"),
    }
}

impl Engine {
    pub fn decide(&self, path: &str, change: &Change) -> Result<Item> {
        let path = normalize(path)?;
        let backed = self.backed(&path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {path}")))?;
        if backed.item.item_type != "decision" {
            return Err(invalid(format!("Item is not a decision: {path}")));
        }
        let source = backed.source.clone().filter(|_| backed.item.editable_source).ok_or_else(|| invalid(format!("Decision is not an editable text file: {path}")))?;
        let text = fs::read_to_string(&source).map_err(io)?;
        let now = || Some(chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true));
        let change = match change {
            Change::Send { now: None } => &Change::Send { now: now() },
            Change::AcceptRecommendations { now: None } => &Change::AcceptRecommendations { now: now() },
            other => other,
        };
        let next = decision::apply(&text, change).map_err(|error| match error {
            ChangeError::Conflict(message) => Error::Conflict(message),
            ChangeError::Invalid(message) => Error::Invalid(message),
        })?;
        if next != text {
            self.write_atomic(&source, next.as_bytes())?;
        }
        self.get(&path)
    }

    pub fn create_decision(&self, parent_path: &str, input: &NewDecision, author: Option<&str>, as_of: Option<&str>, placement: Placement) -> Result<Item> {
        let created_at = as_of.map(str::to_string).unwrap_or_else(|| chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true));
        let id = uuid::Uuid::new_v4().to_string();
        let body = decision::render(input, &id, author, &created_at).map_err(invalid)?;
        let slug = slugify(&input.title);
        let slug = if slug.is_empty() { "decision".to_string() } else { slug };
        let placement = if placement.relative_to.is_none() && placement.position.is_none() { Placement { relative_to: None, position: Some(Position::Top) } } else { placement };
        self.create(CreateInput {
            parent_path: parent_path.to_string(),
            title: input.title.clone(),
            name: Some(format!("{slug}{}", decision::EXTENSION)),
            kind: CreateKind::File,
            target_path: None,
            body: Some(body),
            description: None,
            fields: None,
            placement,
            exact_name: true,
            strict_name: false,
            as_of: None,
            display: None,
            create_parent: false,
        })
    }
}
