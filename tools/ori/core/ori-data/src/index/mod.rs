//! The index: every item of a workspace, its references and search text, in a SQLite file under `.ori/cache`, so queries read one snapshot instead of walking the files.
//!
//! It is disposable derived state, in its own file beside the TypeScript index so both can coexist. A full walk builds it; a list of changed paths updates it, which is how a change feed and Ori's own writes drive it.

mod build;
pub(crate) mod references;
mod search;
mod snapshot;

pub use search::{Accesses, SearchEntry, SearchIndex};
pub use snapshot::Snapshot;

use crate::engine::Engine;
use crate::model::{Error, Item, Result};
use build::Prepared;
use references::Reference;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::{BTreeSet, HashSet};
use std::path::Path;
use std::time::Instant;

pub const SCHEMA_VERSION: i64 = 8;
pub const DATABASE: &str = "index-rust.sqlite";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexStatus {
    pub state: &'static str,
    pub schema_version: i64,
    pub generation: i64,
    pub indexed_at: Option<String>,
    pub last_duration_ms: i64,
    pub item_count: i64,
    pub changed_count: i64,
    pub reference_count: i64,
}

/// Where the index last caught up to in the host's change source: a feed's cursor and the id of the device whose journal the cursor counts in, or git's commit with the paths that were dirty then and when they were checked. A checkpoint of none came from a walk.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Checkpoint {
    pub feed_cursor: Option<i64>,
    pub feed_device_id: Option<String>,
    pub git_commit: Option<String>,
    pub dirty_paths: Vec<String>,
    pub dirty_checked_at: Option<i64>,
}

pub struct Index {
    connection: Connection,
    snapshot: Option<Snapshot>,
    search: Option<(i64, SearchIndex)>,
    activity: std::sync::Arc<crate::agent_activity::AgentActivity>,
}

fn sql(error: rusqlite::Error) -> Error {
    Error::Io(format!("index: {error}"))
}

impl Index {
    pub fn open(root: &Path) -> Result<Index> {
        let directory = root.join(".ori/cache");
        std::fs::create_dir_all(&directory).map_err(|error| Error::Io(error.to_string()))?;
        let connection = Connection::open(directory.join(DATABASE)).map_err(sql)?;
        connection.busy_timeout(std::time::Duration::from_secs(30)).map_err(sql)?;
        connection.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;").map_err(sql)?;
        let mut index = Index { connection, snapshot: None, search: None, activity: Default::default() };
        index.ensure_schema()?;
        Ok(index)
    }

    fn ensure_schema(&mut self) -> Result<()> {
        let version: Option<i64> = self.connection.query_row("SELECT schema_version FROM meta WHERE id = 1", [], |row| row.get(0)).optional().unwrap_or(None);
        if version == Some(SCHEMA_VERSION) {
            return Ok(());
        }
        self.connection
            .execute_batch(
                &format!("DROP TABLE IF EXISTS items; DROP TABLE IF EXISTS refs; DROP TABLE IF EXISTS meta; DROP TABLE IF EXISTS checkpoint;
                 CREATE TABLE meta (id INTEGER PRIMARY KEY CHECK (id = 1), schema_version INTEGER NOT NULL, generation INTEGER NOT NULL, indexed_at TEXT, last_duration_ms INTEGER NOT NULL, item_count INTEGER NOT NULL, changed_count INTEGER NOT NULL, ignore_policy TEXT);
                 CREATE TABLE items (path TEXT PRIMARY KEY, item_json TEXT NOT NULL) WITHOUT ROWID;
                 CREATE TABLE refs (source_path TEXT NOT NULL, kind TEXT NOT NULL, target_path TEXT NOT NULL);
                 CREATE INDEX refs_source ON refs (source_path);
                 CREATE INDEX refs_target ON refs (target_path);
                 CREATE TABLE checkpoint (id INTEGER PRIMARY KEY CHECK (id = 1), feed_cursor INTEGER, feed_device_id TEXT, git_commit TEXT, dirty_paths TEXT, dirty_checked_at INTEGER);
                 INSERT INTO meta VALUES (1, {SCHEMA_VERSION}, 0, NULL, 0, 0, 0, NULL);
                 INSERT INTO checkpoint VALUES (1, NULL, NULL, NULL, NULL, NULL);"),
            )
            .map_err(sql)?;
        self.snapshot = None;
        Ok(())
    }

    pub fn status(&self) -> Result<IndexStatus> {
        self.connection
            .query_row("SELECT generation, indexed_at, last_duration_ms, item_count, changed_count, (SELECT COUNT(*) FROM refs) FROM meta WHERE id = 1", [], |row| {
                let indexed_at: Option<String> = row.get(1)?;
                Ok(IndexStatus {
                    state: if indexed_at.is_some() { "ready" } else { "missing" },
                    schema_version: SCHEMA_VERSION,
                    generation: row.get(0)?,
                    indexed_at,
                    last_duration_ms: row.get(2)?,
                    item_count: row.get(3)?,
                    changed_count: row.get(4)?,
                    reference_count: row.get(5)?,
                })
            })
            .map_err(sql)
    }

    fn has_item(&self, path: &str) -> Result<bool> {
        self.connection.query_row("SELECT 1 FROM items WHERE path = ?", [path], |_| Ok(())).optional().map(|row| row.is_some()).map_err(sql)
    }

    /// The ignore patterns and git setting the index was last built under.
    pub fn ignore_policy(&self) -> Result<Option<String>> {
        self.connection.query_row("SELECT ignore_policy FROM meta WHERE id = 1", [], |row| row.get(0)).map_err(sql)
    }

    pub fn set_ignore_policy(&self, policy: &str) -> Result<()> {
        self.connection.execute("UPDATE meta SET ignore_policy = ? WHERE id = 1", [policy]).map_err(sql)?;
        Ok(())
    }

    pub fn needs_build(&self) -> Result<bool> {
        Ok(self.status()?.state == "missing")
    }

    pub fn checkpoint(&self) -> Result<Checkpoint> {
        self.connection
            .query_row("SELECT feed_cursor, feed_device_id, git_commit, dirty_paths, dirty_checked_at FROM checkpoint WHERE id = 1", [], |row| {
                let dirty: Option<String> = row.get(3)?;
                Ok(Checkpoint {
                    feed_cursor: row.get(0)?,
                    feed_device_id: row.get(1)?,
                    git_commit: row.get(2)?,
                    dirty_paths: dirty.and_then(|json| serde_json::from_str(&json).ok()).unwrap_or_default(),
                    dirty_checked_at: row.get(4)?,
                })
            })
            .map_err(sql)
    }

    pub fn set_checkpoint(&self, checkpoint: &Checkpoint) -> Result<()> {
        let dirty = serde_json::to_string(&checkpoint.dirty_paths).map_err(|error| Error::Invalid(error.to_string()))?;
        self.connection
            .execute(
                "UPDATE checkpoint SET feed_cursor = ?, feed_device_id = ?, git_commit = ?, dirty_paths = ?, dirty_checked_at = ? WHERE id = 1",
                params![checkpoint.feed_cursor, checkpoint.feed_device_id, checkpoint.git_commit, dirty, checkpoint.dirty_checked_at],
            )
            .map_err(sql)?;
        Ok(())
    }

    /// Walks the whole workspace and replaces everything in the index.
    pub fn build(&mut self, engine: &Engine) -> Result<IndexStatus> {
        let walked = Self::walk(engine)?;
        let status = self.install(walked)?;
        self.set_ignore_policy(&engine.ignore_policy())?;
        Ok(status)
    }

    /// The read half of a build, which needs no index, so a host can do it without holding the index lock.
    pub fn walk(engine: &Engine) -> Result<Walked> {
        let started = Instant::now();
        let paths = build::scan(engine)?;
        Ok(Walked { started, prepared: build::prepare(engine, &paths) })
    }

    /// The write half of a build.
    pub fn install(&mut self, walked: Walked) -> Result<IndexStatus> {
        self.write(walked.started, walked.prepared, WriteScope::Everything)
    }

    /// Brings the index up to date with a list of changed paths (files, directories and deletions, as a change feed reports them): each path and its ancestors are read again, a directory or a vanished path with its whole subtree, and what is gone is removed.
    pub fn refresh(&mut self, engine: &Engine, changed: &[String]) -> Result<IndexStatus> {
        let started = Instant::now();
        let mut subtrees = BTreeSet::new();
        let mut singles = BTreeSet::new();
        for changed_path in changed {
            let Some(path) = build::indexed_owner(changed_path) else { continue };
            if engine.is_leaf(&path) || build::is_metadata_file(changed_path) {
                singles.insert(path.clone());
            } else {
                subtrees.insert(path.clone());
            }
            // An ancestor's row (children, latest comment) changes only when something under it appears or goes, or a comment changes.
            if crate::text::is_comment_path(&path) || self.has_item(&path)? != engine.absolute(&path).symlink_metadata().is_ok() {
                singles.extend(build::ancestors(&path));
            }
            // A todo counts its open decisions, so a decision's change is its parent's too.
            if ori_view::decision::is_decision_name(path.rsplit('/').next().unwrap_or_default()) {
                singles.insert(path.rfind('/').map_or(String::new(), |index| path[..index].to_string()));
            }
        }
        let mut prepared = Vec::new();
        for subtree in &subtrees {
            let mut paths = build::scan_subtree(engine, subtree)?;
            paths.push(subtree.clone());
            prepared.extend(build::prepare(engine, &paths));
            singles.remove(subtree);
        }
        let singles: Vec<String> = singles.into_iter().collect();
        prepared.extend(build::prepare(engine, &singles));
        self.write(started, prepared, WriteScope::Subtrees(subtrees.into_iter().collect()))
    }

    fn write(&mut self, started: Instant, mut prepared: Vec<Prepared>, scope: WriteScope) -> Result<IndexStatus> {
        if let Some(error) = prepared.iter_mut().find_map(|entry| entry.unreadable.take().map(|message| (entry.path.clone(), message))) {
            return Err(Error::Io(format!("Permission denied: {}", error.0)));
        }
        let transaction = self.connection.transaction().map_err(sql)?;
        match &scope {
            WriteScope::Everything => transaction.execute_batch("DELETE FROM items; DELETE FROM refs;").map_err(sql)?,
            WriteScope::Subtrees(prefixes) => {
                // `/` is followed by `0` in byte order, so the rows under a prefix are a key range, which the indexes serve (a LIKE scans the table).
                for prefix in prefixes {
                    let (from, upper) = (format!("{prefix}/"), format!("{prefix}0"));
                    transaction.execute("DELETE FROM items WHERE path >= ?1 AND path < ?2", [&from, &upper]).map_err(sql)?;
                    transaction.execute("DELETE FROM refs WHERE source_path >= ?1 AND source_path < ?2", [&from, &upper]).map_err(sql)?;
                }
            }
        }
        {
            let mut delete_item = transaction.prepare_cached("DELETE FROM items WHERE path = ?").map_err(sql)?;
            let mut delete_refs = transaction.prepare_cached("DELETE FROM refs WHERE source_path = ?").map_err(sql)?;
            let mut put_item = transaction.prepare_cached("INSERT INTO items (path, item_json) VALUES (?, ?)").map_err(sql)?;
            let mut put_ref = transaction.prepare_cached("INSERT INTO refs (source_path, kind, target_path) VALUES (?, ?, ?)").map_err(sql)?;
            for Prepared { path, item, references, .. } in &prepared {
                if matches!(scope, WriteScope::Subtrees(_)) {
                    delete_item.execute([path]).map_err(sql)?;
                    delete_refs.execute([path]).map_err(sql)?;
                }
                let Some(item) = item else { continue };
                put_item.execute(params![path, serde_json::to_string(item).map_err(|error| Error::Io(error.to_string()))?]).map_err(sql)?;
                for Reference { kind, target } in references {
                    put_ref.execute(params![path, kind, target]).map_err(sql)?;
                }
            }
        }
        let count: i64 = transaction.query_row("SELECT COUNT(*) FROM items", [], |row| row.get(0)).map_err(sql)?;
        let indexed_at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        transaction
            .execute(
                "UPDATE meta SET generation = generation + 1, indexed_at = ?, last_duration_ms = ?, item_count = ?, changed_count = ? WHERE id = 1",
                params![indexed_at, started.elapsed().as_millis() as i64, count, prepared.len() as i64],
            )
            .map_err(sql)?;
        transaction.commit().map_err(sql)?;
        let status = self.status()?;
        let patchable = self.snapshot.as_ref().is_some_and(|snapshot| snapshot.generation + 1 == status.generation);
        match (&scope, patchable) {
            (WriteScope::Subtrees(prefixes), true) => {
                let changed = prepared.into_iter().map(|Prepared { path, item, .. }| (path, item)).collect();
                self.snapshot.as_mut().unwrap().patch(status.generation, prefixes, changed);
            }
            _ => self.snapshot = None,
        }
        Ok(status)
    }

    /// The items as they stood at the index's generation. Read from the file when the index has moved since this was last asked, which covers another process's writes.
    pub fn snapshot(&mut self) -> Result<&Snapshot> {
        let generation = self.status()?.generation;
        if self.snapshot.as_ref().is_none_or(|snapshot| snapshot.generation != generation) {
            let mut statement = self.connection.prepare("SELECT item_json FROM items").map_err(sql)?;
            let items = statement
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(sql)?
                .map(|json| serde_json::from_str::<Item>(&json.map_err(sql)?).map_err(|error| Error::Io(format!("index row: {error}"))))
                .collect::<Result<Vec<Item>>>()?;
            self.snapshot = Some(Snapshot::new(generation, items, self.activity.clone()));
        }
        Ok(self.snapshot.as_ref().unwrap())
    }

    /// The sessions' activity the snapshot's `touchedAt` values come from.
    pub fn set_activity(&mut self, activity: std::sync::Arc<crate::agent_activity::AgentActivity>) {
        if let Some(snapshot) = self.snapshot.as_mut() {
            snapshot.set_activity(&activity);
        }
        self.activity = activity;
    }

    /// The paths the given sources link to by Markdown links, wiki links, embeds and heading links, not those in a header.
    pub fn linked_targets(&self, sources: &[String]) -> Result<HashSet<String>> {
        let mut statement = self.connection.prepare_cached("SELECT DISTINCT target_path FROM refs WHERE source_path = ? AND kind <> 'header-path'").map_err(sql)?;
        let mut targets = HashSet::new();
        for source in sources {
            for target in statement.query_map([source], |row| row.get::<_, String>(0)).map_err(sql)? {
                targets.insert(target.map_err(sql)?);
            }
        }
        Ok(targets)
    }

    /// The sources a move of `old_path` may need to rewrite: Markdown and link files that refer to it or anything under it, those under it (their relative references move with them), every symlink, and the metadata file of each query folder, the only metadata that holds references. A superset of what changes.
    pub fn move_sources(&mut self, engine: &Engine, old_path: &str) -> Result<Vec<String>> {
        let mut sources: BTreeSet<String> = BTreeSet::new();
        let (from, upper) = (format!("{old_path}/"), format!("{old_path}0"));
        {
            let mut statement = self
                .connection
                .prepare_cached(
                    "SELECT source_path FROM refs WHERE target_path = ?1 UNION SELECT source_path FROM refs WHERE target_path >= ?2 AND target_path < ?3 \
                     UNION SELECT source_path FROM refs WHERE source_path = ?1 UNION SELECT source_path FROM refs WHERE source_path >= ?2 AND source_path < ?3",
                )
                .map_err(sql)?;
            for source in statement.query_map(params![old_path, from, upper], |row| row.get::<_, String>(0)).map_err(sql)? {
                sources.insert(source.map_err(sql)?);
            }
        }
        for item in self.snapshot()?.items() {
            if item.entry_kind == crate::model::EntryKind::Symlink {
                // A symlink needs a rewrite when it sits under the moved path (a relative target moves with it) or points into it; one whose target is unknown stays a candidate.
                let inside = |path: &str| path == old_path || path.starts_with(&from);
                if inside(&item.path) || item.target_path.as_deref().is_none_or(inside) {
                    sources.insert(item.path.clone());
                }
            } else if item.entry_kind == crate::model::EntryKind::Directory && (item.item_type == "query" || item.frontmatter.get("query").is_some_and(|query| query.is_string())) {
                for metadata in [".ori/meta.json", ".ori.json"] {
                    let source = if item.path.is_empty() { metadata.to_string() } else { format!("{}/{metadata}", item.path) };
                    if engine.absolute(&source).is_file() {
                        sources.insert(source);
                        break;
                    }
                }
            }
        }
        Ok(sources.into_iter().collect())
    }

    /// The search entries and link addresses of the snapshot, kept for as long as the generation stands.
    pub fn search_index(&mut self) -> Result<&SearchIndex> {
        let generation = self.snapshot()?.generation;
        if self.search.as_ref().is_none_or(|(cached, _)| *cached != generation) {
            let index = SearchIndex::new(self.snapshot.as_ref().unwrap());
            self.search = Some((generation, index));
        }
        Ok(&self.search.as_ref().unwrap().1)
    }
}

/// A workspace read for a build, not yet written.
pub struct Walked {
    started: Instant,
    prepared: Vec<Prepared>,
}

enum WriteScope {
    Everything,
    /// The paths prepared replace their rows; so does every row under these subtree roots.
    Subtrees(Vec<String>),
}

/// The reference index as a move's lookup: what refers to a path comes from the `refs` table instead of a walk.
pub struct IndexReferences<'a>(pub &'a Engine);

impl crate::mutations::ReferenceLookup for IndexReferences<'_> {
    fn sources_for_move(&self, old_path: &str) -> Result<Vec<String>> {
        self.0.move_sources(old_path)
    }
}
