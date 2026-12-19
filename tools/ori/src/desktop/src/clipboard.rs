//! The Ori clipboard (CLP-01 to CLP-09), as web's `item.copy`, `item.cut` and `item.paste*` run it: what Copy and Copy link
//! store for the rows and where a paste lands are `ori-view`'s (`View::creation`'s `clipboard` and `paste` requests); this
//! file keeps the clipboard on the workspace's connection, writes its plain text to the system clipboard, and runs the
//! writes. Cut is `/remove` with the Cut command, which keeps each entry's trash record so a paste puts it back elsewhere.

use crate::commands::{Effect, Targets};
use crate::tab::{Status, Tab};
use serde_json::{Value, json};

/// The clipboard's plain text, as web's `clipboardPlainText` (CLP-05): text as it is, a heading as its `ori:` link, an entry
/// as its repo-relative path, `.` for the workspace root.
pub fn plain_text(entries: &[Value]) -> String {
    entries.iter().map(|entry| match entry["kind"].as_str() {
        Some("text") => entry["text"].as_str().unwrap_or_default().to_owned(),
        Some("heading-link") => {
            let directory: Vec<String> = entry["directoryPath"].as_str().unwrap_or_default().split('/').map(crate::client::percent_encode).collect();
            format!("ori:/{}#{}", directory.join("/"), crate::client::percent_encode(entry["entryPath"].as_str().unwrap_or_default()))
        }
        _ => {
            let path = entry["viewPath"].as_str().or(if entry["paste"] == "link" { entry["targetPath"].as_str().or(entry["path"].as_str()) } else { entry["path"].as_str() }).unwrap_or_default();
            if path.is_empty() { ".".to_owned() } else { path.to_owned() }
        }
    }).collect::<Vec<_>>().join("\n")
}

impl Tab {
    /// Replaces the clipboard, writes its text to the system clipboard and ends the selection, so a following Paste lands at
    /// the cursor (INT-05).
    fn set_clipboard(&mut self, entries: Vec<Value>, status: String) {
        self.effects.push(Effect::Copy(plain_text(&entries)));
        *self.conn.clipboard.borrow_mut() = entries;
        self.clear_selection();
        self.status = status.into();
    }

    /// Copy, Copy link or Copy rendered text on the targets.
    pub fn copy_rows(&mut self, targets: &Targets, command: &str) {
        let (spec, keys, count, command) = (self.spec.clone(), targets.keys.clone(), targets.keys.len(), command.to_owned());
        let title = targets.uids.first().and_then(|uid| self.index_of_uid(*uid)).map(|i| self.lines[i].edit.text.clone()).filter(|title| !title.is_empty()).unwrap_or_else(|| self.title());
        let request = json!({ "kind": "clipboard", "command": command, "keys": keys });
        self.run("copy", move |worker| crate::creation::ask(worker, &spec, request), move |tab, answer, _| match answer {
            Ok(Value::Array(entries)) if !entries.is_empty() => {
                let status = match command.as_str() {
                    "item.copy-links" if count > 1 => format!("Copied {count} links"),
                    "item.copy-links" => format!("Copied link to {title}"),
                    "item.copy-rendered" if count > 1 => format!("Copied rendered text from {count} rows"),
                    "item.copy-rendered" => "Copied rendered text".to_owned(),
                    _ if count > 1 => format!("Copied {count} rows"),
                    _ => format!("Copied {title}"),
                };
                tab.set_clipboard(entries, status);
            }
            Ok(_) => tab.status = Status::error("Nothing to copy"),
            Err(error) => tab.status = Status::error(error),
        });
    }

    /// Copy path from a tab or a breadcrumb: the repo-relative path as text, `.` for the workspace root.
    pub fn copy_path(&mut self, path: &str) {
        self.effects.push(Effect::Copy(if path.is_empty() { ".".to_owned() } else { path.to_owned() }));
        self.status = "Copied path".into();
    }

    /// Cut by `ori-view`'s Delete plan (CLP-08): deleted entries go to the trash with the Cut command and the clipboard
    /// holds their records for Paste; a query match is taken off the page and the clipboard holds a link to it.
    pub fn cut_rows(&mut self, rows: Value) {
        self.clear_selection();
        let plan = rows.clone();
        self.run("cut", move |worker| worker.client.call("/view/remove", json!({ "rows": rows, "command": "Cut" })), move |tab, answer, _| {
            match answer {
                Ok(answer) => {
                    let trash_path = |path: &str| answer["results"].as_array().into_iter().flatten().chain(answer["failures"].as_array().into_iter().flatten())
                        .find(|entry| entry["path"] == path).and_then(|entry| entry["trashPath"].as_str().map(str::to_owned));
                    let entries: Vec<Value> = plan.as_array().into_iter().flatten().filter_map(|row| {
                        if let Some(path) = row["unmatch"]["path"].as_str() { return Some(json!({ "kind": "entry", "path": path, "targetPath": path, "paste": "link" })); }
                        let path = row["delete"].as_str()?;
                        let record = answer["records"].as_array().into_iter().flatten().find(|record| record["originalPath"] == path)?;
                        Some(json!({ "kind": "cut-entry", "path": path, "trashPath": trash_path(path)?, "recordId": record["id"], "groupId": record["groupId"] }))
                    }).collect();
                    let linked = plan.as_array().into_iter().flatten().any(|row| !row["unmatch"].is_null());
                    let count = entries.len();
                    let failures: Vec<String> = answer["failures"].as_array().into_iter().flatten().map(|failure| format!("{}: {}", failure["path"].as_str().unwrap_or_default(), failure["error"].as_str().unwrap_or_default())).collect();
                    if count > 0 { tab.set_clipboard(entries, String::new()); }
                    tab.status = if !failures.is_empty() { Status::error(format!("Cut {count} entries; {}", failures.join("; "))) }
                        else if linked { format!("{}; Paste places a link", answer["message"].as_str().unwrap_or("Cut")).into() }
                        else { format!("Cut {count} {}", if count == 1 { "entry" } else { "entries" }).into() };
                }
                Err(error) => tab.status = Status::error(error),
            }
            tab.reload();
        });
    }

    /// Paste or Paste as link where `ori-view` says the command puts it: cut entries back from the trash, entries and
    /// headings copied or linked through `/paste`, and text as one text item per nonblank line (BLK-13).
    pub fn paste(&mut self, targets: &Targets, command: &str) {
        let entries = self.conn.clipboard.borrow().clone();
        let link = command.contains("symlink");
        let refused = if entries.is_empty() { Some("Clipboard is empty") }
            else if link && entries.iter().any(|entry| entry["kind"] == "cut-entry") { Some("Paste as link is unavailable for cut entries") }
            else if link && entries.iter().any(|entry| entry["kind"] == "text") { Some("Paste as link is unavailable for text") }
            else { None };
        if let Some(reason) = refused { self.status = Status::error(reason); return; }
        let cut = entries.iter().all(|entry| entry["kind"] == "cut-entry");
        let (spec, keys, command) = (self.spec.clone(), targets.keys.clone(), command.to_owned());
        self.clear_selection();
        self.run("paste", move |worker| {
            let spot = crate::creation::ask(worker, &spec, json!({ "kind": "paste", "command": command, "keys": keys }))?;
            let Some(parent) = spot["directoryPath"].as_str().map(str::to_owned) else { return Err("Paste is unavailable here".to_owned()) };
            let (relative_to, position) = (spot["relativeTo"].clone(), spot["position"].as_str().unwrap_or("end").to_owned());
            if cut {
                let mut placement = json!({ "parentPath": parent });
                if let Some(path) = relative_to.as_str() { placement[if position == "above" { "beforePath" } else { "afterPath" }] = json!(path); }
                let records: Vec<Value> = entries.iter().map(|entry| json!({ "id": entry["recordId"] })).collect();
                return worker.client.call("/trash/paste-cut-many", json!({ "entries": records, "placement": placement }));
            }
            let items: Vec<Value> = entries.iter().flat_map(|entry| match entry["kind"].as_str() {
                Some("text") => entry["text"].as_str().unwrap_or_default().lines().filter(|line| !line.trim().is_empty()).map(|text| json!({ "kind": "text", "text": text })).collect(),
                Some("entry") => { let mut entry = entry.clone(); if link { entry["paste"] = json!("link"); } vec![entry] }
                _ => vec![entry.clone()],
            }).collect();
            if items.is_empty() { return Ok(Value::Null); }
            let mut body = json!({ "parentPath": parent, "position": position });
            if relative_to.is_string() { body["relativeTo"] = relative_to; }
            if items.iter().any(|item| item["kind"] != "text") {
                body["items"] = json!(items);
                return worker.client.call("/paste", body);
            }
            body["texts"] = items.iter().map(|item| item["text"].clone()).collect();
            worker.client.call("/file/create-many", body)
        }, move |tab, pasted, _| {
            match pasted {
                Ok(answer) => {
                    if cut { tab.conn.clipboard.borrow_mut().clear(); }
                    let failures: Vec<String> = answer["failures"].as_array().into_iter().flatten().map(|failure| failure["error"].as_str().unwrap_or_default().to_owned()).collect();
                    if !failures.is_empty() { tab.status = Status::error(failures.join("; ")); }
                }
                Err(error) => tab.status = Status::error(error),
            }
            tab.reload();
        });
    }
}
