//! Editing a todo's fields, in the opened todo's header and in the field rows of an expanded todo. Every change is one
//! `/todo/update` patch (the schedule has its sheet, `schedule.rs`), the routes the web's field editors use
//! (`src/client/store.ts`, the `setTodo*` actions). The engine owns the field rules: it reads typed dates and repeats, checks
//! review links and agent URIs, and refuses what it can't read, so the editor sends what was typed.
//!
//! Stubs until `ori-view` owns them (web client logic): the status choices (`TODO_STATUS_VALUES`), what Add field offers and calls it (`addableFields`, `ADD_LABELS`), and Clear
//! as a null patch (the web runs the row command `item.remove`, phase V step 2b).

use crate::page::field_text;
use crate::tab::{Status, Tab};
use rune::{Key, KeyEvent, TextEdit, Tx};
use serde_json::{Value, json};

/// Stub: `TODO_STATUS_VALUES` in `src/shared/todo.ts`.
pub const STATUSES: [&str; 5] = ["ready", "active", "backlog", "done", "closed"];

/// The quick schedules `/todo/schedule-many` takes, as the web's schedule sheet offers them (`QUICK_SCHEDULES`).
pub const QUICK: [(&str, &str); 5] = [("today", "Today"), ("tomorrow", "Tomorrow"), ("this-weekend", "This weekend"), ("next-week", "Next week"), ("later", "Later")];

pub use ori_view::status_label;

/// Stub: `ADD_LABELS` in `src/client/fields.ts`, what Add field calls a field.
pub fn add_label(name: &str, label: &str) -> String {
    match name { "blocked" => "Blocker".into(), "assignee" => "Agent".into(), _ => label.to_owned() }
}

/// The fields this editor writes. Location changes by moving the item; upvotes, the calendar, and a folder's query, sort,
/// group and order have editors of their own on the web that this app does not have yet.
pub fn editable(name: &str) -> bool {
    matches!(name, "status" | "schedule" | "reminder" | "description" | "next" | "url" | "links" | "blocked" | "review" | "assignee")
}

/// Whether Clear applies: every editable field but the status (`canClearField`).
pub fn clearable(name: &str) -> bool { editable(name) && name != "status" }

/// Fields whose editor takes several lines: plain Enter breaks the line and Cmd-Enter saves.
pub fn multiline(name: &str) -> bool { matches!(name, "description" | "links") }

pub fn placeholder(name: &str) -> &'static str {
    match name {
        "reminder" => "2026-12-01 09:00",
        "assignee" => "https://…",
        "links" => "One link per line",
        _ => "",
    }
}

fn front<'a>(item: &'a Value, name: &str) -> &'a Value { &item["frontmatter"][name] }

fn string(value: &Value) -> String { value.as_str().unwrap_or_default().to_owned() }

/// A stored reminder (`at`, an ISO instant) as local time, how the editor shows it.
pub(crate) fn local_time(at: &str) -> String {
    chrono::DateTime::parse_from_rfc3339(at).map(|at| at.with_timezone(&chrono::Local).format("%Y-%m-%d %H:%M").to_string()).unwrap_or_else(|_| at.to_owned())
}

/// A reminder as its row reads (web's `reminderLabel`): "Nov 12, 9:00 AM".
fn reminder_label(at: &str) -> String {
    chrono::DateTime::parse_from_rfc3339(at).map(|at| at.with_timezone(&chrono::Local).format("%b %-d, %-I:%M %p").to_string()).unwrap_or_else(|_| at.to_owned())
}

pub use ori_view::short_url;

/// The blocker control beside a Blocked field's reason, as web desktop's `BlockedField`: the todo it waits on, or a prompt
/// to choose one.
pub fn blocker_label(item: &Value) -> Option<String> {
    let by = front(item, "blocked")["by"].as_str()?;
    let blocker = &item["blocker"];
    Some(blocker["title"].as_str().map(str::to_owned).or_else(|| blocker["path"].as_str().map(|path| path.rsplit('/').next().unwrap_or(path).to_owned())).map_or_else(|| "Unavailable blocker".to_owned(), |title| format!("Blocked by {title}")))
        .filter(|_| !by.is_empty())
}

/// A field's value as its row shows it (a Blocked field's reason; its blocker is `blocker_label`).
pub fn display(name: &str, item: &Value) -> String {
    let value = front(item, name);
    match name {
        "location" => item["path"].as_str().and_then(|path| path.rsplit_once('/')).map_or_else(|| "Workspace".to_owned(), |(parent, _)| parent.replace('/', " / ")),
        "status" => status_label(value.as_str().unwrap_or("ready")),
        "schedule" => {
            let (from, by) = (string(&value["from"]), string(&value["by"]));
            let today = chrono::Local::now().format("%Y-%m-%d").to_string();
            let dates = if by.is_empty() && from.as_str() <= today.as_str() { String::new() } else { ori_view::schedule_summary(&from, &by, &today).0 };
            [dates, string(&value["repeat"]), string(&value["description"])].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(" · ")
        }
        "reminder" => value["at"].as_str().map(reminder_label).unwrap_or_default(),
        "review" => value["ask"].as_str().map(str::to_owned).unwrap_or_else(|| string(value)),
        "blocked" => string(&value["reason"]),
        "assignee" => item["assignee"]["title"].as_str().filter(|title| !title.is_empty()).map(str::to_owned).unwrap_or_else(|| field_text(value)),
        "links" => ori_view::field_links(item).into_iter().map(|link| link.label).collect::<Vec<_>>().join("\n"),
        _ => field_text(value),
    }
}

/// What each input of a field's editor starts with.
fn initial(name: &str, item: &Value) -> Vec<String> {
    let value = front(item, name);
    match name {
        "reminder" => vec![value["at"].as_str().map(local_time).unwrap_or_default()],
        "review" => vec![value["ask"].as_str().map(str::to_owned).unwrap_or_else(|| string(value))],
        "blocked" => vec![string(&value["reason"])],
        "links" => vec![value.as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join("\n")],
        _ => vec![string(value)],
    }
}

/// A reminder typed as local time (`2026-12-01 09:00`) or an ISO instant, as the instant the engine stores.
pub(crate) fn reminder_at(text: &str) -> Result<String, String> {
    if let Ok(at) = chrono::DateTime::parse_from_rfc3339(text) { return Ok(at.to_rfc3339()); }
    let local = chrono::NaiveDateTime::parse_from_str(text, "%Y-%m-%d %H:%M").map_err(|_| format!("Type a reminder as 2026-12-01 09:00, not {text:?}"))?;
    local.and_local_timezone(chrono::Local).single().map(|at| at.to_rfc3339()).ok_or_else(|| format!("{text} is not a time here"))
}

/// The patch that gives the field what the editor holds, keeping the parts of the value the editor does not show.
fn patch(name: &str, item: &Value, texts: &[String]) -> Result<Value, String> {
    let text = texts[0].trim();
    let value = front(item, name);
    let or_null = |text: &str| if text.is_empty() { Value::Null } else { json!(text) };
    Ok(match name {
        "description" | "next" | "url" | "assignee" => json!({ name: or_null(text) }),
        "links" => json!({ "links": texts[0].lines().map(str::trim).filter(|link| !link.is_empty()).collect::<Vec<_>>() }),
        "review" => {
            let mut review = json!({ "ask": text });
            if let Some(url) = value["url"].as_str() { review["url"] = json!(url); }
            json!({ "review": if text.is_empty() { Value::Null } else { review } })
        }
        "blocked" => {
            let mut blocked = json!({});
            if !text.is_empty() { blocked["reason"] = json!(text); }
            if let Some(by) = value["by"].as_str() { blocked["by"] = json!(by); }
            json!({ "blocked": if blocked.as_object().unwrap().is_empty() { Value::Null } else { blocked } })
        }
        "reminder" => json!({ "reminder": if text.is_empty() { Value::Null } else { json!({ "at": reminder_at(text)? }) } }),
        _ => return Err(format!("{name} can't be edited here")),
    })
}

/// A field being edited: its row's key, the todo, and the text of each input.
pub struct FieldEditor {
    pub key: String,
    pub path: String,
    pub name: String,
    item: Value,
    pub edits: Vec<TextEdit>,
    started: Vec<String>,
}

/// A field's value while its write is in flight, shown instead of the stored one until a build after the write lands.
pub struct Saving { pub shown: String, pub answered: bool }

pub fn input_key(tab: u64, input: usize) -> String { format!("fe:{tab}:{input}") }

/// What the agent chip and the assignee field's click open: the address its provider says opens it (an `opencode://session/<id>` the apps open, without the service the stored URI records), else the stored URI.
pub fn assignee_uri(item: &Value) -> Option<&str> {
    item["assignee"]["details"]["open"].as_str().or_else(|| item["assignee"]["uri"].as_str()).filter(|uri| !uri.is_empty())
}

impl Tab {
    /// Opens the editor on a field row (`key`) of the todo `item`, focused in its first input; a field already being edited is
    /// saved first.
    pub fn edit_field(&mut self, key: &str, name: &str, item: &Value) {
        if name == "schedule" { self.edit_schedule(item); return; }
        if self.editor.as_ref().is_some_and(|editor| editor.key == key) { return; }
        self.save_editor();
        let started = initial(name, item);
        let mut edits: Vec<TextEdit> = started.iter().map(|text| TextEdit::new(text.clone())).collect();
        edits[0].focused = true;
        let path = item["path"].as_str().unwrap_or_default().to_owned();
        self.editor = Some(FieldEditor { key: key.to_owned(), path, name: name.to_owned(), item: item.clone(), edits, started });
        for line in &mut self.lines { line.edit.focused = false; }
        self.took_focus = true;
        self.cursor = None;
    }

    /// Opens a todo's assignee as its row's agent chip does (`view.rs`); a click on the assignee field does this, and editing stays in the menu.
    pub fn open_assignee(&mut self, item: &Value) {
        if let Some(uri) = assignee_uri(item) { self.effects.push(crate::commands::Effect::OpenUrl(uri.to_owned())); }
    }

    pub fn editor_focused(&self) -> bool { self.editor.as_ref().is_some_and(|editor| editor.edits.iter().any(|edit| edit.focused)) }

    pub(crate) fn editor_edit(&mut self, input: usize) -> &mut TextEdit {
        match self.editor.as_mut().and_then(|editor| editor.edits.get_mut(input)) { Some(edit) => edit, None => &mut self.scratch }
    }

    /// Closes the editor and writes what it holds, if that changed.
    pub fn save_editor(&mut self) {
        let Some(editor) = self.editor.take() else { return };
        self.stop_adding();
        let texts: Vec<String> = editor.edits.iter().map(|edit| edit.text.clone()).collect();
        if texts == editor.started { return; }
        match patch(&editor.name, &editor.item, &texts) {
            Ok(patch) => {
                let shown = texts.iter().map(|text| text.trim()).filter(|text| !text.is_empty()).collect::<Vec<_>>().join(" · ");
                self.update_field(&editor.key, &editor.path, patch, shown);
            }
            Err(error) => self.status = Status::error(error),
        }
    }

    /// Closes the editor and drops what it holds.
    pub fn cancel_editor(&mut self) {
        if self.editor.take().is_some() { self.stop_adding(); }
    }

    fn stop_adding(&mut self) {
        if self.spec.adding_field.take().is_some() { self.reload(); }
    }

    /// Writes a patch to the todo at `path`, showing `shown` in the field row `key` until a build after the write lands.
    pub fn update_field(&mut self, key: &str, path: &str, patch: Value, shown: String) {
        self.saving.insert(key.to_owned(), Saving { shown, answered: false });
        let (key, path) = (key.to_owned(), path.to_owned());
        self.run("write", move |worker| {
            let path = worker.resolve(&path);
            worker.client.call("/todo/update", json!({ "path": path, "patch": patch }))
        }, move |t, written, _| {
            match written {
                Ok(_) => if let Some(saving) = t.saving.get_mut(&key) { saving.answered = true },
                Err(error) => { t.saving.remove(&key); t.status = Status::error(error); }
            }
            t.reload();
        });
    }

    pub fn set_status(&mut self, key: &str, path: &str, status: &str) {
        self.update_field(key, path, json!({ "status": status }), status_label(status));
    }

    pub fn clear_field(&mut self, key: &str, path: &str, name: &str) {
        if self.editor.as_ref().is_some_and(|editor| editor.key == key) { self.cancel_editor(); }
        let patch = if name == "links" { json!({ "links": [] }) } else { json!({ name: null }) };
        self.update_field(key, path, patch, String::new());
    }

    /// The schedule sheet on one todo (`schedule.rs`), which a schedule field opens in place of an editor, as on the web.
    fn edit_schedule(&mut self, item: &Value) {
        let path = item["path"].as_str().unwrap_or_default().to_owned();
        self.effects.push(crate::commands::Effect::Schedule { paths: vec![path], items: vec![item.clone()] });
    }

    /// Add field: the page's todo shows the field's row, its editor open. Typed fields take their place in the block from
    /// `ori-view` (`addingField`); the rest show their editor at the block's end until saved.
    pub fn add_field(&mut self, name: &str) {
        let (base, item) = (format!("field:{}", self.spec.path), self.header.item.clone());
        self.add_field_in(&base, &item, name);
    }

    /// `add_field` on the block `base` of `item`, which an expanded todo's rows have as well as the page.
    pub fn add_field_in(&mut self, base: &str, item: &Value, name: &str) {
        if name == "schedule" { self.edit_schedule(item); return; }
        self.edit_field(&format!("{base}:{name}"), name, item);
        self.spec.adding_field = Some((base.to_owned(), name.to_owned()));
        self.reload();
    }

    /// The editor's keys: Enter saves (Cmd-Enter in a field of several lines, where Enter breaks the line), Escape drops the
    /// edit.
    pub fn editor_keys(&mut self, input: usize, ev: &KeyEvent, tx: &mut Tx) -> bool {
        let Some(editor) = &mut self.editor else { return false };
        let several = multiline(&editor.name);
        match ev.key {
            Key::Enter if several && !ev.mods.cmd => { editor.edits[input].insert("\n"); true }
            Key::Enter => { self.save_editor(); tx.blur(); true }
            Key::Escape => { self.cancel_editor(); tx.blur(); true }
            _ => false,
        }
    }

    /// The input lost focus: the field saves.
    pub fn editor_blurred(&mut self, input: usize) {
        if self.editor.is_some() && input == 0 { self.save_editor(); }
    }
}
