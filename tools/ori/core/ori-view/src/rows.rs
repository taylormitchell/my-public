//! The rows a page shows: entries and query results in document or flat layouts, expansions in place, folds, grouping, zoom and the Comments section.

use crate::chips::Chip;
use crate::dates::{self, date_group_label, status_label};
use crate::fields::{self, FieldCtx};
use crate::json::{self, comment_directory_path, entry_kind, filled, frontmatter, get, has_query_source, is_comment_path, is_directory, item_type, saved_listing_field, string, text};
use crate::store::{Entry, Store};
use crate::todo::{self, item_state, ItemState};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    #[default]
    Page,
    Grouped,
    Directory,
    Query,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Zoom {
    pub directory_path: String,
    pub entry_path: String,
    pub level: usize,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PageGrouping {
    pub by: Option<String>,
    pub collapsed: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AddingField {
    pub base: String,
    pub name: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct EditingLink {
    pub field: String,
    pub index: usize,
    pub replace: bool,
}

/// Everything a page build reads besides the loaded data: the disclosure the user chose, the page's options and the viewer's date.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    pub mode: Mode,
    pub path: String,
    pub scoped: bool,
    /// The sections to cut to when `scoped`; the zoom stack when absent.
    pub scopes: Option<Vec<Zoom>>,
    /// PA-46: web phone shows no properties block in an expanded todo; web desktop shows its metadata rows above its entries (ORI-102). Reason: fields are a tap away on the page.
    pub todo_properties: bool,
    pub today: String,
    pub show_hidden: bool,
    pub layout: Option<String>,
    pub expanded_rows: HashSet<String>,
    pub collapsed_headings: HashSet<String>,
    pub revealed_collections: HashSet<String>,
    pub revealed_file_rows: HashSet<String>,
    /// The todos whose metadata the user closed, and those whose metadata the user opened; a todo in neither has made no choice (DIS-09, DIS-13).
    pub collapsed_metadata: HashSet<String>,
    pub expanded_metadata: HashSet<String>,
    pub expanded_metadata_fields: HashSet<String>,
    pub adding_field: Option<AddingField>,
    pub editing_link: Option<EditingLink>,
    pub zoom_stack: Vec<Zoom>,
    pub pending_removals: HashMap<String, Vec<String>>,
    pub expansion_errors: HashMap<String, String>,
    pub query_errors_by_path: HashMap<String, String>,
    pub groupings: HashMap<String, PageGrouping>,
    /// A field block outside a page: the order slots of the item's own query, when it is loaded.
    pub field_query_order: Option<Vec<String>>,
    /// Placement: whether the route crossed a symlink, and the rows the selection holds.
    pub crossed_symlink: bool,
    pub selection_active: bool,
    pub selection_row_keys: Vec<String>,
}

/// Whether a todo shows its metadata, in its opened page's drawer or `inline` under its expanded row, given whether the user closed it and whether the user opened it: the choice holds in both places, and without one the page's drawer is open and an expanded row's section is closed (DIS-09, DIS-13).
pub fn metadata_open(closed: bool, opened: bool, inline: bool) -> bool {
    !closed && (!inline || opened)
}

impl Options {
    pub fn metadata_open(&self, path: &str, inline: bool) -> bool {
        metadata_open(self.collapsed_metadata.contains(path), self.expanded_metadata.contains(path), inline)
    }
}

/// Where a row's item lives in the client's own data, so the client resolves it to the object it already holds.
#[derive(Debug, Clone, Serialize)]
pub struct ItemRef {
    /// `store` (itemsByPath), `entry` (a listing's entry), `child` (a query's own entry), `target` (an entry's target), `result` (a query's result), `comment` (a comment page's entry), `given`.
    pub src: &'static str,
    pub host: String,
    pub path: String,
    /// A symlink shows under its own name, with no title.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rename: Option<String>,
}

impl ItemRef {
    pub fn store(path: &str) -> Self {
        ItemRef { src: "store", host: String::new(), path: path.into(), rename: None }
    }
    pub fn given() -> Self {
        ItemRef { src: "given", host: String::new(), path: String::new(), rename: None }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DisplayKind {
    Markdown,
    Text,
    Image,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum Row {
    /// `empty` is a heading whose section holds nothing to fold.
    TextItem { key: String, directory_path: String, entry_path: String, raw_text: String, heading_level: Option<usize>, collapsed: bool, depth: usize, as_file: bool, expandable: bool, #[serde(skip)] empty: bool },
    Item {
        key: String,
        directory_path: Option<String>,
        entry_path: String,
        item: ItemRef,
        #[serde(skip)]
        value: Arc<Value>,
        symlink: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        result_parent: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        result_of: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        comments_of: Option<String>,
        /// Whether the row reveals contents beneath it.
        expandable: bool,
        expanded: bool,
        depth: usize,
        #[serde(skip_serializing_if = "Option::is_none")]
        content: Option<DisplayKind>,
        #[serde(flatten)]
        state: ItemState,
        /// Set by `chips::attach` on the rows `View::rows` answers (PRE-04).
        #[serde(skip_serializing_if = "Vec::is_empty")]
        chips: Vec<Chip>,
        /// What Remove does to the row, set by `remove::attach` with the chips, for a swipe that names it.
        #[serde(skip_serializing_if = "Option::is_none")]
        remove: Option<crate::remove::Swipe>,
    },
    Filtered { key: String, collection_path: String, count: usize, revealed: bool, depth: usize },
    Group { key: String, page_path: String, label: String, depth: usize, count: usize, collapsed: bool },
    Detail { key: String, label: String, value: String, depth: usize },
    Properties { key: String, item: ItemRef, depth: usize },
    Field { key: String, item: ItemRef, name: &'static str, label: &'static str, depth: usize, expanded: bool, #[serde(skip_serializing_if = "Option::is_none")] collapse: Option<&'static str>, adding: bool, away: bool },
    FieldValue { key: String, item: ItemRef, name: &'static str, field: String, index: usize, value: String, label: &'static str, depth: usize, #[serde(skip_serializing_if = "Option::is_none")] editing: Option<&'static str> },
    Ghost { key: String, label: String, directory_path: String, depth: usize },
    Preview { key: String, path: String, line: String, number: usize, depth: usize },
    /// An expanded decision's form, read-only, as its page draws it (DCN-05).
    DecisionPreview { key: String, path: String, item: ItemRef, depth: usize },
    ShowMore { key: String, count: usize, depth: usize },
    Loading { key: String, depth: usize },
    ExpansionError { key: String, path: String, message: String, depth: usize },
    CommentsHeading { key: String, directory_path: String, count: usize, collapsed: bool, depth: usize },
    CommentAdd { key: String, directory_path: String, depth: usize },
    CommentsOlder { key: String, directory_path: String, count: usize, depth: usize },
    /// A creation draft among the page's rows (`compose.rs`): `state` is `editing` while open, `saving` until its entry is listed, or `failed`.
    Draft {
        key: String,
        directory_path: String,
        depth: usize,
        #[serde(rename = "type")]
        draft_type: String,
        text: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        heading_level: Option<usize>,
        state: &'static str,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
        /// The blank text item a staged replacement takes the place of (NEW-05).
        #[serde(skip_serializing_if = "Option::is_none")]
        replaces: Option<String>,
    },
}

impl Row {
    pub fn depth(&self) -> usize {
        match self {
            Row::TextItem { depth, .. } | Row::Item { depth, .. } | Row::Filtered { depth, .. } | Row::Group { depth, .. } | Row::Detail { depth, .. } | Row::Properties { depth, .. } | Row::Field { depth, .. }
            | Row::FieldValue { depth, .. } | Row::Ghost { depth, .. } | Row::Preview { depth, .. } | Row::DecisionPreview { depth, .. } | Row::ShowMore { depth, .. } | Row::Loading { depth, .. } | Row::ExpansionError { depth, .. }
            | Row::CommentsHeading { depth, .. } | Row::CommentAdd { depth, .. } | Row::CommentsOlder { depth, .. } | Row::Draft { depth, .. } => *depth,
        }
    }

    pub fn key(&self) -> &str {
        match self {
            Row::TextItem { key, .. } | Row::Item { key, .. } | Row::Filtered { key, .. } | Row::Group { key, .. } | Row::Detail { key, .. } | Row::Properties { key, .. } | Row::Field { key, .. }
            | Row::FieldValue { key, .. } | Row::Ghost { key, .. } | Row::Preview { key, .. } | Row::DecisionPreview { key, .. } | Row::ShowMore { key, .. } | Row::Loading { key, .. } | Row::ExpansionError { key, .. }
            | Row::CommentsHeading { key, .. } | Row::CommentAdd { key, .. } | Row::CommentsOlder { key, .. } | Row::Draft { key, .. } => key,
        }
    }
}

pub fn entry_row_key(directory_path: &str, entry_path: &str) -> String {
    format!("directory:{directory_path}:entry:{entry_path}")
}

pub fn comments_fold_key(directory_path: &str) -> String {
    format!("directory:{directory_path}:entry:{}.ori/comments", if directory_path.is_empty() { String::new() } else { format!("{directory_path}/") })
}

pub struct Ctx<'a> {
    pub store: &'a Store,
    pub options: &'a Options,
    pub unfolded: HashSet<String>,
    /// The folders and queries an expanded row has already listed on this page; each lists once, so its rows keep one key.
    pub shown: RefCell<HashSet<String>>,
}

type Ancestors = HashSet<String>;

/// The rows of `options`, cut to the zoomed section when `scoped`.
pub fn build_scoped(store: &Store, options: &Options) -> Vec<Row> {
    let rows = build(store, options);
    if options.scoped { scope_rows(rows, options.scopes.as_ref().unwrap_or(&options.zoom_stack)) } else { rows }
}

pub fn build(store: &Store, options: &Options) -> Vec<Row> {
    let mut unfolded = HashSet::new();
    if options.scoped {
        for scope in &options.zoom_stack {
            unfolded.insert(entry_row_key(&scope.directory_path, &scope.entry_path));
        }
    }
    let ctx = Ctx { store, options, unfolded, shown: RefCell::default() };
    let path = options.path.as_str();
    match options.mode {
        Mode::Page => page_rows(&ctx, path),
        Mode::Grouped => {
            let rows = if store.queries.contains_key(path) { query_view_rows(&ctx, path) } else { directory_rows(&ctx, path, 0, &Ancestors::new()) };
            grouped_page_rows(&ctx, path, rows)
        }
        Mode::Directory => directory_rows(&ctx, path, 0, &Ancestors::new()),
        Mode::Query => query_view_rows(&ctx, path),
    }
}

impl Ctx<'_> {
    fn shows_disclosure(&self) -> bool {
        self.options.layout.as_deref().is_none_or(|layout| layout == "document")
    }

    fn pending(&self, path: &str) -> bool {
        self.options.pending_removals.values().any(|paths| paths.iter().any(|removed| path == removed || path.strip_prefix(removed.as_str()).is_some_and(|rest| rest.starts_with('/'))))
    }

    fn zoom_of(&self, directory_path: &str) -> Option<&Zoom> {
        self.options.zoom_stack.iter().rev().find(|scope| scope.directory_path == directory_path)
    }

    fn display_of(&self, directory_path: &str, name: &str, kind: DisplayKind) -> &str {
        let display = self.store.listings.get(directory_path).map(|listing| &listing.display);
        if let Some(mode) = display.and_then(|display| display.items.get(name)) {
            return mode;
        }
        match (kind, display.and_then(|display| display.default.as_deref())) {
            (DisplayKind::Markdown, Some(default)) => default,
            _ => "file",
        }
    }

    fn page_group(&self, page_path: &str) -> Option<String> {
        page_group_of(self.options.layout.as_deref(), !self.options.zoom_stack.is_empty(), self.options.groupings.get(page_path).and_then(|grouping| grouping.by.as_deref()), self.store.items.get(page_path).map(|item| &**item))
    }

    fn item_state(&self, item: &Value) -> ItemState {
        item_state(item, &self.options.today)
    }
}

pub(crate) fn is_kanban(options: &Options) -> bool {
    options.layout.as_deref() == Some("kanban")
}

pub(crate) const HEADING: &str = "heading";

/// The grouping a page shows on this device: its choice, even None, over the folder's saved default. A Kanban board with neither groups by heading, and a zoomed section groups only on a board; elsewhere a zoomed section has none.
pub fn page_group_of(layout: Option<&str>, zoom_active: bool, chosen: Option<&str>, page_item: Option<&Value>) -> Option<String> {
    let kanban = layout == Some("kanban");
    if zoom_active {
        return kanban.then(|| HEADING.to_string());
    }
    match chosen {
        Some("none") => None,
        Some(by) => Some(by.to_string()),
        None => page_item.and_then(|item| saved_listing_field(item, "group")).map(str::to_string).or_else(|| kanban.then(|| HEADING.to_string())),
    }
}

/// What the Group by control shows for this page, or None where grouping does not apply.
pub fn grouping_label_of(layout: Option<&str>, zoom_active: bool, chosen: Option<&str>, page_item: Option<&Value>) -> Option<String> {
    if zoom_active {
        return None;
    }
    let by = page_group_of(layout, false, chosen, page_item).unwrap_or_else(|| "none".into());
    Some(match by.as_str() {
        "none" => "None".into(),
        "heading" => "Heading".into(),
        "attention" => "Attention".into(),
        "agent" => "Agent".into(),
        "status" => "Status".into(),
        "type" => "Type".into(),
        "parent" => "Parent".into(),
        other => other.into(),
    })
}

fn is_text_file(item: &Value) -> bool {
    entry_kind(item) == "file" && get(item, "editableSource").as_bool().unwrap_or(false) && get(item, "link").is_null() && item_type(item) != "comment"
}

pub(crate) fn is_expandable(item: &Value) -> bool {
    (is_directory(item) && item_type(item) != "error") || is_text_file(item) || todo::has_link_details(item) || !link_metadata(item).is_empty() || (item_type(item) != "error" && get(item, "hasChildren").as_bool().unwrap_or(false))
}

/// A link file's `# key: value` metadata (LNK-12), in file order.
fn link_metadata(item: &Value) -> Vec<(&str, &str)> {
    let fields = get(get(item, "link"), "metadata").as_array().map(Vec::as_slice).unwrap_or_default();
    fields.iter().filter_map(|field| Some((field.get("key")?.as_str()?, field.get("value")?.as_str()?))).filter(|(_, value)| !value.trim().is_empty()).collect()
}

pub(crate) fn heading_level(raw: &str) -> Option<usize> {
    let level = raw.chars().take_while(|c| *c == '#').count();
    if !(1..=6).contains(&level) {
        return None;
    }
    let rest = &raw[level..];
    if rest.is_empty() {
        return Some(level);
    }
    let trimmed = rest.trim_start_matches(|c: char| c.is_whitespace() && c != '\n' && c != '\r');
    (trimmed.len() != rest.len() && !trimmed.contains(['\n', '\r'])).then_some(level)
}

fn is_blank(entry: &Entry) -> bool {
    entry.raw_text.as_deref().is_some_and(|raw| raw.trim().is_empty())
}

pub(crate) fn display_kind(item: &Value) -> Option<DisplayKind> {
    const IMAGES: [&str; 9] = ["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "bmp", "ico"];
    let image = |name: &str| name.rsplit_once('.').is_some_and(|(_, extension)| IMAGES.contains(&extension.to_lowercase().as_str()));
    if entry_kind(item) != "file" || item_type(item) == "error" {
        return None;
    }
    if item_type(item) == "link" {
        let uri = string(get(item, "link"), "uri");
        let remote = uri.strip_prefix("dropbox:").filter(|path| path.starts_with('/')).map(str::to_string).or_else(|| uri.strip_prefix("sqlite://").and_then(|rest| rest.find('/').map(|index| rest[index..].to_string())));
        return remote.filter(|path| image(path)).map(|_| DisplayKind::Image);
    }
    let name = string(item, "name").to_lowercase();
    if name.ends_with(".md") {
        Some(DisplayKind::Markdown)
    } else if name.ends_with(".txt") || name.ends_with(".text") {
        Some(DisplayKind::Text)
    } else if image(&name) {
        Some(DisplayKind::Image)
    } else {
        None
    }
}

/// The label of the directory an item lives in, shown beside references to it.
pub fn parent_label(store: &Store, path: &str) -> String {
    let parent_path = json::parent_path(path);
    match store.items.get(parent_path) {
        Some(parent) if item_type(parent) == "todo" => display_title(parent),
        Some(parent) if !string(parent, "name").is_empty() => string(parent, "name").to_string(),
        _ => Some(json::base_name(parent_path)).filter(|name| !name.is_empty()).unwrap_or(".").to_string(),
    }
}

fn comment_place_label(store: &Store, directory_path: &str) -> String {
    match store.items.get(directory_path) {
        Some(directory) if item_type(directory) == "todo" && !string(directory, "title").is_empty() => string(directory, "title").to_string(),
        _ if directory_path.is_empty() => "the workspace root".into(),
        _ => directory_path.into(),
    }
}

fn plain_title_text(value: &str) -> String {
    static LINK: std::sync::LazyLock<regex_lite::Regex> = std::sync::LazyLock::new(|| regex_lite::Regex::new(r"\[\[([^\[\]\n|]+)(?:\|([^\[\]\n]*))?\]\]|\[([^\[\]\n]+)\]\(([^()\s]+)\)").unwrap());
    LINK.replace_all(value, |caps: &regex_lite::Captures| match caps.get(1) {
        Some(path) => {
            let label = caps.get(2).map_or("", |label| label.as_str().trim());
            if label.is_empty() {
                let path = path.as_str().trim();
                let path = path.strip_suffix('/').unwrap_or(path);
                path[path.rfind('/').map_or(0, |index| index + 1)..].to_string()
            } else {
                label.to_string()
            }
        }
        None => caps[3].to_string(),
    })
    .into_owned()
}

fn remote_link(uri: &str) -> bool {
    uri.starts_with("dropbox:/") || uri.strip_prefix("sqlite://").is_some_and(|rest| rest.find('/').is_some_and(|index| index > 0 && !rest[..index].contains(['?', '#'])))
}

pub(crate) fn display_title(item: &Value) -> String {
    let link = get(item, "link");
    let details = get(link, "details");
    let source = filled(get(details, "source"));
    if let Some(source) = source {
        let title = text(item, "title").map(str::trim).filter(|title| !title.is_empty()).unwrap_or(string(item, "name"));
        return format!("{title} ({source})");
    }
    // A link a plugin's provider recognises shows the provider's title (docs/PLUGINS.md).
    let uses_title = is_directory(item) || item_type(item) == "comment" || !get(link, "target").is_null() || details.is_object() || get(item, "linkDetails").is_object();
    let name = string(item, "name");
    let name = if remote_link(string(link, "uri")) { name.strip_suffix(".uri").unwrap_or(name) } else { name };
    let title = text(item, "title").filter(|_| uses_title).map(|title| plain_title_text(title).trim().to_string()).filter(|title| !title.is_empty());
    title.or(Some(name.to_string()).filter(|name| !name.is_empty())).unwrap_or_else(|| ".".into())
}

fn directory_rows(ctx: &Ctx, directory_path: &str, depth: usize, ancestors: &Ancestors) -> Vec<Row> {
    let Some(listing) = ctx.store.listings.get(directory_path) else {
        return if depth > 0 { vec![Row::Loading { key: format!("loading:{directory_path}"), depth }] } else { vec![] };
    };
    let mut next = ancestors.clone();
    next.insert(directory_path.to_string());
    entries_rows(ctx, directory_path, "entry", &listing.entries, &listing.hidden, &listing.filtered, depth, &next, None)
}

struct Results<'a> {
    items: Vec<Arc<Value>>,
    order: &'a [String],
}

pub(crate) fn order_key(path: &str, entry_paths: &[&str]) -> String {
    if entry_paths.contains(&path) { json::base_name(path).to_string() } else { format!("/{path}") }
}

pub(crate) enum Slot {
    Entry(String),
    Result(String),
}

impl Slot {
    pub(crate) fn path(&self) -> &str {
        match self {
            Slot::Entry(path) | Slot::Result(path) => path,
        }
    }
}

/// Order slots name children or reference workspace paths with a leading slash.
pub(crate) fn merge_order(entry_paths: &[&str], result_paths: &[&str], order: &[String]) -> Vec<Slot> {
    let own: HashSet<&str> = entry_paths.iter().copied().collect();
    let results: Vec<&str> = result_paths.iter().copied().filter(|path| !own.contains(path)).collect();
    let mut by_key: HashMap<String, Slot> = HashMap::new();
    for path in entry_paths {
        by_key.insert(order_key(path, entry_paths), Slot::Entry(path.to_string()));
    }
    for path in &results {
        by_key.insert(order_key(path, entry_paths), Slot::Result(path.to_string()));
    }
    let mut placed: HashSet<String> = HashSet::new();
    let mut slots: Vec<Slot> = vec![];
    for key in order {
        let Some(slot) = by_key.get(key) else { continue };
        let path = match slot { Slot::Entry(path) | Slot::Result(path) => path };
        if !placed.insert(path.clone()) {
            continue;
        }
        slots.push(match slot { Slot::Entry(path) => Slot::Entry(path.clone()), Slot::Result(path) => Slot::Result(path.clone()) });
    }
    let mut merged: Vec<Slot> = entry_paths.iter().filter(|path| !placed.contains(**path)).map(|path| Slot::Entry(path.to_string())).collect();
    merged.extend(results.iter().filter(|path| !placed.contains(**path)).map(|path| Slot::Result(path.to_string())));
    merged.extend(slots);
    merged
}

fn section_paths(entries: &[Arc<Entry>], scope: &Zoom, results: &[&str], order: &[String]) -> HashSet<String> {
    section_sequence(entries, &scope.entry_path, scope.level, results, order).into_iter().collect()
}

/// The paths of the section under the heading at `entry_path`, in display order, the heading first.
pub(crate) fn section_sequence(entries: &[Arc<Entry>], entry_path: &str, level: usize, results: &[&str], order: &[String]) -> Vec<String> {
    let entry_paths: Vec<&str> = entries.iter().map(|entry| entry.path.as_str()).collect();
    let sequence = merge_order(&entry_paths, results, order);
    let by_path: HashMap<&str, &Arc<Entry>> = entries.iter().map(|entry| (entry.path.as_str(), entry)).collect();
    let Some(start) = sequence.iter().position(|slot| matches!(slot, Slot::Entry(path) if path == entry_path)) else { return vec![] };
    let end = section_end(&sequence, start, level, &by_path);
    sequence[start..end].iter().map(|slot| slot.path().to_string()).collect()
}

/// Where the section of the heading at `start` ends: before the next heading of `level` or a lower number, less the blank texts just before it (MOD-09).
fn section_end(sequence: &[Slot], start: usize, level: usize, entries: &HashMap<&str, &Arc<Entry>>) -> usize {
    let entry = |slot: &Slot| match slot {
        Slot::Entry(path) => entries.get(path.as_str()).copied(),
        Slot::Result(_) => None,
    };
    let boundary = sequence[start + 1..].iter().position(|slot| entry(slot).and_then(|entry| entry.raw_text.as_deref()).and_then(heading_level).is_some_and(|found| found <= level));
    let mut end = boundary.map_or(sequence.len(), |offset| start + 1 + offset);
    while end > start + 1 && entry(&sequence[end - 1]).is_some_and(|entry| is_blank(entry)) {
        end -= 1;
    }
    end
}

/// The item a row shows: a symlink's target, else the loaded item, else the entry itself.
fn entry_item(ctx: &Ctx, host: &str, src: &'static str, entry: &Entry) -> (Arc<Value>, ItemRef) {
    let target = entry.target.as_ref().map(|target| match ctx.store.items.get(json::path(target)) {
        Some(loaded) => (loaded.clone(), ItemRef::store(json::path(target))),
        None => (target.clone(), ItemRef { src: "target", host: host.into(), path: entry.path.clone(), rename: None }),
    });
    let chosen = target.clone().or_else(|| ctx.store.items.get(&entry.path).map(|loaded| (loaded.clone(), ItemRef::store(&entry.path)))).unwrap_or_else(|| (entry.value.clone(), ItemRef { src, host: host.into(), path: entry.path.clone(), rename: None }));
    let Some((target_item, _)) = &target else { return chosen };
    if entry.entry_kind != "symlink" || matches!(item_type(target_item), "todo" | "comment") {
        return chosen;
    }
    let mut renamed = (*chosen.0).clone();
    if let Value::Object(map) = &mut renamed {
        map.insert("name".into(), Value::String(entry.name.clone()));
        map.insert("title".into(), Value::Null);
    }
    (Arc::new(renamed), ItemRef { rename: Some(entry.name.clone()), ..chosen.1 })
}

#[allow(clippy::too_many_arguments)]
fn entries_rows(ctx: &Ctx, directory_path: &str, src: &'static str, entries: &[Arc<Entry>], hidden: &HashSet<String>, filtered: &HashSet<String>, depth: usize, ancestors: &Ancestors, results: Option<Results>) -> Vec<Row> {
    let mut entries: Vec<&Arc<Entry>> = entries.iter().filter(|entry| !ctx.pending(&entry.path)).collect();
    let scope = ctx.zoom_of(directory_path);
    let mut results = results;
    if let Some(scope) = scope {
        let owned: Vec<Arc<Entry>> = entries.iter().map(|entry| (*entry).clone()).collect();
        let result_paths: Vec<&str> = results.as_ref().map_or(vec![], |results| results.items.iter().map(|item| json::path(item)).collect());
        let section = section_paths(&owned, scope, &result_paths, results.as_ref().map_or(&[], |results| results.order));
        entries.retain(|entry| section.contains(&entry.path));
        if let Some(results) = &mut results {
            results.items.retain(|item| section.contains(json::path(item)));
        }
    }
    let scope_path = scope.map(|scope| scope.entry_path.as_str());
    let visible: Vec<&Arc<Entry>> = entries.into_iter().filter(|entry| ctx.options.show_hidden || (Some(entry.path.as_str()) == scope_path || !hidden.contains(&entry.path))).collect();
    let mut rows = vec![];
    let shown: Vec<&Arc<Entry>> = visible.iter().copied().filter(|entry| Some(entry.path.as_str()) == scope_path || !filtered.contains(&entry.path)).collect();
    append_entries(ctx, &mut rows, directory_path, src, &shown, results.as_ref(), depth, ancestors, scope_path);
    let folded: Vec<&Arc<Entry>> = visible.iter().copied().filter(|entry| Some(entry.path.as_str()) != scope_path && filtered.contains(&entry.path)).collect();
    if !folded.is_empty() {
        let revealed = ctx.options.revealed_collections.contains(directory_path);
        rows.push(Row::Filtered { key: format!("filtered:{directory_path}"), collection_path: directory_path.into(), count: folded.len(), revealed, depth });
        if revealed {
            append_entries(ctx, &mut rows, directory_path, src, &folded, None, depth, ancestors, scope_path);
        }
    }
    rows
}

#[allow(clippy::too_many_arguments)]
fn append_entries(ctx: &Ctx, rows: &mut Vec<Row>, directory_path: &str, src: &'static str, list: &[&Arc<Entry>], results: Option<&Results>, depth: usize, ancestors: &Ancestors, scope_path: Option<&str>) {
    let shows = ctx.shows_disclosure();
    let entries_by_path: HashMap<&str, &Arc<Entry>> = list.iter().map(|entry| (entry.path.as_str(), *entry)).collect();
    let results_by_path: HashMap<&str, &Arc<Value>> = results.map_or(HashMap::new(), |results| results.items.iter().map(|item| (json::path(item), item)).collect());
    let sequence: Vec<Slot> = match results {
        Some(results) => {
            let entry_paths: Vec<&str> = list.iter().map(|entry| entry.path.as_str()).collect();
            let result_paths: Vec<&str> = results.items.iter().map(|item| json::path(item)).collect();
            merge_order(&entry_paths, &result_paths, results.order)
        }
        None => list.iter().map(|entry| Slot::Entry(entry.path.clone())).collect(),
    };
    let mut folded_until = 0;
    for (index, slot) in sequence.iter().enumerate() {
        if index < folded_until {
            continue;
        }
        let path = match slot {
            Slot::Result(path) => {
                if let Some(item) = results_by_path.get(path.as_str()) {
                    rows.extend(result_rows(ctx, directory_path, item, depth));
                }
                continue;
            }
            Slot::Entry(path) => path,
        };
        let entry = entries_by_path[path.as_str()];
        let key = entry_row_key(directory_path, &entry.path);
        let level = entry.raw_text.as_deref().and_then(heading_level);
        if let (Some(raw), true) = (&entry.raw_text, shows) {
            let collapsed = ctx.page_group(directory_path).is_none() && Some(entry.path.as_str()) != scope_path && level.is_some() && ctx.options.collapsed_headings.contains(&key) && !ctx.unfolded.contains(&key);
            let as_file = level.is_none() && ctx.display_of(directory_path, &entry.name, DisplayKind::Markdown) == "file";
            let end = level.map(|level| section_end(&sequence, index, level, &entries_by_path));
            rows.push(Row::TextItem { key, directory_path: directory_path.into(), entry_path: entry.path.clone(), raw_text: raw.clone(), heading_level: level, collapsed, depth, as_file, expandable: as_file && is_expandable(&entry.value), empty: end == Some(index + 1) });
            if let (true, Some(end)) = (collapsed, end) {
                folded_until = end;
            }
            continue;
        }
        let (item, item_ref) = entry_item(ctx, directory_path, src, entry);
        let content = if shows { shown_content(ctx, directory_path, entry, &item) } else { None };
        let expandable = is_expandable(&item);
        let expanded = content.is_none() && shows && expandable && ctx.options.expanded_rows.contains(&key);
        let symlink = entry.entry_kind == "symlink";
        rows.push(Row::Item { key: key.clone(), directory_path: Some(directory_path.into()), entry_path: entry.path.clone(), item: item_ref.clone(), state: ctx.item_state(&item), value: item.clone(), symlink, result_parent: None, result_of: None, comments_of: None, expandable, expanded, depth, content, chips: vec![], remove: None });
        if expanded {
            rows.extend(expanded_rows(ctx, &key, &item, &item_ref, depth, symlink, None, ancestors));
        }
    }
}

fn shown_content(ctx: &Ctx, directory_path: &str, entry: &Entry, item: &Arc<Value>) -> Option<DisplayKind> {
    let kind = display_kind(entry.target.as_deref().unwrap_or(item))?;
    (ctx.display_of(directory_path, &entry.name, kind) == "content").then_some(kind)
}

fn expansion_failure<'a>(ctx: &'a Ctx, path: &str) -> Option<&'a String> {
    ctx.options.expansion_errors.get(path).or_else(|| if ctx.store.queries.contains_key(path) { None } else { ctx.options.query_errors_by_path.get(path) })
}

#[allow(clippy::too_many_arguments)]
fn expanded_rows(ctx: &Ctx, row_key: &str, item: &Arc<Value>, item_ref: &ItemRef, depth: usize, symlink: bool, result_of: Option<&str>, ancestors: &Ancestors) -> Vec<Row> {
    let Some(message) = expansion_failure(ctx, json::path(item)) else { return expansion_content_rows(ctx, row_key, item, item_ref, depth, symlink, result_of, ancestors) };
    let loading = format!("loading:{}", json::path(item));
    let mut rows = vec![Row::ExpansionError { key: format!("expansion-error:{row_key}"), path: json::path(item).into(), message: message.clone(), depth: depth + 1 }];
    rows.extend(expansion_content_rows(ctx, row_key, item, item_ref, depth, symlink, result_of, ancestors).into_iter().filter(|row| row.key() != loading));
    rows
}

/// What an expanded row shows below it: its properties, then its contents. A todo shows them (DIS-13), and so does a symlink of any kind, whose Location says where it lives (ORI-240).
#[allow(clippy::too_many_arguments)]
fn expansion_content_rows(ctx: &Ctx, row_key: &str, item: &Arc<Value>, item_ref: &ItemRef, depth: usize, symlink: bool, result_of: Option<&str>, ancestors: &Ancestors) -> Vec<Row> {
    let todo = is_directory(item) && item_type(item) == "todo";
    let shown = ctx.options.todo_properties && (todo || (symlink && item_type(item) != "todo"));
    let properties = if shown { properties_rows(ctx, row_key, item, item_ref, depth, symlink || result_of.is_some()) } else { vec![] };
    properties.into_iter().chain(expansion_body_rows(ctx, row_key, item, item_ref, depth, ancestors)).collect()
}

fn expansion_body_rows(ctx: &Ctx, row_key: &str, item: &Arc<Value>, item_ref: &ItemRef, depth: usize, ancestors: &Ancestors) -> Vec<Row> {
    let path = json::path(item);
    let already_shown = |path: &str| ancestors.contains(path) || !ctx.shown.borrow_mut().insert(path.to_string());
    let shown_above = || vec![Row::Detail { key: format!("cycle:{row_key}"), label: String::new(), value: "Already shown above".into(), depth: depth + 1 }];
    if has_query_source(item) {
        if already_shown(path) {
            return shown_above();
        }
        let mut inner = ancestors.clone();
        inner.insert(path.to_string());
        let rows = grouped_page_rows(ctx, path, query_content_rows(ctx, path, depth + 1, &inner));
        return rows;
    }
    if is_directory(item) {
        if already_shown(path) {
            return shown_above();
        }
        let children = directory_rows(ctx, path, depth + 1, ancestors);
        if !children.is_empty() {
            return children;
        }
        let label = if item_type(item) == "todo" { "Add a sub-item" } else { "Add an item" };
        return vec![Row::Ghost { key: format!("ghost:{row_key}"), label: label.into(), directory_path: path.into(), depth: depth + 1 }];
    }
    if item_type(item) == "decision" {
        return vec![Row::DecisionPreview { key: format!("decision:{row_key}"), path: path.into(), item: item_ref.clone(), depth: depth + 1 }];
    }
    if is_text_file(item) {
        return file_preview_rows(ctx, row_key, path, depth);
    }
    if todo::has_link_details(item) {
        return details_rows(item, depth + 1).into_iter().chain(link_metadata_rows(item, depth + 1)).collect();
    }
    if !link_metadata(item).is_empty() {
        return link_metadata_rows(item, depth + 1);
    }
    if ctx.store.listings.contains_key(path) {
        return if already_shown(path) { shown_above() } else { directory_rows(ctx, path, depth + 1, ancestors) };
    }
    vec![]
}

fn properties_rows(ctx: &Ctx, row_key: &str, item: &Arc<Value>, item_ref: &ItemRef, depth: usize, away: bool) -> Vec<Row> {
    let base = format!("field:{row_key}");
    let open = ctx.options.metadata_open(json::path(item), true);
    let mut rows = if open { fields::field_block(&field_ctx(ctx), item, item_ref, &base, depth + 1, away).rows } else { vec![] };
    rows.push(Row::Properties { key: format!("properties:{row_key}"), item: item_ref.clone(), depth: depth + 1 });
    rows
}

pub fn field_ctx<'a>(ctx: &'a Ctx) -> FieldCtx<'a> {
    FieldCtx { store: ctx.store, options: ctx.options, own_query: None }
}

fn file_preview_rows(ctx: &Ctx, row_key: &str, path: &str, depth: usize) -> Vec<Row> {
    let Some(content) = ctx.store.contents.get(path) else { return vec![Row::Loading { key: format!("loading:{path}"), depth: depth + 1 }] };
    let previewable = content.media_type.starts_with("text/") || content.media_type.contains("json") || content.media_type.contains("xml");
    let Some(body) = content.body.as_ref().filter(|_| !content.truncated && previewable) else { return vec![] };
    let mut lines: Vec<&str> = body.split('\n').map(|line| line.strip_suffix('\r').unwrap_or(line)).collect();
    if lines.len() > 1 && lines.last() == Some(&"") {
        lines.pop();
    }
    let limit = if ctx.options.revealed_file_rows.contains(row_key) { lines.len() } else { lines.len().min(30) };
    let mut rows: Vec<Row> = lines[..limit].iter().enumerate().map(|(index, line)| Row::Preview { key: format!("preview:{row_key}:{index}"), path: path.into(), line: (*line).into(), number: index + 1, depth: depth + 1 }).collect();
    if limit < lines.len() {
        rows.push(Row::ShowMore { key: format!("show-more:{row_key}"), count: lines.len() - limit, depth: depth + 1 });
    }
    rows
}

fn details_rows(item: &Value, depth: usize) -> Vec<Row> {
    let details = get(get(item, "link"), "details");
    let path = json::path(item);
    let detail = |key: &str, label: &str, value: &str| Row::Detail { key: format!("{key}:{path}"), label: label.into(), value: value.into(), depth };
    let state = if get(details, "unread").is_object() { "replied" } else { string(details, "state") };
    let mut rows = vec![detail("link-state", "State", state)];
    if let Some(activity) = filled(get(details, "stateLabel")) {
        rows.push(detail("link-activity", "Activity", activity));
    }
    if let Some(subtitle) = filled(get(details, "subtitle")) {
        rows.push(detail("link-subtitle", "Details", subtitle));
    }
    if let Some(source) = filled(get(details, "source")) {
        rows.push(detail("link-source", "Source", source));
    }
    rows
}

/// A detail row for each nonblank line of each metadata value, the first labelled with the key, so a multi-line selection keeps its lines on every client.
fn link_metadata_rows(item: &Value, depth: usize) -> Vec<Row> {
    let path = json::path(item);
    let mut rows = vec![];
    for (key, value) in link_metadata(item) {
        let label = link_metadata_label(key);
        for (index, line) in value.split('\n').filter(|line| !line.trim().is_empty()).enumerate() {
            let label = if index == 0 { label.clone() } else { String::new() };
            rows.push(Row::Detail { key: format!("link-{key}-{index}:{path}"), label, value: line.into(), depth });
        }
    }
    rows
}

fn link_metadata_label(key: &str) -> String {
    match key {
        "canonical" => "Canonical URL".into(),
        _ => {
            let words = key.replace(['-', '_'], " ");
            let mut chars = words.chars();
            chars.next().map(|first| first.to_uppercase().chain(chars).collect()).unwrap_or_default()
        }
    }
}

fn query_view_rows(ctx: &Ctx, query_path: &str) -> Vec<Row> {
    query_content_rows(ctx, query_path, 0, &Ancestors::from([query_path.to_string()]))
}

/// A query's own entries and its results form one list in `order`; grouping regroups it for display.
fn query_content_rows(ctx: &Ctx, query_path: &str, depth: usize, ancestors: &Ancestors) -> Vec<Row> {
    let Some(query) = ctx.store.queries.get(query_path) else {
        return if ctx.options.query_errors_by_path.contains_key(query_path) { vec![] } else { vec![Row::Loading { key: format!("loading:{query_path}"), depth }] };
    };
    let scope = ctx.zoom_of(query_path);
    let section = scope.map(|scope| {
        let result_paths: Vec<&str> = query.items.iter().map(|item| json::path(item)).collect();
        section_paths(&query.children, scope, &result_paths, &query.order)
    });
    let items: Vec<Arc<Value>> = query
        .items
        .iter()
        .map(|item| ctx.store.items.get(json::path(item)).cloned().unwrap_or_else(|| item.clone()))
        .filter(|item| {
            let path = json::path(item);
            !ctx.pending(path) && section.as_ref().is_none_or(|section| section.contains(path)) && (ctx.options.show_hidden || !query.hidden.contains(path))
        })
        .collect();
    let mut rows = entries_rows(ctx, query_path, "child", &query.children, &query.hidden, &query.filtered, depth, ancestors, Some(Results { items: items.iter().filter(|item| !query.filtered.contains(json::path(item))).cloned().collect(), order: &query.order }));
    let folded: Vec<&Arc<Value>> = items.iter().filter(|item| query.filtered.contains(json::path(item))).collect();
    if !folded.is_empty() {
        let collection_path = format!("{query_path}#results");
        let revealed = ctx.options.revealed_collections.contains(&collection_path);
        rows.push(Row::Filtered { key: format!("filtered:{collection_path}"), collection_path, count: folded.len(), revealed, depth });
        if revealed {
            for item in folded {
                rows.extend(result_rows(ctx, query_path, item, depth));
            }
        }
    }
    rows
}

fn result_rows(ctx: &Ctx, query_path: &str, item: &Arc<Value>, depth: usize) -> Vec<Row> {
    let path = json::path(item);
    let key = format!("query:{query_path}:item:{path}");
    let expandable = is_expandable(item);
    let expanded = ctx.shows_disclosure() && expandable && ctx.options.expanded_rows.contains(&key);
    let result_parent = if is_comment_path(path) { comment_place_label(ctx.store, comment_directory_path(path)) } else { parent_label(ctx.store, path) };
    let item_ref = if ctx.store.items.contains_key(path) { ItemRef::store(path) } else { ItemRef { src: "result", host: query_path.into(), path: path.into(), rename: None } };
    let mut rows = vec![Row::Item { key: key.clone(), directory_path: None, entry_path: path.into(), item: item_ref.clone(), state: ctx.item_state(item), value: item.clone(), symlink: false, result_parent: Some(result_parent), result_of: Some(query_path.into()), comments_of: None, expandable, expanded, depth, content: None, chips: vec![], remove: None }];
    if expanded {
        rows.extend(expanded_rows(ctx, &key, item, &item_ref, depth, false, Some(query_path), &Ancestors::new()));
    }
    rows
}

/// The rows an opened directory or query page shows below its own header: its entries or its one list of entries and results, under its grouping, then its Comments section unless a section is zoomed.
fn page_rows(ctx: &Ctx, path: &str) -> Vec<Row> {
    let rows = grouped_page_rows(ctx, path, if ctx.store.items.get(path).is_some_and(|item| has_query_source(item)) { query_view_rows(ctx, path) } else { directory_rows(ctx, path, 0, &Ancestors::new()) });
    if ctx.options.zoom_stack.is_empty() { rows.into_iter().chain(comment_section_rows(ctx, path)).collect() } else { rows }
}

/// A page's Comments section, only when it has comments: its heading, then when open Add a comment, the loaded comments, and Show N older (COM-04).
fn comment_section_rows(ctx: &Ctx, directory_path: &str) -> Vec<Row> {
    let Some(page) = ctx.store.comments.get(directory_path).filter(|page| page.total > 0) else { return vec![] };
    let collapsed = !ctx.options.expanded_rows.contains(&comments_fold_key(directory_path));
    let mut rows = vec![Row::CommentsHeading { key: format!("comments:{directory_path}"), directory_path: directory_path.into(), count: page.total, collapsed, depth: 0 }];
    if collapsed {
        return rows;
    }
    rows.push(Row::CommentAdd { key: format!("comment-add:{directory_path}"), directory_path: directory_path.into(), depth: 0 });
    for comment_path in &page.paths {
        if ctx.pending(comment_path) {
            continue;
        }
        let item = page.items.get(comment_path).cloned().unwrap_or_else(|| Arc::new(Value::Null));
        rows.push(Row::Item {
            key: format!("comments:{directory_path}:item:{comment_path}"),
            directory_path: None,
            entry_path: comment_path.clone(),
            item: ItemRef { src: "comment", host: directory_path.into(), path: comment_path.clone(), rename: None },
            value: item,
            symlink: false,
            result_parent: None,
            result_of: None,
            comments_of: Some(directory_path.into()),
            expandable: false,
            expanded: false,
            depth: 0,
            content: None,
            state: ItemState::default(),
            chips: vec![],
            remove: None,
        });
    }
    if page.total > page.paths.len() {
        rows.push(Row::CommentsOlder { key: format!("comments-older:{directory_path}"), directory_path: directory_path.into(), count: page.total - page.paths.len(), depth: 0 });
    }
    rows
}

pub fn scope_rows(rows: Vec<Row>, scopes: &[Zoom]) -> Vec<Row> {
    let mut scoped = rows;
    for scope in scopes {
        let Some(start) = scoped.iter().position(|row| matches!(row, Row::TextItem { directory_path, entry_path, .. } if *directory_path == scope.directory_path && *entry_path == scope.entry_path)) else { continue };
        let Row::TextItem { depth: heading_depth, .. } = &scoped[start] else { continue };
        let heading_depth = *heading_depth;
        let mut end = start + 1;
        while end < scoped.len() {
            if let Row::TextItem { directory_path, depth, heading_level: Some(level), .. } = &scoped[end] {
                if *directory_path == scope.directory_path && *depth == heading_depth && *level <= scope.level {
                    break;
                }
            }
            end += 1;
        }
        scoped = scoped.drain(start + 1..end).collect();
    }
    scoped
}

const ATTENTION: [(&str, &str); 5] = [("needs", "Needs you"), ("working", "Working"), ("due", "Due"), ("waiting", "Waiting"), ("rest", "Everything else")];
const AGENT: [(&str, &str); 6] = [("working", "Working"), ("needs", "Needs you"), ("failed", "Failed"), ("idle", "Idle"), ("unknown", "Unknown"), ("none", "No session")];
const STATUS: [&str; 8] = ["active", "review", "ready", "blocked", "scheduled", "backlog", "done", "closed"];
const TYPE: [(&str, &str); 6] = [("todo", "Todos"), ("folder", "Folders"), ("link", "Links"), ("file", "Files"), ("text", "Text"), ("other", "Other")];

struct Slotted {
    key: String,
    label: String,
    rank: usize,
}

fn attention_of(ctx: &Ctx, item: &Value) -> &'static str {
    let today = &ctx.options.today;
    // an open decision, and a todo holding one, wait on you.
    if item_type(item) == "decision" {
        return if crate::decision::status_value(item) == "open" { "needs" } else { "rest" };
    }
    if item_type(item) == "todo" && get(item, "openDecisions").as_u64().is_some_and(|open| open > 0) && !matches!(todo::display_state(item, today), "done" | "closed") {
        return "needs";
    }
    let state = if item_type(item) == "todo" { Some(todo::display_state(item, today)) } else { None };
    let Some(state) = state.filter(|state| !matches!(*state, "done" | "closed")) else { return "rest" };
    if todo::unread_reply(item, today) {
        return "needs";
    }
    match todo::agent_state(item, today) {
        Some("working" | "watching") => return "working",
        Some(_) => return "needs",
        None if state == "review" => return "needs",
        None => {}
    }
    let schedule = todo::schedule_state(todo::read_schedule(item).as_ref(), today);
    if schedule.overdue || schedule.state == "due" {
        return "due";
    }
    if matches!(state, "blocked" | "scheduled") { "waiting" } else { "rest" }
}

fn row_item(row: &Row) -> Option<&Arc<Value>> {
    match row {
        Row::Item { value, .. } => Some(value),
        _ => None,
    }
}

fn row_path(row: &Row) -> &str {
    match row {
        Row::TextItem { entry_path, .. } | Row::Item { entry_path, .. } => entry_path,
        _ => "",
    }
}

fn named_slot(ctx: &Ctx, by: &str, row: &Row) -> Slotted {
    let rank_in = |names: &[&str], key: &str| names.iter().position(|name| *name == key).unwrap_or(0);
    match by {
        "attention" => {
            let key = row_item(row).map_or("rest", |item| attention_of(ctx, item));
            Slotted { key: key.into(), label: ATTENTION.iter().find(|(name, _)| *name == key).map_or("", |(_, label)| label).into(), rank: rank_in(&ATTENTION.map(|(name, _)| name), key) }
        }
        "agent" => {
            let key = row_item(row).map_or("none", |item| todo::agent_group(item, &ctx.options.today));
            Slotted { key: key.into(), label: AGENT.iter().find(|(name, _)| *name == key).map_or("", |(_, label)| label).into(), rank: rank_in(&AGENT.map(|(name, _)| name), key) }
        }
        "status" => {
            let key = row_item(row).filter(|item| item_type(item) == "todo").map_or("none", |item| todo::display_state(item, &ctx.options.today));
            let label = if key == "none" { "No status".to_string() } else { todo::state_label(key).to_string() };
            let rank = if key == "none" { STATUS.len() } else { rank_in(&STATUS, key) };
            Slotted { key: key.into(), label, rank }
        }
        "type" => {
            let key = match row {
                Row::Item { value, .. } => {
                    let kind = item_type(value);
                    if matches!(kind, "todo" | "folder" | "link") { kind } else if entry_kind(value) == "file" { "file" } else { "other" }
                }
                _ => "text",
            };
            Slotted { key: key.into(), label: TYPE.iter().find(|(name, _)| *name == key).map_or("", |(_, label)| label).into(), rank: rank_in(&TYPE.map(|(name, _)| name), key) }
        }
        _ => {
            let path = row_path(row);
            Slotted { key: path[..path.rfind('/').map_or(0, |index| index + 1)].into(), label: parent_label(ctx.store, path), rank: 0 }
        }
    }
}

struct Run {
    rows: Vec<Row>,
}

struct Group {
    key: String,
    label: String,
    rank: usize,
    runs: Vec<Run>,
}

fn row_runs(rows: Vec<Row>, depth: usize) -> Vec<Run> {
    let mut runs: Vec<Run> = vec![];
    for row in rows {
        match runs.last_mut() {
            Some(run) if row.depth() > depth => run.rows.push(row),
            _ => runs.push(Run { rows: vec![row] }),
        }
    }
    runs
}

fn named_groups(ctx: &Ctx, runs: Vec<Run>, by: &str) -> Vec<Group> {
    let mut groups: Vec<Group> = vec![];
    let mut previous: Option<(String, String, usize)> = None;
    for run in runs {
        let head = &run.rows[0];
        let sticky = by == "status" && previous.is_some() && (matches!(head, Row::TextItem { .. }) || matches!(head, Row::Item { value, .. } if item_type(value) == "md"));
        let slot = if sticky {
            let (key, label, rank) = previous.clone().unwrap();
            Slotted { key, label, rank }
        } else {
            named_slot(ctx, by, head)
        };
        previous = Some((slot.key.clone(), slot.label.clone(), slot.rank));
        match groups.iter_mut().find(|group| group.key == slot.key) {
            Some(group) => group.runs.push(run),
            None => groups.push(Group { key: slot.key, label: slot.label, rank: slot.rank, runs: vec![run] }),
        }
    }
    groups.sort_by_key(|group| group.rank);
    groups
}

const NO_VALUE: &str = "(none)";

/// `derived` is the item's own value of a derived timestamp field (`activityAt`, `touchedAt`, `openedAt`), which its frontmatter lacks.
fn group_value(frontmatter: &Value, derived: Option<&str>, field: &str, today: &str) -> Option<Value> {
    let schedule = || todo::schedule_state(read_schedule_value(get(frontmatter, "schedule")).as_ref(), today);
    match field {
        "schedule.next" => {
            let state = schedule();
            return match state.from {
                Some(from) if from.as_str() > today => Some(Value::String(from)),
                _ => state.by.map(Value::String),
            };
        }
        "schedule.from" => return schedule().from.map(Value::String),
        "schedule.by" => return schedule().by.map(Value::String),
        "status" if json::filled(get(get(frontmatter, "review"), "ask")).is_some() => return Some(Value::String("review".into())),
        _ => {}
    }
    let value = if let Some(at) = derived.filter(|at| !at.is_empty()) {
        Some(Value::String(at.to_string()))
    } else {
        let mut current = Some(frontmatter);
        for segment in field.split('.') {
            current = current.filter(|value| value.is_object()).and_then(|value| value.get(segment));
        }
        current.cloned()
    };
    match (&value, field) {
        (Some(Value::String(raw)), "createdAt" | "activityAt" | "touchedAt" | "openedAt" | "answeredAt" | "deliveredAt") => Some(Value::String(dates::normalize_date(raw, today).unwrap_or_else(|| raw.clone()))),
        _ => value,
    }
}

fn read_schedule_value(schedule: &Value) -> Option<todo::Schedule> {
    schedule.is_object().then(|| {
        let field = |key: &str| text(schedule, key).filter(|value| !value.is_empty()).map(str::to_string);
        todo::Schedule { from: field("from"), by: field("by") }
    })
}

fn js_string(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Array(items) => items.iter().map(|item| if item.is_null() { String::new() } else { js_string(item) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
        other => other.to_string(),
    }
}

/// Orders group keys as `localeCompare` does for the keys fields give: letters ignoring case first, then lowercase before uppercase.
fn locale_compare(left: &str, right: &str) -> std::cmp::Ordering {
    left.to_lowercase().cmp(&right.to_lowercase()).then_with(|| right.cmp(left))
}

fn field_groups(ctx: &Ctx, page_path: &str, runs: Vec<Run>, field: &str) -> Vec<Group> {
    let today = &ctx.options.today;
    let results: HashMap<&str, &Arc<Value>> = ctx.store.queries.get(page_path).map_or(HashMap::new(), |query| query.items.iter().map(|item| (json::path(item), item)).collect());
    let mut groups: Vec<Group> = vec![];
    let mut previous: Option<usize> = None;
    for run in runs {
        let head = &run.rows[0];
        let (readable, own): (Option<&Value>, bool) = match head {
            Row::Item { value, directory_path, .. } => (Some(value), directory_path.is_some()),
            other => (results.get(row_path(other)).map(|item| &***item), matches!(other, Row::TextItem { .. })),
        };
        let key = match readable {
            Some(item) => {
                let derived = matches!(field, "activityAt" | "touchedAt" | "openedAt").then(|| text(item, field)).flatten();
                match group_value(frontmatter(item), derived, field, today) {
                    None | Some(Value::Null) => NO_VALUE.to_string(),
                    Some(value) => js_string(&value),
                }
            }
            None => NO_VALUE.to_string(),
        };
        let index = match (previous, groups.iter().position(|group| group.key == key)) {
            (Some(previous), _) if key == NO_VALUE && own => previous,
            (_, Some(existing)) => existing,
            _ => {
                let label = if field == "status" { status_label(&key) } else { date_group_label(&key, today) };
                groups.push(Group { key, label, rank: 0, runs: vec![] });
                groups.len() - 1
            }
        };
        groups[index].runs.push(run);
        previous = Some(index);
    }
    let sort = ctx.store.items.get(page_path).and_then(|item| saved_listing_field(item, "sort"));
    if sort.map(|sort| sort.strip_prefix('-').unwrap_or(sort)) == Some(field) {
        let descending = sort.is_some_and(|sort| sort.starts_with('-'));
        groups.sort_by(|left, right| {
            let order = locale_compare(&left.key, &right.key);
            if descending { order.reverse() } else { order }
        });
    }
    let (empty, present): (Vec<Group>, Vec<Group>) = groups.into_iter().partition(|group| group.key == NO_VALUE);
    present.into_iter().chain(empty).collect()
}

/// A page's rows under its top-level headings (LAY-19, LAY-22): the entries before the first heading form a "No heading" group, first, and a query's results are under none. A deeper heading joins its top-level group, and a Kanban board hides it. A zoomed section's own heading is not a group.
fn heading_groups(ctx: &Ctx, page_path: &str, runs: Vec<Run>) -> Vec<Group> {
    let entries: &[Arc<Entry>] = match ctx.store.queries.get(page_path) {
        Some(query) => &query.children,
        None => ctx.store.listings.get(page_path).map_or(&[], |listing| &listing.entries),
    };
    let levels: HashMap<&str, (usize, String)> = entries.iter().filter_map(|entry| {
        let raw = entry.raw_text.as_deref()?;
        Some((entry.path.as_str(), (heading_level(raw)?, plain_title_text(raw.trim_start_matches('#').trim()))))
    }).collect();
    let heads: Vec<Option<(String, usize, String)>> = runs
        .iter()
        .map(|run| {
            let (directory, path): (&str, &str) = match &run.rows[0] {
                Row::TextItem { directory_path, entry_path, .. } | Row::Item { directory_path: Some(directory_path), entry_path, .. } => (directory_path.as_str(), entry_path.as_str()),
                _ => return None,
            };
            if directory != page_path {
                return None;
            }
            levels.get(path).map(|(level, label)| (path.to_string(), *level, label.clone()))
        })
        .collect();
    let scope = ctx.zoom_of(page_path).map(|zoom| zoom.entry_path.as_str());
    let top = heads.iter().flatten().filter(|(path, _, _)| Some(path.as_str()) != scope).map(|(_, level, _)| *level).min();
    let kanban = is_kanban(ctx.options);
    let mut groups = vec![Group { key: NO_VALUE.into(), label: "No heading".into(), rank: 0, runs: vec![] }];
    let mut current = 0;
    for (run, head) in runs.into_iter().zip(heads) {
        match head {
            Some((path, _, _)) if Some(path.as_str()) == scope => {}
            Some((path, level, label)) if Some(level) == top => {
                groups.push(Group { key: path, label, rank: 0, runs: vec![] });
                current = groups.len() - 1;
            }
            Some(_) if kanban => {}
            None if matches!(run.rows[0], Row::Item { result_of: Some(_), .. }) => groups[0].runs.push(run),
            _ => groups[current].runs.push(run),
        }
    }
    groups.retain(|group| !group.runs.is_empty());
    groups
}

/// A page's rows under its grouping's headings, in group order. The filtered row and what it reveals stay last, since they are what the page has set aside.
fn grouped_page_rows(ctx: &Ctx, page_path: &str, rows: Vec<Row>) -> Vec<Row> {
    let Some(by) = ctx.page_group(page_path) else { return rows };
    let depth = rows.first().map_or(0, Row::depth);
    if rows.iter().any(|row| matches!(row, Row::Loading { .. }) && row.depth() == depth) {
        return rows;
    }
    let filtered = rows.iter().position(|row| matches!(row, Row::Filtered { .. }) && row.depth() == depth);
    let mut rows = rows;
    let tail = rows.split_off(filtered.unwrap_or(rows.len()));
    let runs = row_runs(rows, depth);
    let groups = match by.as_str() {
        HEADING => heading_groups(ctx, page_path, runs),
        "attention" | "agent" | "status" | "type" | "parent" => named_groups(ctx, runs, &by),
        _ => field_groups(ctx, page_path, runs, &by),
    };
    let mut out = vec![];
    for group in groups {
        let key = format!("group:{page_path}:{by}:{}", group.key);
        let collapsed = ctx.options.groupings.get(page_path).is_some_and(|grouping| grouping.collapsed.contains(&key));
        out.push(Row::Group { key, page_path: page_path.into(), label: group.label, depth, count: group.runs.len(), collapsed });
        if collapsed {
            continue;
        }
        for run in group.runs {
            for mut row in run.rows {
                if by == "parent" {
                    if let Row::Item { result_parent, .. } = &mut row {
                        *result_parent = None;
                    }
                }
                out.push(row);
            }
        }
    }
    out.extend(tail);
    out
}

#[cfg(test)]
mod tests {
    use super::heading_level;

    #[test]
    fn a_heading_is_one_line_of_hashes_and_an_optional_label() {
        assert_eq!(["# Title", "# ", "#", "### Three"].map(heading_level), [Some(1), Some(1), Some(1), Some(3)]);
        assert_eq!(["#tag", "####### Title", "# Title\nmore", "plain"].map(heading_level), [None; 4]);
    }
}
