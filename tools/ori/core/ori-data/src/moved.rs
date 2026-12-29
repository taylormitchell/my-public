//! From workspace schema 5 todos are `.todo.md` files that the Todo app owns, and Ori never writes an old-format one (a
//! directory whose metadata has type todo) again. It still reads them and moves them to trash. Every check here passes
//! below schema 5.

use crate::engine::{io, join, parse_metadata};
use crate::model::*;
use crate::text::{comment_directory_path, is_comment_path};
use crate::mutations::is_directory_metadata_path;
use crate::Engine;
use std::fs;
use std::path::Path;

pub(crate) const TODOS_MOVED_SCHEMA_VERSION: u64 = 5;

pub(crate) fn todos_moved_error() -> Error {
    Error::Conflict("Todos have moved to the Todo app (todo.taylors.tech), so Ori can't change them.".into())
}

fn is_todo(metadata: &[u8]) -> bool {
    parse_metadata(metadata, Path::new("")).is_ok_and(|fields| fields.get("type").is_some_and(|kind| kind == "todo"))
}

impl Engine {
    pub(crate) fn todos_moved(&self) -> bool {
        self.settings().todos_moved
    }

    /// Refuses writing `content` to `path` when that writes an old-format todo.
    pub(crate) fn refuse_todo_write(&self, path: &str, content: &[u8]) -> Result<()> {
        if self.todos_moved() && is_directory_metadata_path(path) && is_todo(content) {
            return Err(todos_moved_error());
        }
        Ok(())
    }

    pub(crate) fn is_moved_todo(&self, directory: &Path) -> bool {
        self.todos_moved() && self.metadata_fields(directory).get("type").is_some_and(|kind| kind == "todo")
    }

    /// Refuses a change inside an old-format todo: a new entry or comment in it, or a write to a todo a row stands for.
    pub(crate) fn refuse_in_todo(&self, directory: &Path) -> Result<()> {
        if self.is_moved_todo(directory) {
            return Err(todos_moved_error());
        }
        Ok(())
    }

    /// A reference rewrite of an old todo or of one of its comments, which a move leaves as it is.
    pub(crate) fn writes_in_todo(&self, path: &str, content: &str) -> bool {
        self.refuse_todo_write(path, content.as_bytes()).is_err() || is_comment_path(path) && self.is_moved_todo(&self.absolute(comment_directory_path(path)))
    }

    /// What a batch asks before its first move, so a refused one leaves no other row moved.
    pub(crate) fn refuse_move_into(&self, path: &str, parent: &str) -> Result<()> {
        if crate::mutations::parent_item_path(path) == parent {
            return Ok(());
        }
        self.refuse_arrival(&self.absolute(path), &join(parent, crate::mutations::basename(path)))
    }

    /// Refuses putting what `source` holds at `destination` when that makes an old-format todo appear there.
    pub(crate) fn refuse_arrival(&self, source: &Path, destination: &str) -> Result<()> {
        if !self.todos_moved() {
            return Ok(());
        }
        let Ok(stat) = fs::symlink_metadata(source) else { return Ok(()) };
        if stat.is_dir() {
            for entry in fs::read_dir(source).map_err(io)? {
                let entry = entry.map_err(io)?;
                let name = entry.file_name().to_string_lossy().to_string();
                if name != ".git" && name != "node_modules" {
                    self.refuse_arrival(&entry.path(), &join(destination, &name))?;
                }
            }
            return Ok(());
        }
        if stat.is_file() && is_directory_metadata_path(destination) {
            self.refuse_todo_write(destination, &fs::read(source).map_err(io)?)?;
        }
        Ok(())
    }
}
