//! A creation draft and what each editing event does to it, for every client (EDT-04, EDT-06, BLK-03, BLK-05, NEW-04, NEW-05): typed prefixes, the type menu, Enter, Escape and Backspace, a text item's and a name's Enter continuation, where drafts sit among a page's rows and Turn into.
//! Stateless: a client holds its draft and pending drafts and sends them with each event. Carets and lengths are UTF-16 code units, as JavaScript and Swift strings count them.

use crate::rows::heading_level;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

/// JavaScript's `\s` and `trim()`: Unicode white space without NEL, plus the byte order mark.
pub(crate) fn js_space(c: char) -> bool {
    c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}')
}

fn js_trim(text: &str) -> &str {
    text.trim_matches(js_space)
}

fn len16(text: &str) -> usize {
    text.encode_utf16().count()
}

/// The byte offset of a UTF-16 offset, clamped to the text and moved forward to a character boundary.
fn byte_at(text: &str, units: usize) -> usize {
    let mut count = 0;
    for (index, c) in text.char_indices() {
        if count >= units {
            return index;
        }
        count += c.len_utf16();
    }
    text.len()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Placement {
    pub directory_path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relative_to: Option<String>,
    pub position: String,
}

/// Where a draft goes: a placement, or with `pending` beside a submitted draft whose entry doesn't exist yet.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Anchor {
    pub directory_path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relative_to: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending: Option<String>,
    pub position: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub id: String,
    pub anchor: Anchor,
    pub depth: usize,
    #[serde(rename = "type")]
    pub kind: String,
    pub text: String,
    /// The typed shortcut, such as `[] `, that turned a text draft into another type, or a text draft's heading marker, such as `## `, which its field leaves out so the marker draws where a heading's does; Backspace restores it (BLK-05, ORI-238).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prefix: Option<String>,
    /// A blank text item this draft replaces once it commits (NEW-05).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replaces_text_item: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replacement_choice: Option<Value>,
    /// What else the client keeps on its draft, such as `pasteLines`, passed through.
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

fn is_link(kind: &str) -> bool {
    matches!(kind, "symlink" | "provider-link")
}

fn is_heading_marker_only(text: &str) -> bool {
    let marks = text.chars().take_while(|c| *c == '#').count();
    (1..=6).contains(&marks) && text[marks..].chars().all(js_space)
}

fn needs_label(draft: &Draft) -> bool {
    (draft.kind != "text" && !is_link(&draft.kind) && js_trim(&draft.text).is_empty()) || is_heading_marker_only(&draft.text)
}

fn missing_target(draft: &Draft) -> bool {
    is_link(&draft.kind) && replacement_choice(draft).is_none()
}

/// What a draft replacing a blank text item, or a link draft, creates: null until it has a title, name or target.
pub fn replacement_choice(draft: &Draft) -> Option<Value> {
    let titled = !js_trim(&draft.text).is_empty();
    match draft.kind.as_str() {
        "todo" | "query" if titled => Some(json!({ "type": draft.kind, "title": draft.text })),
        "folder" | "file" | "md" if titled => Some(json!({ "type": draft.kind, "name": draft.text })),
        "symlink" | "provider-link" => draft.replacement_choice.clone().filter(|choice| choice.get("type").and_then(Value::as_str) == Some(&draft.kind)),
        _ => None,
    }
}

/// `[] `, `[ ] ` and `> ` at the start of a text turn it into a todo or folder.
fn shortcut(text: &str) -> Option<(&'static str, usize)> {
    if text.starts_with("[] ") {
        Some(("todo", 3))
    } else if text.starts_with("[ ] ") {
        Some(("todo", 4))
    } else if text.starts_with("> ") {
        Some(("folder", 2))
    } else {
        None
    }
}

/// A heading marker or a bullet typed at the start of a line: Markdown the user wrote, which makes a text item.
fn block_markup(text: &str) -> bool {
    let marks = text.chars().take_while(|c| *c == '#').count();
    let rest = if (1..=6).contains(&marks) { &text[marks..] } else { text.strip_prefix(['-', '*', '+']).unwrap_or("") };
    rest.starts_with(js_space)
}

/// The heading marker and the space after it that start a text, such as `## `: what a heading draft keeps out of its field.
fn heading_marker(text: &str) -> Option<&str> {
    let level = heading_level(text)?;
    let rest = &text[level..];
    let title = rest.trim_start_matches(|c: char| c.is_whitespace() && c != '\n' && c != '\r');
    (!rest.is_empty()).then(|| &text[..text.len() - title.len()])
}

/// A heading draft's level: its text draft's prefix is a heading marker.
pub(crate) fn draft_heading_level(draft: &Draft) -> Option<usize> {
    draft.prefix.as_deref().filter(|_| draft.kind == "text").and_then(heading_level)
}

/// A text draft that starts with a heading marker and a space keeps the marker as its `prefix`, as a todo draft keeps `[] `, so its field holds only the title, as a heading's editor does, and the marker draws in the glyph slot (ORI-238). Answers the UTF-16 units taken out of the text.
pub(crate) fn shape(draft: &mut Draft) -> usize {
    if draft.kind != "text" || draft.prefix.is_some() || draft.rest.contains_key("pasteLines") {
        return 0;
    }
    let Some(marker) = heading_marker(&draft.text).map(str::to_owned) else { return 0 };
    draft.text = draft.text[marker.len()..].to_string();
    let units = len16(&marker);
    draft.prefix = Some(marker);
    units
}

/// The draft with its heading marker back in its text, and the UTF-16 units that put back.
fn literal(mut draft: Draft) -> (Draft, usize) {
    if draft_heading_level(&draft).is_none() {
        return (draft, 0);
    }
    let prefix = draft.prefix.take().unwrap_or_default();
    draft.text = format!("{prefix}{}", draft.text);
    (draft, len16(&prefix))
}

/// A draft's text as the entry it makes holds it: with a heading draft's marker.
pub(crate) fn literal_text(draft: &Draft) -> String {
    if draft_heading_level(draft).is_some() {
        format!("{}{}", draft.prefix.as_deref().unwrap_or_default(), draft.text)
    } else {
        draft.text.clone()
    }
}

/// Typing into a text draft: `[] ` and `> ` turn it into a todo or folder draft, and a heading marker and a space take their place in the draft's prefix. Typing a heading marker or a bullet at the start of a todo, folder or query draft, such as a todo query's default, makes it a text draft, so what the draft shows is what it creates.
pub fn type_draft(mut draft: Draft, text: &str) -> Draft {
    if matches!(draft.kind.as_str(), "todo" | "folder" | "query") && draft.prefix.is_none() && block_markup(text) {
        draft.kind = "text".into();
        draft.text = text.to_string();
    } else {
        match shortcut(text).filter(|_| draft.kind == "text" && draft.prefix.is_none() && shortcut(&draft.text).is_none()) {
            Some((kind, length)) => {
                draft.kind = kind.into();
                draft.prefix = Some(text[..length].to_string());
                draft.text = text[length..].to_string();
            }
            None => draft.text = text.to_string(),
        }
    }
    shape(&mut draft);
    draft
}

/// Where the caret is once `new` replaces `old` by an insertion: before what the two end alike, in UTF-16 units.
pub(crate) fn caret_after_typing(old: &str, new: &str) -> usize {
    let kept: usize = old.chars().rev().zip(new.chars().rev()).take_while(|(a, b)| a == b).map(|(c, _)| c.len_utf16()).sum();
    len16(new).saturating_sub(kept.min(len16(old)))
}

/// The draft as `kind` holding `text`, with no typed prefix.
fn plain(mut draft: Draft, kind: &str, text: &str) -> Draft {
    draft.kind = kind.into();
    draft.text = text.into();
    draft.prefix = None;
    draft.replacement_choice = None;
    draft
}

/// Choosing a type from the type menu or Change draft type keeps the insertion point (NEW-05); a heading is a text that starts with its marker.
pub fn retype_draft(draft: Draft, kind: &str, text: &str) -> Draft {
    let mut draft = plain(draft, kind, text);
    shape(&mut draft);
    draft
}

fn is_list_prefix_only(text: &str) -> bool {
    let rest = text.trim_start_matches(js_space);
    let mut chars = rest.chars();
    matches!(chars.next(), Some('-' | '+' | '*')) && chars.all(js_space)
}

fn normalized_lines(text: &str) -> Vec<String> {
    text.replace("\r\n", "\n").replace('\r', "\n").split('\n').map(str::to_string).collect()
}

/// The heading marker, task marker, bullet, or quote prefix that starts a text item's first line.
fn leading_prefix(text: &str) -> Option<String> {
    let line = normalized_lines(text).into_iter().next().unwrap_or_default();
    let indent = line.len() - line.trim_start_matches(js_space).len();
    let rest = &line[indent..];
    let spaces = |from: &str| from.len() - from.trim_start_matches(js_space).len();
    let marks = rest.chars().take_while(|c| *c == '#').count();
    if (1..=6).contains(&marks) && spaces(&rest[marks..]) > 0 {
        return Some(line[..indent + marks + spaces(&rest[marks..])].to_string());
    }
    let mut task = rest;
    if task.starts_with(['-', '+', '*']) {
        task = &task[1..];
        task = &task[spaces(task)..];
    }
    if let Some(inner) = task.strip_prefix('[') {
        let inner = inner.strip_prefix([' ', 'x', 'X']).unwrap_or(inner);
        if let Some(after) = inner.strip_prefix(']') {
            if spaces(after) > 0 {
                let end = line.len() - after.len() + spaces(after);
                return Some(line[..end].to_string());
            }
        }
    }
    for marker in ['-', '+', '*', '>'] {
        if let Some(after) = rest.strip_prefix(marker) {
            if spaces(after) > 0 {
                return Some(line[..indent + 1 + spaces(after)].to_string());
            }
        }
    }
    None
}

/// Enter at the start of nonempty text opens a line above and keeps the text item where it is, with its identity (BLK-03).
fn opens_line_above(text: &str, caret: usize) -> bool {
    !js_trim(text).is_empty() && (caret == 0 || caret < leading_prefix(text).map_or(0, |prefix| len16(&prefix)))
}

/// Splits a text at the caret, keeping the marker that gives the new text item its shape.
fn split_at_caret(text: &str, caret: usize) -> Option<(String, String)> {
    if caret >= len16(text) {
        return None;
    }
    let (before, after) = text.split_at(byte_at(text, caret));
    match leading_prefix(text) {
        Some(prefix) if caret >= len16(&prefix) => Some((before.into(), format!("{prefix}{after}"))),
        _ => Some((before.into(), after.into())),
    }
}

/// The bullet a new line below continues with.
fn next_line_value(text: &str) -> String {
    let line = normalized_lines(text).pop().unwrap_or_default();
    let indent = line.len() - line.trim_start_matches(js_space).len();
    let Some(after) = line[indent..].strip_prefix('-') else { return String::new() };
    match after.chars().next() {
        None => format!("{line} "),
        Some(c) if js_space(c) => line[..indent + 1 + c.len_utf8()].to_string(),
        Some(_) => String::new(),
    }
}

enum Line {
    Above,
    Below { keep: String, next: String, caret: usize },
}

/// Where Enter leaves one line of text (BLK-03): a line opened above, or the text kept before the caret with the rest, or a bullet continuation, below. Editing continues at the start of the continuation's own text, after any prefix it carries.
fn compose_line(text: &str, caret: usize) -> Line {
    if opens_line_above(text, caret) {
        return Line::Above;
    }
    if let Some((keep, next)) = split_at_caret(text, caret) {
        let caret = len16(&next).saturating_sub(len16(text).saturating_sub(caret));
        return Line::Below { keep, next, caret };
    }
    let next = next_line_value(text);
    Line::Below { keep: text.into(), caret: len16(&next), next }
}

fn edit(draft: &Draft, caret: usize) -> Value {
    json!({ "kind": "edit", "draft": draft, "caret": caret })
}

/// The drafts a step leaves open, shaped (ORI-238): a heading's marker goes to the prefix and the caret moves with the text. The draft a step submits keeps its marker in its text, as the entry it makes holds it.
fn shaped_step(mut step: Value) -> Value {
    let open = match step["kind"].as_str() {
        Some("edit") => "draft",
        Some("submit") if !step["next"].is_null() => "next",
        _ => return step,
    };
    let Ok(mut draft) = serde_json::from_value::<Draft>(step[open].clone()) else { return step };
    let units = shape(&mut draft);
    step[open] = json!(draft);
    step["caret"] = json!(step["caret"].as_u64().unwrap_or(0).saturating_sub(units as u64));
    step
}

/// Enter in a creation draft (BLK-03, NEW-04, EDT-06); `next_id` names a continuation.
pub fn enter_draft(draft: Draft, caret: usize, next_id: &str) -> Value {
    let (draft, units) = literal(draft);
    shaped_step(enter_literal(draft, caret + units, next_id))
}

fn enter_literal(draft: Draft, caret: usize, next_id: &str) -> Value {
    if draft.kind == "text" && is_list_prefix_only(&draft.text) {
        let mut cleared = draft;
        cleared.text.clear();
        return edit(&cleared, 0);
    }
    if draft.kind == "todo" && draft.text.is_empty() {
        return edit(&retype_draft(draft, "text", ""), 0);
    }
    if needs_label(&draft) {
        return json!({ "kind": "edit", "draft": draft, "caret": caret, "message": "Enter a name or title" });
    }
    if missing_target(&draft) {
        return edit(&draft, caret);
    }
    let continuation = |text: String, position: &str| Draft {
        id: next_id.into(),
        anchor: Anchor { directory_path: draft.anchor.directory_path.clone(), relative_to: None, pending: Some(draft.id.clone()), position: position.into() },
        depth: draft.depth,
        kind: if is_link(&draft.kind) { "text".into() } else { draft.kind.clone() },
        text,
        prefix: None,
        replaces_text_item: None,
        replacement_choice: None,
        rest: Map::new(),
    };
    if draft.kind != "text" {
        let next = continuation(String::new(), "below");
        return json!({ "kind": "submit", "submit": draft, "next": next, "caret": 0 });
    }
    match compose_line(&draft.text, caret) {
        Line::Above => {
            let next = continuation(String::new(), "above");
            json!({ "kind": "submit", "submit": draft, "next": next, "caret": 0 })
        }
        Line::Below { keep, next, caret } => {
            let next = continuation(next, "below");
            let mut submit = draft;
            submit.text = keep;
            json!({ "kind": "submit", "submit": submit, "next": next, "caret": caret })
        }
    }
}

/// Leaving the draft by any route, Escape or another, commits it (EDT-04) with the empty-line rules of EDT-06: an empty one keeps a blank text.
pub fn exit_draft(draft: Draft) -> Value {
    let draft = literal(draft).0;
    if missing_target(&draft) {
        let caret = len16(&draft.text);
        return edit(&draft, caret);
    }
    // The bullet a list's continuation starts with is Ori's, not typed, so it leaves a blank text (EDT-06).
    let draft = if draft.kind == "text" && is_list_prefix_only(&draft.text) { Draft { text: String::new(), ..draft } } else { draft };
    let unlabeled = needs_label(&draft);
    if unlabeled {
        // A replacement that never got its label leaves the blank text item it would have replaced.
        if draft.replaces_text_item.is_some() {
            return json!({ "kind": "close" });
        }
        return json!({ "kind": "submit", "submit": retype_draft(draft, "text", ""), "next": null, "caret": 0 });
    }
    json!({ "kind": "submit", "submit": draft, "next": null, "caret": 0 })
}

/// Backspace in an empty draft (BLK-05): another type returns to text with its typed prefix, a heading draft returns its marker to the text, and a text draft deletes its line. A heading draft also takes it at the start of its title. A staged replacement goes back to editing the blank text item it would have replaced (NEW-05).
pub fn backspace_draft(draft: Draft) -> Value {
    if draft_heading_level(&draft).is_some() {
        let (draft, units) = literal(draft);
        return edit(&draft, units);
    }
    if draft.replaces_text_item.is_some() && draft.kind != "text" {
        return json!({ "kind": "close", "restore": true });
    }
    if draft.kind != "text" {
        let prefix = draft.prefix.clone().unwrap_or_default();
        let caret = len16(&prefix);
        return edit(&retype_draft(draft, "text", &prefix), caret);
    }
    let trash = draft.replaces_text_item.as_ref().and_then(|replaced| replaced.get("path")).cloned();
    match trash {
        Some(path) => json!({ "kind": "close", "trash": path }),
        None => json!({ "kind": "close" }),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TextItemEdit {
    path: String,
    directory_path: String,
    depth: usize,
}

/// Enter in a text item editor (BLK-03): a list prefix alone is removed and editing stays; otherwise the text item saves what it keeps, with its identity, and a text draft opens above or below it.
fn enter_text_item(edit: &TextItemEdit, text: &str, caret: usize) -> Value {
    if is_list_prefix_only(text) {
        return json!({ "kind": "edit", "text": "", "caret": 0 });
    }
    let point = |position: &str| json!({ "placement": { "directoryPath": edit.directory_path, "relativeTo": edit.path, "position": position }, "depth": edit.depth });
    match compose_line(text, caret) {
        Line::Above => json!({ "kind": "save", "text": text, "next": { "point": point("above"), "type": "text", "text": "", "caret": 0 } }),
        Line::Below { keep, next, caret } => json!({ "kind": "save", "text": keep, "next": { "point": point("below"), "type": "text", "text": next, "caret": caret } }),
    }
}

#[derive(Deserialize)]
struct Point {
    placement: Placement,
    depth: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RenameTarget {
    path: String,
    #[serde(rename = "type")]
    kind: String,
    point: Option<Point>,
    first_child: Option<Placement>,
}

fn parent_path(path: &str) -> &str {
    path.rfind('/').map_or("", |index| &path[..index])
}

/// Enter in a name or title editor, once the name saves at `saved`: a draft of the item's type below it, above it with the caret at the start of a nonempty title, or as an expanded todo's first child (NEW-04). A link has no effective type, so it continues with nothing and the reason.
fn rename_continuation(target: &RenameTarget, saved: &str, above: bool) -> Value {
    if target.kind == "symlink" {
        return json!({ "unavailable": "Saved; continuation unavailable because the symlink has no effective type" });
    }
    if matches!(target.kind.as_str(), "error" | "link") {
        return json!({ "unavailable": "Saved; continuation is unavailable for this item type" });
    }
    let kind = if matches!(target.kind.as_str(), "todo" | "folder" | "md") { target.kind.as_str() } else { "file" };
    let moved = |path: &str| -> String {
        if path == target.path {
            saved.to_string()
        } else if let Some(rest) = path.strip_prefix(&format!("{}/", target.path)) {
            format!("{saved}/{rest}")
        } else {
            path.to_string()
        }
    };
    let next = |placement: Placement, depth: usize, reveal: bool| json!({ "next": { "point": { "placement": placement, "depth": depth }, "type": kind, "text": "", "caret": 0 }, "reveal": reveal });
    if let (Some(first), false) = (&target.first_child, above) {
        let placement = Placement { directory_path: moved(&first.directory_path), relative_to: first.relative_to.as_deref().map(moved), position: "above".into() };
        return next(placement, target.point.as_ref().map_or(0, |point| point.depth) + 1, false);
    }
    let position = if above { "above" } else { "below" };
    let Some(point) = &target.point else {
        return next(Placement { directory_path: parent_path(saved).into(), relative_to: Some(saved.into()), position: position.into() }, 0, true);
    };
    let placement = Placement {
        directory_path: point.placement.directory_path.clone(),
        relative_to: point.placement.relative_to.as_deref().map(moved),
        position: if above { "above".into() } else { point.placement.position.clone() },
    };
    next(placement, point.depth, false)
}

/// A row as the draft rules read it: its kind, key and depth, and for the shared rows (`item`, `text-item`, `ghost`, `filtered`) where it is listed.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RowLine {
    kind: String,
    #[serde(default)]
    key: String,
    depth: usize,
    directory_path: Option<String>,
    entry_path: Option<String>,
    result_of: Option<String>,
    collection_path: Option<String>,
    /// An item row's item.
    path: Option<String>,
    /// An item row as `ori-view` builds it names its item here instead of in `path`.
    item: Option<LineItem>,
}

#[derive(Debug, Deserialize)]
struct LineItem {
    path: Option<String>,
}

impl RowLine {
    /// A row `ori-view` built, as the draft rules read it.
    pub(crate) fn of(row: &crate::rows::Row) -> RowLine {
        use crate::rows::Row;
        let kind = match row {
            Row::Item { .. } => "item",
            Row::TextItem { .. } => "text-item",
            Row::Ghost { .. } => "ghost",
            Row::Filtered { .. } => "filtered",
            Row::Draft { .. } => "draft",
            _ => "other",
        };
        let (directory_path, entry_path, result_of, collection_path, path) = match row {
            Row::Item { directory_path, entry_path, result_of, item, .. } => (directory_path.clone(), Some(entry_path.clone()), result_of.clone(), None, Some(item.path.clone())),
            Row::TextItem { directory_path, entry_path, .. } => (Some(directory_path.clone()), Some(entry_path.clone()), None, None, None),
            Row::Ghost { directory_path, .. } => (Some(directory_path.clone()), None, None, None, None),
            Row::Filtered { collection_path, .. } => (None, None, None, Some(collection_path.clone()), None),
            _ => (None, None, None, None, None),
        };
        RowLine { kind: kind.into(), key: row.key().to_owned(), depth: row.depth(), directory_path, entry_path, result_of, collection_path, path, item: None }
    }

    fn shared(&self) -> bool {
        matches!(self.kind.as_str(), "item" | "text-item" | "ghost" | "filtered")
    }
    fn placed(&self) -> bool {
        matches!(self.kind.as_str(), "item" | "text-item")
    }
    fn item_path(&self) -> Option<&str> {
        self.path.as_deref().or(self.item.as_ref()?.path.as_deref())
    }
    fn listing_path(&self) -> Option<&str> {
        match self.kind.as_str() {
            "text-item" => self.directory_path.as_deref(),
            "item" => self.result_of.as_deref().or(self.directory_path.as_deref()),
            _ => None,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Placed {
    id: String,
    anchor: Anchor,
    depth: usize,
    replaces_text_item: Option<Value>,
    /// What the draft creates; a text is an entry of its own page, any other type may be filled in as a query result.
    #[serde(rename = "type", default)]
    kind: String,
    /// The entry a submitted draft's create made, once it answered.
    created: Option<String>,
}

impl Placed {
    pub(crate) fn of(draft: &Draft, created: Option<String>) -> Placed {
        Placed { id: draft.id.clone(), anchor: draft.anchor.clone(), depth: draft.depth, replaces_text_item: draft.replaces_text_item.clone(), kind: draft.kind.clone(), created }
    }
}

enum Slot {
    Line(usize),
    Draft(usize),
}

/// A row of a page with its drafts placed: an index into its lines, or into its drafts.
pub(crate) enum Shown {
    Line(usize),
    Draft(usize),
}

/// Places submitted drafts, then the open one, among a page's rows: beside their anchor entry or the pending draft they follow, else at the end of their container, taking the place of its Add row (DIS-13). A staged replacement takes the place of its blank text item (NEW-05). Answers the rows in order: an index into `lines`, or a draft's id.
fn place_drafts(lines: &[RowLine], drafts: &[Placed], page_path: &str, grouped: bool) -> Value {
    let (order, _) = order(lines, drafts, page_path, grouped);
    Value::Array(order.into_iter().map(|slot| match slot {
        Shown::Line(index) => json!(index),
        Shown::Draft(index) => Value::String(drafts[index].id.clone()),
    }).collect())
}

/// `place_drafts` typed: the rows in order, and the drafts whose entry the rows already list, which are left out.
pub(crate) fn order(lines: &[RowLine], drafts: &[Placed], page_path: &str, grouped: bool) -> (Vec<Shown>, Vec<usize>) {
    // A submitted draft whose entry the rows list is gone in the same build, and what followed it follows the entry, so
    // the draft and its entry are never shown together whatever order the client hears of them.
    let listed: HashSet<&str> = lines.iter().filter(|line| line.placed()).flat_map(|line| [line.entry_path.as_deref(), line.item_path()]).flatten().collect();
    let settled: HashMap<&str, &str> = drafts.iter().filter_map(|draft| Some((draft.id.as_str(), draft.created.as_deref().filter(|path| listed.contains(path))?))).collect();
    let mut slots: Vec<Slot> = (0..lines.len()).map(Slot::Line).collect();
    for (index, draft) in drafts.iter().enumerate() {
        if settled.contains_key(draft.id.as_str()) {
            continue;
        }
        let anchor = match draft.anchor.pending.as_deref().and_then(|pending| settled.get(pending)) {
            Some(created) => Anchor { directory_path: draft.anchor.directory_path.clone(), relative_to: Some((*created).into()), pending: None, position: draft.anchor.position.clone() },
            None => draft.anchor.clone(),
        };
        let at = draft_index(&slots, lines, drafts, draft, &anchor, page_path, grouped);
        slots.insert(at, Slot::Draft(index));
    }
    let shown = || drafts.iter().filter(|draft| !settled.contains_key(draft.id.as_str()));
    let drafting: HashSet<&str> = shown().map(|draft| draft.anchor.directory_path.as_str()).collect();
    let replaced: HashSet<&str> = shown().filter_map(|draft| draft.replaces_text_item.as_ref()?.get("path")?.as_str()).collect();
    let order: Vec<Shown> = slots
        .iter()
        .filter_map(|slot| match slot {
            Slot::Draft(index) => Some(Shown::Draft(*index)),
            Slot::Line(index) => {
                let line = &lines[*index];
                let hidden = line.shared()
                    && ((line.kind == "ghost" && line.directory_path.as_deref().is_some_and(|path| drafting.contains(path)))
                        || (line.kind == "text-item" && line.entry_path.as_deref().is_some_and(|path| replaced.contains(path))));
                (!hidden).then_some(Shown::Line(*index))
            }
        })
        .collect();
    let settled = drafts.iter().enumerate().filter(|(_, draft)| settled.contains_key(draft.id.as_str())).map(|(index, _)| index).collect();
    (order, settled)
}

fn draft_index(slots: &[Slot], lines: &[RowLine], drafts: &[Placed], draft: &Placed, anchor: &Anchor, page_path: &str, grouped: bool) -> usize {
    let line = |slot: &Slot| match slot {
        Slot::Line(index) => Some(&lines[*index]),
        Slot::Draft(_) => None,
    };
    let depth = |slot: &Slot| match slot {
        Slot::Line(index) => lines[*index].depth,
        Slot::Draft(index) => drafts[*index].depth,
    };
    let after_contents = |index: usize| {
        let mut end = index + 1;
        while end < slots.len() && depth(&slots[end]) > depth(&slots[index]) {
            end += 1;
        }
        end
    };
    let find = |test: &dyn Fn(&RowLine) -> bool| slots.iter().position(|slot| line(slot).is_some_and(test));
    let directory = anchor.directory_path.as_str();
    if let Some(pending) = &anchor.pending {
        let found = slots.iter().position(|slot| match slot {
            Slot::Draft(index) => &drafts[*index].id == pending,
            Slot::Line(index) => &lines[*index].key == pending,
        });
        if let Some(index) = found {
            return if anchor.position == "above" { index } else { index + 1 };
        }
    } else if anchor.position == "top" {
        // A draft that is not a text is saved as a result when the page's query fits it, and results come first: the top of the page.
        if directory == page_path && !matches!(draft.kind.as_str(), "" | "text") {
            if let Some(index) = find(&|row| row.placed() && row.depth == 0) {
                return index;
            }
        }
        if let Some(index) = find(&|row| row.shared() && row.listing_path() == Some(directory)) {
            return index;
        }
    } else if let (Some(relative_to), false) = (&anchor.relative_to, anchor.position == "end") {
        if let Some(index) = find(&|row| row.shared() && row.listing_path() == Some(directory) && row.placed() && row.entry_path.as_ref() == Some(relative_to)) {
            return if anchor.position == "above" { index } else { after_contents(index) };
        }
    }
    // A new entry with no neighbour belongs to the last group, not to wherever the listing's last entry was sorted.
    if grouped && directory == page_path {
        return find(&|row| row.kind == "filtered" && row.depth == 0).unwrap_or(slots.len());
    }
    if let Some(last) = slots.iter().rposition(|slot| line(slot).is_some_and(|row| row.placed() && row.directory_path.as_deref() == Some(directory))) {
        return after_contents(last);
    }
    if let Some(index) = find(&|row| row.kind == "filtered" && row.collection_path.as_deref() == Some(directory)) {
        return index;
    }
    if directory == page_path {
        return slots.len();
    }
    if let Some(index) = find(&|row| row.kind == "ghost" && row.directory_path.as_deref() == Some(directory)) {
        return index;
    }
    find(&|row| row.kind == "item" && row.item_path() == Some(directory)).map_or(slots.len(), |index| index + 1)
}

/// The type menu's entries (NEW-05), in catalogue order: command, label, hint, aliases and what it creates.
const SLASH: [(&str, &str, &str, &str, &str); 9] = [
    ("item.create-text", "Text", "Plain text item", "paragraph", "text"),
    ("item.create-heading", "Heading", "Section heading", "h1 title", "heading"),
    ("item.create-todo", "Todo", "Todo with status and schedule", "to-do task checklist", "todo"),
    ("item.create-folder", "Folder", "Folder for nested entries", "directory group", "folder"),
    ("item.create-file", "File", "Named file", "document", "file"),
    ("item.create-note", "Markdown", "Markdown note", "md note", "md"),
    ("query.create", "Query", "Saved query", "saved view search", "query"),
    ("directory.item-picker", "Link to item", "Link to an existing item", "symlink alias existing", "symlink"),
    ("directory.link-from", "Link from…", "Link to something a provider finds", "provider agent pr", "provider-link"),
];

/// What a creation command creates, for the commands that start a draft of a chosen type.
pub(crate) fn creates(command: &str) -> Option<&'static str> {
    SLASH.iter().find(|entry| entry.0 == command).map(|entry| entry.4)
}

/// A draft of what a creation command makes: a heading is a text draft that starts with its marker.
pub(crate) fn draft_of(creates: &str) -> Value {
    if creates == "heading" {
        json!({ "type": "text", "text": "# ", "caret": 2 })
    } else {
        json!({ "type": creates, "text": "", "caret": 0 })
    }
}

/// The type menu's options whose label or an alias has a word starting with `query`, the text after the slash.
pub fn slash_options(query: &str) -> Vec<Value> {
    let typed = query.to_lowercase();
    SLASH
        .iter()
        .filter(|(_, label, _, aliases, _)| format!("{label} {aliases}").to_lowercase().split(' ').any(|word| word.starts_with(&typed)))
        .map(|(id, label, hint, aliases, creates)| {
            let mut option = json!({ "id": id, "label": label, "hint": hint, "aliases": aliases, "creates": creates });
            option.as_object_mut().unwrap().extend(draft_of(creates).as_object().unwrap().clone());
            option
        })
        .collect()
}

/// The type menu's filter (NEW-05) while an empty text's editor holds a `/` typed at its start: what is before the caret
/// is `/` and a filter without spaces, and only whitespace is after it. None when the menu does not apply.
pub fn slash_query(before: &str, after: &str) -> Option<String> {
    let query = before.strip_prefix('/')?;
    (!query.contains(js_space) && after.chars().all(js_space)).then(|| query.to_string())
}

/// A heading's level and text (`parseDirectoryText`): the whole text is one line of up to six `#`, then optional space and the title.
fn parse_heading(raw: &str) -> Option<String> {
    let marks = raw.chars().take_while(|c| *c == '#').count();
    if !(1..=6).contains(&marks) {
        return None;
    }
    let rest = &raw[marks..];
    if rest.is_empty() {
        return Some(String::new());
    }
    let title = rest.trim_start_matches(|c: char| js_space(c) && c != '\n' && c != '\r');
    if title.len() == rest.len() || title.contains(['\n', '\r']) {
        return None;
    }
    Some(title.trim_end_matches(js_space).to_string())
}

/// Turn into heading, or back into text: the text item's new raw text.
fn turn_into(raw: &str, heading: bool) -> String {
    if heading {
        let marks = raw.chars().take_while(|c| *c == '#').count();
        let spaces = raw[marks..].len() - raw[marks..].trim_start_matches(js_space).len();
        let bare = if (1..=6).contains(&marks) && spaces > 0 { &raw[marks + spaces..] } else { raw };
        return format!("# {bare}");
    }
    parse_heading(raw).unwrap_or_else(|| raw.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "event")]
enum Event {
    Type { draft: Draft, text: String },
    Retype { draft: Draft, #[serde(rename = "type")] kind: String, text: String },
    Enter { draft: Draft, caret: usize, next_id: String },
    Exit { draft: Draft },
    Backspace { draft: Draft },
    Choice { draft: Draft },
    #[serde(rename = "enter-text-item")]
    EnterTextItem { edit: TextItemEdit, text: String, caret: usize },
    Rename { target: RenameTarget, saved_path: String, above: bool },
    Place { lines: Vec<RowLine>, drafts: Vec<Placed>, page_path: String, grouped: bool },
    Slash { query: String },
    #[serde(rename = "slash-query")]
    SlashQuery { before: String, after: String },
    #[serde(rename = "draft-of")]
    DraftOf { creates: String },
    #[serde(rename = "turn-into")]
    TurnInto { text: String, heading: bool },
    #[serde(rename = "heading-level")]
    HeadingLevel { text: String },
}

/// One draft event or creation rule, as JSON in and out; `event` names it (see `Event`).
pub fn run(request: &str) -> Result<String, String> {
    let event: Event = serde_json::from_str(request).map_err(|error| error.to_string())?;
    let answer = match event {
        Event::Type { draft, text } => json!(type_draft(draft, &text)),
        Event::Retype { draft, kind, text } => json!(retype_draft(draft, &kind, &text)),
        Event::Enter { draft, caret, next_id } => enter_draft(draft, caret, &next_id),
        Event::Exit { draft } => exit_draft(draft),
        Event::Backspace { draft } => backspace_draft(draft),
        Event::Choice { draft } => replacement_choice(&draft).unwrap_or(Value::Null),
        Event::EnterTextItem { edit, text, caret } => enter_text_item(&edit, &text, caret),
        Event::Rename { target, saved_path, above } => rename_continuation(&target, &saved_path, above),
        Event::Place { lines, drafts, page_path, grouped } => place_drafts(&lines, &drafts, &page_path, grouped),
        Event::Slash { query } => Value::Array(slash_options(&query)),
        Event::SlashQuery { before, after } => json!(slash_query(&before, &after)),
        Event::DraftOf { creates } => draft_of(&creates),
        Event::TurnInto { text, heading } => Value::String(turn_into(&text, heading)),
        Event::HeadingLevel { text } => json!(heading_level(&text)),
    };
    serde_json::to_string(&answer).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft(kind: &str) -> Draft {
        serde_json::from_value(json!({ "id": "d1", "anchor": { "directoryPath": "", "position": "below" }, "depth": 0, "type": kind, "text": "" })).unwrap()
    }

    #[test]
    fn the_type_menu_filters_only_while_the_slash_leads_an_empty_text() {
        assert_eq!(slash_query("/to", ""), Some("to".into()));
        assert_eq!(slash_query("/", "  "), Some("".into()));
        assert_eq!(slash_query("/to do", ""), None);
        assert_eq!(slash_query("/to", " x"), None);
        assert_eq!(slash_query("a/", ""), None);
    }

    #[test]
    fn typed_prefixes_change_a_draft_s_type_and_backspace_restores_them() {
        let todo = type_draft(draft("text"), "[ ] buy milk");
        assert_eq!((todo.kind.as_str(), todo.text.as_str(), todo.prefix.as_deref()), ("todo", "buy milk", Some("[ ] ")));
        assert_eq!(type_draft(draft("text"), "> ").kind, "folder");
        assert_eq!(type_draft(draft("todo"), "## test").kind, "text");
        let back = backspace_draft(type_draft(draft("text"), "[] "));
        assert_eq!((back["draft"]["type"].as_str(), back["draft"]["text"].as_str()), (Some("text"), Some("[] ")));
    }

    #[test]
    fn a_heading_marker_and_its_space_leave_the_field_and_come_back_with_backspace_or_a_save() {
        let heading = type_draft(draft("text"), "## side");
        assert_eq!((heading.kind.as_str(), heading.text.as_str(), heading.prefix.as_deref(), draft_heading_level(&heading)), ("text", "side", Some("## "), Some(2)));
        assert_eq!(type_draft(draft("text"), "##").prefix, None);
        assert_eq!(type_draft(draft("todo"), "# test").prefix.as_deref(), Some("# "));
        assert_eq!(type_draft(draft("text"), "[] x").kind, "todo");
        assert_eq!(type_draft(heading.clone(), "[] side").kind, "text");
        assert_eq!(retype_draft(draft("text"), "text", "# ").prefix.as_deref(), Some("# "));
        assert_eq!(caret_after_typing("side", "## side"), 3);
        assert_eq!(caret_after_typing("", "## "), 3);

        let back = backspace_draft(type_draft(draft("text"), "## "));
        assert_eq!((back["draft"]["text"].as_str(), back["draft"]["prefix"].as_str(), back["caret"].as_u64()), (Some("## "), None, Some(3)));
        let back = backspace_draft(heading.clone());
        assert_eq!((back["draft"]["text"].as_str(), back["caret"].as_u64()), (Some("## side"), Some(3)));

        let left = exit_draft(heading.clone());
        assert_eq!((left["kind"].as_str(), left["submit"]["text"].as_str(), left["submit"]["prefix"].as_str()), (Some("submit"), Some("## side"), None));
        assert_eq!(exit_draft(type_draft(draft("text"), "## "))["submit"]["text"].as_str(), Some(""));
        let empty = enter_draft(type_draft(draft("text"), "## "), 0, "d2");
        assert_eq!((empty["kind"].as_str(), empty["draft"]["prefix"].as_str(), empty["caret"].as_u64()), (Some("edit"), Some("## "), Some(0)));
        let split = enter_draft(heading, 2, "d2");
        assert_eq!((split["submit"]["text"].as_str(), split["next"]["prefix"].as_str(), split["next"]["text"].as_str(), split["caret"].as_u64()), (Some("## si"), Some("## "), Some("de"), Some(0)));
    }
}
