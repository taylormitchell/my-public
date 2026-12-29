//! The write layer. Every mutation touches the disk through these methods: write a file, create a directory, rename, remove,
//! symlink. While a mutation runs (`Engine::apply`), the layer records the workspace paths it changed, so the engine can refresh
//! its index, and a journal of what each write replaced, from which the undo history's effects are built. Writes inside
//! `.ori/trash`, `.ori/trash-records` and `.ori/cache` are never effects: the trash code marks entries that vanish or appear.

use super::*;
use std::collections::BTreeSet;

/// One thing a mutation did that Undo can reverse. Each variant names what happened; `history.rs` reverses it with a
/// compare-and-set (the target must still be as the mutation left it) and returns the effect that reapplies it.
#[derive(Debug, Clone, PartialEq)]
pub enum Effect {
    /// An entry came into being at `path`, new or restored from trash (`trash_id`). `shape` is its kind (and a todo's id), `signature` the stat fingerprint of what it holds, so Undo can tell it was edited since.
    Appeared { path: String, shape: String, signature: String, trash_id: Option<String> },
    /// The entry at `path` went to trash under `id`; `link` is the raw target if it was a symlink, which a restore sets again.
    Vanished { id: String, path: String, link: Option<String> },
    /// An entry moved; `link` is the raw target a symlink had at `from`.
    Moved { from: String, to: String, link: Option<String> },
    /// A file's bytes (`None` is absent) other than directory metadata; `reference` is true for a source the mutation rewrote to follow a move or rename.
    File { path: String, before: Option<Vec<u8>>, after: Option<Vec<u8>>, reference: bool },
    /// A directory's metadata file, reversed one key at a time when something else changed other keys since. `placed` names the entries the mutation put in a position of its `order` (a creation, move or reorder), which Undo puts back by their neighbours.
    Meta { path: String, before: Option<Vec<u8>>, after: Option<Vec<u8>>, placed: Vec<String> },
    Link { path: String, before: Option<String>, after: Option<String> },
    /// A directory that is not an entry, such as `.ori/comments`; `created` false means it was removed.
    Dir { path: String, created: bool },
}

impl Effect {
    pub(crate) fn is_structural(&self) -> bool {
        matches!(self, Effect::Appeared { .. } | Effect::Vanished { .. } | Effect::Moved { .. })
    }

    fn path(&self) -> &str {
        match self {
            Effect::Appeared { path, .. } | Effect::Vanished { path, .. } | Effect::File { path, .. } | Effect::Meta { path, .. } | Effect::Link { path, .. } | Effect::Dir { path, .. } => path,
            Effect::Moved { to, .. } => to,
        }
    }
}

enum Journal {
    File { path: String, before: Option<Vec<u8>>, after: Option<Vec<u8>> },
    Link { path: String, before: Option<String>, after: Option<String> },
    Dir { path: String, created: bool },
    Created { path: String, directory: bool },
    Moved { from: String, to: String, link: Option<String> },
    Vanished { id: String, path: String, link: Option<String> },
    Appeared { path: String, trash_id: Option<String> },
}

#[derive(Default)]
pub(crate) struct Recorder {
    recording: bool,
    untracked: usize,
    paths: BTreeSet<String>,
    journal: Vec<Journal>,
    placed: Vec<(String, String)>,
    references: BTreeSet<String>,
    residual: Vec<String>,
}

/// What one mutation changed.
pub(crate) struct Recorded {
    pub paths: Vec<String>,
    pub effects: Vec<Effect>,
    /// Effects outside the workspace's content that Undo leaves, as the TypeScript history's `externalEffect`.
    pub residual: Vec<String>,
}

fn within(path: &str, parent: &str) -> bool {
    path == parent || path.strip_prefix(parent).is_some_and(|rest| rest.starts_with('/'))
}

fn internal(path: &str) -> bool {
    [".ori/trash", ".ori/trash-records", ".ori/cache"].iter().any(|store| within(path, store))
}

fn is_metadata_file(path: &str) -> bool {
    path.ends_with("/.ori.json") || path == ".ori.json" || path.ends_with("/.ori/meta.json") || path == ".ori/meta.json" || path == ".ori/settings.json"
}

fn is_entry_path(path: &str) -> bool {
    !path.is_empty() && !internal(path) && (!is_storage_path(path) || is_comment_path(path))
}

impl Engine {
    pub(crate) fn rel(&self, absolute: &Path) -> String {
        absolute.strip_prefix(&self.root).map(|path| path.to_string_lossy().to_string()).unwrap_or_default()
    }

    fn recording(&self) -> bool {
        self.recorder.lock().unwrap().recording
    }

    fn record(&self, paths: &[&str], entry: Option<Journal>) {
        let mut recorder = self.recorder.lock().unwrap();
        if !recorder.recording {
            return;
        }
        for path in paths {
            if !within(path, ".ori/cache") {
                recorder.paths.insert(path.to_string());
            }
        }
        if let Some(entry) = entry {
            if recorder.untracked == 0 {
                recorder.journal.push(entry);
            }
        }
    }

    /// Notes that the mutation rewrote `path` only to follow a move or rename.
    pub(crate) fn note_reference(&self, path: &str) {
        let mut recorder = self.recorder.lock().unwrap();
        if recorder.recording {
            recorder.references.insert(path.to_string());
        }
    }

    /// Notes that the mutation put `names` in a position of `directory`'s order.
    pub(crate) fn note_placed(&self, directory: &str, names: &[String]) {
        let mut recorder = self.recorder.lock().unwrap();
        if recorder.recording {
            recorder.placed.extend(names.iter().map(|name| (directory.to_string(), name.clone())));
        }
    }

    /// Runs writes that change files but are no step of the mutation: the comments Ori writes about assignment changes.
    pub(crate) fn untracked<T>(&self, run: impl FnOnce() -> T) -> T {
        {
            let mut recorder = self.recorder.lock().unwrap();
            recorder.untracked += 1;
            let note = "The assignment log entry remains after undo".to_string();
            if recorder.recording && !recorder.residual.contains(&note) {
                recorder.residual.push(note);
            }
        }
        let result = run();
        self.recorder.lock().unwrap().untracked -= 1;
        result
    }

    pub(crate) fn write_atomic(&self, path: &Path, content: &[u8]) -> Result<()> {
        let relative = self.rel(path);
        self.refuse_todo_write(&relative, content)?;
        let before = if self.recording() { fs::read(path).ok() } else { None };
        if let Some(parent) = path.parent() {
            self.make_dir_all(parent)?;
        }
        let temporary = path.with_file_name(format!(".{}.{}.tmp", path.file_name().unwrap().to_string_lossy(), std::process::id()));
        fs::write(&temporary, content).map_err(io)?;
        fs::rename(&temporary, path).map_err(io)?;
        let entry = (!internal(&relative)).then(|| Journal::File { path: relative.clone(), before, after: Some(content.to_vec()) });
        self.record(&[&relative], entry);
        Ok(())
    }

    pub(crate) fn make_dir_all(&self, path: &Path) -> Result<()> {
        let mut missing = vec![];
        let mut at = path;
        while fs::symlink_metadata(at).is_err() && at != self.root && at.starts_with(&self.root) {
            missing.push(at.to_path_buf());
            match at.parent() {
                Some(parent) => at = parent,
                None => break,
            }
        }
        fs::create_dir_all(path).map_err(io)?;
        for directory in missing.into_iter().rev() {
            let relative = self.rel(&directory);
            let entry = (!internal(&relative)).then(|| Journal::Dir { path: relative.clone(), created: true });
            self.record(&[&relative], entry);
        }
        Ok(())
    }

    fn created(&self, path: &Path, directory: bool) {
        let relative = self.rel(path);
        let entry = (!internal(&relative)).then(|| Journal::Created { path: relative.clone(), directory });
        self.record(&[&relative], entry);
    }

    /// Creates a file that must not exist yet.
    pub(crate) fn create_file(&self, path: &Path, content: &[u8]) -> std::io::Result<()> {
        let mut file = fs::OpenOptions::new().write(true).create_new(true).open(path)?;
        file.write_all(content)?;
        self.created(path, false);
        Ok(())
    }

    pub(crate) fn make_dir(&self, path: &Path) -> std::io::Result<()> {
        fs::create_dir(path)?;
        self.created(path, true);
        Ok(())
    }

    pub(crate) fn make_symlink(&self, target: &str, path: &Path) -> std::io::Result<()> {
        std::os::unix::fs::symlink(target, path)?;
        self.created(path, false);
        Ok(())
    }

    pub(crate) fn copy_file(&self, source: &Path, destination: &Path) -> std::io::Result<()> {
        fs::copy(source, destination)?;
        self.created(destination, false);
        Ok(())
    }

    pub(crate) fn rename_path(&self, from: &Path, to: &Path) -> Result<()> {
        fs::rename(from, to).map_err(io)?;
        let (from, to) = (self.rel(from), self.rel(to));
        let entry = (!internal(&from) && !internal(&to)).then(|| Journal::Moved { from: from.clone(), to: to.clone(), link: None });
        self.record(&[&from, &to], entry);
        Ok(())
    }

    /// A move of an entry; a symlink moved to another directory is recreated with a target relative to its new place, as `movePhysicalEntry` does.
    pub(crate) fn move_physical(&self, source: &Path, destination: &Path) -> Result<()> {
        if !fs::symlink_metadata(source).map_err(io)?.file_type().is_symlink() {
            return self.rename_path(source, destination);
        }
        let raw = fs::read_link(source).map_err(io)?;
        let target = if raw.is_absolute() { raw.clone() } else { source.parent().unwrap().join(&raw) };
        let mut resolved = PathBuf::new();
        for component in target.components() {
            match component {
                std::path::Component::ParentDir => {
                    resolved.pop();
                }
                std::path::Component::CurDir => {}
                other => resolved.push(other.as_os_str()),
            }
        }
        let relative = pathdiff_relative(destination.parent().unwrap(), &resolved);
        std::os::unix::fs::symlink(if relative.is_empty() { "." } else { &relative }, destination).map_err(io)?;
        fs::remove_file(source).map_err(io)?;
        let (from, to) = (self.rel(source), self.rel(destination));
        let entry = (!internal(&from) && !internal(&to)).then(|| Journal::Moved { from: from.clone(), to: to.clone(), link: Some(raw.to_string_lossy().to_string()) });
        self.record(&[&from, &to], entry);
        Ok(())
    }

    /// Replaces a symlink's target in place.
    pub(crate) fn replace_symlink(&self, path: &Path, target: &str) -> Result<()> {
        let relative = self.rel(path);
        let before = fs::read_link(path).ok().map(|link| link.to_string_lossy().to_string());
        let temporary = path.with_file_name(format!(".{}.{}.tmp", path.file_name().unwrap().to_string_lossy(), std::process::id()));
        let _ = fs::remove_file(&temporary);
        std::os::unix::fs::symlink(target, &temporary).map_err(io)?;
        fs::rename(&temporary, path).map_err(io)?;
        self.record(&[&relative], Some(Journal::Link { path: relative.clone(), before, after: Some(target.to_string()) }));
        Ok(())
    }

    pub(crate) fn remove_file(&self, path: &Path) -> std::io::Result<()> {
        let relative = self.rel(path);
        let entry = if !self.recording() || internal(&relative) {
            None
        } else if let Ok(link) = fs::read_link(path) {
            Some(Journal::Link { path: relative.clone(), before: Some(link.to_string_lossy().to_string()), after: None })
        } else {
            Some(Journal::File { path: relative.clone(), before: fs::read(path).ok(), after: None })
        };
        fs::remove_file(path)?;
        self.record(&[&relative], entry);
        Ok(())
    }

    pub(crate) fn remove_dir(&self, path: &Path) -> std::io::Result<()> {
        fs::remove_dir(path)?;
        let relative = self.rel(path);
        let entry = (!internal(&relative)).then(|| Journal::Dir { path: relative.clone(), created: false });
        self.record(&[&relative], entry);
        Ok(())
    }

    /// Removes a tree this mutation made (a failed copy or paste cleaning up) or one inside the trash; what was created and removed within one mutation leaves no effect.
    pub(crate) fn remove_tree(&self, path: &Path) -> std::io::Result<()> {
        let relative = self.rel(path);
        let result = if fs::symlink_metadata(path)?.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path) };
        let mut recorder = self.recorder.lock().unwrap();
        if recorder.recording {
            recorder.paths.insert(relative.clone());
            recorder.journal.retain(|entry| match entry {
                Journal::Created { path, .. } | Journal::Dir { path, .. } | Journal::File { path, .. } | Journal::Link { path, .. } => !within(path, &relative),
                Journal::Moved { to, .. } => !within(to, &relative),
                _ => true,
            });
        }
        result
    }

    pub(crate) fn mark_vanished(&self, id: &str, path: &str, link: Option<String>) {
        self.record(&[path], Some(Journal::Vanished { id: id.into(), path: path.into(), link }));
    }

    pub(crate) fn mark_appeared(&self, path: &str, trash_id: Option<&str>) {
        self.record(&[path], Some(Journal::Appeared { path: path.into(), trash_id: trash_id.map(str::to_string) }));
    }

    pub(crate) fn begin_recording(&self) {
        *self.recorder.lock().unwrap() = Recorder { recording: true, ..Recorder::default() };
    }

    pub(crate) fn end_recording(&self) -> Recorded {
        let recorder = std::mem::take(&mut *self.recorder.lock().unwrap());
        Recorded { paths: recorder.paths.into_iter().collect(), effects: self.build_effects(recorder.journal, &recorder.placed, &recorder.references), residual: recorder.residual }
    }

    /// A hash of what the entry at `path` holds: names, kinds and file bytes (size and modification time for a file over 1 MiB), leaving out its own comments, as the TypeScript `contentFingerprint` does. Empty when nothing is there.
    pub(crate) fn signature(&self, path: &str) -> String {
        use sha2::{Digest, Sha256};
        fn visit(absolute: &Path, relative: &str, hash: &mut Sha256) {
            let Ok(stat) = fs::symlink_metadata(absolute) else { return };
            hash.update(format!("{relative:?}"));
            if stat.file_type().is_symlink() {
                hash.update(format!("link{:?}", fs::read_link(absolute).unwrap_or_default()));
            } else if stat.is_dir() {
                hash.update("directory");
                let mut names: Vec<String> = fs::read_dir(absolute).map(|entries| entries.flatten().map(|entry| entry.file_name().to_string_lossy().to_string()).collect()).unwrap_or_default();
                names.sort();
                for name in names {
                    let child = if relative.is_empty() { name.clone() } else { format!("{relative}/{name}") };
                    if child == "log" || child == ".ori/comments" {
                        continue;
                    }
                    visit(&absolute.join(&name), &child, hash);
                }
            } else if stat.len() > 1 << 20 {
                hash.update(format!("large{}:{:?}", stat.len(), stat.modified().ok()));
            } else {
                hash.update(fs::read(absolute).unwrap_or_default());
            }
        }
        let absolute = self.absolute(path);
        if fs::symlink_metadata(&absolute).is_err() {
            return String::new();
        }
        let mut hash = Sha256::new();
        visit(&absolute, "", &mut hash);
        format!("{:x}", hash.finalize())
    }

    /// The kind of the entry at `path`: its type, and a todo's id.
    pub(crate) fn shape(&self, path: &str) -> Option<String> {
        let stat = fs::symlink_metadata(self.absolute(path)).ok()?;
        Some(if stat.file_type().is_symlink() {
            "link".into()
        } else if stat.is_dir() {
            match self.container_metadata(&self.absolute(path)).ok().and_then(|(metadata, _)| metadata.get("id").and_then(Value::as_str).map(str::to_string)) {
                Some(id) => format!("directory:{id}"),
                None => "directory".into(),
            }
        } else {
            "file".into()
        })
    }

    fn build_effects(&self, journal: Vec<Journal>, placed: &[(String, String)], references: &BTreeSet<String>) -> Vec<Effect> {
        enum Raw {
            Effect(Effect),
            Created(String, bool),
        }
        let mut raw = vec![];
        for entry in journal {
            raw.push(match entry {
                Journal::File { path, before: None, after } if is_comment_path(&path) && after.is_some() => Raw::Created(path, false),
                Journal::File { path, before, after } if is_metadata_file(&path) => Raw::Effect(Effect::Meta { path, before, after, placed: vec![] }),
                Journal::File { path, before, after } => Raw::Effect(Effect::File { reference: references.contains(&path), path, before, after }),
                Journal::Link { path, before, after } => Raw::Effect(Effect::Link { path, before, after }),
                Journal::Dir { path, created } => Raw::Effect(Effect::Dir { path, created }),
                Journal::Created { path, directory } => Raw::Created(path, directory),
                Journal::Moved { from, to, link } => Raw::Effect(Effect::Moved { from, to, link }),
                Journal::Vanished { id, path, link } => Raw::Effect(Effect::Vanished { id, path, link }),
                Journal::Appeared { path, trash_id } => Raw::Effect(Effect::Appeared { path, shape: String::new(), signature: String::new(), trash_id }),
            });
        }
        let appeared: Vec<String> = raw
            .iter()
            .filter_map(|item| match item {
                Raw::Created(path, _) if is_entry_path(path) => Some(path.clone()),
                Raw::Effect(Effect::Appeared { path, .. }) => Some(path.clone()),
                _ => None,
            })
            .collect();
        let under_appeared = |path: &str| appeared.iter().any(|parent| path != parent && within(path, parent));
        let mut effects: Vec<Effect> = vec![];
        for item in raw {
            let effect = match item {
                Raw::Created(path, _) if is_entry_path(&path) => {
                    if under_appeared(&path) {
                        continue;
                    }
                    Effect::Appeared { shape: self.shape(&path).unwrap_or_default(), signature: self.signature(&path), path, trash_id: None }
                }
                Raw::Created(path, true) => Effect::Dir { path, created: true },
                Raw::Created(..) => continue,
                Raw::Effect(Effect::Appeared { path, trash_id, .. }) => Effect::Appeared { shape: self.shape(&path).unwrap_or_default(), signature: self.signature(&path), path, trash_id },
                Raw::Effect(effect) => {
                    if !matches!(effect, Effect::Moved { .. } | Effect::Vanished { .. }) && under_appeared(effect.path()) {
                        continue;
                    }
                    effect
                }
            };
            let same = |other: &Effect| match (other, &effect) {
                (Effect::File { path: a, .. }, Effect::File { path: b, .. }) | (Effect::Meta { path: a, .. }, Effect::Meta { path: b, .. }) | (Effect::Link { path: a, .. }, Effect::Link { path: b, .. }) | (Effect::Dir { path: a, .. }, Effect::Dir { path: b, .. }) => a == b,
                _ => false,
            };
            match effects.iter().position(same) {
                None => effects.push(effect),
                Some(index) => {
                    let earlier = effects.remove(index);
                    match (earlier, effect) {
                        (Effect::File { before, reference, .. }, Effect::File { path, after, reference: later, .. }) => effects.push(Effect::File { path, before, after, reference: reference || later }),
                        (Effect::Meta { before, .. }, Effect::Meta { path, after, .. }) => effects.push(Effect::Meta { path, before, after, placed: vec![] }),
                        (Effect::Link { before, .. }, Effect::Link { path, after, .. }) => effects.push(Effect::Link { path, before, after }),
                        _ => {}
                    }
                }
            }
        }
        for effect in effects.iter_mut() {
            if let Effect::Meta { path, placed: names, .. } = effect {
                let directory = path.strip_suffix("/.ori/meta.json").or_else(|| path.strip_suffix("/.ori.json")).or_else(|| path.strip_suffix(".ori/meta.json").or_else(|| path.strip_suffix(".ori.json"))).unwrap_or("");
                for (parent, name) in placed {
                    if parent == directory && !names.contains(name) {
                        names.push(name.clone());
                    }
                }
            }
        }
        effects.retain(|effect| match effect {
            Effect::File { before, after, .. } | Effect::Meta { before, after, .. } => before != after,
            Effect::Link { before, after, .. } => before != after,
            _ => true,
        });
        effects
    }
}
