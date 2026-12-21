//! The opened item's header and what the sidebar shows of the workspace: the title edited in place, the todo's checkbox, the
//! metadata drawer's seam, the breadcrumbs' titles and the workspace's name, the favourites with their items, and saving
//! settings. As web's `PageHeader.tsx`, `TopBar.tsx`, `Sidebar.tsx` and `lib/favourites.ts`.

use crate::page;
use crate::tab::{Conn, Status, Tab};
use serde_json::{Value, json};

impl Conn {
    /// The root crumb: the workspace folder's name, as web's `itemLabel` of the root.
    pub fn root_label(&self) -> String {
        let name = self.root_name.borrow();
        if !name.is_empty() { return name.clone(); }
        let place = self.choice.place();
        if place.contains("://") { "Workspace".into() } else { place.rsplit('/').find(|segment| !segment.is_empty()).unwrap_or("Workspace").to_owned() }
    }

    /// A breadcrumb's label: the item's title as a build last saw it, else its file name.
    pub fn title_of(&self, path: &str) -> String {
        if path.is_empty() { return self.root_label(); }
        self.titles.borrow().get(path).cloned().unwrap_or_else(|| path.rsplit('/').next().unwrap_or(path).to_owned())
    }

    /// One of the workspace's destinations (`todoParent`, `viewParent`, `notesParent`), where `/config` names it.
    pub fn destination(&self, name: &str) -> Option<String> {
        let config = self.config.borrow();
        config["settings"][name].as_str().or(config[name].as_str()).map(str::to_owned)
    }
}

impl Tab {
    /// `/config` answered a call made when the favourites had been written `asked` times: whether agents can be assigned, the
    /// workspace's name, and the favourites and their items unless a later write has changed them since.
    pub(crate) fn configured(&mut self, config: Value, asked: u64) {
        let favourites: Vec<String> = config["favourites"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect();
        self.conn.agents.set(config["opencodeServers"].as_array().is_some_and(|servers| !servers.is_empty()));
        if let Some(root) = config["workspaceRoot"].as_str() && let Some(name) = root.rsplit('/').find(|segment| !segment.is_empty()) {
            *self.conn.root_name.borrow_mut() = name.to_owned();
        }
        *self.conn.config.borrow_mut() = config;
        if asked != self.conn.favourites_written.get() { return; }
        *self.conn.favourites.borrow_mut() = favourites.clone();
        self.load_favourites(favourites);
    }

    fn load_favourites(&mut self, paths: Vec<String>) {
        let missing: Vec<String> = paths.into_iter().filter(|path| !self.conn.favourite_items.borrow().contains_key(path)).collect();
        if missing.is_empty() { return; }
        self.run("favourites", move |worker| {
            missing.into_iter().filter_map(|path| worker.client.call("/get", json!({ "path": path })).ok().map(|item| (path, item))).collect::<Vec<_>>()
        }, |t, items, _| {
            let mut held = t.conn.favourite_items.borrow_mut();
            for (path, item) in items { held.insert(path, item); }
        });
    }

    /// Writes the favourites in a new order, or without one, as one undo step guarded by the order it read (web's
    /// `saveFavourites`); the sidebar shows the new order at once.
    pub fn save_favourites(&mut self, next: Vec<String>) {
        let previous = self.conn.favourites.replace(next.clone());
        if previous == next { return; }
        let asked = self.conn.favourites_written.get() + 1;
        self.conn.favourites_written.set(asked);
        self.run("write", move |worker| worker.client.call("/settings/update", json!({ "patch": { "favourites": next }, "expected": { "favourites": previous } })), move |t, saved, _| match saved {
            Ok(config) => t.configured(config, asked),
            Err(error) => { t.status = Status::error(error); t.connected(); }
        });
    }

    pub fn remove_favourite(&mut self, path: &str) {
        let next = self.conn.favourites.borrow().iter().filter(|candidate| *candidate != path).cloned().collect();
        self.save_favourites(next);
    }

    /// Moves a favourite one place up (-1) or down (1).
    pub fn shift_favourite(&mut self, path: &str, step: isize) {
        let mut next = self.conn.favourites.borrow().clone();
        let Some(at) = next.iter().position(|candidate| candidate == path) else { return };
        let to = at as isize + step;
        if to < 0 || to as usize >= next.len() { return; }
        next.swap(at, to as usize);
        self.save_favourites(next);
    }

    /// Writes the Settings sheet's fields, guarded by the values it started from.
    pub fn save_settings(&mut self, patch: Value, expected: Value) {
        let asked = self.conn.favourites_written.get();
        self.run("write", move |worker| -> crate::client::Result<Value> {
            let config = worker.client.call("/settings/update", json!({ "patch": patch, "expected": expected }))?;
            let _ = worker.store.set_config(&config.to_string());
            Ok(config)
        }, move |t, saved, _| match saved {
            Ok(config) => t.configured(config, asked),
            Err(error) => t.status = Status::error(error),
        });
    }

    /// A build landed: keep the titles it saw for the breadcrumbs, fetch any ancestor's not seen yet, and show the title.
    pub(crate) fn learn_titles(&mut self) {
        {
            let mut titles = self.conn.titles.borrow_mut();
            if !self.spec.path.is_empty() { titles.insert(self.spec.path.clone(), page::item_text(&self.header.item)); }
            for line in &self.lines {
                if let Some(item) = line.row.item().filter(|item| page::is_directory(item)) && let Some(target) = line.row.target() {
                    titles.insert(target, page::item_text(item));
                }
            }
        }
        self.show_title();
        let segments: Vec<&str> = self.spec.path.split('/').filter(|segment| !segment.is_empty()).collect();
        let missing: Vec<String> = (1..segments.len()).map(|n| segments[..n].join("/")).filter(|path| !self.conn.titles.borrow().contains_key(path)).collect();
        if missing.is_empty() { return; }
        self.run("titles", move |worker| {
            missing.into_iter().filter_map(|path| worker.client.call("/get", json!({ "path": path })).ok().map(|item| (path, page::item_text(&item)))).collect::<Vec<_>>()
        }, |t, titles, _| t.conn.titles.borrow_mut().extend(titles));
    }

    /// The title field shows the page's title unless it is being edited.
    pub(crate) fn show_title(&mut self) {
        let edited = self.title_shown.0 == self.spec.path && self.title.text != self.title_shown.1;
        if self.title.focused && edited { return; }
        let title = if self.spec.path.is_empty() { self.conn.root_label() } else { self.conn.title_of(&self.spec.path) };
        if self.title.text != title { self.title.replace_text(title.clone()); }
        self.title_shown = (self.spec.path.clone(), title);
        if std::mem::take(&mut self.focus_title) { self.title.focused = true; }
        if let Some(name) = self.pending_field.take() { self.edit_todo_field(true, None, &name); }
    }

    /// Renames the page's item to what its title field holds (web's `RenameField`), then follows it to its new path. Only an
    /// edit of the title this page showed renames, so a stray blur or a page change never does.
    pub fn commit_title(&mut self) {
        let text = self.title.text.replace(['\n', '\r'], " ").trim().to_owned();
        let path = self.spec.path.clone();
        let (shown_for, shown) = self.title_shown.clone();
        if path.is_empty() || shown_for != path || text == shown.trim() { return; }
        if text.is_empty() {
            self.status = Status::error("A name or title is required");
            self.title.focused = false;
            self.show_title();
            return;
        }
        self.title_shown.1 = text.clone();
        self.conn.titles.borrow_mut().insert(path.clone(), text.clone());
        let asked = path.clone();
        self.run("rename", move |worker| {
            let renamed = worker.client.rename_title(&path, &text);
            if let Ok(renamed) = &renamed { worker.alias(&path, renamed); }
            renamed.map(|renamed| (path, renamed))
        }, move |t, renamed, _| {
            match renamed {
                Ok((old, new)) if t.spec.path == old && new != old => {
                    let title = t.conn.titles.borrow_mut().remove(&old);
                    if let Some(title) = title { t.conn.titles.borrow_mut().insert(new.clone(), title); }
                    t.spec.path = new;
                }
                Ok(_) => {}
                Err(error) => { t.status = Status::error(error); t.conn.titles.borrow_mut().remove(&asked); }
            }
            t.reload();
        });
    }

    /// Whether New item can add to the page: a folder or todo, as web's `useAddTextItem`.
    pub fn can_add(&self) -> bool { self.trash.is_none() && page::is_directory(&self.header.item) && self.header.item["type"] != "error" && !self.loading }

    /// The header's checkbox: completes the opened todo, or reopens it.
    pub fn toggle_page_todo(&mut self) {
        if self.header.item["type"] != "todo" { return; }
        let done = matches!(self.header.item["frontmatter"]["status"].as_str(), Some("done" | "closed"));
        let path = self.spec.path.clone();
        self.run("complete", move |worker| worker.client.complete(&path, !done), |t, completed, _| {
            if let Err(error) = completed { t.status = Status::error(error); }
            t.reload();
        });
    }

    /// The drawer of a todo, or of a page reached through a symlink, is the shared choice of its item (default open); any other folder's is this page's own (default closed), as web's.
    pub fn metadata_open(&self) -> bool {
        if self.drawer_is_items() { self.item_metadata_open(&self.spec.path, false) } else { self.spec.metadata_flipped }
    }

    /// Whether the todo at `path` shows its metadata in its page's drawer or `inline` under its expanded row, as `ori-view` decides it for the screen.
    pub fn item_metadata_open(&self, path: &str, inline: bool) -> bool {
        ori_view::metadata_open(self.collapsed_metadata.contains(path), self.expanded_metadata.contains(path), inline)
    }

    fn drawer_is_items(&self) -> bool {
        let kind = self.header.item["type"].as_str().unwrap_or_default();
        kind == "todo" || (self.spec.route.iter().any(|level| level.crossed) && !matches!(kind, "decision" | "error"))
    }

    pub fn toggle_metadata(&mut self) {
        if self.drawer_is_items() { let path = self.spec.path.clone(); self.toggle_item_metadata(&path, false) } else { self.spec.metadata_flipped = !self.spec.metadata_flipped; }
    }

    /// Opens or closes a collapsible field: full text for a value, one row per link for Links.
    pub fn toggle_field(&mut self, key: &str) {
        if !self.spec.open_fields.remove(key) { self.spec.open_fields.insert(key.to_owned()); }
        self.reload();
    }

    /// Opens or closes one todo's metadata, from its page's drawer or `inline` under its expanded row, which every client and every place that todo shows follows.
    pub fn toggle_item_metadata(&mut self, path: &str, inline: bool) {
        let expanded = !self.item_metadata_open(path, inline);
        let (leaving, entering) = if expanded { (&mut self.collapsed_metadata, &mut self.expanded_metadata) } else { (&mut self.expanded_metadata, &mut self.collapsed_metadata) };
        leaving.remove(path);
        entering.insert(path.to_owned());
        let path = path.to_owned();
        self.run("disclose", move |worker| {
            let answer = worker.client.call("/view-state/update", json!({ "metadata": [{ "path": path, "expanded": expanded }] })).map(drop);
            worker.store.forget(&ori_store::Resource::ViewState);
            answer
        }, |tab, answer, _| {
            if let Err(error) = answer { tab.status = Status::error(error); }
        });
        self.reload();
    }
}
