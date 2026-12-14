//! Swift bindings (UniFFI) over `ori-data`, `ori-view` and `ori-store`: an `Engine` that opens a workspace and answers its
//! routes, and a `PageStore` that holds what the app loaded and builds a page's rows.

use ori_data as data;
use ori_view as view;
use std::sync::Arc;

uniffi::setup_scaffolding!();

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum EngineError {
    #[error("{message}")]
    NotFound { message: String },
    #[error("{message}")]
    Invalid { message: String },
    #[error("{message}")]
    Io { message: String },
    /// The index a request needs is still being built.
    #[error("{message}")]
    Unavailable { message: String },
    #[error("{message}")]
    Conflict { message: String },
}

impl From<data::Error> for EngineError {
    fn from(error: data::Error) -> Self {
        match error {
            data::Error::NotFound(message) => EngineError::NotFound { message },
            data::Error::Invalid(message) => EngineError::Invalid { message },
            data::Error::Io(message) if message == data::INDEX_BUILDING => EngineError::Unavailable { message },
            data::Error::Conflict(message) => EngineError::Conflict { message },
            data::Error::Io(message) => EngineError::Io { message },
        }
    }
}

impl From<ori_host::Failure> for EngineError {
    fn from(failure: ori_host::Failure) -> Self {
        failure.error.into()
    }
}

#[derive(uniffi::Enum)]
pub enum EntryKind {
    File,
    Directory,
    Symlink,
}

#[derive(uniffi::Enum)]
pub enum LinkTarget {
    OpencodeSession { session_id: String },
    OriHeading { directory_path: String, entry_path: String },
}

#[derive(uniffi::Record)]
pub struct Link {
    pub uri: String,
    pub target: Option<LinkTarget>,
    pub metadata: Vec<LinkMetadata>,
}

#[derive(uniffi::Record)]
pub struct LinkMetadata {
    pub key: String,
    pub value: String,
}

/// What a file is from its name (FIL-11): `ori-view`'s `file_kind`, its viewer as the web names it.
#[derive(uniffi::Record)]
pub struct FileKind {
    pub media_type: String,
    pub served_type: String,
    pub text: bool,
    pub viewer: String,
    pub language: Option<String>,
}

#[uniffi::export]
pub fn file_kind(name: String) -> FileKind {
    let kind = ori_view::file_kind(&name);
    FileKind {
        media_type: kind.media_type.into(),
        served_type: kind.served_type.into(),
        text: kind.text,
        viewer: serde_json::to_value(kind.viewer).ok().and_then(|value| value.as_str().map(str::to_owned)).unwrap_or_default(),
        language: kind.language.map(str::to_owned),
    }
}

/// A CSV or TSV file's rows of cells (FIL-11).
#[uniffi::export]
pub fn parse_delimited(text: String, tabs: bool) -> Vec<Vec<String>> {
    ori_view::parse_delimited(&text, if tabs { '\t' } else { ',' })
}

/// A run of a Markdown document: text, or a table when `header` has cells (`markdown::split_tables`, FIL-10). `align` is
/// each column's `left`, `center`, `right` or empty.
#[derive(uniffi::Record)]
pub struct MarkdownBlock {
    pub text: String,
    pub align: Vec<String>,
    pub header: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

#[uniffi::export]
pub fn markdown_blocks(text: String) -> Vec<MarkdownBlock> {
    view::markdown::split_tables(&text).into_iter().map(|block| match block {
        view::markdown::Block::Text { text, .. } => MarkdownBlock { text, align: Vec::new(), header: Vec::new(), rows: Vec::new() },
        view::markdown::Block::Table { align, header, rows, .. } => MarkdownBlock {
            text: String::new(),
            align: align.iter().map(|align| align.and_then(|align| serde_json::to_value(align).ok()?.as_str().map(str::to_owned)).unwrap_or_default()).collect(),
            header,
            rows,
        },
    }).collect()
}

/// A highlighted range of source: UTF-8 byte offsets and its token's name (`keyword`, `string.escape`, ...).
#[derive(uniffi::Record)]
pub struct CodeToken {
    pub start: u32,
    pub end: u32,
    pub token: String,
}

/// The tokens of `code` in `language` (a `file_kind` language), as the desktop app colours them; none for a language it
/// does not know. Only the first 256 KiB are highlighted.
#[uniffi::export]
pub fn highlight_code(language: String, code: String) -> Vec<CodeToken> {
    let Some(lang) = rune_highlights::Lang::from_name(&language) else { return Vec::new() };
    let mut end = code.len().min(256 * 1024);
    while !code.is_char_boundary(end) { end -= 1; }
    rune_highlights::Highlighter::new().highlight(lang, &code[..end]).into_iter()
        .map(|(range, token)| CodeToken { start: range.start as u32, end: range.end as u32, token: token.name().to_owned() })
        .collect()
}

/// The text of a `.uri` file for a URI and its metadata (LNK-12).
#[uniffi::export]
pub fn link_file_text(uri: String, metadata: Vec<LinkMetadata>) -> String {
    let metadata: Vec<data::LinkMetadata> = metadata.into_iter().map(|field| data::LinkMetadata { key: field.key, value: field.value }).collect();
    data::link_file_text(&uri, &metadata)
}

#[derive(uniffi::Record)]
pub struct FieldLink {
    pub link: String,
    pub label: String,
    pub kind: String,
    pub open: String,
}

/// The links of a Links field as the field shows and opens them (`ori-view`'s `field_links`); `sessions` pairs each session's address with its live title.
#[uniffi::export]
pub fn field_links(links: Vec<String>, sessions: Vec<LinkMetadata>) -> Vec<FieldLink> {
    let sessions: Vec<(&str, &str)> = sessions.iter().map(|session| (session.key.as_str(), session.value.as_str())).collect();
    links.iter().map(|link| ori_view::field_link(link, &sessions)).map(|link| FieldLink { link: link.link, label: link.label, kind: link.kind.into(), open: link.open }).collect()
}

#[derive(uniffi::Record)]
pub struct LinkedItem {
    pub uri: String,
    pub target: Option<LinkTarget>,
    pub title: Option<String>,
}

#[derive(uniffi::Record)]
pub struct LatestComment {
    pub created_at: Option<String>,
    pub summary: Option<String>,
    pub title: Option<String>,
    pub author: Option<String>,
}

#[derive(uniffi::Record)]
pub struct Item {
    pub path: String,
    pub name: String,
    pub item_type: String,
    pub entry_kind: EntryKind,
    pub target_path: Option<String>,
    pub title: Option<String>,
    /// The item's metadata as a JSON object.
    pub frontmatter_json: String,
    pub link: Option<Link>,
    pub assignee: Option<LinkedItem>,
    pub review_link: Option<LinkedItem>,
    pub session_links: Vec<LinkedItem>,
    pub owner: Option<String>,
    /// Todos only.
    pub is_todo: bool,
    pub activity_at: Option<String>,
    pub latest_comment: Option<LatestComment>,
    pub has_children: bool,
    pub editable_source: bool,
}

#[derive(uniffi::Enum)]
pub enum Presentation {
    Heading,
    Text,
    Entry,
}

#[derive(uniffi::Record)]
pub struct Entry {
    pub item: Item,
    pub presentation_kind: Presentation,
    pub rendered_text: String,
    pub raw_text: Option<String>,
    pub target: Option<Item>,
}

#[derive(uniffi::Enum)]
pub enum ItemDisplay {
    Content,
    File,
}

#[derive(uniffi::Record)]
pub struct DisplayOverride {
    pub name: String,
    pub display: ItemDisplay,
}

#[derive(uniffi::Record)]
pub struct Listing {
    pub directory: Item,
    pub entries: Vec<Entry>,
    pub default_display: Option<ItemDisplay>,
    pub display_overrides: Vec<DisplayOverride>,
    pub hidden_paths: Vec<String>,
    pub filtered_paths: Vec<String>,
}

#[derive(uniffi::Record)]
pub struct Completion {
    pub item: Item,
    pub advanced: bool,
}

impl From<data::EntryKind> for EntryKind {
    fn from(kind: data::EntryKind) -> Self {
        match kind {
            data::EntryKind::File => EntryKind::File,
            data::EntryKind::Directory => EntryKind::Directory,
            data::EntryKind::Symlink => EntryKind::Symlink,
        }
    }
}

impl From<data::LinkTarget> for LinkTarget {
    fn from(target: data::LinkTarget) -> Self {
        match target {
            data::LinkTarget::OpencodeSession { session_id } => LinkTarget::OpencodeSession { session_id },
            data::LinkTarget::OriHeading { directory_path, entry_path } => LinkTarget::OriHeading { directory_path, entry_path },
        }
    }
}

impl From<data::LinkedItem> for LinkedItem {
    fn from(linked: data::LinkedItem) -> Self {
        LinkedItem { uri: linked.uri, target: linked.target.map(Into::into), title: linked.title }
    }
}

impl From<data::Item> for Item {
    fn from(item: data::Item) -> Self {
        Item {
            path: item.path,
            name: item.name,
            item_type: item.item_type,
            entry_kind: item.entry_kind.into(),
            target_path: item.target_path,
            title: item.title,
            frontmatter_json: serde_json::Value::Object(item.frontmatter).to_string(),
            link: item.link.map(|link| Link { uri: link.uri, target: link.target.map(Into::into), metadata: link.metadata.into_iter().map(|field| LinkMetadata { key: field.key, value: field.value }).collect() }),
            assignee: item.assignee.map(Into::into),
            review_link: item.review_link.map(Into::into),
            session_links: item.session_links.into_iter().map(Into::into).collect(),
            owner: item.owner,
            is_todo: item.activity_at.is_some(),
            activity_at: item.activity_at.flatten(),
            latest_comment: item.latest_comment.flatten().map(|c| LatestComment { created_at: c.created_at, summary: c.summary, title: c.title, author: c.author }),
            has_children: item.has_children,
            editable_source: item.editable_source,
        }
    }
}

fn item_display(display: data::ItemDisplay) -> ItemDisplay {
    match display {
        data::ItemDisplay::Content => ItemDisplay::Content,
        data::ItemDisplay::File => ItemDisplay::File,
    }
}

impl From<data::Entry> for Entry {
    fn from(entry: data::Entry) -> Self {
        Entry {
            item: entry.item.into(),
            presentation_kind: match entry.presentation_kind {
                data::Presentation::Heading => Presentation::Heading,
                data::Presentation::Text => Presentation::Text,
                data::Presentation::Entry => Presentation::Entry,
            },
            rendered_text: entry.rendered_text,
            raw_text: entry.raw_text,
            target: entry.target.map(Into::into),
        }
    }
}

impl From<data::Listing> for Listing {
    fn from(listing: data::Listing) -> Self {
        Listing {
            directory: listing.directory.into(),
            entries: listing.entries.into_iter().map(Into::into).collect(),
            default_display: listing.display.default.map(item_display),
            display_overrides: listing.display.items.into_iter().map(|(name, display)| DisplayOverride { name, display: item_display(display) }).collect(),
            hidden_paths: listing.hidden_paths,
            filtered_paths: listing.filtered_paths,
        }
    }
}

fn wire(value: impl serde::Serialize) -> Result<String, EngineError> {
    let mut value = serde_json::to_value(value).map_err(|e| EngineError::Invalid { message: e.to_string() })?;
    unavailable_sessions(&mut value);
    Ok(value.to_string())
}

/// The server answers an item whose link or assignee is an agent session with `session` and `details`; without a session service they read "unavailable", and the host replaces them with live ones.
fn unavailable_sessions(value: &mut serde_json::Value) {
    use serde_json::{json, Value};
    match value {
        Value::Array(items) => items.iter_mut().for_each(unavailable_sessions),
        Value::Object(object) => {
            for key in ["link", "assignee"] {
                if let Some(Value::Object(link)) = object.get_mut(key) {
                    if link.get("target").and_then(|t| t.get("kind")).is_some_and(|kind| kind == "opencode-session") {
                        link.insert("session".into(), json!({"availability": "unavailable", "state": "unknown", "activity": "Server unavailable", "directory": null, "serverId": null, "serverUrl": null, "webUrl": null, "updatedAt": null}));
                        let uri = link.get("uri").cloned().unwrap_or(Value::Null);
                        let session_id = link["target"]["sessionId"].clone();
                        link.insert("details".into(), json!({"provider": "opencode", "uri": uri, "title": session_id, "state": "unknown", "stateLabel": "Server unavailable", "unavailable": "unreachable", "data": {"sessionId": session_id}, "updatedAt": null, "error": null}));
                    }
                }
            }
            for (key, child) in object.iter_mut() {
                if matches!(key.as_str(), "directory" | "entries" | "items" | "children" | "item" | "query" | "target") {
                    unavailable_sessions(child);
                }
            }
        }
        _ => {}
    }
}

/// A workspace opened for reading and writing todos and folders.
#[derive(uniffi::Object)]
pub struct Engine {
    host: ori_host::Host,
}

/// What `route` answered: the JSON body, and the workspace paths the route wrote.
#[derive(uniffi::Record)]
pub struct RouteReply {
    pub body: String,
    pub changed_paths: Vec<String>,
}

impl Engine {
    fn inner(&self) -> &data::Engine {
        self.host.engine()
    }

    fn json(&self, input: &str) -> Result<serde_json::Value, EngineError> {
        serde_json::from_str(input).map_err(|e| EngineError::Invalid { message: e.to_string() })
    }
}

#[uniffi::export]
impl Engine {
    #[uniffi::constructor]
    pub fn open(root: String) -> Result<Arc<Engine>, EngineError> {
        Ok(Arc::new(Engine { host: ori_host::Host::open(root)? }))
    }

    /// An HTTP route of the server as the Rust engine answers it, JSON in and out, or `None` when the engine does not serve it (the caller asks the TypeScript server). `client` is the id the request's client sends, which `/changes/poll` leaves out of what it reports. Session details read "unavailable" for the caller to fill in.
    pub fn route(&self, path: String, body: String, client: Option<String>) -> Result<Option<RouteReply>, EngineError> {
        let body = self.json(&body)?;
        let Some(reply) = self.host.route(&path, &body, client.as_deref()) else { return Ok(None) };
        let reply = reply?;
        Ok(Some(RouteReply { body: wire(reply.body)?, changed_paths: reply.changed_paths }))
    }

    /// One engine operation by name, the Node binding's `call(method, json)`.
    pub fn call(&self, method: String, input: String) -> Result<String, EngineError> {
        wire(self.host.call(&method, &self.json(&input)?)?)
    }

    /// Brings the index up to Tide's change feed (`{deviceId, cursor, reset, paths}`): a walk the first time or when the feed cannot say what changed, else a refresh of the changed paths. Answers `{changed}`.
    pub fn index_catch_up(&self, feed: String) -> Result<String, EngineError> {
        wire(self.host.catch_up(&self.json(&feed)?)?)
    }

    /// Where the index last caught up to in Tide's feed, as `{feedCursor, feedDeviceId, ...}`; empty before the first build.
    pub fn index_checkpoint_json(&self) -> Result<String, EngineError> {
        wire(self.inner().index_checkpoint()?)
    }

    /// Whether the index is being walked now.
    pub fn index_building(&self) -> bool {
        self.host.index_building()
    }

    /// Records a change from outside the engine, such as one Tide applied, for `/changes/poll`.
    pub fn publish_change(&self) {
        self.host.publish_change(None);
    }

    pub fn get(&self, path: String) -> Result<Item, EngineError> {
        Ok(self.inner().get(&path)?.into())
    }

    pub fn list(&self, path: String, include_hidden: bool) -> Result<Listing, EngineError> {
        Ok(self.inner().list(&path, include_hidden)?.into())
    }

    /// Completes or reopens a todo. `as_of` is the client's local date, `YYYY-MM-DD`; a repeat advances from it, and moves a reminder on the wall clock of `time_zone` (an IANA name).
    pub fn complete(&self, path: String, completed: bool, as_of: Option<String>, time_zone: Option<String>) -> Result<Completion, EngineError> {
        let done = self.inner().complete(&path, completed, as_of.as_deref(), time_zone.as_deref())?;
        Ok(Completion { item: done.item.into(), advanced: done.advanced })
    }

    /// `list` as the TypeScript `/list` answers it, JSON text, with the placeholders for the session details a host fills in.
    pub fn list_json(&self, path: String, include_hidden: bool) -> Result<String, EngineError> {
        wire(self.inner().list(&path, include_hidden)?)
    }

    /// `/list` for any directory, a query folder's results and saved group included, in the client's dates.
    pub fn list_query_json(&self, path: String, include_hidden: bool, as_of: Option<String>, time_zone: Option<String>) -> Result<String, EngineError> {
        wire(self.inner().list_with(&path, &data::ListOptions { include_hidden, as_of, time_zone, entry_paths: None, visibility: None })?)
    }

    /// `/query/evaluate`: `{items}` matching an expression, added to a saved query's when `query_path` is given.
    pub fn evaluate_json(&self, expression: String, query_path: Option<String>, as_of: Option<String>, time_zone: Option<String>) -> Result<String, EngineError> {
        let items = self.inner().evaluate(&expression, &data::QueryOptions { as_of, time_zone, query_path })?;
        wire(serde_json::json!({ "items": items }))
    }

    /// `/search`: `{items}` best matching a text by name, title, path and held links.
    pub fn search_json(&self, text: String, limit: u32) -> Result<String, EngineError> {
        wire(serde_json::json!({ "items": self.inner().search(&text, limit as usize)? }))
    }

    /// The index's state as JSON, building it first when it is missing.
    pub fn index_status_json(&self) -> Result<String, EngineError> {
        wire(self.inner().index_status()?)
    }

    /// Rebuilds the index from a full walk.
    pub fn index_rebuild_json(&self) -> Result<String, EngineError> {
        wire(self.inner().index_rebuild()?)
    }

    /// Reads changed paths again, as a change feed or the engine's own writes report them.
    pub fn index_refresh_json(&self, paths: Vec<String>) -> Result<String, EngineError> {
        wire(self.inner().index_refresh(&paths)?)
    }

    /// `get` as the TypeScript `/get` answers it.
    pub fn get_json(&self, path: String) -> Result<String, EngineError> {
        wire(self.inner().get(&path)?)
    }

    /// `complete` as JSON: `{item, advanced}`.
    pub fn complete_json(&self, path: String, completed: bool, as_of: Option<String>, time_zone: Option<String>) -> Result<String, EngineError> {
        wire(self.inner().complete(&path, completed, as_of.as_deref(), time_zone.as_deref())?)
    }

    /// One write as JSON (`{"op": "create" | "rename" | "move" | "update-todo" | ..., ...}`, the TypeScript route inputs' field
    /// names); answers `{oldPath, item, changedPaths, ...}`. Reference rewrites find their sources in the index, which the engine
    /// keeps current with the paths each write changes. The write is a step of this engine's undo history.
    pub fn mutate_json(&self, mutation: String) -> Result<String, EngineError> {
        let outcome = self.host.call("mutate", &serde_json::json!({ "mutation": self.json(&mutation)?, "session": ori_host::APP_SESSION }));
        self.host.history_discard_redo(ori_host::APP_SESSION);
        wire(outcome?)
    }

    /// The undo and redo steps, the next of each first: `{undo: [{id, label}], redo: [...]}`.
    pub fn history_json(&self) -> Result<String, EngineError> {
        wire(self.host.call("history-list", &serde_json::json!({ "session": ori_host::APP_SESSION }))?)
    }

    /// Reverses the latest step: `{label, direction, applied, conflicts: [{effect, reason}], changedPaths}`, or `null` when there is nothing to undo.
    pub fn undo_json(&self) -> Result<String, EngineError> {
        wire(self.host.call("undo", &serde_json::json!({ "session": ori_host::APP_SESSION }))?)
    }

    /// Reapplies the latest undone step; the same answer as `undo_json`.
    pub fn redo_json(&self) -> Result<String, EngineError> {
        wire(self.host.call("redo", &serde_json::json!({ "session": ori_host::APP_SESSION }))?)
    }
}

fn invalid(message: String) -> EngineError {
    EngineError::Invalid { message }
}

/// Where a drop lands in the gap between `candidates[gap - 1]` and `candidates[gap]` at the depth asked for; `candidates` is what `placement` answered to `drag-candidates`.
#[uniffi::export]
pub fn resolve_drop(candidates: String, gap: u32, requested_depth: i32, page_path: String) -> Result<String, EngineError> {
    view::resolve_drop(&candidates, gap as usize, requested_depth, &page_path).map_err(invalid)
}

/// What the app has loaded and when it loads it again (`ori-store`, "Store" in `core/README.md`), with the `View` its answers
/// are in. The app performs each read `reads` hands out, by id, and gives the answer to `receive`; pages, resources and
/// answers are JSON.
#[derive(uniffi::Object)]
pub struct PageStore {
    inner: std::sync::Mutex<Held>,
}

struct Held {
    store: ori_store::Store,
    reads: std::collections::HashMap<u32, ori_store::Read>,
    next: u32,
}

fn resource(kind: &str, path: &str) -> Result<ori_store::Resource, EngineError> {
    use ori_store::Resource;
    let path = path.to_owned();
    Ok(match kind {
        "item" => Resource::Item(path),
        "listing" => Resource::Listing(path),
        "query" => Resource::Query(path),
        "content" => Resource::Content(path),
        "comments" => Resource::Comments(path),
        "viewState" => Resource::ViewState,
        _ => return Err(invalid(format!("not a store resource: {kind}"))),
    })
}

fn describe(resource: &ori_store::Resource) -> serde_json::Value {
    use ori_store::Resource;
    let kind = match resource {
        Resource::Item(_) => "item",
        Resource::Listing(_) => "listing",
        Resource::Query(_) => "query",
        Resource::Content(_) => "content",
        Resource::Comments(_) => "comments",
        Resource::ViewState => "viewState",
    };
    serde_json::json!({ "kind": kind, "path": resource.path() })
}

fn parsed(json: &str) -> Result<serde_json::Value, EngineError> {
    serde_json::from_str(json).map_err(|error| invalid(error.to_string()))
}

/// `{path, expanded: {rowKey: path}, comments: limit | null}`.
fn store_page(json: &str) -> Result<ori_store::Page, EngineError> {
    let value = parsed(json)?;
    Ok(ori_store::Page {
        path: value["path"].as_str().unwrap_or_default().to_owned(),
        expanded: value["expanded"].as_object().into_iter().flatten().filter_map(|(key, path)| Some((key.clone(), path.as_str()?.to_owned()))).collect(),
        comments: value["comments"].as_u64().map(|limit| limit as usize),
    })
}

fn written(json: Option<String>) -> Result<Option<ori_store::Written>, EngineError> {
    json.map(|json| parsed(&json).map(|value| ori_store::Written::from_json(&value))).transpose()
}

impl PageStore {
    fn held(&self) -> std::sync::MutexGuard<'_, Held> {
        self.inner.lock().unwrap()
    }
}

#[uniffi::export]
impl PageStore {
    #[uniffi::constructor]
    pub fn new() -> Arc<Self> {
        Arc::new(PageStore { inner: std::sync::Mutex::new(Held { store: ori_store::Store::new(), reads: Default::default(), next: 0 }) })
    }

    /// The reads the page waits on, as `[{id, kind, path, route, body}]`, each marked in flight; answer each with `receive`.
    pub fn reads(&self, page: String) -> Result<String, EngineError> {
        let page = store_page(&page)?;
        let mut held = self.held();
        let mut out = Vec::new();
        for read in held.store.reads(&page) {
            held.next += 1;
            let mut described = describe(&read.resource);
            described["id"] = serde_json::json!(held.next);
            described["route"] = serde_json::json!(read.route);
            described["body"] = read.body.clone();
            out.push(described);
            let id = held.next;
            held.reads.insert(id, read);
        }
        Ok(serde_json::Value::Array(out).to_string())
    }

    /// A read's answer (its JSON) or its error; answers what the store took, as `[{kind, path, merged}]`.
    pub fn receive(&self, id: u32, answer: Option<String>, failure: Option<String>) -> String {
        let mut held = self.held();
        let Some(read) = held.reads.remove(&id) else { return "[]".into() };
        let answer = match (answer, failure) {
            (_, Some(failure)) => Err(failure),
            (Some(answer), None) => serde_json::from_str(&answer).map_err(|error| error.to_string()),
            (None, None) => Err("no answer".into()),
        };
        let taken = held.store.receive(read, answer);
        serde_json::Value::Array(taken.iter().map(|taken| {
            let mut described = describe(&taken.resource);
            described["merged"] = serde_json::json!(taken.merged);
            described
        }).collect()).to_string()
    }

    pub fn ready(&self, page: String) -> Result<bool, EngineError> {
        Ok(self.held().store.ready(&store_page(&page)?))
    }

    /// The answer held for a resource, fresh or not.
    pub fn held_json(&self, kind: String, path: String) -> Result<Option<String>, EngineError> {
        Ok(self.held().store.held(&resource(&kind, &path)?).map(serde_json::Value::to_string))
    }

    /// Changes whenever the answer held for a resource does; `None` when nothing is held.
    pub fn stamp(&self, kind: String, path: String) -> Result<Option<u64>, EngineError> {
        Ok(self.held().store.stamp(&resource(&kind, &path)?))
    }

    /// The error a read of the resource answered, while the store holds it.
    pub fn failure(&self, kind: String, path: String) -> Result<Option<String>, EngineError> {
        Ok(self.held().store.failure(&resource(&kind, &path)?).map(str::to_owned))
    }

    pub fn hint(&self, path: String, kind: String) {
        self.held().store.hint(&path, &kind);
    }

    /// Another client changed the workspace.
    pub fn changed(&self) {
        self.held().store.changed();
    }

    pub fn forget(&self, kind: String, path: String) -> Result<(), EngineError> {
        self.held().store.forget(&resource(&kind, &path)?);
        Ok(())
    }

    pub fn begin_write(&self) -> u64 {
        self.held().store.begin_write().0
    }

    /// Shows what `ori-view` predicts of the request (`View::predict`) until the write finishes; answers the prediction.
    pub fn predict(&self, write: u64, request: String) -> Result<String, EngineError> {
        let request = parsed(&request)?;
        Ok(self.held().store.predict(ori_store::WriteId(write), &request).map_err(invalid)?.to_string())
    }

    /// Guards a resource until the write finishes without predicting it, such as the view state being written.
    pub fn guard_resource(&self, write: u64, kind: String, path: String) -> Result<(), EngineError> {
        let resource = resource(&kind, &path)?;
        self.held().store.guard(ori_store::WriteId(write), resource);
        Ok(())
    }

    /// Ends a write; `written` is `{paths, replaces?, placement?}` when the app knows what it wrote.
    pub fn finish(&self, write: u64, ok: bool, written_json: Option<String>) -> Result<(), EngineError> {
        let written = written(written_json)?;
        self.held().store.finish_written(ori_store::WriteId(write), ok, written);
        Ok(())
    }

    /// The app wrote outside a write it opened.
    pub fn wrote(&self, written_json: Option<String>) -> Result<(), EngineError> {
        let written = written(written_json)?;
        self.held().store.wrote(written);
        Ok(())
    }

    /// Settles finished writes' predictions once the page is all fresh after them.
    pub fn settle_fresh(&self, page: String) -> Result<(), EngineError> {
        self.held().store.settle_fresh(&store_page(&page)?);
        Ok(())
    }

    /// The page's rows built from what is held, `{"rows": [...]}`, with the row options (`ori-view`'s `Options`); `screen` in the options (`{client, ui}`, see `ori-view`'s `screen`) adds the page's tree, `{"rows": [...], "screen": Node}`.
    pub fn rows(&self, page: String, options: String) -> Result<String, EngineError> {
        let page = store_page(&page)?;
        self.held().store.rows(&page, parsed(&options)?).map_err(invalid)
    }

    /// What `/plugins/commands` answered: the plugin commands `commands` then offers, and the providers' abilities.
    pub fn set_plugins(&self, answer: String) -> Result<(), EngineError> {
        self.held().store.set_plugins(&answer).map_err(invalid)
    }

    /// `OriView.placement` over what the store holds.
    pub fn placement(&self, options: String, request: String) -> Result<String, EngineError> {
        self.held().store.view().placement(&options, &request).map_err(invalid)
    }

    /// `OriView.commands` over what the store holds.
    pub fn commands(&self, options: String, request: String) -> Result<String, EngineError> {
        self.held().store.view().commands(&options, &request).map_err(invalid)
    }

    /// `OriView.creation` over what the store holds.
    pub fn creation(&self, options: String, request: String) -> Result<String, EngineError> {
        self.held().store.view().creation(&options, &request).map_err(invalid)
    }

    /// One event of the pages' drafts, pending creations and edits (`ori-view`'s `compose`), which `rows` places among each page's rows.
    pub fn compose(&self, event: String) -> Result<String, EngineError> {
        self.held().store.view().compose(&event).map_err(invalid)
    }
}

/// The display state of each item in a JSON array, as a JSON array.
#[uniffi::export]
pub fn view_item_states(items: String, today: String) -> Result<String, EngineError> {
    view::item_states(&items, &today).map_err(invalid)
}

/// The grouping a page shows, as JSON (a string or null).
#[uniffi::export]
pub fn view_page_group(zoom_active: bool, chosen: Option<String>, item: String) -> Result<String, EngineError> {
    view::page_group(zoom_active, chosen, &item).map_err(invalid)
}

/// What the Group by control shows, as JSON (a string or null).
#[uniffi::export]
pub fn view_grouping_label(zoom_active: bool, chosen: Option<String>, item: String) -> Result<String, EngineError> {
    view::grouping_label(zoom_active, chosen, &item).map_err(invalid)
}

/// One draft event or stateless creation rule (see `ori-view`'s `draft`), as JSON.
#[uniffi::export]
pub fn view_draft(request: String) -> Result<String, EngineError> {
    view::draft(&request).map_err(invalid)
}

/// One selection event on the rows as shown (see `ori-view`'s `selection`), as JSON.
#[uniffi::export]
pub fn view_select(request: String) -> Result<String, EngineError> {
    view::select(&request).map_err(invalid)
}

/// What a quick schedule tile shows under its name (`today`, `tomorrow`, `this-weekend`, `next-week`, `later`).
#[uniffi::export]
pub fn view_quick_schedule_hint(action: String, today: String) -> String {
    view::quick_schedule_hint(&action, &today)
}

/// The label of each todo display state, as a JSON object.
#[uniffi::export]
pub fn view_state_labels() -> String {
    view::state_labels()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn agent_sessions_read_unavailable_until_the_host_hydrates() {
        let mut listing = json!({
            "directory": {"path": "a", "assignee": null, "link": null},
            "entries": [
                {"path": "a/todo", "assignee": {"uri": "opencode://session/ses_1", "target": {"kind": "opencode-session", "sessionId": "ses_1"}, "title": null}, "link": null},
                {"path": "a/web", "assignee": null, "link": {"uri": "https://example.com", "target": null}}
            ]
        });
        unavailable_sessions(&mut listing);
        assert_eq!(listing["entries"][0]["assignee"]["session"]["availability"], "unavailable");
        assert_eq!(listing["entries"][0]["assignee"]["details"]["unavailable"], "unreachable");
        assert!(listing["entries"][1]["link"].get("session").is_none());

        let todo = json!({"path": "q/todo", "assignee": {"uri": "opencode://session/ses_1", "target": {"kind": "opencode-session", "sessionId": "ses_1"}}});
        let mut query = json!({"query": {"path": "q"}, "children": [todo.clone()], "items": [todo]});
        unavailable_sessions(&mut query);
        assert_eq!(query["items"][0]["assignee"]["session"]["availability"], "unavailable");
        assert_eq!(query["children"][0]["assignee"]["session"]["availability"], "unavailable");
    }
}

#[cfg(test)]
mod highlight_tests {
    #[test]
    fn every_code_language_highlights() {
        for name in ["a.js", "a.jsx", "a.ts", "a.tsx", "a.json", "a.py", "a.rs", "a.go", "a.c", "a.cpp", "a.java", "a.kt", "a.swift", "a.rb", "a.sh", "a.css", "a.scss", "a.sql", "a.toml", "a.yaml", "a.xml", "a.ini", "a.lua", "a.diff", "a.html", "a.md"] {
            let language = super::file_kind(name.into()).language.unwrap();
            assert!(rune_highlights::Lang::from_name(&language).is_some(), "{name}: {language}");
        }
        assert!(!super::highlight_code("rust".into(), "fn main() {}".into()).is_empty());
    }
}
