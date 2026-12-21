//! The screen: the regions a page shows, as a tree of components (`Component`, named in the glossary), derived from the typed rows `rows` builds and the page's item.
//! A client draws the tree and joins it to the rows by `key` (and a chip by `index`), so every client shows one structure and differs only in how it draws it.
//! Drafts and the state of edits are in the tree (`compose.rs`); hover, focus, the text being typed and selection are the client's own and are not.

use crate::chips::{self, Chip, ChipKind};
use crate::compose::Overlay;
use crate::commands::{self, Client, Input};
use crate::fields::{self, FieldBlock};
use crate::json::{self, get, item_type, string};
use crate::rows::{self, DisplayKind, Options, Row};
use crate::store::Store;
use crate::todo::ItemState;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::cell::RefCell;
use std::collections::hash_map::DefaultHasher;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::sync::Arc;

macro_rules! components {
    ($($variant:ident = $id:literal),* $(,)?) => {
        /// A component the tree emits.
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
        pub enum Component { $(#[serde(rename = $id)] $variant),* }

        impl Component {
            pub const ALL: &'static [Component] = &[$(Component::$variant),*];

            pub fn id(self) -> &'static str {
                match self { $(Component::$variant => $id),* }
            }
        }
    };
}

components!(
    Page = "page", IdentityLine = "identity-line", Glyph = "glyph", Field = "field", MetadataDrawer = "metadata-drawer", Contents = "contents", Item = "item",
    Gutter = "gutter", AddControl = "add-control", DragHandle = "drag-handle", Label = "label", Fold = "fold", Chip = "chip", OpenControl = "open-control",
    Disclosure = "disclosure", GroupHeading = "group-heading", FilteredRow = "filtered-row", GhostRow = "ghost-row", Preview = "preview", Comments = "comments",
);

/// The alias mark a row carries: it is itself a symlink or a query result (ORI-236, ORI-240). What is shown below an expanded one is the target's real children and carries none; Remove, Delete and Cut still tell them apart by path, as `remove::of_row` does (ORI-212).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Alias {
    Symlink,
    Result,
}

impl Alias {
    fn id(self) -> &'static str {
        match self {
            Alias::Symlink => "symlink",
            Alias::Result => "result",
        }
    }
}

/// The mark of each of the page's entry rows, in order.
fn aliases<'a>(rows: impl Iterator<Item = &'a Row>) -> Vec<Option<Alias>> {
    rows.map(|row| match row {
        Row::Item { symlink: true, .. } => Some(Alias::Symlink),
        Row::Item { directory_path: None, result_of: Some(_), .. } => Some(Alias::Result),
        _ => None,
    })
    .collect()
}

/// What a node the catalogue does not name is: a row's own parts (a comment's, a content row's or a tile's) and the rows with no component. Printers walk through them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Part {
    Detail,
    FieldValue,
    ShowMore,
    CommentAdd,
    Comment,
    CommentGlyph,
    CommentTitle,
    CommentTag,
    CommentAbout,
    CommentByline,
    CommentOpen,
    /// The file's own content drawn in place of an item row's glyph and label; its `state` variant is `image`, `loading` or `shown`.
    Content,
    /// A Cards tile's preview text or image.
    TileBody,
    /// Why a draft's create failed, with Retry.
    Failure,
}

impl Part {
    pub const ALL: &'static [Part] = &[Part::Detail, Part::FieldValue, Part::ShowMore, Part::CommentAdd, Part::Comment, Part::CommentGlyph, Part::CommentTitle, Part::CommentTag, Part::CommentAbout, Part::CommentByline, Part::CommentOpen, Part::Content, Part::TileBody, Part::Failure];
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Place {
    Page,
    Inline,
}

macro_rules! actions {
    ($($variant:ident { $($field:ident: $ty:ident),* } $verb:literal;)*) => {
        /// What a press on a part does, with the thing it does it to, so a client's dispatch needs no context. Serialised with its `verb`, the word the parity trees print.
        #[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
        #[serde(tag = "kind", rename_all = "kebab-case")]
        pub enum Action { $($variant { $($field: $ty),* }),* }

        impl Action {
            pub fn verb(&self) -> &'static str {
                match self { $(Action::$variant { .. } => $verb),* }
            }
        }

        #[cfg(test)]
        const ACTIONS: &[(&str, &[(&str, &str)], &str)] = &[$((stringify!($variant), &[$((stringify!($field), stringify!($ty))),*], $verb)),*];
    };
}

actions! {
    CompleteTodo { path: String } "todo.toggle";
    OpenItem { path: String } "item.open";
    Expand { key: String } "toggle";
    FoldSection { key: String } "toggle";
    CollapseGroup { key: String } "toggle";
    RevealFiltered { collection: String } "toggle";
    ToggleComments { path: String } "toggle";
    ToggleMetadata { path: String, place: Place } "toggle";
    InsertBelow { key: String } "create";
    AddFieldBeside { key: String } "create";
    AddInside { key: String } "create";
    AddComment { path: String } "create";
    ShowMoreLines { key: String } "toggle";
    RowMenu { key: String } "menu";
    FieldMenu { key: String } "menu";
    StatusMenu { key: String } "menu";
    EditText { key: String } "edit";
    EditField { key: String, name: String } "edit";
    Rename { key: String } "rename";
    OpenChip { key: String, index: usize } "open";
    OpenLocation { path: String } "open";
    RetryCreate { id: String } "retry";
}

#[derive(Serialize)]
struct Said<'a> {
    #[serde(flatten)]
    action: &'a Action,
    verb: &'static str,
}

fn say<S: serde::Serializer>(action: &Option<Action>, serializer: S) -> Result<S::Ok, S::Error> {
    match action {
        Some(action) => Said { action, verb: action.verb() }.serialize(serializer),
        None => serializer.serialize_none(),
    }
}

/// One region or part. `component` is absent for a row the catalogue does not name (a comment, Add a comment, a detail): printers walk through it.
/// A part carries what it draws that `ori-view` already knows (`text`, `chip`, `level`, `label`, `count`, `line`); values of fields and comment bodies stay with the rows.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Node {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub component: Option<Component>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub part: Option<Part>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub variants: BTreeMap<String, String>,
    /// What a press does.
    #[serde(skip_serializing_if = "Option::is_none", serialize_with = "say")]
    pub action: Option<Action>,
    /// The row (or `header:<path>`) the node draws; parts inside a row omit it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    /// What a client draws the row as, when that differs from `key`: a row a draft became keeps the draft's id, so it is the same row on screen (`compose.rs`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// What an item or text row's node is a function of (see `fingerprint`); when the request lists it as `known`, the node is only this and `key`, and the client keeps the node it holds under `fp`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fp: Option<u64>,
    /// Drawn only while its row is hovered.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reveal: Option<String>,
    /// A label's text: a todo's title, a text item's text without its heading marker, an as-file row's file name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chip: Option<Chip>,
    /// A heading's level, on its label.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub level: Option<usize>,
    /// A group heading's or ghost row's words.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<usize>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub collapsed: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub revealed: bool,
    /// A preview's line.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<Node>,
}

impl Node {
    fn new(component: Component) -> Node {
        Node { component: Some(component), ..Node::default() }
    }

    fn part(part: Part) -> Node {
        Node { part: Some(part), ..Node::default() }
    }

    fn bare(key: &str) -> Node {
        Node { key: Some(key.into()), ..Node::default() }
    }

    fn with(mut self, dimension: &str, value: impl Into<String>) -> Node {
        self.variants.insert(dimension.into(), value.into());
        self
    }

    fn aliased(self, alias: Option<Alias>) -> Node {
        match alias {
            Some(alias) => self.with("alias", alias.id()),
            None => self,
        }
    }

    fn does(mut self, action: Action) -> Node {
        self.action = Some(action);
        self
    }

    fn at(mut self, key: &str) -> Node {
        self.key = Some(key.into());
        self
    }

    fn holding(mut self, children: Vec<Node>) -> Node {
        self.children = children;
        self
    }
}

/// What the screen reads besides the row options: the client's platform facts and the page's own UI state.
/// `known` lists the `fp` of the item and text nodes the client holds; those come back as stubs. Absent, every node comes back whole and carries no `fp`.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Request {
    pub client: Client,
    pub ui: Ui,
    pub known: Option<HashSet<u64>>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Ui {
    /// Whether the page's metadata drawer is flipped from its default: open on a folder, closed on a todo.
    pub metadata_flipped: bool,
}

/// The page's rows as `rows` answers them, each as the JSON it is serialised to, and the tree they make.
pub struct Answer {
    pub rows: Vec<String>,
    pub screen: Node,
}

impl Answer {
    /// `{ "rows": [...] }`, as `rows` answers.
    pub fn rows_json(&self) -> String {
        format!("{{\"rows\":[{}]}}", self.rows.join(","))
    }
}

/// The page's tree from its rows as `View` built them, with the drafts and edits `compose` placed among them.
pub fn run(store: &Store, options: Options, rows: Vec<Row>, overlay: &Overlay, request: &str) -> Result<Answer, String> {
    let request: Request = serde_json::from_str(request).map_err(|error| error.to_string())?;
    let item = store.items.get(&options.path).ok_or_else(|| format!("{} is not loaded", options.path))?;
    let texts = rows.iter().map(|row| serde_json::to_string(row).map_err(|error| error.to_string())).collect::<Result<Vec<_>, _>>()?;
    let screen = Screen { store, options: &options, client: &request.client, ui: &request.ui, known: request.known.as_ref(), pointer: request.client.input == Input::Pointer, document: shows_folds(&options), adds: RefCell::default(), overlay }.page(item, &rows, &texts);
    Ok(Answer { rows: texts, screen })
}

/// Whether rows show their fold and disclosure: the Document layout, unless the page's own grouping is chosen on this device.
fn shows_folds(options: &Options) -> bool {
    options.layout.as_deref().is_none_or(|layout| layout == "document") && options.groupings.get(&options.path).and_then(|grouping| grouping.by.as_deref()).is_none_or(|by| by == "none")
}

/// A path as a variant value: whitespace, `|` and `%` as `%XX` (`variantPath` in `src/web/lib/components.ts`).
fn variant_path(path: &str) -> String {
    path.chars().map(|c| if c == '%' || c == '|' || c.is_whitespace() { format!("%{:02X}", c as u32) } else { c.to_string() }).collect()
}

fn is_dir(item: &Value) -> bool {
    json::entry_kind(item) == "directory" || string(get(item, "target"), "entryKind") == "directory"
}

fn is_comment_section(row: &Row) -> bool {
    matches!(row, Row::CommentsHeading { .. } | Row::CommentAdd { .. } | Row::CommentsOlder { .. } | Row::Item { comments_of: Some(_), .. })
}

/// The fields the app can edit: Status picks from a menu, the rest open an editor.
fn field_action(key: &str, name: &str) -> Option<Action> {
    match name {
        "status" => Some(Action::StatusMenu { key: key.into() }),
        "schedule" | "reminder" | "description" | "next" | "url" | "links" | "blocked" | "review" | "assignee" => Some(Action::EditField { key: key.into(), name: name.into() }),
        _ => None,
    }
}

/// What an item row draws as: its type, or how it links. A symlink draws as its target (ORI-240).
fn item_kind(value: &Value, todo: bool) -> &'static str {
    if !get(value, "link").is_null() { "link" } else if todo { "todo" } else if item_type(value) == "decision" { "decision" } else if item_type(value) == "query" { "query" } else if is_dir(value) { "folder" } else { "file" }
}

/// The entry a draft of `kind` becomes, as far as its row shows it: a todo is ready, a folder, todo or query a directory, a Markdown note's name ends in `.md` (NEW-03).
fn becomes(kind: &str, text: &str, directory: &str) -> Value {
    let name = if kind == "md" && !text.to_lowercase().ends_with(".md") { format!("{text}.md") } else { text.to_owned() };
    let path = if directory.is_empty() { name.clone() } else { format!("{directory}/{name}") };
    let (entry_kind, item_type) = match kind {
        "todo" | "folder" | "query" => ("directory", kind),
        "md" => ("file", "md"),
        _ => ("file", "file"),
    };
    let fields = if kind == "todo" { serde_json::json!({ "status": "ready" }) } else { serde_json::json!({}) };
    let mut value = serde_json::json!({ "path": path, "name": name, "title": if matches!(kind, "todo" | "query") { text } else { name.as_str() }, "entryKind": entry_kind, "type": item_type, "frontmatter": fields });
    if kind == "provider-link" {
        value["link"] = serde_json::json!({});
    }
    value
}

/// What a row shows as its text: an item's title, else its name.
fn item_text(item: &Value) -> String {
    Some(string(item, "title")).filter(|title| !title.is_empty()).unwrap_or_else(|| string(item, "name")).to_owned()
}

/// A todo's checkbox, the one definition of what it draws (TDO-02): its `state` is the todo's display state, or `agent-<state>` while an agent's shows in its place, `mark` the shape its provider draws in the agent state's place, and `text` its tooltip. Clients draw this node and choose nothing.
fn todo_glyph(state: &ItemState, path: &str) -> Option<Node> {
    let todo = state.todo.as_ref()?;
    let mut glyph = Node::new(Component::Glyph).with("type", "todo").with("state", todo.agent.map_or_else(|| todo.display.to_string(), |agent| format!("agent-{agent}")));
    if let Some(mark) = todo.mark {
        glyph = glyph.with("mark", mark);
    }
    glyph.text = Some(todo.title.clone()).filter(|title| !title.is_empty());
    Some(glyph.does(Action::CompleteTodo { path: path.into() }))
}

fn chip_kind(chip: &Chip) -> String {
    serde_json::to_value(chip.kind).ok().and_then(|kind| kind.as_str().map(str::to_owned)).unwrap_or_default()
}

/// What the Schedule field row reads, as its value: the dates, then the repeat and the description.
fn schedule_shown(item: &Value, today: &str) -> String {
    let fields = json::frontmatter(item);
    let schedule = get(fields, "schedule");
    let part = |name: &str| json::text(schedule, name).unwrap_or_default().to_string();
    [chips::schedule_label(crate::todo::read_schedule(item).as_ref(), today), part("repeat"), part("description")].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(" · ")
}

struct Screen<'a> {
    store: &'a Store,
    options: &'a Options,
    client: &'a Client,
    ui: &'a Ui,
    known: Option<&'a HashSet<u64>>,
    /// Only a pointer draws the gutter, the Open control and the quiet chips revealed on hover.
    pointer: bool,
    document: bool,
    /// Whether Add field has a field to add, by field block.
    adds: RefCell<HashMap<String, bool>>,
    overlay: &'a Overlay,
}

impl Screen<'_> {
    fn page(&self, item: &Arc<Value>, rows: &[Row], texts: &[String]) -> Node {
        let path = self.options.path.as_str();
        let header = format!("header:{path}");
        let todo = item_type(item) == "todo";
        let decision = item_type(item) == "decision";
        let directory = is_dir(item);
        let mut page = Node::new(Component::Page).with("kind", if todo { "todo" } else if decision { "decision" } else if directory { "folder" } else { "file" }).with("state", if item_type(item) == "error" { "error" } else { "ideal" });
        let mut parts = vec![];
        if self.options.zoom_stack.is_empty() {
            if todo {
                let state = crate::todo::item_state(item, &self.options.today);
                parts.extend(todo_glyph(&state, path).map(|glyph| glyph.at(&header)));
            }
            if decision {
                parts.push(Node::new(Component::Glyph).with("type", "decision").with("state", crate::decision::status_value(item)).at(&header));
            }
            if !path.is_empty() {
                parts.push(Node::new(Component::IdentityLine).at(&header));
            }
            let away = self.options.crossed_symlink && !decision && item_type(item) != "error";
            if !path.is_empty() && (directory || away) {
                let open = if todo || away { self.options.metadata_open(path, false) } else { self.ui.metadata_flipped };
                if open {
                    let base = format!("field:{path}");
                    let block: FieldBlock = fields::detached_block(item, self.options, &base, 0, away);
                    parts.extend(block.rows.iter().map(|row| self.field_or_value(row, Some(item), &base, away)));
                }
                parts.push(Node::new(Component::MetadataDrawer).with("place", "page").with("state", if open { "open" } else { "closed" }).does(Action::ToggleMetadata { path: path.into(), place: Place::Page }).at(&header));
            }
        } else {
            parts.push(Node::new(Component::IdentityLine).at(&header));
        }
        let (comments, entries): (Vec<(&Row, &str)>, Vec<(&Row, &str)>) = rows.iter().zip(texts).map(|(row, text)| (row, text.as_str())).partition(|(row, _)| is_comment_section(row));
        if directory {
            let state = if entries.is_empty() { "empty" } else { "ideal" };
            let aliases = aliases(entries.iter().map(|(row, _)| *row));
            parts.push(Node::new(Component::Contents).with("kind", "entries").with("state", state).holding(entries.into_iter().zip(aliases).map(|((row, text), alias)| self.row(row, text, alias)).collect()));
        }
        parts.extend(comments.into_iter().map(|(row, text)| self.row(row, text, None)));
        page.children = parts;
        page
    }

    fn row(&self, row: &Row, text: &str, alias: Option<Alias>) -> Node {
        match row {
            Row::TextItem { key, entry_path, raw_text, heading_level, as_file, expandable, .. } => {
                let state = self.overlay.edits.get(key).map(|edit| edit.state);
                self.marked(key, self.known(key, text, (state, self.born(key)), || self.text(key, entry_path, raw_text, *heading_level, *as_file, *expandable)))
            }
            Row::Item { comments_of: Some(_), .. } => self.comment(row),
            Row::Item { key, .. } => self.marked(key, self.item(row, text, alias)),
            Row::Draft { .. } => self.draft(row),
            Row::Group { key, label, count, collapsed, .. } => Node { label: Some(label.clone()), count: Some(*count), collapsed: *collapsed, ..Node::new(Component::GroupHeading).does(Action::CollapseGroup { key: key.clone() }).at(key) },
            Row::Filtered { key, collection_path, count, revealed, .. } => Node { count: Some(*count), revealed: *revealed, ..Node::new(Component::FilteredRow).does(Action::RevealFiltered { collection: collection_path.clone() }).at(key) },
            Row::Ghost { key, label, directory_path, .. } => Node { label: Some(label.clone()), ..Node::new(Component::GhostRow).with("path", variant_path(directory_path)).does(Action::AddInside { key: key.clone() }).at(key) },
            Row::Preview { key, line, .. } => Node { line: Some(line.clone()), ..Node::new(Component::Preview).at(key) },
            Row::DecisionPreview { key, path, .. } => Node::new(Component::Preview).with("kind", "decision").does(Action::OpenItem { path: path.clone() }).at(key),
            Row::Loading { key, .. } => Node::new(Component::Contents).with("state", "loading").at(key),
            Row::ExpansionError { key, .. } => Node::new(Component::Contents).with("state", "error").at(key),
            Row::CommentsHeading { key, directory_path, count, collapsed, .. } => Node { count: Some(*count), collapsed: *collapsed, ..Node::new(Component::Comments).does(Action::ToggleComments { path: directory_path.clone() }).at(key) },
            Row::CommentsOlder { key, count, .. } => Node { count: Some(*count), ..Node::new(Component::Comments).at(key) },
            Row::Properties { key, item, .. } => Node::new(Component::MetadataDrawer).with("place", "inline").with("state", if self.options.metadata_open(&item.path, true) { "open" } else { "closed" }).does(Action::ToggleMetadata { path: item.path.clone(), place: Place::Inline }).at(key),
            Row::Field { key, name, item, away, .. } => {
                let held = commands::item_of(self.store, item);
                self.field(key, name, held.as_ref(), &key[..key.len() - name.len() - 1], *away)
            }
            Row::Detail { key, .. } => Node::part(Part::Detail).at(key),
            Row::FieldValue { key, name, item, .. } => self.field_value(key, name, commands::item_of(self.store, item).as_ref()),
            Row::ShowMore { key, .. } => Node::part(Part::ShowMore).does(Action::ShowMoreLines { key: key.clone() }).at(key),
            Row::CommentAdd { key, directory_path, .. } => Node::part(Part::CommentAdd).does(Action::AddComment { path: directory_path.clone() }).at(key),
        }
    }

    /// The node of an item or text row, which is a function of the row\'s JSON, `facts` (what it reads besides the row) and the client\'s platform facts: whole with its `fp`, or a stub when the client holds it.
    fn known(&self, key: &str, text: &str, facts: impl Hash, node: impl FnOnce() -> Node) -> Node {
        let Some(known) = self.known else { return node() };
        let mut hasher = DefaultHasher::new();
        (text, facts, self.pointer, self.document, self.options.layout.as_deref()).hash(&mut hasher);
        let fp = hasher.finish() & ((1 << 52) - 1);
        if known.contains(&fp) { Node { fp: Some(fp), ..Node::bare(key) } } else { Node { fp: Some(fp), ..node() } }
    }

    fn field_or_value(&self, row: &Row, item: Option<&Arc<Value>>, base: &str, away: bool) -> Node {
        match row {
            Row::Field { key, name, .. } => self.field(key, name, item, base, away),
            Row::FieldValue { key, name, .. } => self.field_value(key, name, item),
            other => Node::bare(other.key()),
        }
    }

    /// A link or calendar value under its field, with the gutter the field's own rows have (ORI-163); a calendar event has none.
    fn field_value(&self, key: &str, name: &str, held: Option<&Arc<Value>>) -> Node {
        let add = self.pointer && name == "links" || held.is_some_and(|held| self.pointer && self.can_add(held, &key[..key.rfind(':').unwrap_or(key.len())], false));
        Node::part(Part::FieldValue).at(key).holding(if name == "calendar" { vec![] } else { self.gutter(add.then(|| Action::AddFieldBeside { key: key.to_owned() }), Action::FieldMenu { key: key.to_owned() }).into_iter().collect() })
    }

    /// A comment of the Comments section: its glyph, title, tag and about chips, byline and `›`. A link or symlink to a comment is marked and has no byline.
    fn comment(&self, row: &Row) -> Node {
        let Row::Item { key, entry_path, value, symlink, .. } = row else { return Node::bare(row.key()) };
        let fields = json::frontmatter(value);
        let has = |name: &str| !string(fields, name).is_empty();
        let link = *symlink || item_type(value) != "comment";
        let mut parts: Vec<Node> = self.gutter(None, Action::RowMenu { key: key.clone() }).into_iter().collect();
        parts.push(Node::part(Part::CommentGlyph).with("type", if link { "link" } else { "comment" }));
        parts.push(Node::part(Part::CommentTitle));
        if has("tag") {
            parts.push(Node::part(Part::CommentTag));
        }
        if has("about") {
            parts.push(Node::part(Part::CommentAbout));
        }
        if !link {
            parts.push(Node::part(Part::CommentByline));
        }
        parts.push(Node::part(Part::CommentOpen));
        Node { action: Some(Action::OpenItem { path: entry_path.clone() }), ..Node::part(Part::Comment).at(key) }.holding(parts)
    }

    /// PA-36: web desktop adds a gutter plus, a hover "+ Add a text" line, and key hints in row menus; touch clients have no gutter. Why: ORI-55, ORI-66. Reason: only a pointer hovers a gutter.
    fn gutter(&self, add: Option<Action>, handle: Action) -> Option<Node> {
        let parts = add.into_iter().map(|add| Node::new(Component::AddControl).does(add)).chain([Node::new(Component::DragHandle).does(handle)]).collect();
        self.pointer.then(|| Node::new(Component::Gutter).holding(parts))
    }

    /// PA-35: web desktop opens a row from anywhere but its title's words, with a hover Open control on every openable row; web phone and iOS open by tap, with no Open control. Why: ORI-55, ORI-58, ORI-145. Reason: touch has no hover.
    fn open_control(&self, path: &str) -> Option<Node> {
        self.pointer.then(|| Node::new(Component::OpenControl).does(Action::OpenItem { path: path.into() }))
    }

    /// PA-64: an iOS item row lists an Open control that the client draws as the rightmost swipe-left action, since a tap on its words edits (PA-65). Why: ORI-233. Reason: a swipe is the touch way to reach a row's secondary commands, and the tap is taken by editing.
    fn swipe_open(&self, path: &str) -> Option<Node> {
        self.ios().then(|| Node::new(Component::OpenControl).does(Action::OpenItem { path: path.into() }))
    }

    fn ios(&self) -> bool {
        self.client.platform == "ios"
    }

    fn field(&self, key: &str, name: &str, item: Option<&Arc<Value>>, base: &str, away: bool) -> Node {
        let mut node = Node::new(Component::Field).with("name", name).at(key);
        node.action = match (name, item) {
            ("location", Some(item)) => Some(Action::OpenLocation { path: json::path(item).into() }),
            _ => field_action(key, name),
        };
        if let Some(collapse) = fields::collapse(name) {
            node = node.with("collapse", collapse).with("state", if self.options.expanded_metadata_fields.contains(key) { "open" } else { "closed" });
        }
        if let Some(shown) = item.map(|item| schedule_shown(item, &self.options.today)).filter(|shown| name == "schedule" && !shown.trim().is_empty()) {
            node = node.with("format", if shown.chars().any(|c| c.is_ascii_digit()) { "absolute" } else { "relative" });
        }
        let add = self.pointer && item.is_some_and(|item| self.can_add(item, base, away));
        node.holding(self.gutter(add.then(|| Action::AddFieldBeside { key: key.into() }), Action::FieldMenu { key: key.into() }).into_iter().collect())
    }

    /// Whether Insert below has a field to add beside a field of the block `base`, as the command's rule says.
    fn can_add(&self, item: &Arc<Value>, base: &str, away: bool) -> bool {
        if self.client.handles.as_ref().is_some_and(|handles| !handles.contains("item.insert-below")) {
            return false;
        }
        *self.adds.borrow_mut().entry(base.to_string()).or_insert_with(|| commands::addable_fields(self.store, self.options, item, base, away) > 0)
    }

    fn text(&self, key: &str, path: &str, raw_text: &str, heading: Option<usize>, as_file: bool, expandable: bool) -> Node {
        let kind = if as_file { "file" } else if heading.is_some() { "heading" } else { "text" };
        let mut node = Node::new(Component::Item).with("type", kind).with("placement", "placed").with("path", variant_path(path)).at(key);
        let mut parts: Vec<Node> = self.gutter((!path.is_empty()).then(|| Action::InsertBelow { key: key.into() }), Action::RowMenu { key: key.into() }).into_iter().collect();
        let open = || Action::OpenItem { path: path.into() };
        if as_file {
            parts.push(Node::new(Component::Glyph).with("type", "file").does(open()));
        } else {
            node = node.does(Action::EditText { key: key.into() });
        }
        let mut label = Node::new(Component::Label).with("type", kind);
        label.text = Some(if as_file { path.rsplit('/').next().unwrap_or_default().to_owned() } else if heading.is_some() { raw_text.trim_end_matches('\n').trim_start_matches('#').trim_start().to_owned() } else { raw_text.trim_end_matches('\n').to_owned() });
        label.level = heading.filter(|_| !as_file);
        parts.push(if as_file { label.does(open()) } else { label });
        if self.document && heading.is_some() && !as_file {
            parts.push(Node::new(Component::Fold).does(Action::FoldSection { key: key.into() }));
        }
        if !as_file {
            parts.extend(self.open_control(path));
        }
        if self.document && heading.is_none() && expandable {
            parts.push(Node::new(Component::Disclosure).does(Action::Expand { key: key.into() }));
        }
        node.holding(parts)
    }

    fn item(&self, row: &Row, text: &str, alias: Option<Alias>) -> Node {
        let Row::Item { key, entry_path, value, symlink, content, state, .. } = row else { return Node::bare(row.key()) };
        let todo = state.todo.is_some();
        let kind = item_kind(value, todo);
        let loaded = self.store.contents.get(entry_path);
        let shown = content.is_some() && loaded.is_some_and(|content| !content.truncated && content.body.is_some());
        let content_state = match content {
            Some(DisplayKind::Image) => Some("image"),
            Some(_) if loaded.is_none() => Some("loading"),
            Some(_) if shown => Some("shown"),
            _ => None,
        };
        let edit = self.overlay.edits.get(key);
        let title = edit.and_then(|edit| edit.text.clone()).unwrap_or_else(|| item_text(value));
        let renames = !*symlink && item_type(value) != "error";
        self.known(key, text, (kind, &title, shown, renames, content_state, edit.map(|edit| edit.state), self.born(key), alias), || self.item_node(row, kind, shown, renames, &title, content_state, alias))
    }

    fn born(&self, key: &str) -> Option<&str> {
        self.overlay.born.get(key).map(String::as_str)
    }

    /// An item or text row with what `compose` says of it: the drawing id of the draft it was, and the state of its edit.
    fn marked(&self, key: &str, mut node: Node) -> Node {
        node.id = self.overlay.born.get(key).cloned();
        let Some(edit) = self.overlay.edits.get(key).filter(|_| node.component.is_some()) else { return node };
        node = node.with("state", edit.state);
        if let Some(error) = &edit.error {
            node.children.push(Node { label: Some(error.clone()), ..Node::part(Part::Failure) });
        }
        node
    }

    /// A creation draft, drawn as the row it becomes (NEW-03, ORI-215): the glyph its type has, or a heading's fold, and its
    /// label, from the same rules as that row, so nothing changes on screen when the entry replaces it. It has no
    /// presses until it exists, except Retry on a failed one.
    fn draft(&self, row: &Row) -> Node {
        let Row::Draft { key, directory_path, depth, draft_type, text, heading_level, state, error, .. } = row else { return Node::bare(row.key()) };
        // A flat layout shows a text item as its file (LAY-10), so a text draft there is drawn as one.
        let flat = self.options.layout.as_deref().is_some_and(|layout| layout != "document");
        let mut node = if draft_type == "text" && !flat {
            self.text(key, "", text, *heading_level, false, false)
        } else {
            let value = Arc::new(becomes(if draft_type == "text" { "md" } else { draft_type }, text, directory_path));
            let symlink = draft_type == "symlink";
            let todo_state = crate::todo::item_state(&value, &self.options.today);
            let kind = item_kind(&value, todo_state.todo.is_some());
            let title = item_text(&value);
            let shaped = Row::Item {
                key: key.clone(),
                directory_path: Some(directory_path.clone()),
                entry_path: json::path(&value).to_owned(),
                item: crate::rows::ItemRef::given(),
                expandable: rows::is_expandable(&value),
                value,
                symlink,
                result_parent: None,
                result_of: None,
                comments_of: None,
                expanded: false,
                depth: *depth,
                content: None,
                state: todo_state,
                chips: vec![],
                remove: None,
            };
            self.item_node(&shaped, kind, false, true, &title, None, None)
        };
        let label = node.children.iter().position(|part| part.component == Some(Component::Label)).unwrap_or(0);
        let mut parts: Vec<Node> = node.children.drain(..).enumerate().filter(|(index, part)| match part.component {
            Some(Component::Glyph | Component::Label | Component::Fold) => true,
            Some(Component::Disclosure) => *index < label,
            _ => false,
        }).map(|(_, part)| part).collect();
        for part in &mut parts {
            part.action = None;
        }
        if let Some(error) = error {
            parts.push(Node { label: Some(error.clone()), ..Node::part(Part::Failure).does(Action::RetryCreate { id: key.clone() }) });
        }
        node.variants.remove("path");
        node.action = None;
        node.with("placement", "draft").with("state", *state).holding(parts)
    }

    fn item_node(&self, row: &Row, kind: &str, shown: bool, renames: bool, title: &str, content: Option<&str>, alias: Option<Alias>) -> Node {
        let Row::Item { key, directory_path, entry_path, value, expandable, expanded, state, chips, .. } = row else { return Node::bare(row.key()) };
        let open = || Action::OpenItem { path: entry_path.clone() };
        let node = Node::new(Component::Item).with("type", kind).with("placement", if directory_path.is_none() { "result" } else { "placed" }).with("path", variant_path(entry_path)).aliased(alias).does(if shown { Action::EditText { key: key.clone() } } else { open() }).at(key);
        let mut parts: Vec<Node> = self.gutter((!entry_path.is_empty()).then(|| Action::InsertBelow { key: key.clone() }), Action::RowMenu { key: key.clone() }).into_iter().collect();
        parts.extend(content.map(|state| Node::part(Part::Content).with("state", state)));
        let todo = state.todo.is_some();
        let layout = self.options.layout.as_deref();
        // A Kanban card is a Cards tile in a column.
        let cards = matches!(layout, Some("cards" | "kanban"));
        let tile = cards || layout == Some("icons");
        let folds = !shown && self.document && *expandable;
        // PA-04: the web has a disclosure control per row, in the gutter on hover on desktop, on phone only when a todo has children or is expanded; a touch row has no hover gutter, so a non-todo's disclosure takes its glyph's place and a todo's shows only when it has something to show. Why: ORI-55, ORI-67. Reason: touch needs a visible tap target.
        let leading = folds && !self.pointer && !todo;
        let trailing = folds && !leading && (self.pointer || get(value, "hasChildren").as_bool().unwrap_or(false) || *expanded);
        if !shown {
            if leading {
                parts.push(Node::new(Component::Disclosure).does(Action::Expand { key: key.clone() }));
            } else {
                let glyph = match todo_glyph(state, json::path(value)) {
                    Some(glyph) => glyph,
                    None => {
                        let glyph = Node::new(Component::Glyph).with("type", if matches!(kind, "query" | "folder" | "decision") { kind } else { "file" });
                        // DCN-05: a decision's glyph shows its status, and a press opens its page, since no click alone answers it.
                        let glyph = match state.decision { Some(status) => glyph.with("state", status), None => glyph };
                        // A touch row opens as a whole by a tap, so its type icon is no control (PA-35).
                        if self.pointer { glyph.does(open()) } else { glyph }
                    }
                };
                parts.push(glyph);
            }
            // PA-34: web desktop renames from the words of a row's title, web phone only from the long-press sheet, so a tap on the label opens. Why: ORI-53, ORI-58, ORI-67, ORI-103, ORI-145. Reason: a pointer can tell text from margin.
            // PA-65: an iOS list row renames from a tap on its words, like Reminders, and opens from its swipe action (PA-64). Why: ORI-233. Reason: a finger edits where it taps, and the glyph and swipe actions are the other targets.
            let mut label = Node::new(Component::Label).with("type", kind).does(if renames && (self.pointer || (tile && todo) || (self.ios() && !tile)) { Action::Rename { key: key.clone() } } else { open() });
            label.text = Some(title.to_owned());
            parts.push(label);
            parts.extend(cards.then(|| Node::part(Part::TileBody)));
            // PA-53: web phone and iOS rows show only two standing chips, an overdue schedule and an agent's unread reply; a schedule that is not overdue, a blocker, a review ask, a URL, an assignee, a symlink and a parent show on the item's page, not on the row (ORI-104, ORI-143, ORI-184). A non-todo touch row is itself the press that opens, so its chips are labels. Reason: every line costs a phone a row.
            let listed = |chip: &Chip| self.pointer || matches!(chip.kind, ChipKind::Overdue | ChipKind::Reply);
            let pressable = self.pointer || todo;
            if !tile || cards {
                parts.extend(chips.iter().enumerate().filter(|(_, chip)| chip.standing && listed(chip)).map(|(index, chip)| self.chip(key, index, chip, pressable)));
            }
            if self.pointer && (!tile || cards) {
                parts.extend(chips.iter().enumerate().filter(|(_, chip)| !chip.standing).map(|(index, chip)| self.chip(key, index, chip, pressable)));
            }
        }
        if !tile || cards {
            parts.extend(self.open_control(entry_path));
        }
        if !tile {
            parts.extend(self.swipe_open(entry_path));
        }
        if trailing {
            parts.push(Node::new(Component::Disclosure).does(Action::Expand { key: key.clone() }));
        }
        node.holding(parts)
    }

    fn chip(&self, key: &str, index: usize, chip: &Chip, pressable: bool) -> Node {
        let mut node = Node::new(Component::Chip).with("kind", chip_kind(chip)).with("presence", if chip.standing { "standing" } else { "quiet" });
        // PRE-04: chips sit in a column at the row's end, and the label truncates before them.
        if chip.standing {
            node = node.with("place", "end");
        } else {
            node.reveal = Some("hover".into());
        }
        if let Some(tone) = &chip.tone {
            node = node.with("tone", tone);
        }
        if matches!(chip.kind, ChipKind::Schedule | ChipKind::Overdue) {
            node = node.with("format", if chip.text.chars().any(|c| c.is_ascii_digit()) { "absolute" } else { "relative" });
        }
        if pressable && chip.action.is_some() {
            node = node.does(Action::OpenChip { key: key.into(), index });
        }
        node.chip = Some(chip.clone());
        node
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::View;
    use serde_json::json;

    fn print(node: &Node, depth: usize, out: &mut String) {
        let depth = match &node.component {
            Some(component) => {
                let variants: Vec<String> = node.variants.iter().filter(|(_, value)| !value.is_empty()).map(|(name, value)| format!("{name}:{value}")).collect();
                let parts = [Some(format!("- {}", component.id())), (!variants.is_empty()).then(|| format!("[{}]", variants.join(" "))), node.action.as_ref().map(|action| format!("({})", action.verb()))];
                out.push_str(&format!("{}{}\n", "  ".repeat(depth), parts.into_iter().flatten().collect::<Vec<_>>().join(" ")));
                depth + 1
            }
            None => depth,
        };
        node.children.iter().for_each(|child| print(child, depth, out));
    }

    fn entry(path: &str, kind: &str, kind_type: &str, frontmatter: Value) -> Value {
        json!({ "path": path, "name": path.rsplit('/').next().unwrap(), "entryKind": kind, "type": kind_type, "title": path.rsplit('/').next().unwrap(), "frontmatter": frontmatter })
    }

    #[test]
    fn a_query_page_with_every_kind_of_row() {
        let overdue = json!({ "status": "ready", "schedule": { "by": "2026-12-03" } });
        let soon = json!({ "status": "ready", "schedule": { "by": "2026-12-07" } });
        let page = entry("home", "directory", "query", json!({ "query": "todos" }));
        let mut text = entry("home/notes.md", "file", "md", json!({}));
        text["rawText"] = json!("Quotes are due Friday");
        let mut heading = entry("home/later.md", "file", "md", json!({}));
        heading["rawText"] = json!("# Later");
        let plumber = entry("home/call-the-plumber", "directory", "todo", soon);
        let drawer = entry("chores/fix-the-drawer", "directory", "todo", overdue);
        let mut view = View::new();
        view.put("item", "home", &page.to_string()).unwrap();
        view.put("item", "home/call-the-plumber", &plumber.to_string()).unwrap();
        view.put("query", "home", &json!({ "query": page, "children": [text, heading, plumber, entry("home/receipts", "directory", "folder", json!({}))], "items": [drawer] }).to_string()).unwrap();
        view.put("listing", "home", &json!({ "entries": [], "display": { "default": "content" } }).to_string()).unwrap();
        view.put("listing", "home/call-the-plumber", &json!({ "entries": [] }).to_string()).unwrap();
        view.put("comments", "home", &json!({ "total": 2, "entries": [] }).to_string()).unwrap();
        let options = json!({ "mode": "page", "path": "home", "today": "2026-12-06", "layout": "document", "todoProperties": true, "scoped": true, "expandedRows": ["directory:home:entry:home/call-the-plumber"] });
        let answer = view.screen(&options.to_string(), &json!({ "client": { "input": "pointer" }, "ui": { "metadataFlipped": false } }).to_string()).unwrap();
        let answer: Value = serde_json::from_str(&answer).unwrap();
        assert_eq!(answer["rows"], serde_json::from_str::<Value>(&view.rows(&options.to_string()).unwrap()).unwrap()["rows"]);
        let drawer = answer["screen"]["children"][2]["children"].as_array().unwrap().last().unwrap().clone();
        assert_eq!(drawer["children"][1]["action"], json!({ "kind": "complete-todo", "path": "chores/fix-the-drawer", "verb": "todo.toggle" }));
        assert_eq!(drawer["children"][2]["text"], "fix-the-drawer");
        assert_eq!(drawer["children"][3]["chip"], json!({ "kind": "overdue", "text": "by Dec 3", "standing": true }));
        let mut printed = String::new();
        print(&serde_json::from_value(answer["screen"].clone()).unwrap(), 0, &mut printed);
        assert_eq!(printed, r#"
- page [kind:folder state:ideal]
  - identity-line
  - metadata-drawer [place:page state:closed] (toggle)
  - contents [kind:entries state:ideal]
    - item [path:home/notes.md placement:placed type:text] (edit)
      - gutter
        - add-control (create)
        - drag-handle (menu)
      - label [type:text]
      - open-control (item.open)
    - item [path:home/later.md placement:placed type:heading] (edit)
      - gutter
        - add-control (create)
        - drag-handle (menu)
      - label [type:heading]
      - fold (toggle)
      - open-control (item.open)
    - item [path:home/call-the-plumber placement:placed type:todo] (item.open)
      - gutter
        - add-control (create)
        - drag-handle (menu)
      - glyph [state:ready type:todo] (todo.toggle)
      - label [type:todo] (rename)
      - chip [format:relative kind:schedule presence:quiet]
      - open-control (item.open)
      - disclosure (toggle)
    - metadata-drawer [place:inline state:closed] (toggle)
    - ghost-row [path:home/call-the-plumber] (create)
    - item [path:home/receipts placement:placed type:folder] (item.open)
      - gutter
        - add-control (create)
        - drag-handle (menu)
      - glyph [type:folder] (item.open)
      - label [type:folder] (rename)
      - open-control (item.open)
      - disclosure (toggle)
    - item [alias:result path:chores/fix-the-drawer placement:result type:todo] (item.open)
      - gutter
        - add-control (create)
        - drag-handle (menu)
      - glyph [state:ready type:todo] (todo.toggle)
      - label [type:todo] (rename)
      - chip [format:absolute kind:overdue place:end presence:standing]
      - open-control (item.open)
      - disclosure (toggle)
  - comments (toggle)
"#.trim_start());
        // An expanded todo's metadata is hidden until the user opens or closes it, and the choice holds on every render (DIS-13).
        let inline = |choice: Value| {
            let mut chosen = options.clone();
            chosen.as_object_mut().unwrap().extend(choice.as_object().unwrap().clone());
            let answer: Value = serde_json::from_str(&view.screen(&chosen.to_string(), &json!({ "client": { "input": "pointer" } }).to_string()).unwrap()).unwrap();
            let mut printed = String::new();
            print(&serde_json::from_value(answer["screen"].clone()).unwrap(), 0, &mut printed);
            let drawer = printed.lines().find(|line| line.contains("metadata-drawer [place:inline")).unwrap().trim().to_string();
            (printed.matches("- field [").count(), drawer)
        };
        assert_eq!(inline(json!({})), (0, "- metadata-drawer [place:inline state:closed] (toggle)".into()));
        let opened = json!({ "expandedMetadata": ["home/call-the-plumber"] });
        assert_eq!(inline(opened), (2, "- metadata-drawer [place:inline state:open] (toggle)".into()));
        assert_eq!(inline(json!({ "collapsedMetadata": ["home/call-the-plumber"] })), (0, "- metadata-drawer [place:inline state:closed] (toggle)".into()));
        let drawer_chips = |view: &View| {
            let rows: Value = serde_json::from_str(&view.rows(&options.to_string()).unwrap()).unwrap();
            rows["rows"].as_array().unwrap().iter().find(|row| row["item"]["path"] == "chores/fix-the-drawer").unwrap()["chips"].clone()
        };
        view.put("config", "", &json!({ "display": { "chips": { "overdue": "quiet" } } }).to_string()).unwrap();
        assert_eq!(drawer_chips(&view)[0]["standing"], false);
        view.put("config", "", &json!({ "display": { "chips": { "overdue": "hidden" } } }).to_string()).unwrap();
        assert_eq!(drawer_chips(&view), Value::Null);
    }

    #[test]
    fn a_touch_row_arranges_its_parts_for_a_tap() {
        let overdue = json!({ "status": "ready", "schedule": { "by": "2026-12-03" }, "blocked": { "reason": "Waiting" } });
        let mut parent = entry("home/call-the-plumber", "directory", "todo", overdue);
        parent["hasChildren"] = json!(true);
        let page = entry("home", "directory", "folder", json!({}));
        let mut view = View::new();
        view.put("item", "home", &page.to_string()).unwrap();
        let agent = |state: &str| json!({ "uri": "opencode://session/ses_1", "target": null, "details": { "provider": "opencode", "uri": "opencode://session/ses_1", "title": "Agent", "state": state, "updatedAt": null, "error": null, "stateLabel": "Using bash" } });
        let mut waiting = entry("home/print-the-letter", "directory", "todo", json!({ "status": "ready", "blocked": { "by": "other-todo" } }));
        waiting["assignee"] = agent("working");
        waiting["blocker"] = json!({ "id": "other-todo", "path": "home/publish", "title": "Publish", "terminal": false });
        let mut asking = entry("home/ask-the-owner", "directory", "todo", json!({ "status": "ready", "blocked": { "reason": "Waiting" } }));
        asking["assignee"] = agent("question");
        let mut unblocked = entry("home/after-the-publish", "directory", "todo", json!({ "status": "ready", "blocked": { "by": "other-todo" } }));
        unblocked["assignee"] = agent("working");
        unblocked["blocker"] = json!({ "id": "other-todo", "path": "home/publish", "title": "Publish", "terminal": true });
        view.put("listing", "home", &json!({ "entries": [parent, entry("home/receipts", "directory", "folder", json!({})), entry("home/leaf", "directory", "todo", json!({ "status": "ready" })), waiting, asking, unblocked], "display": { "default": "content" } }).to_string()).unwrap();
        let options = json!({ "mode": "page", "path": "home", "today": "2026-12-06", "layout": "document", "scoped": true }).to_string();
        let mut printed = String::new();
        let answer: Value = serde_json::from_str(&view.screen(&options, &json!({ "client": { "input": "touch" } }).to_string()).unwrap()).unwrap();
        let screen: Node = serde_json::from_value(answer["screen"].clone()).unwrap();
        print(&screen, 0, &mut printed);
        assert_eq!(printed, r#"
- page [kind:folder state:ideal]
  - identity-line
  - metadata-drawer [place:page state:closed] (toggle)
  - contents [kind:entries state:ideal]
    - item [path:home/call-the-plumber placement:placed type:todo] (item.open)
      - glyph [state:blocked type:todo] (todo.toggle)
      - label [type:todo] (item.open)
      - chip [format:absolute kind:overdue place:end presence:standing]
      - disclosure (toggle)
    - item [path:home/receipts placement:placed type:folder] (item.open)
      - disclosure (toggle)
      - label [type:folder] (item.open)
    - item [path:home/leaf placement:placed type:todo] (item.open)
      - glyph [state:ready type:todo] (todo.toggle)
      - label [type:todo] (item.open)
    - item [path:home/print-the-letter placement:placed type:todo] (item.open)
      - glyph [state:blocked type:todo] (todo.toggle)
      - label [type:todo] (item.open)
    - item [path:home/ask-the-owner placement:placed type:todo] (item.open)
      - glyph [state:agent-question type:todo] (todo.toggle)
      - label [type:todo] (item.open)
    - item [path:home/after-the-publish placement:placed type:todo] (item.open)
      - glyph [state:agent-working type:todo] (todo.toggle)
      - label [type:todo] (item.open)
"#.trim_start());
        let rows = &answer["screen"]["children"][2]["children"];
        let title = |path: &str| rows.as_array().unwrap().iter().find(|row| row["variants"]["path"] == path).unwrap()["children"].as_array().unwrap().iter().find(|part| part["component"] == "glyph").unwrap()["text"].clone();
        assert_eq!(title("home/print-the-letter"), json!("Blocked"));
        assert_eq!(title("home/ask-the-owner"), json!("Agent has a question"));
    }

    #[test]
    fn an_ios_row_renames_by_a_tap_and_lists_open_for_its_swipe() {
        let mut parent = entry("home/call-the-plumber", "directory", "todo", json!({ "status": "ready" }));
        parent["hasChildren"] = json!(true);
        let mut view = View::new();
        view.put("item", "home", &entry("home", "directory", "folder", json!({})).to_string()).unwrap();
        view.put("listing", "home", &json!({ "entries": [parent, entry("home/receipts", "directory", "folder", json!({}))], "display": { "default": "content" } }).to_string()).unwrap();
        let options = json!({ "mode": "page", "path": "home", "today": "2026-12-06", "layout": "document", "scoped": true }).to_string();
        let mut printed = String::new();
        let answer: Value = serde_json::from_str(&view.screen(&options, &json!({ "client": { "platform": "ios", "input": "touch" } }).to_string()).unwrap()).unwrap();
        print(&serde_json::from_value::<Node>(answer["screen"].clone()).unwrap(), 0, &mut printed);
        assert_eq!(printed.split("  - contents").nth(1).unwrap(), r#" [kind:entries state:ideal]
    - item [path:home/call-the-plumber placement:placed type:todo] (item.open)
      - glyph [state:ready type:todo] (todo.toggle)
      - label [type:todo] (rename)
      - open-control (item.open)
      - disclosure (toggle)
    - item [path:home/receipts placement:placed type:folder] (item.open)
      - disclosure (toggle)
      - label [type:folder] (rename)
      - open-control (item.open)
"#);
    }

    #[test]
    fn a_symlink_carries_an_alias_mark_and_its_children_carry_none() {
        let mut link = entry("home/link", "symlink", "folder", json!({}));
        link["targetPath"] = json!("elsewhere/box");
        link["target"] = entry("elsewhere/box", "directory", "folder", json!({}));
        let mut note = entry("elsewhere/box/note.md", "file", "md", json!({}));
        note["rawText"] = json!("Sealed");
        let mut view = View::new();
        view.put("item", "home", &entry("home", "directory", "folder", json!({})).to_string()).unwrap();
        view.put("item", "elsewhere/box", &entry("elsewhere/box", "directory", "folder", json!({})).to_string()).unwrap();
        view.put("listing", "home", &json!({ "entries": [link, entry("home/receipts", "directory", "folder", json!({}))], "display": { "default": "content" } }).to_string()).unwrap();
        view.put("listing", "elsewhere/box", &json!({ "entries": [entry("elsewhere/box/tape", "directory", "todo", json!({ "status": "ready" })), note], "display": { "default": "content" } }).to_string()).unwrap();
        let options = json!({ "mode": "page", "path": "home", "today": "2026-12-06", "layout": "document", "scoped": true, "expandedRows": ["directory:home:entry:home/link"] }).to_string();
        let answer: Value = serde_json::from_str(&view.screen(&options, &json!({ "client": { "input": "pointer" } }).to_string()).unwrap()).unwrap();
        let marks: Vec<String> = answer["screen"]["children"].as_array().unwrap().iter().find(|part| part["component"] == "contents").unwrap()["children"].as_array().unwrap().iter().filter(|row| row["component"] == "item").map(|row| format!("{} {}", row["variants"]["path"].as_str().unwrap(), row["variants"]["alias"].as_str().unwrap_or("-"))).collect();
        assert_eq!(marks, ["home/link symlink", "elsewhere/box/tape -", "elsewhere/box/note.md -", "home/receipts -"]);
    }

    #[test]
    fn a_query_result_carries_a_mark_and_its_children_carry_none() {
        let drawer = entry("chores/fix-the-drawer", "directory", "todo", json!({ "status": "ready" }));
        let stuff = entry("chores/fix-the-drawer/stuff", "directory", "todo", json!({ "status": "ready" }));
        let mut view = View::new();
        view.put("item", "home", &entry("home", "directory", "query", json!({ "query": "todos" })).to_string()).unwrap();
        view.put("item", "chores/fix-the-drawer", &drawer.to_string()).unwrap();
        view.put("query", "home", &json!({ "query": entry("home", "directory", "query", json!({ "query": "todos" })), "children": [], "items": [drawer] }).to_string()).unwrap();
        view.put("listing", "home", &json!({ "entries": [], "display": { "default": "content" } }).to_string()).unwrap();
        view.put("listing", "chores/fix-the-drawer", &json!({ "entries": [stuff], "display": { "default": "content" } }).to_string()).unwrap();
        let options = json!({ "mode": "page", "path": "home", "today": "2026-12-06", "layout": "document", "scoped": true, "expandedRows": ["query:home:item:chores/fix-the-drawer"] }).to_string();
        let answer: Value = serde_json::from_str(&view.screen(&options, &json!({ "client": { "input": "pointer" } }).to_string()).unwrap()).unwrap();
        let marks: Vec<String> = answer["screen"]["children"].as_array().unwrap().iter().find(|part| part["component"] == "contents").unwrap()["children"].as_array().unwrap().iter().filter(|row| row["component"] == "item").map(|row| format!("{} {}", row["variants"]["path"].as_str().unwrap(), row["variants"]["alias"].as_str().unwrap_or("-"))).collect();
        assert_eq!(marks, ["chores/fix-the-drawer result", "chores/fix-the-drawer/stuff -"]);
    }

    #[test]
    fn a_grid_tile_has_a_body_and_icons_leave_out_chips_and_open() {
        let overdue = json!({ "status": "ready", "schedule": { "by": "2026-12-03" } });
        let mut view = View::new();
        view.put("item", "home", &entry("home", "directory", "folder", json!({})).to_string()).unwrap();
        view.put("listing", "home", &json!({ "entries": [entry("home/call-the-plumber", "directory", "todo", overdue)], "display": { "default": "content" } }).to_string()).unwrap();
        let tile = |layout: &str, input: &str| {
            let options = json!({ "mode": "page", "path": "home", "today": "2026-12-06", "layout": layout, "scoped": true }).to_string();
            let answer: Value = serde_json::from_str(&view.screen(&options, &json!({ "client": { "input": input } }).to_string()).unwrap()).unwrap();
            let row = answer["screen"]["children"].as_array().unwrap().iter().find(|part| part["component"] == "contents").unwrap()["children"][0].clone();
            let parts: Vec<String> = row["children"].as_array().unwrap().iter().map(|part| part["part"].as_str().or(part["component"].as_str()).unwrap().to_owned()).collect();
            (parts, row["children"].as_array().unwrap().iter().find(|part| part["component"] == "label").unwrap()["action"]["kind"].clone())
        };
        assert_eq!(tile("cards", "pointer"), (["gutter", "glyph", "label", "tile-body", "chip", "open-control"].map(String::from).to_vec(), json!("rename")));
        assert_eq!(tile("icons", "pointer"), (["gutter", "glyph", "label"].map(String::from).to_vec(), json!("rename")));
        assert_eq!(tile("cards", "touch"), (["glyph", "label", "tile-body", "chip"].map(String::from).to_vec(), json!("rename")));
    }

    #[test]
    fn kanban_columns_are_the_groups_of_the_page() {
        let text = |name: &str, raw: &str| {
            let mut value = entry(&format!("board/{name}"), "file", "md", json!({}));
            value["rawText"] = json!(raw);
            value
        };
        let todo = |name: &str| entry(&format!("board/{name}"), "directory", "todo", json!({ "status": "ready" }));
        let mut view = View::new();
        view.put("item", "board", &entry("board", "directory", "folder", json!({})).to_string()).unwrap();
        let entries = [todo("loose"), text("now.md", "## Now"), text("doing.md", "### Doing"), todo("a"), text("waiting.md", "### Waiting"), todo("b"), text("later.md", "## Later"), todo("c")];
        view.put("listing", "board", &json!({ "entries": entries, "display": { "default": "content" } }).to_string()).unwrap();
        let shown = |layout: &str, extra: Value, zoom: Value| {
            let mut options = json!({ "mode": "page", "path": "board", "today": "2026-12-06", "layout": layout, "scoped": true, "zoomStack": zoom });
            options.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            let answer: Value = serde_json::from_str(&view.rows(&options.to_string()).unwrap()).unwrap();
            answer["rows"].as_array().unwrap().iter().map(|row| match row["kind"].as_str() {
                Some("group") => format!("[{}]", row["label"].as_str().unwrap()),
                _ => format!("{}{}", if row["kind"] == "text-item" { "# " } else { "" }, row["entryPath"].as_str().unwrap().trim_start_matches("board/")),
            }).collect::<Vec<_>>()
        };
        assert_eq!(shown("kanban", json!({}), json!([])), ["[No heading]", "loose", "[Now]", "a", "b", "[Later]", "c"]);
        assert_eq!(shown("kanban", json!({}), json!([{ "directoryPath": "board", "entryPath": "board/now.md", "level": 2 }])), ["[Doing]", "a", "[Waiting]", "b"]);
        assert_eq!(shown("list", json!({ "groupings": { "board": { "by": "heading" } } }), json!([])), ["[No heading]", "loose", "[Now]", "doing.md", "a", "waiting.md", "b", "[Later]", "c"]);
        assert_eq!(shown("kanban", json!({ "groupings": { "board": { "by": "status" } } }), json!([])), ["[Ready]", "loose", "now.md", "doing.md", "a", "waiting.md", "b", "later.md", "c"]);
    }

    #[test]
    fn groups_come_in_a_fixed_order_and_empty_ones_do_not_show() {
        let mut view = View::new();
        view.put("item", "board", &entry("board", "directory", "folder", json!({})).to_string()).unwrap();
        let entries = [entry("board/z.bin", "file", "bin", json!({})), entry("board/f", "directory", "folder", json!({})), entry("board/t", "directory", "todo", json!({ "status": "ready" }))];
        view.put("listing", "board", &json!({ "entries": entries, "display": { "default": "content" } }).to_string()).unwrap();
        let options = json!({ "mode": "page", "path": "board", "today": "2026-12-06", "layout": "list", "scoped": true, "groupings": { "board": { "by": "type" } } }).to_string();
        let answer: Value = serde_json::from_str(&view.rows(&options).unwrap()).unwrap();
        let shown: Vec<&str> = answer["rows"].as_array().unwrap().iter().map(|row| row["label"].as_str().or(row["entryPath"].as_str()).unwrap()).collect();
        assert_eq!(shown, ["Todos", "board/t", "Folders", "board/f", "Files", "board/z.bin"]);
    }

    #[test]
    fn a_drop_on_a_heading_group_moves_into_its_section() {
        let text = |name: &str, raw: &str| {
            let mut value = entry(&format!("board/{name}"), "file", "md", json!({}));
            value["rawText"] = json!(raw);
            value
        };
        let todo = |name: &str| entry(&format!("board/{name}"), "directory", "todo", json!({ "status": "ready" }));
        let mut view = View::new();
        view.put("item", "board", &entry("board", "directory", "folder", json!({})).to_string()).unwrap();
        let entries = [todo("loose"), text("now.md", "## Now"), todo("a"), todo("b"), text("later.md", "## Later"), todo("c")];
        view.put("listing", "board", &json!({ "entries": entries, "display": { "default": "content" } }).to_string()).unwrap();
        let options = json!({ "mode": "page", "path": "board", "today": "2026-12-06", "layout": "kanban", "scoped": true, "zoomStack": [] }).to_string();
        let request = |request: Value| -> Value { serde_json::from_str(&view.placement(&options, &request.to_string()).unwrap()).unwrap() };
        assert_eq!(request(json!({ "op": "flat-drop", "key": "directory:board:entry:board/b", "above": "group:board:heading:board/later.md", "below": "directory:board:entry:board/c" })), json!({ "kind": "reorder", "hostKind": "listing", "hostPath": "board", "paths": ["board/b"], "relativeTo": "board/c", "position": "above" }));
        assert_eq!(request(json!({ "op": "flat-drop", "key": "group:board:heading:board/later.md", "above": "group:board:heading:board/now.md", "below": "group:board:heading:board/now.md" })), json!({ "kind": "reorder", "hostKind": "listing", "hostPath": "board", "paths": ["board/later.md", "board/c"], "relativeTo": "board/now.md", "position": "above" }));
        assert_eq!(request(json!({ "op": "flat-drag", "key": "group:board:heading:board/later.md" })), json!({ "keys": ["group:board:heading:(none)", "group:board:heading:board/now.md", "group:board:heading:board/later.md"], "confined": true, "nest": [] }));
    }

    #[test]
    fn a_todo_page_with_its_fields() {
        let todo = entry("showcase/book-the-venue", "directory", "todo", json!({ "status": "ready", "schedule": { "by": "2026-12-07" }, "blocked": { "reason": "Waiting on the quote" } }));
        let mut view = View::new();
        view.put("item", "showcase/book-the-venue", &todo.to_string()).unwrap();
        view.put("listing", "showcase/book-the-venue", &json!({ "entries": [] }).to_string()).unwrap();
        let options = json!({ "mode": "page", "path": "showcase/book-the-venue", "today": "2026-12-06", "layout": "document", "scoped": true, "collapsedMetadata": [] });
        let printed = |input: &str| {
            let answer = view.screen(&options.to_string(), &json!({ "client": { "input": input } }).to_string()).unwrap();
            let mut printed = String::new();
            print(&serde_json::from_value(serde_json::from_str::<Value>(&answer).unwrap()["screen"].clone()).unwrap(), 0, &mut printed);
            printed
        };
        assert_eq!(printed("pointer"), r#"
- page [kind:todo state:ideal]
  - glyph [state:blocked type:todo] (todo.toggle)
  - identity-line
  - field [name:status] (menu)
    - gutter
      - add-control (create)
      - drag-handle (menu)
  - field [format:relative name:schedule] (edit)
    - gutter
      - add-control (create)
      - drag-handle (menu)
  - field [name:blocked] (edit)
    - gutter
      - add-control (create)
      - drag-handle (menu)
  - metadata-drawer [place:page state:open] (toggle)
  - contents [kind:entries state:empty]
"#.trim_start());
        assert!(!printed("touch").contains("gutter"));
        assert!(!printed("keyboard").contains("gutter"));
    }

    fn kebab(name: &str) -> String {
        name.chars().enumerate().map(|(i, c)| if c.is_uppercase() { format!("{}{}", if i > 0 { "-" } else { "" }, c.to_lowercase()) } else { c.to_string() }).collect()
    }

    fn types() -> String {
        let ts = |ty: &str| match ty {
            "String" => "string",
            "usize" => "number",
            "Place" => "\"page\" | \"inline\"",
            other => panic!("no TypeScript type for {other}"),
        };
        let components: Vec<String> = Component::ALL.iter().map(|component| format!("\"{}\"", component.id())).collect();
        let parts: Vec<String> = Part::ALL.iter().map(|part| serde_json::to_string(part).unwrap()).collect();
        let actions: Vec<String> = ACTIONS.iter().map(|(variant, fields, verb)| {
            let fields: String = fields.iter().map(|(name, ty)| format!(" {name}: {};", ts(ty))).collect();
            format!("  | {{ kind: \"{}\";{fields} verb: \"{verb}\" }}\n", kebab(variant))
        }).collect();
        format!(
            "// Generated from core/ori-view/src/screen.rs: `UPDATE_SCREEN_TYPES=1 cargo test -p ori-view screen` in core rewrites it, and the same test fails when it is out of date.\n\
             import type {{ Chip }} from \"./rows\";\n\n\
             export type Component =\n  | {};\n\n\
             export type Part =\n  | {};\n\n\
             export type Action =\n{};\n\n\
             /** One region or part of a page's screen (`View.screen`): `children` in the order a client draws them. A row a draft became has the draft's `id`, which a client draws it under. An item or text row's node has an `fp`, and arrives as only its `key` and `fp` when the request's `known` listed it. */\n\
             export type Node = {{\n  component?: Component;\n  part?: Part;\n  variants?: Record<string, string>;\n  action?: Action;\n  key?: string;\n  id?: string;\n  fp?: number;\n  reveal?: \"hover\";\n  text?: string;\n  chip?: Chip;\n  level?: number;\n  label?: string;\n  count?: number;\n  collapsed?: true;\n  revealed?: true;\n  line?: string;\n  children?: Node[];\n}};\n",
            components.join("\n  | "),
            parts.join("\n  | "),
            actions.concat().trim_end()
        )
    }

    #[test]
    fn the_typescript_types_are_current() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../src/client/screen-types.ts");
        let made = types();
        if std::env::var("UPDATE_SCREEN_TYPES").is_ok() {
            std::fs::write(path, &made).unwrap();
        }
        assert!(std::fs::read_to_string(path).is_ok_and(|have| have == made), "src/client/screen-types.ts is out of date: run `UPDATE_SCREEN_TYPES=1 cargo test -p ori-view screen` in core");
    }

    #[test]
    fn an_action_serialises_with_its_verb() {
        let node = Node::new(Component::Disclosure).does(Action::Expand { key: "k".into() });
        assert_eq!(serde_json::to_string(&node).unwrap(), r#"{"component":"disclosure","action":{"kind":"expand","key":"k","verb":"toggle"}}"#);
        assert_eq!(serde_json::from_str::<Node>(r#"{"action":{"kind":"open-chip","key":"k","index":2,"verb":"open"}}"#).unwrap().action, Some(Action::OpenChip { key: "k".into(), index: 2 }));
    }
    #[test]
    fn a_node_the_client_holds_comes_back_as_a_stub() {
        let mut text = entry("home/notes.md", "file", "md", json!({}));
        text["rawText"] = json!("Quotes are due Friday");
        let mut view = View::new();
        view.put("item", "home", &entry("home", "directory", "folder", json!({})).to_string()).unwrap();
        view.put("listing", "home", &json!({ "entries": [text], "display": { "default": "content" } }).to_string()).unwrap();
        let options = json!({ "mode": "page", "path": "home", "today": "2026-12-06", "layout": "document", "scoped": true }).to_string();
        let row = |known: Value| {
            let answer: Value = serde_json::from_str(&view.screen(&options, &json!({ "client": { "input": "pointer" }, "known": known }).to_string()).unwrap()).unwrap();
            answer["screen"]["children"].as_array().unwrap().iter().find(|part| part["component"] == "contents").unwrap()["children"][0].clone()
        };
        let whole = row(json!([]));
        let fp = whole["fp"].as_u64().unwrap();
        assert_eq!(whole["component"], "item");
        assert_eq!(row(json!([fp])), json!({ "key": whole["key"], "fp": fp }));
        assert_eq!(row(json!([fp + 1])), whole);
    }
}
