//! Structural writes the routes compose from the others: moving entries and leaving links behind, moving and linking in one
//! drop, setting a directory's order, retargeting a symlink, shifting text items, heading-link files and captured targets.

use super::ops::PasteItem;
use super::*;
use sha2::{Digest, Sha256};
use std::collections::HashSet;

/// What a client captured about an entry before asking to remove it, so a removal can refuse a different entry at the path.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturedTarget {
    pub path: String,
    pub entry_kind: EntryKind,
    #[serde(rename = "type")]
    pub item_type: String,
    pub todo_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IndentDirection {
    Indent,
    Outdent,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShiftEntry {
    pub path: String,
    pub expected_hash: String,
}

fn unique(paths: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    paths.iter().filter(|path| seen.insert((*path).clone())).cloned().collect()
}

/// `encodeURIComponent`.
fn encode_component(text: &str) -> String {
    let mut encoded = String::new();
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

fn indent_line(line: &str) -> Option<String> {
    let heading = regex::Regex::new(r"^#{1,5}\s").unwrap();
    if line.trim().is_empty() || regex::Regex::new(r"^#{6,}\s").unwrap().is_match(line) {
        return None;
    }
    if heading.is_match(line) {
        return Some(format!("#{line}"));
    }
    if regex::Regex::new(r"^\s*-(?:\s|$)").unwrap().is_match(line) {
        return Some(format!("  {line}"));
    }
    let leading = line.len() - line.trim_start().len();
    Some(format!("{}- {}", &line[..leading], &line[leading..]))
}

fn outdent_line(line: &str) -> Option<String> {
    if let Some(captures) = regex::Regex::new(r"^(#+)\s").unwrap().captures(line) {
        return Some(line[if captures[1].len() == 1 { 2 } else { 1 }..].to_string());
    }
    if let Some(captures) = regex::Regex::new(r"^(\s*)-(\s|$)").unwrap().captures(line) {
        let indentation = captures[1].len();
        let cut = if indentation > 0 { indentation.min(2) } else { 1 + captures[2].len() };
        return Some(line[cut.min(line.len())..].to_string());
    }
    let leading = line.len() - line.trim_start_matches(' ').len();
    (leading > 0).then(|| line[leading.min(2)..].to_string())
}

/// `shiftTextItem`: every line indented or outdented one level, or `None` when no line changes.
fn shift_text_item(value: &str, direction: IndentDirection) -> Option<String> {
    let mut changed = 0;
    let lines: Vec<String> = value
        .split('\n')
        .map(|line| match if direction == IndentDirection::Indent { indent_line(line) } else { outdent_line(line) } {
            Some(next) => {
                changed += 1;
                next
            }
            None => line.to_string(),
        })
        .collect();
    (changed > 0).then(|| lines.join("\n"))
}

impl Engine {
    /// The text item path of a heading of a directory, named by its path or its text, with or without the `#` markers.
    pub fn resolve_heading(&self, parent_path: &str, heading: &str) -> Result<String> {
        use crate::text::{parse_directory_text, DirectoryText};
        let headings: Vec<(String, String)> = self
            .list(parent_path, true)?
            .entries
            .into_iter()
            .filter(|entry| !entry.is_result)
            .filter_map(|entry| match parse_directory_text(entry.raw_text.as_deref()?) {
                DirectoryText::Heading { text, .. } => Some((entry.item.path, text)),
                DirectoryText::Text => None,
            })
            .collect();
        let wanted = heading.trim();
        let text = match parse_directory_text(wanted) {
            DirectoryText::Heading { text, .. } => text,
            DirectoryText::Text => wanted.to_string(),
        }
        .to_lowercase();
        let matches: Vec<&(String, String)> = match headings.iter().find(|(path, _)| path == wanted) {
            Some(found) => vec![found],
            None => headings.iter().filter(|(_, label)| label.to_lowercase() == text).collect(),
        };
        let shown = if parent_path.is_empty() { "." } else { parent_path };
        match matches.as_slice() {
            [] => Err(invalid(format!("No heading \"{wanted}\" in {shown}. Headings: {}", if headings.is_empty() { "none".to_string() } else { headings.iter().map(|(_, label)| label.as_str()).collect::<Vec<_>>().join(", ") }))),
            [(path, _)] => Ok(path.clone()),
            many => Err(invalid(format!("Heading \"{wanted}\" is ambiguous in {shown}; pass its text item path: {}", many.iter().map(|(path, _)| path.as_str()).collect::<Vec<_>>().join(", ")))),
        }
    }

    /// Whether this is a Markdown file shown as content, so text commands apply to it.
    pub(crate) fn shows_content(&self, item: &Item) -> bool {
        if item.entry_kind != EntryKind::File || !item.name.to_lowercase().ends_with(".md") {
            return false;
        }
        let Ok((metadata, _)) = self.container_metadata(&self.absolute(parent_item_path(&item.path))) else { return false };
        let (default, items) = display_of(&metadata);
        items.iter().find(|(name, _)| *name == item.name).map(|(_, value)| *value).or(default) == Some(ItemDisplay::Content)
    }

    /// A link file for a heading of a directory's text items; returns its name.
    pub(crate) fn install_heading_link(&self, parent: &Path, entry_path: &str, directory_path: &str) -> Result<String> {
        let target = self.backed(entry_path)?;
        if target.as_ref().is_none_or(|target| !self.shows_content(&target.item)) || parent_item_path(entry_path) != directory_path {
            return Err(invalid(format!("Heading link target is unavailable: {entry_path}")));
        }
        let requested = regex::Regex::new(r"(?i)\.md$").unwrap().replace(basename(entry_path), ".uri").into_owned();
        let directory = directory_path.split('/').map(encode_component).collect::<Vec<_>>().join("/");
        let uri = format!("ori:/{directory}#{}\n", encode_component(entry_path));
        for copy in 1..=10_000 {
            let name = numbered_name(&requested, copy, true);
            match self.create_file(&parent.join(&name), uri.as_bytes()) {
                Ok(()) => return Ok(name),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(io(error)),
            }
        }
        Err(invalid(format!("Could not allocate a unique name for: {requested}")))
    }

    /// Refuses a removal whose entries are not the ones the client captured.
    pub(crate) fn check_targets(&self, paths: &[String], targets: &[CapturedTarget]) -> Result<()> {
        for path in unique(paths) {
            let item = self.backed(&path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {path}")))?.item;
            let target = targets.iter().find(|target| target.path == path).ok_or_else(|| invalid(format!("/{path} was not captured")))?;
            if item.entry_kind != target.entry_kind || item.item_type != target.item_type {
                return Err(invalid(format!("/{path} changed kind or location")));
            }
            if target.todo_id.is_some() && item.frontmatter.get("id").and_then(Value::as_str) != target.todo_id.as_deref() {
                return Err(invalid(format!("/{path} is no longer the same todo")));
            }
        }
        Ok(())
    }

    /// Moves entries and leaves a link at each one's old place, in the run of siblings it sat in.
    pub fn move_and_leave_links(&self, paths: &[String], parent_path: &str, placement: &Placement, lookup: &dyn ReferenceLookup) -> Result<Vec<Outcome>> {
        let selected = unique(paths);
        let mut parents: Vec<String> = vec![];
        for path in &selected {
            let parent = parent_item_path(path).to_string();
            if !parents.contains(&parent) {
                parents.push(parent);
            }
        }
        let mut runs: Vec<(String, Vec<String>, Option<String>)> = vec![];
        for parent in &parents {
            let mut run: Vec<String> = vec![];
            for sibling in self.child_placements(parent)? {
                if selected.contains(&sibling) {
                    run.push(sibling);
                } else if !run.is_empty() {
                    runs.push((parent.clone(), std::mem::take(&mut run), Some(sibling)));
                }
            }
            if !run.is_empty() {
                runs.push((parent.clone(), run, None));
            }
        }
        for parent in &parents {
            self.refuse_in_todo(&self.absolute(parent))?;
        }
        let moved = self.move_many(&selected, parent_path, placement, lookup)?;
        for (parent, run, next) in runs {
            let (mut relative_to, mut position) = match next {
                Some(next) => (Some(next), Position::Above),
                None => (None, Position::End),
            };
            for old_path in run {
                let Some(target) = moved.iter().find(|outcome| outcome.old_path.as_deref() == Some(&old_path)).and_then(|outcome| outcome.item.as_ref()) else { continue };
                let name = basename(&old_path).to_string();
                let link: CreateInput = serde_json::from_value(serde_json::json!({
                    "parentPath": parent, "title": name, "name": name, "type": "symlink", "targetPath": target.path,
                    "relativeTo": relative_to, "position": position, "exactName": true, "strictName": true,
                }))
                .map_err(|error| invalid(error.to_string()))?;
                relative_to = Some(self.create(link)?.path);
                position = Position::Below;
            }
        }
        Ok(moved)
    }

    /// Moves some entries and links others in one drop, together in the order given.
    pub fn move_and_link(&self, parent_path: &str, items: &[PasteItem], placement: &Placement, lookup: &dyn ReferenceLookup) -> Result<(Vec<Outcome>, Vec<Item>)> {
        let (mut moved, mut linked) = (vec![], vec![]);
        let mut current = Placement { relative_to: placement.relative_to.clone(), position: Some(placement.position.unwrap_or(Position::End)) };
        let is_move = |item: &PasteItem| item.kind.as_deref() == Some("move");
        for path in items.iter().filter(|item| is_move(item)).filter_map(|item| item.path.as_deref()) {
            self.refuse_move_into(path, parent_path)?;
        }
        let mut index = 0;
        while index < items.len() {
            let moving = is_move(&items[index]);
            let start = index;
            while index < items.len() && is_move(&items[index]) == moving {
                index += 1;
            }
            let run = &items[start..index];
            let placed: Vec<Item> = if moving {
                let paths: Vec<String> = run.iter().filter_map(|item| item.path.clone()).collect();
                let results = self.move_many(&paths, parent_path, &current, lookup)?;
                let placed = results.iter().filter_map(|outcome| outcome.item.clone()).collect();
                moved.extend(results);
                placed
            } else {
                let placed = self.paste_many(parent_path, run, &current)?;
                linked.extend(placed.clone());
                placed
            };
            if let Some(last) = placed.last() {
                current = Placement { relative_to: Some(last.path.clone()), position: Some(Position::Below) };
            }
        }
        Ok((moved, linked))
    }

    /// Sets the order of a directory's own entries, keeping the slots of a query's results where they are.
    pub fn set_directory_order(&self, path: &str, ordered_paths: &[String]) -> Result<()> {
        let path = normalize(path)?;
        let host = self.backed(&path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {path}")))?;
        if host.item.entry_kind != EntryKind::Directory {
            return Err(invalid(format!("Item is not a directory: {path}")));
        }
        let children = self.child_placements(&path)?;
        if unique(ordered_paths).len() != ordered_paths.len() || ordered_paths.iter().any(|item| !children.contains(item)) {
            return Err(invalid("Invalid directory order"));
        }
        let visible: Vec<String> = ordered_paths.iter().map(|item| basename(item).to_string()).collect();
        let omitted = children.iter().map(|child| basename(child).to_string()).filter(|name| !visible.contains(name));
        let own: Vec<String> = visible.iter().cloned().chain(omitted.collect::<Vec<_>>()).collect();
        self.update_container_metadata(&path, |metadata| {
            let mut index = 0;
            let mut order: Vec<String> = vec![];
            for key in string_array(metadata.get("order")) {
                if key.starts_with('/') {
                    order.push(key);
                } else if let Some(name) = own.get(index) {
                    order.push(name.clone());
                    index += 1;
                }
            }
            order.extend(own[index.min(own.len())..].iter().cloned());
            set_order(metadata, order);
        })
    }

    /// Points a symlink at another entry; a link that already points there is left alone.
    pub fn retarget_symlink(&self, path: &str, target_path: &str) -> Result<Item> {
        let path = normalize(path)?;
        let target_path = normalize(target_path)?;
        let link = self.backed(&path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {path}")))?;
        if link.item.entry_kind != EntryKind::Symlink {
            return Err(invalid(format!("Item is not a symlink: {path}")));
        }
        let target = self.backed(&target_path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {target_path}")))?;
        let original = fs::read_link(&link.absolute).map_err(io)?.to_string_lossy().to_string();
        let relative = pathdiff_relative(&self.absolute(parent_item_path(&link.item.path)), &self.absolute(&target.item.path));
        let next = if relative.is_empty() { ".".to_string() } else { relative };
        if original != next {
            self.replace_symlink(&link.absolute, &next)?;
        }
        self.get(&path)
    }

    /// Indents or outdents text items; each entry carries the hash of the content the client saw.
    pub fn shift_many(&self, entries: &[ShiftEntry], direction: IndentDirection) -> Result<Value> {
        let (mut changed, mut skipped, mut failures) = (vec![], vec![], vec![]);
        let mut seen = HashSet::new();
        for entry in entries.iter().filter(|entry| seen.insert(entry.path.clone())) {
            let outcome = (|| -> Result<Option<bool>> {
                let backed = self.backed(&entry.path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {}", entry.path)))?;
                let Some(source) = backed.source.clone().filter(|_| self.shows_content(&backed.item)) else { return Err(invalid("Entry is no longer a text item")) };
                let bytes = fs::read(&source).map_err(io)?;
                if format!("{:x}", Sha256::digest(&bytes)) != entry.expected_hash {
                    return Err(invalid("Text item changed elsewhere"));
                }
                let text = String::from_utf8_lossy(&bytes).replace("\r\n", "\n").replace('\r', "\n");
                let Some(shifted) = shift_text_item(text.strip_suffix('\n').unwrap_or(&text), direction) else { return Ok(None) };
                self.write_file(&entry.path, &shifted, Some(&entry.expected_hash))?;
                Ok(Some(true))
            })();
            match outcome {
                Ok(Some(_)) => changed.push(entry.path.clone()),
                Ok(None) => skipped.push(entry.path.clone()),
                Err(error) => failures.push(serde_json::json!({ "path": entry.path, "error": error.to_string() })),
            }
        }
        Ok(serde_json::json!({ "changedPaths": changed, "skippedPaths": skipped, "failures": failures, "changedCount": changed.len(), "skippedCount": skipped.len() }))
    }
}
