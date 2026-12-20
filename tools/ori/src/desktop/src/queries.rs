//! Editing what a folder lists and what the view shows: the query sheet (web's `QuerySheet.tsx`: a folder's query
//! expression, saved sort or saved group, through `/listing/update`) and the facet sheet (`FacetSheet.tsx`: the view's
//! filter, the hidden items or a query's filters, toggled Only or Hide from `/facets`' counts). Clear filter, Clear manual
//! order and Remove query are one call each. The facet fields and the default filter and hidden items are web's shared
//! constants (`src/shared/facets.ts`, `src/shared/filter.ts`), copied here as stubs until `ori-view` owns them.

use crate::app::State;
use crate::look::{self, Look};
use crate::panes::TabId;
use crate::tab::{Status, Tab};
use rune::{El, TextEdit, Tx, col, el, row, text, text_input};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};

const VALUE_FIELDS: [(&str, &str); 2] = [("status", "Status"), ("type", "Type")];
const BOOLEAN_FIELDS: [(&str, &str); 9] = [("blocked", "blocked"), ("review", "has review ask"), ("actionable", "actionable"), ("assigned", "has assignee"), ("scheduled", "has schedule"), ("reminder", "has reminder"), ("booked", "on calendar"), ("dot", "dot entries"), ("log", "logs")];
const DATE_PREDICATES: [(&str, &str); 2] = [("scheduled later", "schedule.from>today"), ("due today or earlier", "due<=today")];
const DEFAULT_HIDDEN: &str = "-dot:true -log:true";
const DEFAULT_FILTER: &str = "-status:done -status:closed -status:completed";

/// The query sheet: one of a folder's listing fields.
pub struct QueryForm { pub tab: TabId, path: String, field: &'static str, pub edit: TextEdit, adding: bool }

impl QueryForm {
    pub fn new(tab: TabId, path: String, field: &'static str, item: &Value) -> QueryForm {
        let stored = item["frontmatter"][field].as_str().unwrap_or_default();
        let mut edit = TextEdit::new(stored);
        edit.focused = true;
        let adding = field == "query" && item["type"] != "query" && !item["frontmatter"]["query"].is_string();
        QueryForm { tab, path, field, edit, adding }
    }

    pub fn title(&self) -> String {
        if self.adding { return "Add query".into(); }
        format!("Edit {}", match self.field { "query" => "expression", other => other })
    }
}

/// What the facet sheet edits.
#[derive(Clone, Debug, PartialEq)]
pub enum Facets { Filter, Hidden, Query(String) }

pub struct FacetForm {
    pub tab: TabId,
    pub target: Facets,
    pub search: TextEdit,
    /// The expression being edited, as its predicates.
    tokens: Vec<String>,
    /// The expression the sheet opened with, whose predicates stay pinned under Active.
    started: String,
    /// `/facets`' answer, once the worker has it.
    answer: Arc<Mutex<Option<Result<Value, String>>>>,
}

struct Facet { predicate: String, label: String, count: Option<u64> }

fn tokens(expression: &str) -> Vec<String> { expression.split_whitespace().map(str::to_owned).collect() }

fn positive(predicate: &str) -> &str { predicate.strip_prefix('-').unwrap_or(predicate) }

fn pinned_label(predicate: &str, label: Option<&str>) -> String {
    match VALUE_FIELDS.iter().find(|(field, _)| predicate.starts_with(&format!("{field}:"))) {
        Some((field, _)) => format!("{field}: {}", &predicate[field.len() + 1..]),
        None => label.unwrap_or(predicate).to_owned(),
    }
}

impl FacetForm {
    fn reset_value(&self) -> &'static str {
        match self.target { Facets::Hidden => DEFAULT_HIDDEN, Facets::Filter => DEFAULT_FILTER, Facets::Query(_) => "" }
    }

    pub fn title(&self) -> &'static str {
        match self.target { Facets::Query(_) => "Edit query filters", Facets::Hidden => "Hidden items", Facets::Filter => "Filter this view" }
    }

    /// The facets in their groups: Active first (what the sheet opened with, then what was added), then Status, Type,
    /// Properties and Dates, as web lays them out so nothing jumps while toggled.
    fn groups(&self) -> Vec<(String, Vec<Facet>)> {
        let answer = self.answer.lock().unwrap();
        let Some(Ok(answer)) = answer.as_ref() else { return Vec::new() };
        let values = |field: &str| answer["fields"].as_array().into_iter().flatten().find(|entry| entry["field"] == field).and_then(|entry| entry["values"].as_array()).cloned().unwrap_or_default();
        let mut groups: Vec<(String, Vec<Facet>)> = VALUE_FIELDS.iter().map(|(field, label)| ((*label).to_owned(), values(field).iter().map(|value| {
            let value_text = value["value"].as_str().unwrap_or_default();
            Facet { predicate: format!("{field}:{value_text}"), label: value_text.to_owned(), count: value["count"].as_u64() }
        }).collect())).collect();
        groups.push(("Properties".into(), BOOLEAN_FIELDS.iter().filter_map(|(field, label)| values(field).first().map(|value| Facet { predicate: format!("{field}:true"), label: (*label).to_owned(), count: value["count"].as_u64() })).collect()));
        let dates = values("dates");
        groups.push(("Dates".into(), DATE_PREDICATES.iter().map(|(label, predicate)| Facet {
            predicate: (*predicate).to_owned(), label: (*label).to_owned(),
            count: Some(dates.iter().find(|value| value["value"] == *predicate).and_then(|value| value["count"].as_u64()).unwrap_or(0)),
        }).collect()));
        let find = |predicate: &str| groups.iter().flat_map(|(_, facets)| facets).find(|facet| facet.predicate == predicate).map(|facet| (facet.label.clone(), facet.count));
        let mut pinned: Vec<String> = Vec::new();
        for token in tokens(&self.started) {
            let predicate = positive(&token).to_owned();
            if !pinned.contains(&predicate) { pinned.push(predicate); }
        }
        for token in &self.tokens {
            let predicate = positive(token).to_owned();
            if !pinned.contains(&predicate) && find(&predicate).is_none() { pinned.push(predicate); }
        }
        let active: Vec<Facet> = pinned.iter().map(|predicate| { let found = find(predicate); Facet { predicate: predicate.clone(), label: pinned_label(predicate, found.as_ref().map(|(label, _)| label.as_str())), count: found.and_then(|(_, count)| count) } }).collect();
        let mut out = vec![("Active".to_owned(), active)];
        out.extend(groups.into_iter().map(|(label, facets)| (label, facets.into_iter().filter(|facet| !pinned.contains(&facet.predicate)).collect())));
        out.retain(|(_, facets)| !facets.is_empty());
        out
    }

    /// Only or Hide on a facet: sets it, or clears it when it was already so.
    fn toggle(&mut self, predicate: &str, only: bool) {
        let token = if only { predicate.to_owned() } else { format!("-{predicate}") };
        let on = self.tokens.contains(&token);
        self.tokens.retain(|candidate| positive(candidate) != predicate);
        if !on { self.tokens.push(token); }
    }
}

impl State {
    pub fn open_query(&mut self, id: TabId, path: String, field: &'static str, item: &Value) {
        if let Some(tab) = self.tabs.get_mut(&id) { tab.blur(); }
        self.palette = None;
        self.sheet = Some(crate::sheets::Sheet::Query(Box::new(QueryForm::new(id, path, field, item))));
    }

    pub fn open_facets(&mut self, id: TabId, target: Facets) {
        let Some(tab) = self.tabs.get_mut(&id) else { return };
        tab.blur();
        let config = tab.conn.config.borrow().clone();
        let started = match &target { Facets::Hidden => config["hidden"].as_str().unwrap_or_default().to_owned(), Facets::Filter => config["filter"].as_str().unwrap_or_default().to_owned(), Facets::Query(path) => tab.query_expression(path) };
        let answer = Arc::new(Mutex::new(None));
        let (filled, today) = (answer.clone(), tab.spec.today.clone());
        let query_path = match &target { Facets::Query(path) => Some(path.clone()), Facets::Filter if tab.header.item["type"] == "query" || tab.header.item["frontmatter"]["query"].is_string() => Some(tab.spec.path.clone()), _ => None };
        tab.run("facets", move |worker| {
            let mut body = json!({ "asOf": today });
            if let Some(path) = query_path { body["queryPath"] = json!(path); }
            worker.client.call("/facets", body)
        }, move |_, got, _| { *filled.lock().unwrap() = Some(got); });
        self.palette = None;
        let mut search = TextEdit::new("");
        search.focused = true;
        self.sheet = Some(crate::sheets::Sheet::Facets(Box::new(FacetForm { tab: id, target, search, tokens: tokens(&started), started, answer })));
    }

    fn query_form(&mut self) -> Option<&mut QueryForm> {
        match &mut self.sheet { Some(crate::sheets::Sheet::Query(form)) => Some(form), _ => None }
    }

    fn facet_form(&mut self) -> Option<&mut FacetForm> {
        match &mut self.sheet { Some(crate::sheets::Sheet::Facets(form)) => Some(form), _ => None }
    }

    pub fn save_query(&mut self) {
        let Some(form) = self.query_form() else { return };
        let (id, path, field) = (form.tab, form.path.clone(), form.field);
        let value = if field == "query" { json!(form.edit.text) } else if form.edit.text.trim().is_empty() { Value::Null } else { json!(form.edit.text.trim()) };
        self.sheet = None;
        self.act(id, |tab| tab.write("write", move |worker| { let path = worker.resolve(&path); worker.client.call("/listing/update", json!({ "path": path, "field": field, "value": value })) }));
    }

    pub fn apply_facets(&mut self) {
        let Some(form) = self.facet_form() else { return };
        let (id, target, value) = (form.tab, form.target.clone(), form.tokens.join(" "));
        self.sheet = None;
        self.act(id, |tab| match target {
            Facets::Query(path) => tab.write("write", move |worker| worker.client.call("/listing/update", json!({ "path": path, "field": "query", "value": value }))),
            Facets::Hidden => tab.save_visibility("hidden", value),
            Facets::Filter => tab.save_visibility("filter", value),
        });
    }
}

impl Tab {
    /// The opened query's expression, as the page's item stores it.
    fn query_expression(&self, path: &str) -> String {
        if path != self.spec.path { return String::new(); }
        self.header.item["frontmatter"]["query"].as_str().unwrap_or_default().to_owned()
    }

    /// Writes the workspace's filter or hidden items, guarded by the value it read (web's `saveVisibility`), and rebuilds.
    pub fn save_visibility(&mut self, key: &'static str, value: String) {
        let expected = self.conn.config.borrow()[key].clone();
        let asked = self.conn.favourites_written.get();
        self.run("write", move |worker| worker.client.call("/settings/update", json!({ "patch": { key: value }, "expected": { key: expected } })), move |tab, saved, _| {
            match saved { Ok(config) => tab.configured(config, asked), Err(error) => tab.status = Status::error(error) }
            tab.reload();
        });
    }
}

fn action(label: &str) -> El { text(label.to_owned()).font(look::STRONG).px(12.0).py(4.0).radius(6.0) }

fn sheet_keys(s: &mut State, ev: &rune::KeyEvent, tx: &mut Tx, save: fn(&mut State)) -> bool {
    match ev.key {
        rune::Key::Escape => { s.sheet = None; tx.blur(); true }
        rune::Key::Enter if ev.mods.cmd || ev.mods.ctrl => { save(s); tx.blur(); true }
        _ => false,
    }
}

pub fn query_body(form: &QueryForm, t: &Look) -> El {
    let label = match form.field { "query" => "Expression", "sort" => "Sort", _ => "Group" };
    let input = text_input(&form.edit, look::BODY).key("query-input").color(t.text)
        .w_full().min_h(56.0).px(8.0).py(4.0).radius(6.0).border(1.0, if form.edit.focused { t.accent } else { t.card_border })
        .on_edit(|s: &mut State| s.sheet_edit(0))
        .on_input_key(|s: &mut State, ev, tx| sheet_keys(s, ev, tx, State::save_query));
    let mut body = col().w_full().gap(10.0).child(col().w_full().gap(4.0).child(text(label).font(look::SMALL).color(t.text_secondary)).child(input));
    if form.field == "query" { body = body.child(text("Predicates are separated by spaces. Invalid predicates are not saved.").font(look::BODY).color(t.text).wrap().w_full()); }
    let mut actions = row().w_full().gap(6.0).justify_end()
        .child(action("Cancel").key("query-cancel").color(t.text).border(1.0, t.card_border).hover_fill(t.hover).on_press(|s: &mut State| s.sheet = None));
    if !form.edit.text.is_empty() {
        actions = actions.child(action("Clear").key("query-clear").color(t.text).border(1.0, t.card_border).hover_fill(t.hover).on_press(|s: &mut State| if let Some(form) = s.query_form() { form.edit.replace_text(""); }));
    }
    body.child(actions.child(action("Save").key("query-save").color(rune::Color::WHITE).fill(t.accent).on_press(|s: &mut State| s.save_query()))).child(el().h(2.0))
}

/// A segmented Only or Hide control's half, pressed when the expression holds it.
/// Only the pressed half shows until the row is hovered, as web's `.facet-row .segmented`.
fn segment(label: &str, pressed: bool, hide: bool, t: &Look) -> El {
    let color = if hide { t.danger } else { t.accent };
    let half = text(label.to_owned()).font(rune::TextStyle::new(12.0, 600.0)).px(7.0).py(2.0).radius(4.0);
    if pressed { half.color(color).fill(color.alpha(0.14)) } else { half.color(t.text_secondary).hover_fill(t.hover).group_opacity(0.0, 1.0) }
}

pub fn facet_body(form: &FacetForm, t: &Look) -> El {
    let search = text_input(&form.search, look::BODY).key("facet-search").color(t.text).placeholder("Filter", t.text_secondary).single_line()
        .w_full().px(8.0).py(4.0).radius(6.0).border(1.0, if form.search.focused { t.accent } else { t.card_border })
        .on_edit(|s: &mut State| s.sheet_edit(0))
        .on_input_key(|s: &mut State, ev, tx| sheet_keys(s, ev, tx, State::apply_facets));
    let hide_only = form.target == Facets::Hidden;
    let hint = if hide_only { "Items matching these are hidden everywhere until you show hidden items." } else { "Only shows matching items. Hide removes matching items." };
    let mut body = col().w_full().gap(8.0);
    let answer = form.answer.lock().unwrap().as_ref().map(|answer| answer.as_ref().err().cloned());
    match answer {
        None => body = body.child(text("Loading…").font(look::SMALL).color(t.text_secondary)),
        Some(Some(error)) => body = body.child(text(error).font(look::SMALL).color(t.danger).wrap().w_full()),
        Some(None) => {}
    }
    let needle = form.search.text.trim().to_lowercase();
    let mut shown = 0;
    for (group, facets) in form.groups() {
        let facets: Vec<Facet> = facets.into_iter().filter(|facet| format!("{group} {} {}", facet.label, facet.predicate).to_lowercase().contains(&needle)).collect();
        if facets.is_empty() { continue; }
        shown += facets.len();
        let mut section = col().w_full().key(format!("facet-group:{group}")).child(text(group.clone()).font(look::SECTION).color(t.text_secondary).pt(4.0).pb(2.0));
        for facet in facets {
            let only = form.tokens.contains(&facet.predicate);
            let hidden = form.tokens.contains(&format!("-{}", facet.predicate));
            let mut controls = row().w(84.0).gap(2.0).center_y().justify_end();
            let (only_key, hide_key) = (facet.predicate.clone(), facet.predicate.clone());
            if !hide_only { controls = controls.child(segment("Only", only, false, t).key(format!("facet-only:{}", facet.predicate)).on_press(move |s: &mut State| if let Some(form) = s.facet_form() { form.toggle(&only_key, true) })); }
            controls = controls.child(segment("Hide", hidden, true, t).key(format!("facet-hide:{}", facet.predicate)).on_press(move |s: &mut State| if let Some(form) = s.facet_form() { form.toggle(&hide_key, false) }));
            section = section.child(row().w_full().h(25.0).gap(8.0).px(4.0).center_y().radius(5.0).hover_fill(t.row_hover)
                .child(text(facet.label).font(look::BODY).color(t.text).grow(1.0).shrink().max_lines(1).truncate())
                .child(row().w(40.0).justify_end().child(text(facet.count.map_or(String::new(), |count| count.to_string())).font(look::CHIP).color(t.faint)))
                .child(controls));
        }
        body = body.child(section);
    }
    if !needle.is_empty() && shown == 0 { body = body.child(text("No matches.").font(look::SMALL).color(t.text_secondary)); }
    let mut actions = row().w_full().gap(6.0).justify_end().pt(10.0).border_sides([1.0, 0.0, 0.0, 0.0], t.separator);
    if form.tokens.join(" ") != form.reset_value() {
        let reset = form.reset_value();
        actions = actions.child(action(if reset.is_empty() { "Clear" } else { "Reset" }).key("facet-reset").color(t.text).border(1.0, t.card_border).hover_fill(t.hover)
            .on_press(move |s: &mut State| if let Some(form) = s.facet_form() { form.tokens = tokens(reset); }));
    }
    // The search and hint stay on top and the actions at the foot while the facets scroll, as web's sticky actions.
    col().w_full().gap(8.0).shrink().min_h(0.0)
        .child(search).child(text(hint).font(look::SMALL).color(t.text_secondary).wrap().w_full())
        .child(body.scroll(rune::ScrollSpec::default()).shrink().min_h(0.0))
        .child(actions
            .child(action("Cancel").key("facet-cancel").color(t.text).border(1.0, t.card_border).hover_fill(t.hover).on_press(|s: &mut State| s.sheet = None))
            .child(action("Apply").key("facet-apply").color(rune::Color::WHITE).fill(t.accent).on_press(|s: &mut State| s.apply_facets())))
}
