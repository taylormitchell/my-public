//! Ori's view layer: the rows a page shows and what each row looks like, as pure functions over what a client has loaded.
//! A client keeps a `View`, tells it when a listing, item, query, file content or comment page changes, and asks for the rows of a page with the disclosure the user chose.

mod catalogue;
mod chips;
mod commands;
mod compose;
mod creation;
mod dates;
pub mod decision;
mod fields;
pub mod files;
mod json;
mod menu;
pub mod merge;
mod placement;
mod plugins;
mod predict;
mod quick_schedule;
pub mod remove;
mod rows;
mod screen;
pub mod selection;
mod settings_form;
mod store;
mod todo;

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;

pub use chips::{Chip, ChipAction, ChipKind, DisplaySettings, Unread};
pub use rows::{metadata_open, ItemRef, Mode, Options, Row};
pub use screen::{Action, Component, Node, Place};
pub use store::Store;
pub use files::{file_kind, parse_delimited, FileKind, Viewer};
pub use dates::status_label;
pub use fields::{collapse, field_link, field_links, short_url, FieldLink};
pub use quick_schedule::{next_monday, quick_schedule, quick_schedule_hint};
pub use dates::format_calendar_date;
#[cfg(not(target_arch = "wasm32"))]
pub use dates::schedule_summary;

/// Markdown for clients: source styling for editors (`markdown::tokens`), and the split around tables that rendered Markdown draws from (`markdown::split_tables`).
pub mod markdown;

#[derive(Default)]
pub struct View {
    store: Store,
    placed: std::sync::Mutex<HashMap<String, Arc<Vec<Row>>>>,
    applied: HashMap<u64, predict::Applied>,
    next_applied: u64,
    /// Drafts, pending creations and edits in progress, which `rows` and `screen` place among each page's rows.
    compose: Arc<std::sync::Mutex<compose::Compose>>,
}

/// A handle on a view's in-between rows (`View::compose`) for another thread: a window that builds its pages on a worker
/// sends its events here, in the frame they happen, and the worker's next build places what they made.
#[derive(Clone)]
pub struct Composer(Arc<std::sync::Mutex<compose::Compose>>);

impl Composer {
    pub fn event(&self, event: &str) -> Result<String, String> {
        self.0.lock().unwrap().event(event)
    }
}

#[derive(Serialize)]
struct Page {
    rows: Vec<Row>,
}

fn parse_options(options: &str) -> Result<Options, String> {
    serde_json::from_str(options).map_err(|error| error.to_string())
}

fn to_json<T: Serialize>(value: &T) -> Result<String, String> {
    serde_json::to_string(value).map_err(|error| error.to_string())
}

impl View {
    pub fn new() -> Self {
        View::default()
    }

    /// Stores what the client loaded. `kind` is `item`, `listing`, `query`, `content`, `comments` or `plugins` (the `/plugins/commands` answer, whose key is ignored), `json` what the client's API returned for `key`.
    pub fn put(&mut self, kind: &str, key: &str, json: &str) -> Result<(), String> {
        self.placed.get_mut().unwrap().clear();
        self.store.put(kind, key, json)
    }

    pub fn remove(&mut self, kind: &str, key: &str) {
        self.placed.get_mut().unwrap().clear();
        self.store.remove(kind, key);
    }

    /// The page's rows with their chips and swipes, and its drafts and edits placed among them.
    fn built(&self, options: &Options) -> (Vec<Row>, compose::Overlay) {
        let mut rows = rows::build_scoped(&self.store, options);
        chips::attach(&self.store, &options.today, &mut rows);
        remove::attach(&self.store, &options.path, &mut rows);
        let mut compose = self.compose.lock().unwrap();
        if compose.touches(&options.path) { compose.overlay(&options.path, rows) } else { (rows, compose::Overlay::default()) }
    }

    /// The rows of the page, directory or query in `options`, as `{ "rows": [...] }`.
    pub fn rows(&self, options: &str) -> Result<String, String> {
        let (rows, _) = self.built(&parse_options(options)?);
        to_json(&Page { rows })
    }

    /// The rows of the page `options` describes, as `rows` answers them, and the typed tree of its regions; `request` is `{ "client", "ui": { "metadataFlipped" } }` (see `screen.rs`).
    pub fn screen_parts(&self, options: &str, request: &str) -> Result<(String, Node), String> {
        let options = parse_options(options)?;
        let (rows, overlay) = self.built(&options);
        let answer = screen::run(&self.store, options, rows, &overlay, request)?;
        Ok((answer.rows_json(), answer.screen))
    }

    /// `screen_parts` as `{ "rows": [...], "screen": Node }` JSON, for clients that cannot take the typed tree (wasm).
    pub fn screen(&self, options: &str, request: &str) -> Result<String, String> {
        let options = parse_options(options)?;
        let (rows, overlay) = self.built(&options);
        let answer = screen::run(&self.store, options, rows, &overlay, request)?;
        Ok(format!("{{\"rows\":[{}],\"screen\":{}}}", answer.rows.join(","), to_json(&answer.screen)?))
    }

    /// One event of a page's in-between rows, as JSON (`compose.rs`): a draft's `start`, `type`, `retype`, `move`, `choose`,
    /// `paste`, `enter`, `exit`, `backspace` and `drop`; the creation queue's `next`, `created`, `failed`, `retry` and `discard`;
    /// an existing row's `edit`, `commit`, `saved`, `edit-failed` and `cancel`; `reloaded` after a page's reload; and `state`.
    pub fn compose(&self, event: &str) -> Result<String, String> {
        self.compose.lock().unwrap().event(event)
    }

    /// `compose` for another thread, on the same drafts and edits.
    pub fn composer(&self) -> Composer {
        Composer(self.compose.clone())
    }

    /// What a placement request makes of the page `options` describes (the page's row options plus `crossedSymlink`, `selectionActive` and `selectionRowKeys`), as JSON: `structure` (Move up, down, to top, to bottom, Indent, Outdent), `hosts`, `carried`, `drag-candidates`, `drop`, `dragged` and `drop-paths` (a drag to another pane), `flat-drag` (with `nest`, the rows a flat drag reaches inside expanded rows) and `flat-drop`.
    pub fn placement(&self, options: &str, request: &str) -> Result<String, String> {
        placement::run(&self.store, &self.placed, options, parse_options(options)?, request)
    }

    /// What each command offers for the rows with the keys in `request` (`keys`, `client`, and optionally `selection` and `drawer`) on the page `options` describes: every command's availability, label, hint, current flag and reason, the row's menu and its phone sheet, as JSON.
    pub fn commands(&self, options: &str, request: &str) -> Result<String, String> {
        commands::run(&self.store, &self.placed, options, parse_options(options)?, request)
    }

    /// A creation request on the page `options` describes, as JSON: `insertion` (where a creation command's draft starts for the rows with `keys`, its type, text and caret), `default-type` (what a new row in a directory starts as) `view` (the query and group a creation in a directory is made in, QRY-13), `paste`, `clipboard`, and `subject` (the URL an agent command opens or the link a copy command copies).
    pub fn creation(&self, options: &str, request: &str) -> Result<String, String> {
        commands::insertion::run(&self.store, &self.placed, options, parse_options(options)?, request)
    }

    /// What a mutation's result looks like before the service answers (ASY-01), from what the client holds, as JSON
    /// `{items, listings, queries, pending, removals, placed}`. `request` is `{kind, ...}`: `complete` (`paths`, `completed`
    /// or a toggle, `beat`), `status` (`paths`, `status`), `schedule` (`paths`, `action`, `today`), `rename` (`path`, `title`,
    /// `field`), `reorder` (`hostKind`, `hostPath`, `paths`, `relativeTo`, `position`), `move` (`paths`, `parentPath`,
    /// `relativeTo`, `position`), `remove` (`paths`) and `mark-read` (`link`).
    pub fn predict(&self, request: &str) -> Result<String, String> {
        predict::predict(&self.store, request)
    }

    /// Applies a prediction `predict` answered to what this `View` holds, for clients that keep their data here; returns a token for `settle`.
    pub fn apply(&mut self, prediction: &str) -> Result<u64, String> {
        self.placed.get_mut().unwrap().clear();
        let applied = predict::apply(&mut self.store, prediction)?;
        self.next_applied += 1;
        self.applied.insert(self.next_applied, applied);
        Ok(self.next_applied)
    }

    /// Takes back what an applied prediction changed and nothing has replaced since: after the service answered and the client reloaded, or after a failure.
    pub fn settle(&mut self, token: u64) {
        if let Some(applied) = self.applied.remove(&token) {
            self.placed.get_mut().unwrap().clear();
            predict::settle(&mut self.store, applied);
        }
    }

    /// The field rows of `item`, which the client holds itself (the opened item's drawer).
    pub fn field_block(&self, item: &str, options: &str, base: &str, depth: usize, away: bool) -> Result<String, String> {
        let options = parse_options(options)?;
        let item: Arc<Value> = Arc::new(serde_json::from_str(item).map_err(|error| error.to_string())?);
        to_json(&fields::detached_block(&item, &options, base, depth, away))
    }
}

/// One draft event or stateless creation rule, as JSON: `type`, `retype`, `enter`, `exit`, `backspace`, `choice`, `enter-text-item`, `rename`, `place`, `slash`, `slash-query`, `draft-of`, `turn-into`, `heading-level` (see `creation.rs`).
pub fn draft(request: &str) -> Result<String, String> {
    creation::run(request)
}

/// What one selection event does to the row cursor and selection, as JSON: the request is `{lines, state, event}` and the answer `{state, error, focus, blur, message}` (see `selection.rs`).
pub fn select(request: &str) -> Result<String, String> {
    selection::run(request)
}

/// Every command with a rule: its id, name, opposite name, group, web icon and aliases, as JSON.
pub fn command_catalogue() -> String {
    commands::catalogue_json()
}

/// A phone sheet's tiles, rows and More sections for a menu a client composed itself (a page's header): `kind` is the sheet's kind, `entries` the menu's entries with their labels, as JSON.
pub fn phone_menu(kind: &str, entries: &str) -> Result<String, String> {
    menu::phone_menu_json(kind, entries)
}

/// The settings form (`settings_form.rs`) for the `plugins` answer, the stored `display` and the stored `integrations`, each as JSON.
pub fn settings_form(plugins: &str, display: &str, integrations: &str) -> Result<String, String> {
    let plugins: plugins::Plugins = serde_json::from_str(plugins).map_err(|error| error.to_string())?;
    let display: Value = serde_json::from_str(display).map_err(|error| error.to_string())?;
    let integrations: Value = serde_json::from_str(integrations).map_err(|error| error.to_string())?;
    to_json(&settings_form::settings_form(&plugins, &display, &integrations))
}

/// The `/settings/update` patch (`settings_form.rs`) for `changes` the form made, given the stored `display`, each as JSON.
pub fn settings_patch(changes: &str, display: &str) -> Result<String, String> {
    let changes: Value = serde_json::from_str(changes).map_err(|error| error.to_string())?;
    let display: Value = serde_json::from_str(display).map_err(|error| error.to_string())?;
    to_json(&settings_form::settings_patch(&changes, &display))
}

/// Where a drop lands in the gap between `candidates[gap - 1]` and `candidates[gap]` at the depth the pointer asks for; `candidates` is what `placement`'s `drag-candidates` answered.
pub fn resolve_drop(candidates: &str, gap: usize, requested_depth: i32, page_path: &str) -> Result<String, String> {
    placement::resolve_drop(candidates, gap, requested_depth, page_path)
}

fn page_item(item: &str) -> Result<Option<Value>, String> {
    serde_json::from_str(item).map_err(|error| error.to_string())
}

/// The grouping a page shows on this device, as JSON: `layout` the page's layout, `zoom_active` while a section is zoomed, `chosen` the page's own choice, `item` the page's item.
pub fn page_group(layout: Option<String>, zoom_active: bool, chosen: Option<String>, item: &str) -> Result<String, String> {
    to_json(&rows::page_group_of(layout.as_deref(), zoom_active, chosen.as_deref(), page_item(item)?.as_ref()))
}

/// What the Group by control shows for the page, as JSON: a string, or null where grouping does not apply.
pub fn grouping_label(layout: Option<String>, zoom_active: bool, chosen: Option<String>, item: &str) -> Result<String, String> {
    to_json(&rows::grouping_label_of(layout.as_deref(), zoom_active, chosen.as_deref(), page_item(item)?.as_ref()))
}

/// Whether a row for the item reveals contents beneath it, for rows the client makes itself.
pub fn item_expandable(item: &str) -> Result<bool, String> {
    let item: Value = serde_json::from_str(item).map_err(|error| error.to_string())?;
    Ok(rows::is_expandable(&item))
}

/// The label of each todo display state, as JSON.
pub fn state_labels() -> String {
    let labels: serde_json::Map<String, Value> = todo::STATE_LABELS.iter().map(|(state, label)| ((*state).to_string(), Value::String((*label).to_string()))).collect();
    Value::Object(labels).to_string()
}

/// The display state of each item (a todo's state, agent state and dimming, a link's signal, an unread reply), for items outside a page.
pub fn item_states(items: &str, today: &str) -> Result<String, String> {
    let items: Vec<Value> = serde_json::from_str(items).map_err(|error| error.to_string())?;
    to_json(&items.iter().map(|item| todo::item_state(item, today)).collect::<Vec<_>>())
}

#[cfg(all(target_arch = "wasm32", not(feature = "wasm")))]
compile_error!("build ori-view for WebAssembly with `--features wasm` (core/scripts/build-view.ts)");

#[cfg(target_arch = "wasm32")]
mod wasm {
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen]
    pub struct View(super::View);

    fn error(message: String) -> JsError {
        JsError::new(&message)
    }

    #[wasm_bindgen]
    impl View {
        #[wasm_bindgen(constructor)]
        pub fn new() -> View {
            View(super::View::new())
        }

        pub fn put(&mut self, kind: &str, key: &str, json: &str) -> Result<(), JsError> {
            self.0.put(kind, key, json).map_err(error)
        }

        pub fn remove(&mut self, kind: &str, key: &str) {
            self.0.remove(kind, key);
        }

        pub fn rows(&self, options: &str) -> Result<String, JsError> {
            self.0.rows(options).map_err(error)
        }

        pub fn screen(&self, options: &str, request: &str) -> Result<String, JsError> {
            self.0.screen(options, request).map_err(error)
        }

        pub fn placement(&self, options: &str, request: &str) -> Result<String, JsError> {
            self.0.placement(options, request).map_err(error)
        }

        pub fn commands(&self, options: &str, request: &str) -> Result<String, JsError> {
            self.0.commands(options, request).map_err(error)
        }

        pub fn creation(&self, options: &str, request: &str) -> Result<String, JsError> {
            self.0.creation(options, request).map_err(error)
        }

        pub fn predict(&self, request: &str) -> Result<String, JsError> {
            self.0.predict(request).map_err(error)
        }

        pub fn compose(&self, event: &str) -> Result<String, JsError> {
            self.0.compose(event).map_err(error)
        }

        #[wasm_bindgen(js_name = fieldBlock)]
        pub fn field_block(&self, item: &str, options: &str, base: &str, depth: usize, away: bool) -> Result<String, JsError> {
            self.0.field_block(item, options, base, depth, away).map_err(error)
        }
    }

    #[wasm_bindgen(js_name = commandCatalogue)]
    pub fn command_catalogue() -> String {
        super::command_catalogue()
    }

    /// The schedule JSON a quick schedule action writes over `schedule` (JSON), or `null` when it cannot be computed.
    #[wasm_bindgen(js_name = quickSchedule)]
    pub fn quick_schedule(schedule: &str, action: &str, today: &str) -> Result<String, JsError> {
        let schedule: serde_json::Value = serde_json::from_str(schedule).map_err(|e| JsError::new(&e.to_string()))?;
        Ok(super::quick_schedule(&schedule, action, today).map_or_else(|| "null".into(), |next| serde_json::Value::Object(next).to_string()))
    }

    #[wasm_bindgen(js_name = quickScheduleHint)]
    pub fn quick_schedule_hint(action: &str, today: &str) -> String {
        super::quick_schedule_hint(action, today)
    }

    #[wasm_bindgen]
    pub fn draft(request: &str) -> Result<String, JsError> {
        super::draft(request).map_err(error)
    }

    #[wasm_bindgen]
    pub fn select(request: &str) -> Result<String, JsError> {
        super::select(request).map_err(error)
    }

    #[wasm_bindgen(js_name = phoneMenu)]
    pub fn phone_menu(kind: &str, entries: &str) -> Result<String, JsError> {
        super::phone_menu(kind, entries).map_err(error)
    }

    #[wasm_bindgen(js_name = settingsForm)]
    pub fn settings_form(plugins: &str, display: &str, integrations: &str) -> Result<String, JsError> {
        super::settings_form(plugins, display, integrations).map_err(error)
    }

    #[wasm_bindgen(js_name = settingsPatch)]
    pub fn settings_patch(changes: &str, display: &str) -> Result<String, JsError> {
        super::settings_patch(changes, display).map_err(error)
    }

    #[wasm_bindgen(js_name = resolveDrop)]
    pub fn resolve_drop(candidates: &str, gap: usize, requested_depth: i32, page_path: &str) -> Result<String, JsError> {
        super::resolve_drop(candidates, gap, requested_depth, page_path).map_err(error)
    }

    #[wasm_bindgen(js_name = pageGroup)]
    pub fn page_group(layout: Option<String>, zoom_active: bool, chosen: Option<String>, item: &str) -> Result<String, JsError> {
        super::page_group(layout, zoom_active, chosen, item).map_err(error)
    }

    #[wasm_bindgen(js_name = groupingLabel)]
    pub fn grouping_label(layout: Option<String>, zoom_active: bool, chosen: Option<String>, item: &str) -> Result<String, JsError> {
        super::grouping_label(layout, zoom_active, chosen, item).map_err(error)
    }

    #[wasm_bindgen(js_name = itemExpandable)]
    pub fn item_expandable(item: &str) -> Result<bool, JsError> {
        super::item_expandable(item).map_err(error)
    }

    #[wasm_bindgen(js_name = stateLabels)]
    pub fn state_labels() -> String {
        super::state_labels()
    }

    /// What brings `theirs` into the text typed over `was` (`merge::merge_utf16`), as JSON.
    #[wasm_bindgen(js_name = mergeText)]
    pub fn merge_text(was: &str, mine: &str, theirs: &str) -> String {
        serde_json::to_string(&super::merge::merge_utf16(was, mine, theirs)).unwrap_or_default()
    }

    /// What a file with this name is (`files::file_kind`), as JSON.
    #[wasm_bindgen(js_name = fileKind)]
    pub fn file_kind(name: &str) -> String {
        serde_json::to_string(&super::file_kind(name)).unwrap_or_default()
    }

    /// A CSV or TSV file's rows of cells (`files::parse_delimited`), as JSON.
    #[wasm_bindgen(js_name = parseDelimited)]
    pub fn parse_delimited(text: &str, delimiter: char) -> String {
        serde_json::to_string(&super::parse_delimited(text, delimiter)).unwrap_or_default()
    }

    /// A Markdown document split around its tables (`markdown::split_tables`), as JSON.
    #[wasm_bindgen(js_name = markdownBlocks)]
    pub fn markdown_blocks(text: &str) -> String {
        serde_json::to_string(&super::markdown::split_tables(text)).unwrap_or_default()
    }

    #[wasm_bindgen(js_name = itemStates)]
    pub fn item_states(items: &str, today: &str) -> Result<String, JsError> {
        super::item_states(items, today).map_err(error)
    }
}
