//! The engine's query surface: index upkeep, `evaluate`, `search`, and the results of a query folder's listing.

use super::{collate_compare, field_value, listing_groups, merge_order, pin_results, sort_items, Clock, DateContext, Field, GroupRow, Matcher, Query, Relations, SlotKind, Sort, Subject, is_unknown_field, unknown_field_notice};
use crate::engine::{normalize, Engine};
use crate::index::{Checkpoint, Index, IndexStatus};
use crate::model::*;
use crate::text::rendered_entry_text;
use crate::visibility;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering;

/// What a request that needs the index answers while its first build is running.
pub const INDEX_BUILDING: &str = "The index is still being built";

/// What a client says of a listing: whether to include what `hidden` and `filter` leave out, its dates, and optionally only some own entries.
#[derive(Debug, Clone, Default)]
pub struct ListOptions {
    pub include_hidden: bool,
    pub as_of: Option<String>,
    pub time_zone: Option<String>,
    pub entry_paths: Option<Vec<String>>,
    /// The `hidden` and `filter` expressions to judge by, in place of the workspace's (a document view that includes what they leave out).
    pub visibility: Option<(String, String)>,
}

fn subject<'a>(blocked: &HashMap<String, bool>, item: &'a Item) -> Subject<'a> {
    Subject::of(item, blocked.get(&item.path).copied())
}

/// A temporary expression to evaluate, optionally added to a saved query's own, in the client's dates.
#[derive(Debug, Clone, Default)]
pub struct QueryOptions {
    pub as_of: Option<String>,
    pub time_zone: Option<String>,
    pub query_path: Option<String>,
}

pub(crate) struct Page {
    pub entries: Vec<Entry>,
    pub hidden_paths: Vec<String>,
    pub filtered_paths: Vec<String>,
    pub group: Option<ListingGroups>,
    /// Notices a client shows beside the page: what a saved view asks that this engine cannot do yet.
    pub notices: Vec<String>,
}

/// Groupings the clients make themselves; a saved group on one of these is not a field to group by.
const CLIENT_GROUPINGS: [&str; 6] = ["none", "attention", "agent", "status", "type", "parent"];

/// Checks a saved group: one of the clients' groupings or a query field.
pub fn validate_group(group: &str) -> Result<()> {
    if !CLIENT_GROUPINGS.contains(&group) {
        Field::parse(group)?;
    }
    Ok(())
}

pub(crate) fn stored_order(metadata: &Fields) -> Vec<String> {
    metadata.get("order").and_then(Value::as_array).map(|items| items.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default()
}

pub(crate) fn has_query(item: &Item) -> bool {
    item.entry_kind == EntryKind::Directory && matches!(item.frontmatter.get("query"), Some(Value::String(_)))
}

fn saved_field<'a>(item: &'a Item, field: &str) -> Option<&'a str> {
    if item.entry_kind != EntryKind::Directory {
        return None;
    }
    item.frontmatter.get(field).and_then(Value::as_str).map(str::trim).filter(|value| !value.is_empty())
}

impl Engine {
    fn with_index<T>(&self, work: impl FnOnce(&mut Index) -> Result<T>) -> Result<T> {
        let mut guard = self.index.lock().map_err(|_| Error::Io("index lock poisoned".into()))?;
        if guard.is_none() {
            *guard = Some(Index::open(self.root())?);
        }
        let index = guard.as_mut().unwrap();
        if index.needs_build()? {
            if self.building.load(Ordering::SeqCst) {
                return Err(Error::Io(INDEX_BUILDING.into()));
            }
            index.build(self)?;
        } else if !self.building.load(Ordering::SeqCst) && index.ignore_policy()?.as_deref() != Some(self.ignore_policy().as_str()) {
            index.build(self)?;
        }
        index.set_activity(self.agent_activity());
        work(index)
    }

    pub fn index_status(&self) -> Result<IndexStatus> {
        self.with_index(|index| index.status())
    }

    /// Reads the whole workspace again and replaces the index. The walk runs without the index lock: until it is written, requests that need an index that was never built answer `INDEX_BUILDING`, and the others use the old one.
    pub fn index_rebuild(&self) -> Result<IndexStatus> {
        self.reload_settings();
        self.building.store(true, Ordering::SeqCst);
        let walked = Index::walk(self);
        let result = walked.and_then(|walked| {
            let mut guard = self.index.lock().map_err(|_| Error::Io("index lock poisoned".into()))?;
            if guard.is_none() {
                *guard = Some(Index::open(self.root())?);
            }
            let index = guard.as_mut().unwrap();
            let status = index.install(walked)?;
            index.set_ignore_policy(&self.ignore_policy())?;
            Ok(status)
        });
        self.building.store(false, Ordering::SeqCst);
        result
    }

    /// Whether `index_rebuild` is walking the workspace.
    pub fn index_building(&self) -> bool {
        self.building.load(Ordering::SeqCst)
    }

    /// Reads the given changed paths again (and their ancestors), as a change feed or Ori's own writes report them.
    pub fn index_refresh(&self, paths: &[String]) -> Result<IndexStatus> {
        // Asking git or tide what it ignores takes tens of milliseconds, so only a change to what they read asks again.
        if paths.iter().any(|path| path.ends_with(".gitignore") || path.ends_with(".tideignore") || path == ".ori/settings.json" || path.ends_with(".git/info/exclude")) {
            self.reload_settings();
        }
        self.with_index(|index| index.refresh(self, paths))
    }

    pub(crate) fn move_sources(&self, old_path: &str) -> Result<Vec<String>> {
        self.with_index(|index| index.move_sources(self, old_path))
    }

    /// Where the index last caught up to; the empty checkpoint when the index has not been built, without building it.
    pub fn index_checkpoint(&self) -> Result<Checkpoint> {
        let mut guard = self.index.lock().map_err(|_| Error::Io("index lock poisoned".into()))?;
        if guard.is_none() {
            *guard = Some(Index::open(self.root())?);
        }
        let index = guard.as_ref().unwrap();
        if index.needs_build()? {
            return Ok(Checkpoint::default());
        }
        index.checkpoint()
    }

    pub fn set_index_checkpoint(&self, checkpoint: &Checkpoint) -> Result<()> {
        self.with_index(|index| index.set_checkpoint(checkpoint))
    }

    /// The items matching an expression, in path order, as `/query/evaluate` returns them.
    pub fn evaluate(&self, expression: &str, options: &QueryOptions) -> Result<Vec<Item>> {
        let combined = match &options.query_path {
            Some(path) => format!("{} {expression}", self.saved_query(path)?.0).trim().to_string(),
            None => expression.to_string(),
        };
        let query = Query::parse(&combined)?;
        let clock = Clock::checked(DateContext { as_of: options.as_of.clone(), time_zone: options.time_zone.clone() })?;
        Ok(self.matching(&query, &clock, &HashSet::new(), None)?.into_iter().map(|(item, _)| item).collect())
    }

    /// Distinct values with counts for each facet field, over a saved query's result or the whole index; boolean fields report only their `true` count.
    pub fn facets(&self, query_path: Option<&str>, dates: DateContext) -> Result<Vec<Value>> {
        const VALUE_LIMIT: usize = 40;
        const FIELDS: [&str; 11] = ["status", "type", "blocked", "review", "actionable", "assigned", "scheduled", "reminder", "booked", "dot", "log"];
        const DATE_PREDICATES: [&str; 2] = ["schedule.from>today", "due<=today"];
        let clock = Clock::checked(dates)?;
        let (items, blocked): (Vec<Item>, HashMap<String, bool>) = match query_path {
            Some(path) => {
                let path = normalize(path)?;
                let host = self.backed(&path)?.ok_or_else(|| self.not_found(&path))?;
                let metadata = self.metadata_fields(&host.absolute);
                self.query_results(&host.item, &metadata, &HashSet::new(), &clock, None).map(|(items, blocked, _)| (items, blocked))?
            }
            None => {
                let matches = self.matching(&Query::parse("")?, &clock, &HashSet::new(), None)?;
                let blocked = matches.iter().map(|(item, blocked)| (item.path.clone(), *blocked)).collect();
                (matches.into_iter().map(|(item, _)| item).collect(), blocked)
            }
        };
        let mut fields = vec![];
        for name in FIELDS {
            let field = Field::parse(name)?;
            let mut counts: HashMap<String, usize> = HashMap::new();
            for item in &items {
                let Some(value) = field_value(&subject(&blocked, item), &field, &clock)? else { continue };
                if value != "false" {
                    *counts.entry(value).or_default() += 1;
                }
            }
            let mut values: Vec<(String, usize)> = counts.into_iter().collect();
            values.sort_by(|left, right| right.1.cmp(&left.1).then_with(|| collate_compare(&left.0, &right.0)));
            values.truncate(VALUE_LIMIT);
            fields.push(serde_json::json!({ "field": name, "values": values.into_iter().map(|(value, count)| serde_json::json!({ "value": value, "count": count })).collect::<Vec<_>>() }));
        }
        let mut counted = vec![];
        for predicate in DATE_PREDICATES {
            let query = Query::parse(predicate)?;
            let relations = Relations::default();
            let matcher = Matcher::new(&query, &relations, &clock)?;
            let mut count = 0;
            for item in &items {
                if matcher.matches(&Subject::of(item, None))? {
                    count += 1;
                }
            }
            counted.push(serde_json::json!({ "value": predicate, "count": count }));
        }
        fields.push(serde_json::json!({ "field": "dates", "values": counted }));
        Ok(fields)
    }

    /// Each todo whose id is in `ids`: its id, path, title (null when absent) and status (`ready` when absent), as hydration finds a blocker.
    pub fn todo_references(&self, ids: &[String]) -> Result<Vec<serde_json::Value>> {
        self.with_index(|index| {
            let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
            Ok(index
                .snapshot()?
                .items()
                .filter(|item| item.item_type == "todo")
                .filter_map(|item| {
                    let id = item.frontmatter.get("id")?.as_str()?;
                    wanted.contains(id).then(|| {
                        serde_json::json!({
                            "id": id,
                            "path": item.path,
                            "title": item.frontmatter.get("title").and_then(Value::as_str),
                            "status": item.frontmatter.get("status").and_then(Value::as_str).unwrap_or("ready"),
                        })
                    })
                })
                .collect())
        })
    }

    /// Every indexed todo's status by todo id, as `/todo/statuses` answers.
    pub fn todo_statuses(&self) -> Result<serde_json::Map<String, Value>> {
        self.with_index(|index| {
            Ok(index
                .snapshot()?
                .items()
                .filter(|item| item.item_type == "todo")
                .filter_map(|item| {
                    let id = item.frontmatter.get("id")?.as_str()?;
                    let status = item.frontmatter.get("status")?.as_str()?;
                    Some((id.to_string(), Value::String(status.to_string())))
                })
                .collect())
        })
    }

    fn history_path(&self) -> std::path::PathBuf {
        self.root().join(".ori/cache/search-history.sqlite")
    }

    /// Records that an item was opened, for Recents and for ranking searches (the same file the TypeScript server keeps).
    pub fn record_access(&self, path: &str) -> Result<()> {
        let file = self.history_path();
        std::fs::create_dir_all(file.parent().unwrap()).map_err(|error| Error::Io(error.to_string()))?;
        let io = |error: rusqlite::Error| Error::Io(error.to_string());
        let connection = rusqlite::Connection::open(file).map_err(io)?;
        connection.busy_timeout(std::time::Duration::from_secs(5)).map_err(io)?;
        connection.execute_batch("CREATE TABLE IF NOT EXISTS accesses (path TEXT PRIMARY KEY, access_count INTEGER NOT NULL, last_accessed_at INTEGER NOT NULL);").map_err(io)?;
        connection
            .execute(
                "INSERT INTO accesses (path, access_count, last_accessed_at) VALUES (?1, 1, ?2) ON CONFLICT(path) DO UPDATE SET access_count = access_count + 1, last_accessed_at = excluded.last_accessed_at",
                rusqlite::params![path, chrono::Utc::now().timestamp_millis()],
            )
            .map_err(io)?;
        Ok(())
    }

    fn access_history(&self) -> crate::index::Accesses {
        let file = self.history_path();
        if !file.exists() {
            return Default::default();
        }
        let read = || -> rusqlite::Result<crate::index::Accesses> {
            let connection = rusqlite::Connection::open_with_flags(file, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            let mut statement = connection.prepare("SELECT path, access_count, last_accessed_at FROM accesses")?;
            let rows = statement.query_map([], |row| Ok((row.get::<_, String>(0)?, (row.get::<_, i64>(1)?, row.get::<_, i64>(2)?))))?;
            rows.collect()
        };
        read().unwrap_or_default()
    }

    /// The items best matching a search text by name, title, path and the links they hold.
    pub fn search(&self, text: &str, limit: usize) -> Result<Vec<Item>> {
        let history = self.access_history();
        let now = chrono::Utc::now().timestamp_millis();
        let paths = self.with_index(|index| Ok(index.search_index()?.search(text, limit, &history, now)))?;
        let mut items = Vec::new();
        for path in paths {
            if let Ok(item) = self.get(&path) {
                items.push(item);
            }
            if items.len() >= limit {
                break;
            }
        }
        Ok(items)
    }

    /// A query item's expression and sort and group fields.
    fn saved_query(&self, path: &str) -> Result<(String, Item)> {
        let path = normalize(path)?;
        let item = self.backed(&path)?.ok_or_else(|| self.not_found(&path))?.item;
        if !has_query(&item) {
            return Err(Error::Invalid(format!("Item is not a query: {path}")));
        }
        Ok((item.frontmatter.get("query").and_then(Value::as_str).unwrap_or_default().to_string(), item))
    }

    /// The indexed items a query matches, each with its blocked state, leaving out symlinks, comments the query does not ask for, and `exclude`.
    /// The items `query` matches, leaving out `exclude`; with `only`, just those of the paths it names.
    fn matching(&self, query: &Query, clock: &Clock, exclude: &HashSet<String>, only: Option<&[String]>) -> Result<Vec<(Item, bool)>> {
        let relations = self.relations(query)?;
        let matcher = Matcher::new(query, &relations, clock)?;
        let comments = query.asks_for_comments();
        self.with_index(|index| {
            let snapshot = index.snapshot()?;
            let mut found = Vec::new();
            for item in snapshot.items() {
                if item.entry_kind == EntryKind::Symlink || (!comments && item.item_type == "comment") || exclude.contains(&item.path) || only.is_some_and(|only| !only.contains(&item.path)) {
                    continue;
                }
                let blocked = snapshot.is_blocked(&item.path);
                if matcher.matches(&Subject::of(item, Some(blocked)))? {
                    found.push((item.clone(), blocked));
                }
            }
            Ok(found)
        })
    }

    /// The paths `directory:` and `linked-from:` predicates name, each with what they hold.
    pub(crate) fn relations(&self, query: &Query) -> Result<Relations> {
        let mut relations = Relations::default();
        for path in query.directories() {
            let normal = normalize(path)?;
            let directory = self.backed(&normal)?.ok_or_else(|| self.not_found(&normal))?;
            if directory.item.entry_kind != EntryKind::Directory {
                return Err(Error::Invalid(format!("Directory predicate is not a directory: {path}")));
            }
            let mut held = HashSet::new();
            for child in self.children(&directory)? {
                let target = child.item.target_path.as_deref().filter(|target| child.item.entry_kind == EntryKind::Symlink && self.backed(target).ok().flatten().is_some());
                held.insert(target.unwrap_or(&child.item.path).to_string());
            }
            relations.directories.insert(path.to_string(), held);
        }
        for path in query.linked_from() {
            let normal = normalize(path)?;
            let page = self.backed(&normal)?.ok_or_else(|| self.not_found(&normal))?;
            let mut sources = Vec::new();
            if page.item.entry_kind == EntryKind::Directory {
                let metadata = self.metadata_fields(&page.absolute);
                let display = crate::engine::parse_display(metadata.get("display"));
                for child in self.children(&page)? {
                    let path = child.item.path.clone();
                    if self.entry(child, &display)?.raw_text.is_some() {
                        sources.push(path);
                    }
                }
                let readme = if normal.is_empty() { "README.md".to_string() } else { format!("{normal}/README.md") };
                if self.is_leaf(&readme) {
                    sources.push(readme);
                }
            } else {
                sources.push(normal.clone());
            }
            let targets = self.with_index(|index| index.linked_targets(&sources))?;
            relations.linked_from.insert(path.to_string(), targets);
        }
        Ok(relations)
    }

    /// A listing's rows with a query's results arranged among the own entries, what the visibility expressions drop and fold, and the saved group.
    pub(crate) fn listing_page(&self, directory: &Item, own: Vec<Entry>, metadata: &Fields, options: &ListOptions) -> Result<Page> {
        let clock = Clock::checked(DateContext { as_of: options.as_of.clone(), time_zone: options.time_zone.clone() })?;
        let mut resolve = |query: &Query| self.relations(query);
        let own_subjects: Vec<Subject> = own.iter().map(|entry| Subject { item: entry.target.as_ref().unwrap_or(&entry.item), path: &entry.item.path, blocked: None }).collect();
        let (hidden_expression, filter_expression) = options.visibility.clone().unwrap_or_else(|| (self.settings().hidden.clone(), self.settings().filter.clone()));
        let (mut hidden_paths, mut filtered_paths) = visibility::partition(&own_subjects, &hidden_expression, &filter_expression, &clock, &mut resolve)?;
        drop(own_subjects);
        let mut entries = own;
        let mut notices = Vec::new();
        if has_query(directory) {
            let (rows, hidden, filtered, found) = self.query_rows(directory, entries, metadata, &clock, (&hidden_expression, &filter_expression), &mut resolve, options.entry_paths.as_deref())?;
            entries = rows;
            notices = found;
            hidden_paths.extend(hidden);
            filtered_paths.extend(filtered);
        }
        let omitted: HashSet<&String> = hidden_paths.iter().chain(&filtered_paths).collect();
        entries.retain(|entry| options.include_hidden || !omitted.contains(&entry.item.path));
        let field = saved_field(directory, "group").filter(|field| !CLIENT_GROUPINGS.contains(field));
        if let Some(field) = field.filter(|field| is_unknown_field(field)) {
            let notice = unknown_field_notice(field);
            if !notices.contains(&notice) {
                notices.push(notice);
            }
        }
        let field = field.filter(|field| !is_unknown_field(field));
        let group = field.map(|field| {
            let folded: HashSet<&String> = filtered_paths.iter().collect();
            let rows: Vec<GroupRow> = entries
                .iter()
                .filter(|entry| !folded.contains(&entry.item.path))
                .map(|entry| GroupRow {
                    path: &entry.item.path,
                    frontmatter: (entry.presentation_kind == Presentation::Entry).then_some(&entry.item.frontmatter),
                    activity_at: entry.item.activity_at.as_ref().and_then(|at| at.as_deref()),
                    touched_at: entry.item.touched_at.as_ref().and_then(|at| at.as_deref()),
                    opened_at: entry.item.opened_at.as_deref(),
                    own: !entry.is_result,
                })
                .collect();
            let today = options.as_of.clone().unwrap_or_else(crate::schedule::today);
            listing_groups(&rows, field, saved_field(directory, "sort"), &today)
        });
        Ok(Page { entries, hidden_paths, filtered_paths, group, notices })
    }

    /// A query folder's results as its page shows them: matched, sorted and pinned by the `/path` slots of its order, each with its blocked state.
    /// With `only`, just the results among those paths, which a client re-reading what a write changed asks for.
    pub(crate) fn query_results(&self, directory: &Item, metadata: &Fields, own_paths: &HashSet<String>, clock: &Clock, only: Option<&[String]>) -> Result<(Vec<Item>, HashMap<String, bool>, Vec<String>)> {
        let expression = directory.frontmatter.get("query").and_then(Value::as_str).unwrap_or_default();
        let (sort, unknown_sort) = Sort::parse_known(directory.frontmatter.get("sort").and_then(Value::as_str))?;
        let mut unknown: Vec<String> = unknown_sort.into_iter().collect();
        if let Some(group) = directory.frontmatter.get("group").and_then(Value::as_str).filter(|group| !group.is_empty()) {
            if is_unknown_field(group) {
                unknown.push(group.to_string());
            } else {
                validate_group(group)?;
            }
        }
        let order = stored_order(metadata);
        let pinned: Vec<&str> = order.iter().filter_map(|key| key.strip_prefix('/')).collect();
        let (query, unknown_terms) = Query::parse_known(expression)?;
        unknown.extend(unknown_terms);
        let mut notices: Vec<String> = Vec::new();
        for field in unknown {
            let notice = unknown_field_notice(&field);
            if !notices.contains(&notice) {
                notices.push(notice);
            }
        }
        let matches = self.matching(&query, clock, own_paths, only)?;
        let blocked: HashMap<String, bool> = matches.iter().map(|(item, blocked)| (item.path.clone(), *blocked)).collect();
        let items: Vec<Item> = matches.into_iter().map(|(item, _)| item).collect();
        let sorted = sort_items(items, |item| subject(&blocked, item), sort.as_ref(), clock)?;
        Ok((pin_results(sorted, |item| &item.path, &pinned), blocked, notices))
    }

    fn query_rows(
        &self,
        directory: &Item,
        own: Vec<Entry>,
        metadata: &Fields,
        clock: &Clock,
        expressions: (&str, &str),
        resolve: &mut dyn FnMut(&Query) -> Result<Relations>,
        only: Option<&[String]>,
    ) -> Result<(Vec<Entry>, Vec<String>, Vec<String>, Vec<String>)> {
        let order = stored_order(metadata);
        let own_paths: HashSet<String> = own.iter().map(|entry| entry.item.path.clone()).collect();
        let (items, blocked, notices) = self.query_results(directory, metadata, &own_paths, clock, only)?;
        let subjects: Vec<Subject> = items.iter().map(|item| subject(&blocked, item)).collect();
        let (hidden, filtered) = visibility::partition(&subjects, expressions.0, expressions.1, clock, resolve)?;
        drop(subjects);

        let entry_paths: Vec<String> = own.iter().map(|entry| entry.item.path.clone()).collect();
        let result_paths: Vec<String> = items.iter().map(|item| item.path.clone()).collect();
        let mut own_by_path: HashMap<String, Entry> = own.into_iter().map(|entry| (entry.item.path.clone(), entry)).collect();
        let mut results_by_path: HashMap<String, Item> = items.into_iter().map(|item| (item.path.clone(), item)).collect();
        let rows = merge_order(&entry_paths, &result_paths, &order)
            .into_iter()
            .filter_map(|slot| match slot.kind {
                SlotKind::Entry => own_by_path.remove(&slot.path),
                SlotKind::Result => results_by_path.remove(&slot.path).map(|item| Entry {
                    is_result: true,
                    presentation_kind: Presentation::Entry,
                    rendered_text: rendered_entry_text(&item, None),
                    raw_text: None,
                    target: None,
                    item,
                }),
            })
            .collect();
        Ok((rows, hidden, filtered, notices))
    }
}
