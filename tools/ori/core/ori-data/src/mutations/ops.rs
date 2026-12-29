//! Batch and structural writes: text items, copy and paste (including Cut), move of several entries, reorder, display and
//! file content. Each follows the TypeScript `OriMutationService` and writes the same files.

use super::*;
use sha2::{Digest, Sha256};
use std::collections::HashSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReorderHost {
    Listing,
    Query,
}

/// One clipboard entry as the paste route sends it: `{kind: "text", text}`, `{paste: "link", path, targetPath?}` or
/// `{paste: "copy", path, sourcePath?}`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasteItem {
    pub kind: Option<String>,
    pub paste: Option<String>,
    pub text: Option<String>,
    pub path: Option<String>,
    pub source_path: Option<String>,
    pub target_path: Option<String>,
    pub directory_path: Option<String>,
    pub entry_path: Option<String>,
}

const MAX_WORDS: usize = 6;
const MAX_BYTES: usize = 60;

/// A new text file's name without its extension, from its first words (MOD-07).
pub fn text_file_stem(text: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    let line = text.split('\n').find(|candidate| !candidate.trim().is_empty()).unwrap_or("");
    let title = todo_text_title(line);
    let wiki = regex::Regex::new(r"\[\[([^\]]*)\]\]").unwrap();
    let plain = wiki.replace_all(&title, |captures: &regex::Captures| {
        let path = &captures[1];
        let trimmed = path.strip_suffix('/').unwrap_or(path);
        trimmed[trimmed.rfind('/').map_or(0, |i| i + 1)..].to_string()
    });
    let normalized: String = plain.nfc().collect::<String>().to_lowercase();
    let words = regex::Regex::new(r"[\p{L}\p{M}\p{N}]+").unwrap();
    let mut stem = String::new();
    for word in words.find_iter(&normalized).take(MAX_WORDS) {
        let word = word.as_str();
        let next = if stem.is_empty() { word.to_string() } else { format!("{stem}-{word}") };
        if next.len() > MAX_BYTES {
            if stem.is_empty() {
                for character in word.chars() {
                    if stem.len() + character.len_utf8() > MAX_BYTES {
                        break;
                    }
                    stem.push(character);
                }
            }
            break;
        }
        stem = next;
    }
    if stem.is_empty() { "untitled".into() } else { stem }
}

fn todo_text_title(value: &str) -> String {
    todo_text(value).map(|(title, _)| title).unwrap_or_default()
}

/// `todoTextFromDirectoryTextItem`: the title a text item would make as a todo (list, heading and task markers dropped) and whether its task box is checked; none when nothing is left.
pub(super) fn todo_text(value: &str) -> Option<(String, bool)> {
    let task = regex::Regex::new(r"^\s*(?:[-+*]\s*)?\[([ xX]?)\]\s*").unwrap();
    let heading = regex::Regex::new(r"^\s*#{1,6}\s+").unwrap();
    let bullet = regex::Regex::new(r"^\s*[-+*](?:\s+|$)").unwrap();
    let (mut remaining, mut completed) = (value, false);
    loop {
        if let Some(found) = task.captures(remaining).filter(|found| found[0].len() > 0) {
            completed = found[1].eq_ignore_ascii_case("x");
            remaining = &remaining[found[0].len()..];
            continue;
        }
        match [&heading, &bullet].iter().find_map(|pattern| pattern.find(remaining).filter(|m| m.end() > 0).map(|m| m.end())) {
            Some(end) => remaining = &remaining[end..],
            None => break,
        }
    }
    let title = remaining.trim();
    (!title.is_empty()).then(|| (title.to_string(), completed))
}

fn text_item_storage(value: &str) -> String {
    format!("{}\n", value.replace("\r\n", "\n").replace('\r', "\n").trim_end_matches('\n'))
}

pub(super) fn place_keys(existing: Vec<String>, keys: &[String], relative_to: Option<&str>, position: Position) -> Vec<String> {
    let mut remaining: Vec<String> = existing.into_iter().filter(|entry| !keys.contains(entry)).collect();
    if position == Position::Top {
        return keys.iter().cloned().chain(remaining).collect();
    }
    let at = relative_to.filter(|_| position != Position::End).and_then(|anchor| remaining.iter().position(|entry| entry == anchor));
    match at {
        Some(index) => {
            let index = index + usize::from(position == Position::Below);
            remaining.splice(index..index, keys.iter().cloned());
        }
        None => remaining.extend(keys.iter().cloned()),
    }
    remaining
}

pub(super) fn reserve_file_name(stem: &str, extension: &str, taken: &mut HashSet<String>) -> String {
    for copy in 1.. {
        let name = format!("{stem}{}{extension}", if copy == 1 { String::new() } else { format!("-{copy}") });
        if taken.insert(name.to_lowercase()) {
            return name;
        }
    }
    unreachable!()
}

fn unique_copy_name(parent: &Path, requested: &str, file: bool) -> Result<String> {
    for copy in 1..=10_000 {
        let name = numbered_name(requested, copy, file);
        if !exists(&parent.join(&name)) {
            return Ok(name);
        }
    }
    Err(invalid(format!("Could not allocate a copy for: {requested}")))
}

fn resolve(base: &Path, relative: &Path) -> PathBuf {
    let mut resolved = PathBuf::new();
    for component in base.join(relative).components() {
        match component {
            std::path::Component::ParentDir => {
                resolved.pop();
            }
            std::path::Component::CurDir => {}
            other => resolved.push(other.as_os_str()),
        }
    }
    resolved
}

impl Engine {
fn copy_storage_entry(&self, source: &Path, destination: &Path, original: &Path) -> Result<()> {
    let stat = fs::symlink_metadata(source).map_err(io)?;
    if stat.file_type().is_symlink() {
        let target = resolve(original.parent().unwrap(), &fs::read_link(source).map_err(io)?);
        let relative = pathdiff_relative(destination.parent().unwrap(), &target);
        return self.make_symlink(if relative.is_empty() { "." } else { &relative }, destination).map_err(io);
    }
    if stat.is_dir() {
        self.make_dir(destination).map_err(io)?;
        fs::set_permissions(destination, stat.permissions()).map_err(io)?;
        let mut names: Vec<_> = fs::read_dir(source).map_err(io)?.filter_map(|e| e.ok()).map(|e| e.file_name()).collect();
        names.sort();
        for name in names {
            self.copy_storage_entry(&source.join(&name), &destination.join(&name), &original.join(&name))?;
        }
        return Ok(());
    }
    if !stat.is_file() {
        return Err(invalid(format!("Cannot copy unsupported entry: {}", source.display())));
    }
    self.copy_file(source, destination).map_err(io)
}
}

fn original_trash_path(path: &str) -> Option<String> {
    let relative = path.strip_prefix(".ori/trash/")?;
    relative.find('/').map(|index| relative[index + 1..].to_string())
}

impl Engine {
    fn regenerate_todo_ids(&self, directory: &Path) -> Result<()> {
        if !fs::symlink_metadata(directory).map_err(io)?.is_dir() {
            return Ok(());
        }
        if let Ok((mut metadata, Some(source))) = self.container_metadata(directory) {
            if metadata.get("type").and_then(Value::as_str) == Some("todo") {
                metadata.insert("id".into(), uuid::Uuid::new_v4().to_string().into());
                self.write_metadata(&source, &pretty(&metadata))?;
            }
        }
        let mut names: Vec<_> = fs::read_dir(directory).map_err(io)?.filter_map(|e| e.ok()).filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.file_name().to_string_lossy().to_string()).collect();
        names.sort();
        for name in names.into_iter().filter(|name| !is_storage_path(name)) {
            self.regenerate_todo_ids(&directory.join(name))?;
        }
        Ok(())
    }

    fn stored_entry_display(&self, path: &str) -> Option<ItemDisplay> {
        if path.starts_with(".ori/trash/") {
            return None;
        }
        self.container_metadata(&self.absolute(parent_item_path(path))).ok().and_then(|(metadata, _)| entry_display(&metadata, basename(path)))
    }

    /// Places created names together by the metadata's order and records their display overrides, as `createMany` and `pasteMany` do.
    fn place_created(&self, parent_path: &str, children: &[String], created: &[(String, Option<ItemDisplay>)], placement: &Placement) -> Result<()> {
        let relative_child = placement.relative_to.as_deref().and_then(|anchor| children.iter().find(|name| join(parent_path, name) == anchor)).cloned();
        let position = placement.position.unwrap_or(Position::End);
        let names: Vec<String> = created.iter().map(|(name, _)| name.clone()).collect();
        let paths: Vec<String> = names.iter().map(|name| join(parent_path, name)).collect();
        let query_order = self.result_anchored_order(parent_path, &paths, placement)?;
        self.note_placed(parent_path, &names);
        self.update_container_metadata(parent_path, |metadata| {
            let order = append_missing_order_entries(metadata.get("order"), children);
            for (name, display) in created {
                if let Some(display) = display {
                    with_entry_display(metadata, name, Some(*display));
                }
            }
            set_order(metadata, place_keys(order, &names, relative_child.as_deref(), position));
            if let Some(order) = query_order {
                set_order(metadata, order);
            }
        })
    }

    fn install_text_item(&self, parent: &Path, text: &str, taken: &mut HashSet<String>) -> Result<String> {
        for _ in 0..10_000 {
            let name = reserve_file_name(&text_file_stem(text), ".md", taken);
            let absolute = parent.join(&name);
            if exists(&absolute) {
                continue;
            }
            self.create_file(&absolute, text_item_storage(text).as_bytes()).map_err(io)?;
            return Ok(name);
        }
        Err(invalid("Could not allocate a unique directory text entry"))
    }

    fn taken_names(parent: &Path) -> Result<HashSet<String>> {
        Ok(fs::read_dir(parent).map_err(io)?.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_lowercase()).collect())
    }

    /// Each text becomes a Markdown file shown as content; headings are texts that start with `#`.
    pub fn create_many(&self, parent_path: &str, texts: &[String], placement: &Placement) -> Result<Vec<Item>> {
        if texts.is_empty() {
            return Err(invalid("At least one text item is required"));
        }
        let parent_path = normalize(parent_path)?;
        let parent = self.require_directory(&parent_path)?;
        let children = self.child_names(&parent_path)?;
        let mut taken = Self::taken_names(&parent)?;
        let mut names = vec![];
        for text in texts {
            names.push(self.install_text_item(&parent, text, &mut taken)?);
        }
        let created: Vec<_> = names.iter().map(|name| (name.clone(), Some(ItemDisplay::Content))).collect();
        self.place_created(&parent_path, &children, &created, placement)?;
        names.iter().map(|name| self.get(&join(&parent_path, name))).collect()
    }

    pub fn copy_item(&self, path: &str, parent_path: &str, placement: &Placement) -> Result<Item> {
        let path = normalize(path)?;
        let parent_path = normalize(parent_path)?;
        let (name, _) = self.copy_into(&path, &parent_path)?;
        self.update_child_order(&parent_path, &name, placement, self.stored_entry_display(&path))?;
        self.get(&join(&parent_path, &name))
    }

    /// Copies one entry into `parent_path` under a free name and gives copied todos fresh ids; returns the name.
    fn copy_into(&self, path: &str, parent_path: &str) -> Result<(String, PathBuf)> {
        let source = self.backed(path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {path}")))?;
        if path.is_empty() {
            return Err(invalid("Cannot copy the root item"));
        }
        let parent = self.require_directory(parent_path)?;
        let inside = parent_path == path || parent_path.starts_with(&format!("{path}/"));
        let contained = source.item.entry_kind == EntryKind::Directory && fs::canonicalize(&parent).ok().zip(fs::canonicalize(&source.absolute).ok()).is_some_and(|(parent, source)| parent.starts_with(source));
        if inside || contained {
            return Err(invalid("Cannot copy an item into itself"));
        }
        let storage = basename(&source.absolute.to_string_lossy()).to_string();
        let name = unique_copy_name(&parent, &storage, source.item.entry_kind != EntryKind::Directory)?;
        let destination = parent.join(&name);
        self.refuse_arrival(&source.absolute, &join(parent_path, &name))?;
        let original = original_trash_path(path).map(|original| self.absolute(&original)).unwrap_or_else(|| source.absolute.clone());
        let copied = self.copy_storage_entry(&source.absolute, &destination, &original).and_then(|()| self.regenerate_todo_ids(&destination));
        if let Err(error) = copied {
            let _ = self.remove_tree(&destination);
            return Err(error);
        }
        Ok((name, destination))
    }

    /// Pastes text, links and copies together; one placement orders the whole batch.
    pub fn paste_many(&self, parent_path: &str, items: &[PasteItem], placement: &Placement) -> Result<Vec<Item>> {
        if items.is_empty() {
            return Err(invalid("At least one paste entry is required"));
        }
        let parent_path = normalize(parent_path)?;
        let parent = self.require_directory(&parent_path)?;
        let children = self.child_names(&parent_path)?;
        let mut taken = Self::taken_names(&parent)?;
        let mut created: Vec<(String, Option<ItemDisplay>)> = vec![];
        let mut made: Vec<PathBuf> = vec![];
        let outcome = (|| -> Result<()> {
            for item in items {
                if item.kind.as_deref() == Some("text") {
                    let name = self.install_text_item(&parent, item.text.as_deref().unwrap_or(""), &mut taken)?;
                    made.push(parent.join(&name));
                    created.push((name, Some(ItemDisplay::Content)));
                } else if item.kind.as_deref() == Some("heading-link") {
                    let (Some(entry), Some(directory)) = (item.entry_path.as_deref(), item.directory_path.as_deref()) else { return Err(invalid("A heading link needs its directory and entry paths")) };
                    let name = self.install_heading_link(&parent, entry, directory)?;
                    made.push(parent.join(&name));
                    created.push((name, None));
                } else if item.paste.as_deref() == Some("link") {
                    let target = item.target_path.as_deref().or(item.path.as_deref()).ok_or_else(|| invalid("Symlink target is required"))?;
                    let target = normalize(target)?;
                    let backed = self.backed(&target)?.ok_or_else(|| Error::NotFound(format!("Item not found: {target}")))?;
                    let requested = target.rsplit('/').next().filter(|n| !n.is_empty()).map(str::to_string).unwrap_or_else(|| self.root().file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "workspace".into()));
                    let relative = pathdiff_relative(&parent, &self.absolute(&backed.item.path));
                    let mut linked = None;
                    for copy in 1..=10_000 {
                        let name = numbered_name(&requested, copy, true);
                        match self.make_symlink(if relative.is_empty() { "." } else { &relative }, &parent.join(&name)) {
                            Ok(()) => {
                                linked = Some(name);
                                break;
                            }
                            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                            Err(error) => return Err(io(error)),
                        }
                    }
                    let name = linked.ok_or_else(|| invalid(format!("Could not allocate a unique name for: {requested}")))?;
                    made.push(parent.join(&name));
                    created.push((name, None));
                } else {
                    let source = normalize(item.source_path.as_deref().or(item.path.as_deref()).ok_or_else(|| invalid("A path is required"))?)?;
                    let display = self.stored_entry_display(&source);
                    let (name, destination) = self.copy_into(&source, &parent_path)?;
                    made.push(destination);
                    created.push((name, display));
                }
            }
            let placement = Placement { relative_to: placement.relative_to.clone(), position: Some(if placement.position == Some(Position::Top) { Position::Top } else if placement.relative_to.is_some() { placement.position.unwrap_or(Position::End) } else { Position::End }) };
            self.place_created(&parent_path, &children, &created, &placement)
        })();
        if let Err(error) = outcome {
            for path in made.iter().rev() {
                let _ = self.remove_tree(path);
            }
            return Err(error);
        }
        created.iter().map(|(name, _)| self.get(&join(&parent_path, name))).collect()
    }

    /// Cut then paste: a trashed entry goes to `parent_path` under a free name; one already restored is copied (UND, clipboard CLP).
    pub fn paste_cut(&self, id: &str, parent_path: &str, current_path: Option<&str>, placement: &Placement, lookup: &dyn ReferenceLookup) -> Result<(String, &'static str)> {
        let mut record = self.trash_record(id)?;
        if record.state == crate::trash::TrashState::Deleted {
            return Err(Error::Conflict(format!("{} was deleted permanently", record.original_path).into()));
        }
        if record.command != "Cut" {
            return Err(Error::Conflict("This trash entry was not cut".into()));
        }
        let parent_path = normalize(parent_path)?;
        if record.state == crate::trash::TrashState::Restored {
            let is_cut_entry = |path: &str| {
                self.backed(path).ok().flatten().is_some_and(|source| {
                    source.item.entry_kind == record.entry_kind
                        && source.item.item_type == record.item_type
                        && record.todo_id.as_deref().is_none_or(|todo| source.item.frontmatter.get("id").and_then(Value::as_str) == Some(todo))
                })
            };
            let source = [current_path, record.current_path.as_deref()].into_iter().flatten().find(|path| is_cut_entry(path)).map(str::to_string).ok_or_else(|| Error::Conflict("Restored cut location unavailable".into()))?;
            if record.current_path.as_deref() != Some(&source) {
                record.current_path = Some(source.clone());
                self.save_trash_record(&record)?;
            }
            let copied = self.copy_item(&source, &parent_path, placement)?;
            return Ok((copied.path, "duplicate"));
        }
        if parent_path == record.original_path || parent_path.starts_with(&format!("{}/", record.original_path)) {
            return Err(Error::Conflict("Cannot paste a container into itself or its descendant".into()));
        }
        let name = basename(&record.original_path).to_string();
        let extension = if record.entry_kind == EntryKind::Directory { String::new() } else { extension_case(&name) };
        let mut path = join(&parent_path, &name);
        let mut number = 2;
        while exists(&self.absolute(&path)) {
            path = join(&parent_path, &format!("{}-{number}{extension}", &name[..name.len() - extension.len()]));
            number += 1;
        }
        self.restore_to(id, &path, Some(placement), lookup)?;
        Ok((path, "moved"))
    }

    /// The reverse of a Cut's paste: the restored entry goes back to its trash location.
    pub fn return_to_trash(&self, id: &str, current_path: &str, lookup: &dyn ReferenceLookup) -> Result<()> {
        self.return_to_trash_with(id, current_path, lookup, true)
    }

    /// `bookkeeping` false leaves the parent's order and the references to the history effects that recorded them.
    pub(crate) fn return_to_trash_with(&self, id: &str, current_path: &str, lookup: &dyn ReferenceLookup, bookkeeping: bool) -> Result<()> {
        let mut record = self.trash_record(id)?;
        let trash_path = record.trash_path.clone().filter(|_| record.state == crate::trash::TrashState::Restored).ok_or_else(|| Error::Conflict("Entry is no longer available in its restored location".into()))?;
        let current_path = normalize(current_path)?;
        let source = self.backed(&current_path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {current_path}")))?;
        if source.item.entry_kind != record.entry_kind || source.item.item_type != record.item_type || (record.todo_id.is_some() && source.item.frontmatter.get("id").and_then(Value::as_str) != record.todo_id.as_deref()) {
            return Err(Error::Conflict("The cut entry changed identity".into()));
        }
        let destination = self.absolute(&trash_path);
        if exists(&destination) {
            return Err(Error::Conflict("The original cut trash location is occupied".into()));
        }
        record.fingerprint = crate::trash::fingerprint(&source.absolute)?;
        record.current_path = Some(current_path.clone());
        record.state = crate::trash::TrashState::Returning;
        self.save_trash_record(&record)?;
        let parent_path = parent_item_path(&current_path).to_string();
        let siblings = self.child_names(&parent_path)?;
        let plan = if bookkeeping && record.original_path != current_path { Some(self.prepare_move(lookup, vec![PathMapping { old_path: current_path.clone(), new_path: record.original_path.clone() }])?) } else { None };
        self.make_dir_all(destination.parent().unwrap())?;
        self.rename_path(&source.absolute, &destination)?;
        self.mark_vanished(id, &current_path, fs::read_link(&destination).ok().map(|target| target.to_string_lossy().to_string()));
        if bookkeeping && !is_comment_path(&current_path) && !self.is_moved_todo(&self.absolute(&parent_path)) {
            let name = source.item.name.clone();
            self.update_container_metadata(&parent_path, |metadata| {
                with_entry_display(metadata, &name, None);
                let order = append_missing_order_entries(metadata.get("order"), &siblings).into_iter().filter(|entry| *entry != name).collect();
                set_order(metadata, order);
            })?;
        }
        if let Some(plan) = plan {
            self.apply_references(&plan)?;
        }
        record.state = crate::trash::TrashState::Trashed;
        record.current_path = None;
        self.save_trash_record(&record)
    }

    /// Moves several entries into one directory in the order given, with one reference plan for the whole batch.
    pub fn move_many(&self, paths: &[String], parent_path: &str, placement: &Placement, lookup: &dyn ReferenceLookup) -> Result<Vec<Outcome>> {
        let mut selected: Vec<String> = vec![];
        for path in paths {
            let path = normalize(path)?;
            if !selected.contains(&path) {
                selected.push(path);
            }
        }
        if selected.iter().any(|path| !path.is_empty() && selected.iter().any(|other| !other.is_empty() && other != path && path.starts_with(&format!("{other}/")))) {
            return Err(invalid("Move selection cannot include both an item and its descendant"));
        }
        let parent_path = normalize(parent_path)?;
        let parent = self.require_directory(&parent_path)?;
        let mut destinations: HashSet<PathBuf> = HashSet::new();
        let mut mappings = vec![];
        for path in &selected {
            if path.is_empty() || parent_path == *path || parent_path.starts_with(&format!("{path}/")) {
                return Err(invalid(format!("Cannot move item into itself: {path}")));
            }
            let source = self.backed(path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {path}")))?;
            let next_path = join(&parent_path, &source.item.name);
            let destination = parent.join(basename(path));
            mappings.push(PathMapping { old_path: path.clone(), new_path: next_path.clone() });
            if !destinations.insert(destination.clone()) {
                return Err(invalid(format!("Multiple items would move to: {next_path}")));
            }
            if next_path != *path && exists(&destination) {
                return Err(invalid(format!("Item already exists: {next_path}")));
            }
        }
        let plan = self.prepare_move(lookup, mappings)?;
        self.apply_sources(&plan, |staying| staying)?;
        let mut results = vec![];
        let mut current = placement.clone();
        for path in &selected {
            let (outcome, _) = self.move_one(path, &parent_path, &current, None)?;
            current = Placement { relative_to: outcome.item.as_ref().map(|item| item.path.clone()), position: Some(Position::Below) };
            results.push(outcome);
        }
        self.apply_sources(&plan, |staying| !staying)?;
        self.remap_settings(&plan.mappings)?;
        Ok(results)
    }

    fn display_kind(&self, path: &str) -> Result<(String, &'static str)> {
        let item = self.get(path)?;
        let item = if item.entry_kind == EntryKind::Symlink { item.target_path.as_deref().map(|target| self.get(target)).transpose()?.unwrap_or(item) } else { item };
        let lower = item.name.to_lowercase();
        let image = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".bmp", ".ico"].iter().any(|ext| lower.ends_with(ext));
        let kind = if item.entry_kind != EntryKind::File || item.item_type == "error" {
            None
        } else if item.item_type == "link" {
            None
        } else if lower.ends_with(".md") {
            Some("markdown")
        } else if lower.ends_with(".txt") || lower.ends_with(".text") {
            Some("text")
        } else if image {
            Some("image")
        } else {
            None
        };
        let own = self.get(path)?.name;
        kind.map(|kind| (own.clone(), kind)).ok_or_else(|| invalid(format!("{own} has only one way to show")))
    }

    /// Flips how entries show in Document, in each entry's own directory (display.set).
    pub fn set_item_display(&self, paths: &[String], display: ItemDisplay) -> Result<()> {
        let mut unique: Vec<String> = vec![];
        for path in paths {
            let path = normalize(path)?;
            if !unique.contains(&path) {
                unique.push(path);
            }
        }
        let mut parents: Vec<String> = vec![];
        for path in &unique {
            let parent = parent_item_path(path).to_string();
            if !parents.contains(&parent) {
                parents.push(parent);
            }
        }
        for parent in &parents {
            self.refuse_in_todo(&self.absolute(parent))?;
        }
        for parent in parents {
            self.require_directory(&parent)?;
            let entries: Vec<(String, &str)> = unique.iter().filter(|path| parent_item_path(path) == parent).map(|path| self.display_kind(path)).collect::<Result<_>>()?;
            self.update_container_metadata(&parent, |metadata| {
                let (default, mut items) = display_of(metadata);
                for (name, kind) in &entries {
                    items.retain(|(key, _)| key != name);
                    let fallback = if *kind == "markdown" { default.unwrap_or(ItemDisplay::File) } else { ItemDisplay::File };
                    if display != fallback {
                        items.push((name.clone(), display));
                    }
                }
                with_directory_display(metadata, default, items);
            })?;
        }
        Ok(())
    }

    /// Sets a directory's default for its Markdown files.
    pub fn set_directory_display(&self, path: &str, display: ItemDisplay) -> Result<()> {
        let path = normalize(path)?;
        self.require_directory(&path)?;
        self.update_container_metadata(&path, |metadata| {
            let (_, items) = display_of(metadata);
            let items = items.into_iter().filter(|(name, item)| !(name.to_lowercase().ends_with(".md") && *item == display)).collect();
            with_directory_display(metadata, (display == ItemDisplay::Content).then_some(display), items);
        })
    }

    /// Writes a text file's content; `expected_hash` (sha256 hex of the stored bytes) rejects a write over an outside edit.
    pub fn write_file(&self, path: &str, body: &str, expected_hash: Option<&str>) -> Result<Item> {
        let path = normalize(path)?;
        let backed = self.backed(&path)?.ok_or_else(|| Error::NotFound(format!("Item not found: {path}")))?;
        let source = backed.source.clone().filter(|_| backed.item.editable_source && backed.item.entry_kind == EntryKind::File).ok_or_else(|| invalid(format!("Item is not an editable text file: {path}")))?;
        if let Some(expected) = expected_hash {
            let hash = format!("{:x}", Sha256::digest(fs::read(&source).map_err(io)?));
            if hash != expected {
                return Err(Error::Conflict("File changed outside Ori; edit was not applied.".into()));
            }
        }
        let editor = body.replace("\r\n", "\n").replace('\r', "\n");
        let editor = editor.strip_suffix('\n').unwrap_or(&editor);
        let content_mode = self.container_metadata(&self.absolute(parent_item_path(&path))).ok().is_some_and(|(metadata, _)| {
            let (default, items) = display_of(&metadata);
            let name = &backed.item.name;
            name.to_lowercase().ends_with(".md") && items.iter().find(|(key, _)| key == name).map(|(_, value)| *value).or(default) == Some(ItemDisplay::Content)
        });
        let content = if !editor.contains('\n') && content_mode { text_item_storage(body) } else { body.to_string() };
        self.write_atomic(&source, content.as_bytes())?;
        self.get(&path)
    }
}
