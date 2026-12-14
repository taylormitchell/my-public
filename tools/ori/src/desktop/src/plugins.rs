//! Plugin commands (docs/PLUGINS.md): `ori-view` offers each one where its `when` applies, and this window runs it through
//! the server: at once when it asks for nothing, else from a form with a field per input (text and multiline fields are
//! inputs, a choice is a pill that steps through its options, a link field takes the thing's address), then carries out the
//! effects the server answers with.

use crate::app::State;
use crate::commands::Effect;
use crate::look::{self, Look};
use crate::panes::TabId;
use crate::tab::{Status, Tab};
use rune::{El, TextEdit, Tx, col, el, row, text, text_input};
use serde_json::{Value, json};

pub(crate) struct Field {
    name: String,
    label: String,
    required: bool,
    multiline: bool,
    pub(crate) edit: TextEdit,
    /// A choice's options as (value, label); empty for a text field.
    options: Vec<(String, String)>,
    picked: usize,
}

impl Field {
    fn is_choice(&self) -> bool { !self.options.is_empty() }

    fn value(&self) -> String {
        if self.is_choice() { self.options[self.picked].0.clone() } else { self.edit.text.trim().to_owned() }
    }
}

pub struct PluginForm {
    pub tab: TabId,
    command: String,
    pub title: String,
    paths: Vec<String>,
    pub(crate) fields: Vec<Field>,
    error: Option<String>,
}

impl PluginForm {
    fn complete(&self) -> bool { self.fields.iter().all(|field| !field.required || !field.value().is_empty()) }
}

impl Tab {
    /// Runs a plugin command on `paths` and carries out what it answers with; the workspace is read again after it.
    pub fn run_plugin(&mut self, command: String, paths: Vec<String>, input: Value) {
        let name = command.clone();
        self.run("write", move |worker| {
            let paths: Vec<String> = paths.iter().map(|name| worker.resolve(name)).collect();
            worker.client.call("/plugins/command/run", json!({ "id": command, "paths": paths, "input": input }))
        }, move |tab, result, _| match result {
            Ok(run) => tab.plugin_effects(&run),
            Err(error) => tab.status = Status::error(format!("{name}: {error}")),
        });
    }

    fn plugin_effects(&mut self, run: &Value) {
        for effect in run["effects"].as_array().into_iter().flatten() {
            match effect["kind"].as_str() {
                Some("open") => if let Some(url) = effect["url"].as_str() { self.effects.push(Effect::OpenUrl(url.to_owned())) },
                Some("terminal") => if let Some(url) = effect["fallbackUrl"].as_str() { self.effects.push(Effect::OpenUrl(url.to_owned())) },
                Some("toast") => self.status = effect["message"].as_str().unwrap_or_default().to_owned().into(),
                Some("navigate") => if let Some(path) = effect["path"].as_str() { self.open(path) },
                _ => {}
            }
        }
        self.reload();
    }
}

impl State {
    /// The form of plugin command `command`, over `paths`; a command that asks for nothing runs at once.
    pub fn open_plugin(&mut self, id: TabId, command: &str, paths: Vec<String>) {
        let Some(tab) = self.tabs.get_mut(&id) else { return };
        let client = tab.conn.client.clone();
        let listed = client.call("/plugins/commands", json!({})).unwrap_or_default();
        let Some(spec) = listed["commands"].as_array().into_iter().flatten().find(|spec| spec["id"] == command).cloned() else { return };
        let inputs = spec["input"].as_array().cloned().unwrap_or_default();
        if inputs.is_empty() { tab.run_plugin(command.to_owned(), paths, json!({})); return; }
        let fields = inputs.iter().map(|input| {
            let name = input["name"].as_str().unwrap_or_default().to_owned();
            let required = input["required"] == true;
            let kind = input["kind"].as_str().unwrap_or("text");
            let mut options: Vec<(String, String)> = Vec::new();
            if kind == "choice" {
                let found = if input["dynamic"] == true {
                    client.call("/plugins/command/options", json!({ "id": command, "field": name, "paths": paths, "input": {} })).map(|answer| answer["options"].clone()).unwrap_or_default()
                } else { input["options"].clone() };
                options = found.as_array().into_iter().flatten().map(|option| (option["value"].as_str().unwrap_or_default().to_owned(), option["label"].as_str().unwrap_or_default().to_owned())).collect();
                if !required { options.insert(0, (String::new(), "None".to_owned())); }
            }
            Field { label: input["label"].as_str().unwrap_or(&name).to_owned(), name, required, multiline: kind == "multiline", edit: TextEdit::new(""), options, picked: 0 }
        }).collect();
        tab.blur();
        self.palette = None;
        self.sheet = Some(crate::sheets::Sheet::Plugin(Box::new(PluginForm { tab: id, command: command.to_owned(), title: spec["name"].as_str().unwrap_or("Command").trim_end_matches('…').to_owned(), paths, fields, error: None })));
        if let Some(crate::sheets::Sheet::Plugin(form)) = &mut self.sheet && let Some(field) = form.fields.iter_mut().find(|field| !field.is_choice()) { field.edit.focused = true; }
    }

    fn plugin_form(&mut self) -> Option<&mut PluginForm> {
        match &mut self.sheet { Some(crate::sheets::Sheet::Plugin(form)) => Some(form), _ => None }
    }

    fn step_choice(&mut self, i: usize) {
        if let Some(field) = self.plugin_form().and_then(|form| form.fields.get_mut(i)) && !field.options.is_empty() { field.picked = (field.picked + 1) % field.options.len(); }
    }

    pub fn run_plugin_form(&mut self) {
        let Some(form) = self.plugin_form() else { return };
        if !form.complete() { form.error = Some("Fill in the required fields".to_owned()); return; }
        let input: serde_json::Map<String, Value> = form.fields.iter().filter(|field| !field.value().is_empty()).map(|field| (field.name.clone(), json!(field.value()))).collect();
        let (id, command, paths) = (form.tab, form.command.clone(), form.paths.clone());
        self.sheet = None;
        self.act(id, |tab| tab.run_plugin(command, paths, Value::Object(input)));
    }
}

pub fn body(form: &PluginForm, t: &Look) -> El {
    let mut body = col().w_full().gap(8.0);
    for (i, field) in form.fields.iter().enumerate() {
        let label = if field.required { field.label.clone() } else { format!("{} (optional)", field.label) };
        body = body.child(text(label).font(look::SMALL).color(t.text_secondary));
        body = body.child(if field.is_choice() {
            row().key(format!("plugin-choice-{i}")).gap(6.0).center_y().px(10.0).h(28.0).radius(14.0).fill(t.hover).hover_fill(t.pressed)
                .child(text(field.options[field.picked].1.clone()).font(look::STRONG).color(t.text).max_lines(1).truncate().shrink())
                .on_press(move |s: &mut State| s.step_choice(i))
        } else {
            text_input(&field.edit, look::BODY).key(format!("plugin-input-{i}")).color(t.text)
                .w_full().min_h(if field.multiline { 96.0 } else { 28.0 }).px(8.0).py(6.0).radius(6.0).border(1.0, if field.edit.focused { t.accent } else { t.card_border })
                .on_edit(move |s: &mut State| s.sheet_edit(i))
                .on_input_key(move |s: &mut State, ev, tx: &mut Tx| match ev.key {
                    rune::Key::Escape => { s.sheet = None; tx.blur(); true }
                    rune::Key::Enter if ev.mods.cmd => { s.run_plugin_form(); tx.blur(); true }
                    _ => false,
                })
        });
    }
    let run = text("Run").key("plugin-run").font(look::STRONG).px(12.0).py(4.0).radius(6.0).color(rune::Color::WHITE).fill(t.accent).opacity(if form.complete() { 1.0 } else { 0.5 })
        .on_press(|s: &mut State| s.run_plugin_form());
    let error = text(form.error.clone().unwrap_or_default()).font(look::SMALL).color(t.danger).grow(1.0).shrink().wrap();
    body.child(row().w_full().gap(8.0).center_y().child(error).child(run)).child(el().h(2.0))
}
