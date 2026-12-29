//! Delete to trash, restore and delete permanently, with the records `OriTrashService` keeps in `.ori/trash-records/` (one JSON
//! line per removed entry) and the entries themselves under `.ori/trash/<stamp>/<original path>`. Either engine reads the other's
//! records. Recovery of interrupted operations (`pending`, `restoring`, `deleting` records) is not ported.

use crate::engine::{io, normalize};
use crate::model::*;
use crate::mutations::{append_missing_order_entries, basename, entry_display, exists, parent_item_path, pathdiff_relative, with_entry_display, PathMapping, Placement, Position, ReferenceLookup};
use crate::text::is_comment_path;
use crate::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::Path;

const TRASH: &str = ".ori/trash";
const RECORDS: &str = ".ori/trash-records";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TrashState {
    Pending,
    Trashed,
    Restoring,
    Returning,
    Deleting,
    Restored,
    Deleted,
    Failed,
}

/// A trash record as stored: the field order is the TypeScript schema's, so the files agree byte for byte.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashRecord {
    pub id: String,
    pub group_id: String,
    pub command: String,
    pub removed_at: String,
    pub original_path: String,
    pub item_type: String,
    pub symlink_target_path: Option<String>,
    pub entry_kind: EntryKind,
    pub todo_id: Option<String>,
    pub previous_path: Option<String>,
    pub next_path: Option<String>,
    pub position_available: bool,
    pub order_index: i64,
    pub trash_path: Option<String>,
    pub current_path: Option<String>,
    pub state: TrashState,
    pub fingerprint: String,
    pub reference_snapshot: Value,
    #[serde(default)]
    pub display: Option<ItemDisplay>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntry {
    pub id: String,
    pub group_id: String,
    pub command: String,
    pub removed_at: String,
    pub original_path: String,
    pub previous_path: Option<String>,
    pub next_path: Option<String>,
    pub position_available: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Failure {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub path: String,
    pub error: String,
}

#[derive(Debug, Clone)]
pub(crate) struct TrashContext {
    previous_path: Option<String>,
    next_path: Option<String>,
    position_available: bool,
    order_index: i64,
    display: Option<ItemDisplay>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Removed {
    pub path: String,
    pub trash_path: String,
}

#[derive(Debug, Default, Serialize)]
pub struct Removal {
    pub results: Vec<Removed>,
    pub records: Vec<TrashEntry>,
    pub failures: Vec<Failure>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    pub id: String,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position_available: Option<bool>,
}

#[derive(Debug, Default, Serialize)]
pub struct Restoration {
    pub results: Vec<Restored>,
    pub failures: Vec<Failure>,
}

impl From<&TrashRecord> for TrashEntry {
    fn from(record: &TrashRecord) -> Self {
        TrashEntry {
            id: record.id.clone(),
            group_id: record.group_id.clone(),
            command: record.command.clone(),
            removed_at: record.removed_at.clone(),
            original_path: record.original_path.clone(),
            previous_path: record.previous_path.clone(),
            next_path: record.next_path.clone(),
            position_available: record.position_available,
        }
    }
}

fn conflict(message: impl Into<String>) -> Error {
    Error::Conflict(message.into())
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// `fingerprint`: a hash of the tree's names, kinds, sizes and modification times, so a rename keeps it and an edit changes it.
pub(crate) fn fingerprint(path: &Path) -> Result<String> {
    let mut hash = Sha256::new();
    visit_fingerprint(path, "", &mut hash)?;
    Ok(format!("stat:{:x}", hash.finalize()))
}

fn visit_fingerprint(absolute: &Path, relative: &str, hash: &mut Sha256) -> Result<()> {
    let stat = fs::symlink_metadata(absolute).map_err(io)?;
    hash.update(serde_json::to_string(relative).unwrap());
    if stat.file_type().is_symlink() {
        hash.update("link");
        hash.update(fs::read_link(absolute).map_err(io)?.to_string_lossy().as_bytes());
    } else if stat.is_dir() {
        hash.update("directory");
        let mut names: Vec<String> = fs::read_dir(absolute).map_err(io)?.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_string()).collect();
        names.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
        for name in names {
            let child = if relative.is_empty() { name.clone() } else { format!("{relative}/{name}") };
            visit_fingerprint(&absolute.join(&name), &child, hash)?;
        }
    } else if stat.is_file() {
        hash.update(format!("file:{}:{}", stat.len(), stat.mtime() as i128 * 1_000_000_000 + stat.mtime_nsec() as i128));
    } else {
        return Err(conflict("Unsupported trash entry kind"));
    }
    Ok(())
}

impl Engine {
    fn record_file(&self, id: &str) -> std::path::PathBuf {
        self.absolute(&format!("{RECORDS}/{id}.json"))
    }

    pub fn trash_record(&self, id: &str) -> Result<TrashRecord> {
        if uuid::Uuid::parse_str(id).is_err() {
            return Err(conflict("A recorded trash identity is required"));
        }
        let source = fs::read_to_string(self.record_file(id)).map_err(io)?;
        let record: TrashRecord = serde_json::from_str(&source).map_err(|e| Error::Invalid(format!("Unreadable trash record {id}: {e}")))?;
        if record.id != id {
            return Err(conflict("Trash identity mismatch"));
        }
        Ok(record)
    }

    pub(crate) fn save_trash_record(&self, record: &TrashRecord) -> Result<()> {
        self.write_atomic(&self.record_file(&record.id), format!("{}\n", serde_json::to_string(record).expect("json serializes")).as_bytes())
    }

    /// The names a directory lists, in order, as `listChildPlacements` returns them.
    /// What an entry in the trash holds, for a preview: its text, or only its kind and size.
    pub fn preview(&self, id: &str) -> Result<serde_json::Value> {
        let record = self.trash_record(id)?;
        let trash_path = record.trash_path.clone().filter(|_| record.state == TrashState::Trashed).ok_or_else(|| Error::Conflict("Entry is not in the trash".into()))?;
        let absolute = self.absolute(&trash_path);
        let stat = std::fs::symlink_metadata(&absolute).map_err(io)?;
        let size = stat.len();
        let shown = |kind: &str| serde_json::json!({ "kind": kind, "size": size });
        if stat.file_type().is_symlink() {
            return Ok(shown("symlink"));
        }
        if stat.is_dir() {
            return Ok(shown("directory"));
        }
        if !stat.is_file() || size > 1024 * 1024 {
            return Ok(shown("unsupported"));
        }
        let bytes = std::fs::read(&absolute).map_err(io)?;
        Ok(match String::from_utf8(bytes) {
            Ok(text) if !text.contains('\0') => serde_json::json!({ "kind": "text", "text": text, "size": size }),
            _ => shown("unsupported"),
        })
    }

    pub(crate) fn child_placements(&self, path: &str) -> Result<Vec<String>> {
        Ok(self.list(path, true)?.entries.into_iter().filter(|entry| !entry.is_result).map(|entry| entry.item.path).collect())
    }

    fn validate_original(&self, path: &str) -> Result<()> {
        if path.is_empty() || path.contains('\\') || path.split('/').any(|part| part.is_empty() || part == "." || part == "..") {
            return Err(conflict("Expected an exact workspace-relative path"));
        }
        if [TRASH, RECORDS].iter().any(|store| path == *store || path.starts_with(&format!("{store}/")) || store.starts_with(&format!("{path}/"))) {
            return Err(conflict("Cannot mutate trash or its provenance as an ordinary entry"));
        }
        Ok(())
    }

    /// `OriTrashService.remove`: every path moves to a fresh stamped folder of the trash and gets a record.
    pub fn remove(&self, paths: &[String], command: &str, lookup: &dyn ReferenceLookup) -> Result<Removal> {
        self.remove_with(paths, command, lookup, true, &HashMap::new())
    }

    /// Where an entry sits among its siblings now, as a trash record keeps it.
    pub(crate) fn trash_context(&self, path: &str) -> Result<TrashContext> {
        let siblings = self.child_placements(parent_item_path(path))?;
        let index = siblings.iter().position(|sibling| sibling == path);
        let display = self.container_metadata(&self.absolute(parent_item_path(path))).ok().and_then(|(metadata, _)| entry_display(&metadata, basename(path)));
        Ok(TrashContext {
            previous_path: index.and_then(|i| i.checked_sub(1)).map(|i| siblings[i].clone()),
            next_path: index.and_then(|i| siblings.get(i + 1)).cloned(),
            position_available: index.is_some(),
            order_index: index.map_or(-1, |i| i as i64),
            display,
        })
    }

    /// `bookkeeping` false leaves the parent's order and display alone, for a history reversal that puts those files back itself.
    /// `contexts` gives the placement to record for a path, when the caller read it earlier than the entry's neighbours were changed.
    pub(crate) fn remove_with(&self, paths: &[String], command: &str, lookup: &dyn ReferenceLookup, bookkeeping: bool, contexts: &HashMap<String, TrashContext>) -> Result<Removal> {
        let mut selected: Vec<String> = vec![];
        for path in paths {
            let path = normalize(path)?;
            if !selected.contains(&path) {
                selected.push(path);
            }
        }
        for path in &selected {
            self.validate_original(path)?;
            if selected.iter().any(|other| other != path && path.starts_with(&format!("{other}/"))) {
                return Err(conflict("Remove selection cannot include an entry and its descendant"));
            }
        }
        let group_id = uuid::Uuid::new_v4().to_string();
        let removed_at = now();
        let mut records = vec![];
        for path in &selected {
            let backed = self.backed(path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {path}")))?;
            let context = match contexts.get(path) {
                Some(context) => context.clone(),
                None => self.trash_context(path)?,
            };
            let plan = self.prepare_move(lookup, vec![PathMapping { old_path: path.clone(), new_path: format!(".ori/trash-capture-{}/{}", uuid::Uuid::new_v4(), basename(path)) }])?;
            records.push(TrashRecord {
                id: uuid::Uuid::new_v4().to_string(),
                group_id: group_id.clone(),
                command: command.to_string(),
                removed_at: removed_at.clone(),
                original_path: path.clone(),
                item_type: backed.item.item_type.clone(),
                symlink_target_path: if backed.item.entry_kind == EntryKind::Symlink { backed.item.target_path.clone() } else { None },
                entry_kind: backed.item.entry_kind,
                todo_id: if backed.item.item_type == "todo" { backed.item.frontmatter.get("id").and_then(Value::as_str).map(str::to_string) } else { None },
                previous_path: context.previous_path,
                next_path: context.next_path,
                position_available: context.position_available,
                order_index: context.order_index,
                trash_path: None,
                current_path: None,
                state: TrashState::Pending,
                fingerprint: fingerprint(&self.absolute(path))?,
                reference_snapshot: serde_json::json!({ "sources": plan.sources.iter().map(|s| serde_json::json!({
                    "oldPath": s.old_path, "newPath": s.new_path,
                    "format": if s.symlink { "symlink" } else if s.old_path.ends_with(".uri") { "link" } else { "markdown" },
                    "original": s.original, "content": s.content, "dependencies": []
                })).collect::<Vec<_>>() }),
                display: context.display,
            });
        }
        for record in &records {
            self.save_trash_record(record)?;
        }
        let mut removal = Removal::default();
        for record in &mut records {
            match self.move_to_trash(record, bookkeeping) {
                Ok(()) => {
                    self.save_trash_record(record)?;
                    removal.results.push(Removed { path: record.original_path.clone(), trash_path: record.trash_path.clone().unwrap_or_default() });
                    removal.records.push(TrashEntry::from(&*record));
                }
                Err(error) => removal.failures.push(Failure { id: Some(record.id.clone()), path: record.original_path.clone(), error: error.to_string() }),
            }
        }
        Ok(removal)
    }

    fn move_to_trash(&self, record: &mut TrashRecord, bookkeeping: bool) -> Result<()> {
        let path = record.original_path.clone();
        let parent_path = parent_item_path(&path).to_string();
        let siblings = self.child_names(&parent_path)?;
        let stamp = format!("{}-{}", now().replace([':', '.'], "-"), &uuid::Uuid::new_v4().to_string()[..8]);
        let trash_path = format!("{TRASH}/{stamp}/{path}");
        let destination = self.absolute(&trash_path);
        self.make_dir_all(destination.parent().unwrap())?;
        self.rename_path(&self.absolute(&path), &destination)?;
        self.mark_vanished(&record.id, &path, fs::read_link(&destination).ok().map(|target| target.to_string_lossy().to_string()));
        let name = basename(&path).to_string();
        if bookkeeping && !is_comment_path(&path) && !self.is_moved_todo(&self.absolute(&parent_path)) {
            self.update_container_metadata(&parent_path, |metadata| {
                with_entry_display(metadata, &name, None);
                let order = append_missing_order_entries(metadata.get("order"), &siblings).into_iter().filter(|entry| *entry != name).collect::<Vec<_>>();
                metadata.insert("order".into(), Value::Array(order.into_iter().map(Value::from).collect()));
            })?;
        }
        if fingerprint(&destination)? != record.fingerprint {
            return Err(conflict("Removed entry changed while it was being trashed"));
        }
        record.trash_path = Some(trash_path);
        record.state = TrashState::Trashed;
        Ok(())
    }

    /// The trash path of a record that is still in the trash, after the checks `requireTrash` makes.
    fn require_trash(&self, record: &TrashRecord) -> Result<std::path::PathBuf> {
        let Some(trash_path) = record.trash_path.as_ref().filter(|_| record.state == TrashState::Trashed) else {
            return Err(conflict(if record.state == TrashState::Deleted { "Entry was permanently deleted".to_string() } else { "Entry is not in trash".to_string() }));
        };
        let absolute = self.absolute(trash_path);
        if fs::symlink_metadata(&absolute).is_err() {
            return Err(conflict(format!("{} is missing from trash or was deleted permanently", record.original_path)));
        }
        if fingerprint(&absolute)? != record.fingerprint {
            return Err(conflict("Trash entry was changed or replaced"));
        }
        Ok(absolute)
    }

    /// Restores records to their original paths and positions, later siblings first.
    pub fn restore(&self, ids: &[String], lookup: &dyn ReferenceLookup) -> Result<Restoration> {
        let mut restoration = Restoration::default();
        let mut records = vec![];
        for id in ids {
            if records.iter().any(|record: &TrashRecord| record.id == *id) {
                continue;
            }
            match self.trash_record(id) {
                Ok(record) => records.push(record),
                Err(error) => restoration.failures.push(Failure { id: Some(id.clone()), path: id.clone(), error: error.to_string() }),
            }
        }
        records.sort_by(|a, b| {
            if parent_item_path(&a.original_path) == parent_item_path(&b.original_path) { b.order_index.cmp(&a.order_index) } else { a.original_path.cmp(&b.original_path) }
        });
        for mut record in records {
            let path = record.original_path.clone();
            match self.restore_one(&mut record, &path, None, lookup, true) {
                Ok(()) => restoration.results.insert(0, Restored { id: record.id.clone(), path, position_available: Some(record.position_available) }),
                Err(error) => restoration.failures.push(Failure { id: Some(record.id.clone()), path, error: error.to_string() }),
            }
        }
        Ok(restoration)
    }

    /// Restores one record to `path`, placed by `placement` when given.
    pub fn restore_to(&self, id: &str, path: &str, placement: Option<&Placement>, lookup: &dyn ReferenceLookup) -> Result<()> {
        let mut record = self.trash_record(id)?;
        self.restore_one(&mut record, path, placement, lookup, true)
    }

    /// The checks a restore of `id` to `path` makes, without restoring: what a history reversal reports as a conflict.
    pub(crate) fn restore_preflight(&self, id: &str, path: &str, parent_exists: bool) -> Result<std::path::PathBuf> {
        let record = self.trash_record(id)?;
        let source = self.require_trash(&record)?;
        self.validate_original(path)?;
        let parent_path = parent_item_path(path).to_string();
        let parent = self.backed(&parent_path)?;
        if parent_exists && (!parent.as_ref().is_some_and(|parent| parent.item.entry_kind == EntryKind::Directory) || fs::symlink_metadata(self.absolute(&parent_path)).map_or(true, |stat| stat.file_type().is_symlink())) {
            return Err(conflict(format!("Original directory no longer exists or is not writable: {parent_path}")));
        }
        if exists(&self.absolute(path)) {
            return Err(conflict(format!("Path is occupied: {path}")));
        }
        self.refuse_in_todo(&self.absolute(&parent_path))?;
        self.refuse_arrival(&source, path)?;
        Ok(source)
    }

    /// A restore that leaves the parent's order and references to the history effects that recorded them.
    pub(crate) fn restore_exact(&self, id: &str, path: &str) -> Result<()> {
        let mut record = self.trash_record(id)?;
        self.restore_one(&mut record, path, None, &crate::mutations::NoReferences, false)
    }

    fn restore_one(&self, record: &mut TrashRecord, path: &str, requested: Option<&Placement>, lookup: &dyn ReferenceLookup, bookkeeping: bool) -> Result<()> {
        let source = self.restore_preflight(&record.id, path, true)?;
        let parent_path = parent_item_path(path).to_string();
        let destination = self.absolute(path);
        let siblings = self.child_placements(&parent_path)?;
        let has = |anchor: &Option<String>| anchor.as_ref().filter(|a| siblings.contains(a)).cloned();
        let placement = match requested {
            Some(placement) => placement.clone(),
            None => match (has(&record.next_path), has(&record.previous_path)) {
                (Some(next), _) => Placement { relative_to: Some(next), position: Some(Position::Above) },
                (None, Some(previous)) => Placement { relative_to: Some(previous), position: Some(Position::Below) },
                (None, None) => Placement::default(),
            },
        };
        record.state = TrashState::Restoring;
        record.current_path = Some(path.to_string());
        self.save_trash_record(record)?;
        let restored = self.restore_physical(record, &source, &destination, path, &parent_path, &placement, lookup, bookkeeping);
        if let Err(error) = restored {
            record.state = TrashState::Trashed;
            record.current_path = None;
            self.save_trash_record(record)?;
            return Err(error);
        }
        record.state = TrashState::Restored;
        self.save_trash_record(record)
    }

    fn restore_physical(&self, record: &TrashRecord, source: &Path, destination: &Path, path: &str, parent_path: &str, placement: &Placement, lookup: &dyn ReferenceLookup, bookkeeping: bool) -> Result<()> {
        if record.entry_kind == EntryKind::Symlink && record.symlink_target_path.is_some() {
            let target = self.absolute(record.symlink_target_path.as_ref().unwrap());
            let relative = pathdiff_relative(destination.parent().unwrap(), &target);
            self.make_dir_all(destination.parent().unwrap())?;
            // Not `make_symlink`: its Created effect would undo the restore a second time beside `mark_appeared`.
            std::os::unix::fs::symlink(if relative.is_empty() { "." } else { &relative }, destination).map_err(io)?;
            self.remove_file(source).map_err(io)?;
        } else {
            self.move_physical(source, destination)?;
        }
        self.mark_appeared(path, Some(&record.id));
        if bookkeeping && !is_comment_path(path) {
            self.update_child_order(parent_path, basename(path), placement, record.display)?;
        }
        if bookkeeping && record.original_path != path {
            let plan = self.prepare_move(lookup, vec![PathMapping { old_path: record.original_path.clone(), new_path: path.to_string() }])?;
            self.apply_references(&plan)?;
        }
        Ok(())
    }

    /// Deletes trash entries for good; the only change that leaves no undo step.
    pub fn delete_permanently(&self, ids: &[String]) -> Result<Restoration> {
        let mut outcome = Restoration::default();
        let mut seen: Vec<&String> = vec![];
        for id in ids {
            if seen.contains(&id) {
                continue;
            }
            seen.push(id);
            let step = || -> Result<TrashRecord> {
                let mut record = self.trash_record(id)?;
                let absolute = self.require_trash(&record)?;
                record.state = TrashState::Deleting;
                self.save_trash_record(&record)?;
                self.remove_tree(&absolute).map_err(io)?;
                record.state = TrashState::Deleted;
                self.save_trash_record(&record)?;
                Ok(record)
            };
            match step() {
                Ok(record) => outcome.results.push(Restored { id: record.id, path: record.original_path, position_available: None }),
                Err(error) => outcome.failures.push(Failure { id: Some(id.clone()), path: id.clone(), error: error.to_string() }),
            }
        }
        Ok(outcome)
    }

    /// Records that are in the trash now, newest first.
    pub fn trash_list(&self) -> Result<Vec<TrashEntry>> {
        let mut entries = vec![];
        let Ok(names) = fs::read_dir(self.absolute(RECORDS)) else { return Ok(entries) };
        for name in names.flatten().map(|e| e.file_name().to_string_lossy().to_string()) {
            let Some(id) = name.strip_suffix(".json") else { continue };
            let record = self.trash_record(id)?;
            if record.state == TrashState::Trashed && self.require_trash(&record).is_ok() {
                entries.push(TrashEntry::from(&record));
            }
        }
        entries.sort_by(|a, b| b.removed_at.cmp(&a.removed_at).then_with(|| a.original_path.cmp(&b.original_path)));
        Ok(entries)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mutations::WalkReferences;

    #[test]
    fn a_removed_entry_comes_back_to_its_path_and_place_and_delete_permanently_ends_the_record() {
        let root = std::env::temp_dir().join(format!("ori-trash-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        for name in ["a.md", "b.md", "c.md"] {
            fs::write(root.join(name), name).unwrap();
        }
        fs::create_dir_all(root.join(".ori")).unwrap();
        fs::write(root.join(".ori/meta.json"), "{\"order\":[\"a.md\",\"b.md\",\"c.md\"]}").unwrap();
        let engine = Engine::open(&root).unwrap();
        let lookup = WalkReferences(&engine);
        let removal = engine.remove(&["b.md".to_string()], "Remove", &lookup).unwrap();
        let id = removal.records[0].id.clone();
        assert!(!root.join("b.md").exists());
        assert_eq!((removal.records[0].previous_path.as_deref(), removal.records[0].next_path.as_deref()), (Some("a.md"), Some("c.md")));
        assert_eq!(engine.trash_list().unwrap().len(), 1);
        let restored = engine.restore(&[id.clone()], &lookup).unwrap();
        assert_eq!(restored.results.iter().map(|r| (r.id.clone(), r.path.clone())).collect::<Vec<_>>(), [(id.clone(), "b.md".to_string())]);
        assert_eq!(engine.child_placements("").unwrap(), ["a.md", "b.md", "c.md"]);
        assert_eq!(engine.trash_record(&id).unwrap().state, TrashState::Restored);
        let again = engine.remove(&["b.md".to_string()], "Remove", &lookup).unwrap();
        let deleted = engine.delete_permanently(&[again.records[0].id.clone()]).unwrap();
        assert!(deleted.failures.is_empty());
        assert_eq!(engine.trash_record(&again.records[0].id).unwrap().state, TrashState::Deleted);
        fs::remove_dir_all(&root).unwrap();
    }
}
