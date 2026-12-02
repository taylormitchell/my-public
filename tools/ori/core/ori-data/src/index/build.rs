//! Reading the workspace into index rows: the walk that finds what is indexed, and the item and references of each path.

use super::references::{self, Reference};
use crate::engine::{is_storage_path, Engine};
use crate::model::{EntryKind, Error, Item, Result};
use crate::text::{is_comment_folder_path, is_comment_path};
use std::fs;

pub struct Prepared {
    pub path: String,
    pub item: Option<Item>,
    pub references: Vec<Reference>,
    /// A source the walk could not read; the index write refuses, as TypeScript's does, so the host shows the index as stale.
    pub unreadable: Option<String>,
}

fn join(parent: &str, name: &str) -> String {
    if parent.is_empty() { name.to_string() } else { format!("{parent}/{name}") }
}

/// Everything indexed: every entry and every comment, but no other storage.
pub fn scan(engine: &Engine) -> Result<Vec<String>> {
    scan_below(engine, "")
}

/// The indexed paths under a directory, not the directory itself.
pub fn scan_subtree(engine: &Engine, path: &str) -> Result<Vec<String>> {
    scan_below(engine, path)
}

fn scan_below(engine: &Engine, start: &str) -> Result<Vec<String>> {
    let mut found = Vec::new();
    let settings = engine.settings();
    let mut pending = vec![start.to_string()];
    while let Some(parent) = pending.pop() {
        let Ok(entries) = fs::read_dir(engine.absolute(&parent)) else { continue };
        for entry in entries.flatten() {
            let path = join(&parent, &entry.file_name().to_string_lossy());
            let Ok(kind) = entry.file_type() else { continue };
            if is_comment_path(&path) {
                if kind.is_file() && !settings.ignores(&path, false) {
                    found.push(path);
                }
            } else if is_storage_path(&path) {
                if kind.is_dir() && (path.rsplit('/').next() == Some(".ori") || is_comment_folder_path(&path)) {
                    pending.push(path);
                }
            } else if !settings.ignores(&path, kind.is_dir()) {
                if kind.is_dir() && !engine.is_nested_repository(&path) {
                    pending.push(path.clone());
                }
                found.push(path);
            }
        }
    }
    Ok(found)
}

/// The indexed path a changed path belongs to: itself, or the directory whose storage it is. None for paths that are only storage or a cache.
/// A directory's metadata file: a change to it changes the directory's own item, not the entries under it.
pub fn is_metadata_file(changed: &str) -> bool {
    changed.rsplit('/').next() == Some(".ori.json") || changed.ends_with("/.ori/meta.json") || changed.ends_with("/.ori/schema.json")
}

pub fn indexed_owner(changed: &str) -> Option<String> {
    let path = changed.strip_prefix("./").unwrap_or(changed).trim_end_matches('/');
    if path.is_empty() || path.starts_with('/') || path.split('/').any(|part| part == ".." || part.is_empty()) {
        return None;
    }
    let parent = |path: &str| path.rfind('/').map(|index| path[..index].to_string());
    if path.rsplit('/').next() == Some(".ori.json") {
        return parent(path).filter(|owner| !owner.is_empty());
    }
    if !is_storage_path(path) || is_comment_path(path) || is_comment_folder_path(path) {
        return Some(path.to_string());
    }
    let owner = path.find("/.ori/").or_else(|| path.strip_suffix("/.ori").map(str::len)).map(|index| path[..index].to_string());
    match path.rsplit_once("/.ori/") {
        Some((_, rest)) if rest == "meta.json" || rest == "schema.json" => owner.filter(|owner| !owner.is_empty()),
        Some(_) => None,
        None if path.ends_with("/.ori") => owner.filter(|owner| !owner.is_empty()),
        None => None,
    }
}

/// The indexed ancestors of a path: every directory above it, and none of the storage between.
pub fn ancestors(path: &str) -> Vec<String> {
    let mut found = Vec::new();
    let mut current = path;
    while let Some(index) = current.rfind('/') {
        current = &path[..index];
        if !is_storage_path(current) || is_comment_path(current) {
            found.push(current.to_string());
        }
    }
    found
}

fn prepare_one(engine: &Engine, path: &str) -> Prepared {
    let mut unreadable = None;
    let item = match engine.index_item(path) {
        Ok(item) => item,
        Err(Error::Io(message)) if message.contains("Permission denied") => {
            unreadable = Some(message);
            None
        }
        Err(_) => None,
    };
    let mut references = Vec::new();
    if let Some(item) = item.as_ref().filter(|item| item.entry_kind == EntryKind::File) {
        let lower = path.to_lowercase();
        if lower.ends_with(".md") || lower.ends_with(".uri") {
            match fs::read(engine.absolute(path)) {
                Ok(bytes) => {
                    let text = String::from_utf8_lossy(&bytes);
                    references = if lower.ends_with(".md") { references::markdown(path, &text) } else { references::heading_link(&text) };
                }
                Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => unreadable = Some(error.to_string()),
                Err(_) => {}
            }
        }
        let _ = item;
    }
    Prepared { path: path.to_string(), item, references, unreadable }
}

/// Reads each path's item and references, on as many threads as the machine has cores.
pub fn prepare(engine: &Engine, paths: &[String]) -> Vec<Prepared> {
    let threads = std::thread::available_parallelism().map_or(1, |count| count.get()).min(8);
    if paths.len() < 64 || threads == 1 {
        return paths.iter().map(|path| prepare_one(engine, path)).collect();
    }
    let size = paths.len().div_ceil(threads);
    std::thread::scope(|scope| {
        let workers: Vec<_> = paths.chunks(size).map(|chunk| scope.spawn(move || chunk.iter().map(|path| prepare_one(engine, path)).collect::<Vec<_>>())).collect();
        workers.into_iter().flat_map(|worker| worker.join().unwrap()).collect()
    })
}
