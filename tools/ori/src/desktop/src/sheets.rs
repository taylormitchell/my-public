//! Sheets over the window: Workspace settings (web's `SettingsSheet.tsx`), Help (`HelpSheet.tsx`), the schedule
//! (`schedule.rs`) Message agent (`agents.rs`), and
//! Block time and Link event (`calendar.rs`), and the query and facet sheets (`queries.rs`). The sidebar's Settings
//! and the page's "…" menu open them; Escape or the scrim closes them, and Cmd-Enter saves the settings.

use crate::app::State;
use crate::look::{self, Look};
use rune::{El, TextEdit, Tx, col, el, row, text, text_input};
use serde_json::{Value, json};

/// The destinations web's settings choose, with their labels.
const DESTINATIONS: [(&str, &str); 4] = [("defaultParent", "Default destination"), ("todoParent", "Todos destination"), ("viewParent", "Saved views destination"), ("notesParent", "Notes destination")];

pub struct Settings {
    /// Each destination's path, the OpenCode servers one per line, then each text field of the form.
    pub edits: Vec<TextEdit>,
    /// The settings form (`ori_view::settings_form`): sections of fields, each with the value it holds now.
    form: Value,
    /// The toggle and choice changes made so far, as `{target, value}`; a text field's change is read from `edits` on save.
    changes: Vec<Value>,
    /// The values the sheet started from, which a save expects the workspace still to hold.
    started: Value,
}

pub enum Sheet { Settings(Settings), Help, Inspect, Schedule(Box<crate::schedule::ScheduleForm>), Message(Box<crate::agents::MessageForm>), Plugin(Box<crate::plugins::PluginForm>), Calendar(Box<crate::calendar::CalendarForm>), Query(Box<crate::queries::QueryForm>), Facets(Box<crate::queries::FacetForm>), Comment(Box<crate::comments::CommentForm>), Confirm(crate::trash::Confirm), Preview(crate::trash::Preview), Migrations(Migrations) }

/// Run migrations (web's migrations sheet in `App.tsx`): what `/migrations/preview` says is pending, and Run.
pub struct Migrations { pub tab: crate::panes::TabId, pub status: Option<Value>, pub running: bool, pub error: Option<String> }

/// The form's text fields in order; field `n`'s edit is `text_edit(n)` in `Settings::edits`.
fn text_fields(form: &Value) -> impl Iterator<Item = &Value> {
    form["sections"].as_array().into_iter().flatten().flat_map(|section| section["fields"].as_array().into_iter().flatten()).filter(|field| field["kind"] == "text")
}

fn text_edit(n: usize) -> usize { DESTINATIONS.len() + 1 + n }

impl Settings {
    pub fn new(config: &Value, plugins: &Value) -> Settings {
        let form: Value = ori_view::settings_form(&plugins.to_string(), &config["display"].to_string(), &config["integrations"].to_string()).ok().and_then(|form| serde_json::from_str(&form).ok()).unwrap_or_else(|| json!({ "sections": [] }));
        let mut edits: Vec<TextEdit> = DESTINATIONS.iter().map(|(key, _)| TextEdit::new(config[key].as_str().unwrap_or_default())).collect();
        let servers: Vec<&str> = config["opencodeServers"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        edits.push(TextEdit::new(servers.join("\n")));
        edits.extend(text_fields(&form).map(|field| TextEdit::new(field["value"].as_str().unwrap_or_default())));
        let mut started = json!({});
        for (key, _) in DESTINATIONS { started[key] = json!(config[key].as_str().unwrap_or_default()); }
        started["opencodeServers"] = json!(servers);
        Settings { edits, form, changes: Vec::new(), started }
    }

    /// The value a form field shows: its last change, else the value it holds.
    fn current(&self, field: &Value) -> Value {
        self.changes.iter().find(|change| change["target"] == field["target"]).map_or_else(|| field["value"].clone(), |change| change["value"].clone())
    }

    fn set(&mut self, target: Value, value: Value) {
        match self.changes.iter_mut().find(|change| change["target"] == target) {
            Some(change) => change["value"] = value,
            None => self.changes.push(json!({ "target": target, "value": value })),
        }
    }

    /// Every form change to save: the toggles and choices picked, and each text field whose text differs from its value.
    fn pending(&self) -> Vec<Value> {
        let mut changes = self.changes.clone();
        for (n, field) in text_fields(&self.form).enumerate() {
            let text = self.edits[text_edit(n)].text.trim();
            if text != field["value"].as_str().unwrap_or_default() { changes.push(json!({ "target": field["target"], "value": text })); }
        }
        changes
    }

    /// The `/settings/update` patch: the destinations and servers, and with any form change the `display` and `integrations` `ori_view::settings_patch` builds from it.
    pub fn patch(&self, display: &Value) -> Result<Value, String> {
        let mut patch = json!({});
        for (i, (key, _)) in DESTINATIONS.iter().enumerate() { patch[key] = json!(self.edits[i].text.trim()); }
        patch["opencodeServers"] = json!(self.edits[DESTINATIONS.len()].text.lines().map(str::trim).filter(|line| !line.is_empty()).collect::<Vec<_>>());
        let pending = self.pending();
        if !pending.is_empty() {
            let shown: Value = serde_json::from_str(&ori_view::settings_patch(&Value::Array(pending).to_string(), &display.to_string())?).map_err(|error| error.to_string())?;
            patch["display"] = shown["display"].clone();
            patch["integrations"] = shown["integrations"].clone();
        }
        Ok(patch)
    }
}

impl State {
    pub fn open_migrations(&mut self, id: crate::panes::TabId) {
        self.palette = None;
        self.sheet = Some(Sheet::Migrations(Migrations { tab: id, status: None, running: false, error: None }));
        self.act(id, |tab| { tab.blur(); tab.run("read", |worker| worker.client.call("/migrations/preview", json!({})), |tab, status, _| tab.effects.push(crate::commands::Effect::MigrationStatus(status))); });
    }

    fn run_migrations(&mut self) {
        let Some(Sheet::Migrations(migrations)) = &mut self.sheet else { return };
        if migrations.running { return; }
        migrations.running = true;
        let id = migrations.tab;
        self.act(id, |tab| tab.run("write", |worker| worker.client.call("/migrations/run", json!({ "apply": true })), |tab, result, _| match result {
            Ok(result) => {
                tab.status = format!("Migrations complete: {} records changed", result["changed"].as_u64().unwrap_or_default()).into();
                tab.effects.push(crate::commands::Effect::CloseSheet);
                tab.reload();
            }
            Err(error) => tab.effects.push(crate::commands::Effect::MigrationStatus(Err(error))),
        }));
    }

    pub fn open_settings(&mut self) {
        let Some(conn) = self.home.clone() else { return };
        let plugins = conn.client.call("/plugins/commands", json!({})).unwrap_or_default();
        self.sheet = Some(Sheet::Settings(Settings::new(&conn.config.borrow(), &plugins)));
    }

    pub fn set_setting(&mut self, target: Value, value: Value) {
        if let Some(Sheet::Settings(settings)) = &mut self.sheet { settings.set(target, value); }
    }

    fn save_settings(&mut self) {
        let Some(Sheet::Settings(settings)) = self.sheet.take() else { return };
        let display = self.home.as_ref().map_or(Value::Null, |conn| conn.config.borrow()["display"].clone());
        let expected = settings.started.clone();
        match settings.patch(&display) {
            Ok(patch) => if let Some(id) = self.active_id() { self.act(id, |tab| tab.save_settings(patch, expected)); },
            Err(error) => if let Some(id) = self.active_id() { self.act(id, |tab| tab.status = crate::tab::Status::error(error)); },
        }
    }

    pub fn sheet_edit(&mut self, i: usize) -> &mut TextEdit {
        match &mut self.sheet {
            Some(Sheet::Settings(settings)) if i < settings.edits.len() => &mut settings.edits[i],
            Some(Sheet::Schedule(form)) if i < form.edits.len() => &mut form.edits[i],
            Some(Sheet::Message(form)) => &mut form.edit,
            Some(Sheet::Plugin(form)) if i < form.fields.len() => &mut form.fields[i].edit,
            Some(Sheet::Calendar(form)) if i < form.edits.len() => &mut form.edits[i],
            Some(Sheet::Query(form)) => &mut form.edit,
            Some(Sheet::Facets(form)) => &mut form.search,
            Some(Sheet::Comment(form)) => &mut form.edit,
            _ => &mut self.scratch,
        }
    }
}

/// Settings is a popover over the sidebar's foot, above its button, as on web desktop; Help a narrow dialog at the top.
pub fn sheet(s: &State, t: &Look) -> El {
    let settings = matches!(s.sheet, Some(Sheet::Settings(_)));
    let (title, body) = match s.sheet.as_ref().unwrap() {
        Sheet::Settings(settings) => ("Workspace settings".to_owned(), settings_body(s, settings, t)),
        Sheet::Help => ("Ori help".to_owned(), help_body(t)),
        Sheet::Inspect => ("Sync and diagnostics".to_owned(), inspect_body(t)),
        Sheet::Message(form) => (form.title.clone(), crate::agents::body(form, t)),
        Sheet::Plugin(form) => (form.title.clone(), crate::plugins::body(form, t)),
        Sheet::Calendar(form) => ((if form.block { "Block time" } else { "Link event" }).to_owned(), crate::calendar::body(form, t)),
        Sheet::Schedule(form) => (if form.paths.len() > 1 { format!("Schedule {} todos", form.paths.len()) } else { "Schedule".to_owned() }, crate::schedule::body(form, t)),
        Sheet::Query(form) => (form.title(), crate::queries::query_body(form, t)),
        Sheet::Facets(form) => (form.title().to_owned(), crate::queries::facet_body(form, t)),
        Sheet::Comment(form) => (format!("Comment on {}", form.on), crate::comments::body(form, t)),
        Sheet::Confirm(confirm) => ("Delete permanently".to_owned(), crate::trash::confirm_body(confirm, t)),
        Sheet::Preview(preview) => (preview.title.clone(), crate::trash::preview_body(preview, t)),
        Sheet::Migrations(migrations) => ("Workspace migrations".to_owned(), migrations_body(migrations, t)),
    };
    let facets = matches!(s.sheet, Some(Sheet::Facets(_)));
    let width = if facets { 468.0 } else if matches!(s.sheet, Some(Sheet::Inspect)) { 560.0 } else { 288.0 };
    let footer = if settings { settings_actions(t).px(13.0).pb(12.0) } else { el() };
    let panel = col().key("sheet").w(width).shrink().min_h(0.0).max_h(if settings { 600.0 } else { 640.0 }).radius(10.0).fill(t.card).border(1.0, t.card_border)
        .shadow(10.0, 40.0, rune::Color::BLACK.alpha(if t.dark { 0.5 } else { 0.16 }))
        .child(row().w_full().px(13.0).pt(14.0).pb(8.0).child(text(title).font(look::SECTION_TITLE).color(t.text)))
        .child(if facets { body.px(13.0).pb(12.0).shrink().min_h(0.0) } else { body.px(13.0).pb(12.0).scroll(rune::ScrollSpec::default()).shrink().min_h(0.0) })
        .child(footer)
        .on_background_press(|_: &mut State| {});
    let layer = col().key("sheet-scrim").absolute(0.0, 0.0).w_full().h_full();
    let layer = if facets { layer.items_center().py(36.0) } else if settings { layer.justify_end().items_start().pl(8.0).pb(36.0) } else if matches!(s.sheet, Some(Sheet::Schedule(_) | Sheet::Message(_) | Sheet::Plugin(_) | Sheet::Calendar(_) | Sheet::Query(_) | Sheet::Facets(_) | Sheet::Comment(_) | Sheet::Confirm(_) | Sheet::Migrations(_) | Sheet::Inspect)) { layer.items_center().pt(72.0) } else { layer.items_center().py(8.0) };
    layer.child(panel).on_background_press(|s: &mut State| s.sheet = None)
}

fn keys(s: &mut State, ev: &rune::KeyEvent, tx: &mut Tx) -> bool {
    match ev.key {
        rune::Key::Escape => { s.sheet = None; tx.blur(); true }
        rune::Key::Enter if ev.mods.cmd => { s.save_settings(); tx.blur(); true }
        _ => false,
    }
}

/// The workspace this window's active tab shows (web's Backend setting), its destinations and its OpenCode servers.
fn settings_body(s: &State, settings: &Settings, t: &Look) -> El {
    let conn = s.home.as_ref().unwrap();
    let label = |label: &str| text(label.to_owned()).font(look::SMALL).color(t.text_secondary);
    let workspace = row().w_full().gap(8.0).center_y()
        .child(col().grow(1.0).shrink().min_w(0.0).child(text(conn.choice.name().to_owned()).font(look::BODY).color(t.text)).child(text(conn.choice.place()).font(look::SMALL).color(t.text_secondary).max_lines(1).truncate()))
        .child(crate::view::button("Change…", t, true).key("settings-workspace").fill(t.hover).on_press(|s: &mut State| { s.sheet = None; s.picker.open = true; s.picker.error = None; }));
    let mut body = col().w_full().gap(10.0).child(col().w_full().gap(4.0).child(label("Workspace")).child(workspace));
    let root = format!("{} (root)", conn.root_label());
    for (i, (_, name)) in DESTINATIONS.iter().enumerate() {
        let input = text_input(&settings.edits[i], look::BODY).key(format!("setting:{i}")).color(t.text).placeholder(root.clone(), t.text_secondary).single_line()
            .w_full().px(8.0).py(4.0).radius(6.0).border(1.0, t.card_border)
            .on_edit(move |s: &mut State| s.sheet_edit(i))
            .on_input_key(|s: &mut State, ev, tx| keys(s, ev, tx));
        body = body.child(col().w_full().gap(4.0).child(label(name)).child(input));
    }
    let servers = DESTINATIONS.len();
    let input = text_input(&settings.edits[servers], look::BODY).key(format!("setting:{servers}")).color(t.text).placeholder("One server URL per line", t.text_secondary)
        .w_full().min_h(48.0).px(8.0).py(4.0).radius(6.0).border(1.0, t.card_border)
        .on_edit(move |s: &mut State| s.sheet_edit(servers))
        .on_input_key(|s: &mut State, ev, tx| keys(s, ev, tx));
    body = body.child(col().w_full().gap(4.0).child(label("OpenCode servers")).child(input));
    for section in settings.form["sections"].as_array().into_iter().flatten() {
        let title = section["title"].as_str().unwrap_or_default();
        let mut fields = col().w_full().gap(8.0).child(text(title.to_owned()).key(format!("settings-section:{title}")).font(look::SECTION_TITLE).color(t.text).pt(4.0));
        for field in section["fields"].as_array().into_iter().flatten() { fields = fields.child(setting_field(settings, field, t)); }
        body = body.child(fields);
    }
    body.child(crate::view::button("Sync and diagnostics…", t, true).key("settings-inspect").fill(t.hover).on_press(|s: &mut State| s.sheet = Some(Sheet::Inspect)))
}

/// What sync is doing and has done, from the same record the `sync.*` telemetry events report, with Copy all for an agent.
fn inspect_body(t: &Look) -> El {
    let mut body = col().w_full().gap(8.0);
    body = body.child(row().w_full().justify_end()
        .child(crate::view::button("Copy all", t, true).key("inspect-copy").fill(t.hover).on_press_tx(|s: &mut State, tx: &mut Tx| { tx.copy(crate::telemetry::inspect_text()); let _ = s; })));
    for (title, rows) in crate::telemetry::inspect() {
        body = body.child(text(title.clone()).key(format!("inspect-section:{title}")).font(look::SECTION_TITLE).color(t.text).pt(6.0));
        if rows.is_empty() { body = body.child(text("Nothing yet".to_owned()).font(look::BODY).color(t.text_secondary)); }
        for (label, value) in rows {
            body = body.child(col().w_full().child(text(label).font(look::SMALL).color(t.text_secondary).wrap().w_full()).child(text(value).font(look::BODY).color(t.text).wrap().w_full()));
        }
    }
    body
}

/// Cancel and Save, pinned under the settings' scrolled fields so Save stays in view.
fn settings_actions(t: &Look) -> El {
    let action = |label: &str| text(label.to_owned()).font(look::STRONG).px(12.0).py(4.0).radius(6.0);
    row().w_full().gap(6.0).justify_end().pt(4.0)
        .child(action("Cancel").key("settings-cancel").color(t.text).border(1.0, t.card_border).hover_fill(t.hover).on_press(|s: &mut State| s.sheet = None))
        .child(action("Save").key("settings-save").color(rune::Color::WHITE).fill(t.accent).on_press(|s: &mut State| s.save_settings()))
}

/// One field of a settings form section: a toggle, a row of choices, or a text input, with its description under it.
fn setting_field(settings: &Settings, field: &Value, t: &Look) -> El {
    let target = field["target"].clone();
    let current = settings.current(field);
    let name = field["label"].as_str().unwrap_or_default().to_owned();
    let label = || text(name.clone()).font(look::SMALL).color(t.text_secondary);
    let control = match field["kind"].as_str() {
        Some("toggle") => {
            let on = current == true;
            let check = el().size(14.0, 14.0).radius(4.0).border(1.0, if on { t.accent } else { t.card_border }).fill(if on { t.accent } else { t.card });
            row().key(format!("setting-field:{target}")).w_full().gap(8.0).center_y().hover_fill(t.hover).on_press(move |s: &mut State| s.set_setting(target.clone(), json!(!on)))
                .child(check).child(text(name.clone()).font(look::BODY).color(t.text).wrap().grow(1.0).shrink())
        }
        Some("choice") => {
            let mut options = row().w_full().flex_wrap().gap(4.0);
            for option in field["options"].as_array().into_iter().flatten() {
                let (value, picked) = (option["value"].clone(), current == option["value"]);
                let target = target.clone();
                options = options.child(text(option["label"].as_str().unwrap_or_default().to_owned()).key(format!("setting-option:{target}:{value}")).font(look::SMALL).px(8.0).py(3.0).radius(6.0)
                    .color(if picked { rune::Color::WHITE } else { t.text }).fill(if picked { t.accent } else { t.hover })
                    .on_press(move |s: &mut State| s.set_setting(target.clone(), value.clone())));
            }
            col().w_full().gap(4.0).child(label()).child(options)
        }
        _ => {
            let edit = text_edit(text_fields(&settings.form).position(|candidate| candidate["target"] == target).unwrap_or_default());
            let input = text_input(&settings.edits[edit], look::BODY).key(format!("setting:{edit}")).color(t.text).single_line()
                .w_full().px(8.0).py(4.0).radius(6.0).border(1.0, t.card_border)
                .on_edit(move |s: &mut State| s.sheet_edit(edit))
                .on_input_key(|s: &mut State, ev, tx| keys(s, ev, tx));
            col().w_full().gap(4.0).child(label()).child(input)
        }
    };
    let mut block = col().w_full().gap(4.0).child(control);
    if let Some(description) = field["description"].as_str() { block = block.child(text(description.to_owned()).font(look::SMALL).color(t.text_secondary).wrap().w_full()); }
    block
}

fn migrations_body(migrations: &Migrations, t: &Look) -> El {
    let para = |words: String, color: rune::Color| text(words).font(look::BODY).color(color).wrap().w_full();
    let pending: Vec<&Value> = migrations.status.as_ref().and_then(|status| status["pending"].as_array()).into_iter().flatten().collect();
    let mut body = col().w_full().gap(8.0);
    for step in &pending {
        let affected = step["affected"].as_u64().map_or(String::new(), |count| format!(" ({count} affected)"));
        body = body.child(row().w_full().child(text(format!("{}: ", step["name"].as_str().unwrap_or_default())).font(look::STRONG).color(t.text))
            .child(text(format!("{}{affected}", step["description"].as_str().unwrap_or_default())).font(look::BODY).color(t.text).wrap().grow(1.0).shrink()));
    }
    if pending.is_empty() { body = body.child(para("Workspace is up to date.".into(), t.text)); }
    if let Some(error) = &migrations.error { body = body.child(para(error.clone(), t.danger)); }
    let action = |label: &str| text(label.to_owned()).font(look::STRONG).px(12.0).py(4.0).radius(6.0);
    let idle = |s: &State| !matches!(&s.sheet, Some(Sheet::Migrations(migrations)) if migrations.running);
    body.child(row().w_full().gap(6.0).justify_end().pt(4.0)
        .child(action("Not now").key("migrations-cancel").color(t.text).border(1.0, t.card_border).hover_fill(t.hover).on_press(move |s: &mut State| if idle(s) { s.sheet = None }))
        .child(action(if migrations.running { "Running…" } else { "Run" }).key("migrations-run").color(rune::Color::WHITE).fill(t.accent).on_press(|s: &mut State| s.run_migrations())))
}

/// What the app's controls and keys do, as web's help on desktop says it for the web.
fn help_body(t: &Look) -> El {
    let para = |words: &str| text(words.to_owned()).font(look::BODY).color(t.text).wrap().w_full();
    let heading = |words: &str| text(words.to_owned()).font(look::SECTION_TITLE).color(t.text).pt(6.0);
    let list = |entries: &[(&str, &str)]| {
        let mut list = col().w_full().gap(2.0);
        for (keys, label) in entries {
            list = list.child(col().w_full().child(text((*keys).to_owned()).font(look::BODY).color(t.text)).child(text((*label).to_owned()).font(look::BODY).color(t.text_secondary).pl(36.0).wrap().w_full()));
        }
        list
    };
    col().w_full().gap(8.0)
        .child(para("Click a row to edit it. Hover a row and click Open, or click its icon, to open it; todos open from Open only, since their icon is the completion checkbox. Drag the handle on the left to move a row. Click the page's title to rename it, and the edge under it to show or hide its fields."))
        .child(para("Use the disclosure to expand a row or fold a heading's section. Cmd-click opens in a new tab, Alt-click to the side."))
        .child(heading("Keyboard shortcuts"))
        .child(list(&[
            ("⌘K or ⌘F", "Search"), ("⌘P", "Go to a page"), ("⌘T", "New tab"), ("⌘W", "Close the tab"), ("⇧⌘[ and ⇧⌘]", "Previous and next tab"),
            ("⌘1 to ⌘9", "Pick a tab"), ("⌘\\ and ⇧⌘\\", "Split right and down"), ("⌘[ and ⌘]", "Back and forward"), ("⌘↑", "Open the parent"),
            ("⌘Z and ⇧⌘Z", "Undo and redo the workspace's last change"), ("⌃⌘S", "Show or hide the sidebar"),
        ]))
        .child(heading("Keyboard: outline"))
        .child(list(&[
            ("Enter", "Split the row, or a new row below (while editing)"), ("Backspace", "At a row's start: join it to the row above (while editing)"),
            ("Escape", "Leave the field for the row cursor"), ("↑ and ↓", "Move between rows"), ("Space", "Complete the todo on the row cursor"),
            ("⌥↑ and ⌥↓", "Move the row"), ("⌘⌥↑ and ⌘⌥↓", "Move the row to the top or bottom"), ("Tab and ⇧Tab", "Indent and outdent"),
            ("⌘↓ or ⌘Enter", "Open the row, or open it to the side"), ("→ and ←", "Expand and collapse the row"),
        ]))
        .child(el().h(2.0))
}
