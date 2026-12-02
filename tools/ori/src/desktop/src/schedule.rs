//! The schedule sheet (web's `ScheduleSheet` in `components/sheets/TodoSheets.tsx`, as web desktop draws it): the quick
//! schedules, what the dates say, one date or a start and a do-by date typed as the web reads them, Repeat, Reminder (one
//! todo) and Note, Clear and Save. Schedule… (`ts`), a schedule field's value and the page menu open it on one todo or the
//! selection. The dates are read by `ori-data` (`normalizeScheduleDate`'s Rust twin) and labelled by `ori-view`, and Save
//! sends what it read through `/todo/update-many`.

use crate::app::State;
use crate::look::{self, Look};
use crate::panes::TabId;
use rune::{El, Icon, TextEdit, TextStyle, Tx, col, el, icon, row, text, text_input};
use serde_json::{Value, json};

const REPEATS: [&str; 5] = ["daily", "weekdays", "weekly", "monthly", "yearly"];
const SUMMARY: TextStyle = TextStyle::new(13.5, 600.0);
const DETAIL: TextStyle = TextStyle::new(12.5, 400.0);
const LINK: TextStyle = TextStyle::new(13.0, 500.0);

/// The inputs, by index into `edits`.
const FROM: usize = 0;
const BY: usize = 1;
const CUSTOM: usize = 2;
const REMINDER: usize = 3;
const NOTE: usize = 4;

#[derive(Clone, Copy, PartialEq)]
pub enum Panel { Repeat, Reminder, Note }

pub struct ScheduleForm {
    pub tab: TabId,
    pub paths: Vec<String>,
    today: String,
    pub edits: Vec<TextEdit>,
    split: bool,
    repeat_custom: bool,
    repeat: String,
    reminder_started: String,
    /// Which of from, by, repeat and note differ between the todos.
    mixed: [bool; 4],
    open: Option<Panel>,
    pub error: Option<String>,
}

/// The value every todo shares, or None when they differ.
fn shared(items: &[Value], value: impl Fn(&Value) -> String) -> Option<String> {
    let values: Vec<String> = items.iter().map(value).collect();
    values.iter().all(|candidate| Some(candidate) == values.first()).then(|| values.first().cloned().unwrap_or_default())
}

fn capitalize(text: &str) -> String { let mut chars = text.chars(); chars.next().map_or_else(String::new, |first| first.to_uppercase().chain(chars).collect()) }

impl ScheduleForm {
    pub fn new(tab: TabId, paths: Vec<String>, items: &[Value], today: String) -> ScheduleForm {
        let field = |key: &'static str| move |item: &Value| item["frontmatter"]["schedule"][key].as_str().unwrap_or_default().to_owned();
        let values = ["from", "by", "repeat", "description"].map(|key| shared(items, field(key)));
        let [from, by, repeat, note] = values.clone().map(Option::unwrap_or_default);
        let reminder = if items.len() == 1 { items[0]["frontmatter"]["reminder"]["at"].as_str().map(crate::fields::local_time).unwrap_or_default() } else { String::new() };
        let mut edits: Vec<TextEdit> = [from.clone(), by.clone(), repeat.clone(), reminder.clone(), note].into_iter().map(TextEdit::new).collect();
        edits[if from != by { FROM } else { BY }].focused = true;
        ScheduleForm {
            tab, paths, today, split: from != by, repeat_custom: !repeat.is_empty() && !REPEATS.contains(&repeat.as_str()), repeat, edits,
            reminder_started: reminder, mixed: values.map(|value| value.is_none()), open: None, error: None,
        }
    }

    fn one(&self) -> bool { self.paths.len() == 1 }

    fn date(&self, input: usize) -> Option<String> { ori_data::normalize_schedule_date(&self.edits[input].text, &self.today) }

    fn bad(&self, input: usize) -> bool { !self.edits[input].text.trim().is_empty() && self.date(input).is_none() }

    fn from_input(&self) -> usize { if self.split { FROM } else { BY } }

    fn repeat_text(&self) -> String { if self.repeat_custom { self.edits[CUSTOM].text.trim().to_owned() } else { self.repeat.clone() } }

    /// The patch Save writes, or what is wrong with the form, as web's `save` checks it.
    fn patch(&self) -> Result<Value, String> {
        if self.bad(self.from_input()) || self.bad(BY) { return Err("Enter a valid calendar date.".into()); }
        let typed = self.repeat_text();
        let repeat = if typed.is_empty() { None } else { Some(ori_data::normalize_repeat(&typed).ok_or("Repeat must look like daily, weekdays, weekly mon,thu, monthly, yearly, or 3 days.")?) };
        let (mut from, mut by) = (self.date(self.from_input()), self.date(BY));
        if let (Some(from), Some(by)) = (&from, &by) && from > by { return Err("Start must be on or before Do by.".into()); }
        if from.is_none() && by.is_none() && repeat.is_some() { (from, by) = (Some(self.today.clone()), Some(self.today.clone())); }
        let date = by.clone().or(from.clone()).unwrap_or_default();
        if let Some(repeat) = &repeat {
            if repeat.contains("month") && date.get(8..).and_then(|day| day.parse::<u32>().ok()).is_some_and(|day| day > 28) { return Err("Monthly repeats on days 29 to 31 are not supported.".into()); }
            if repeat.contains("year") && date.get(5..) == Some("02-29") { return Err("Yearly repeats on February 29 are not supported.".into()); }
        }
        let mut schedule = serde_json::Map::new();
        for (key, value) in [("from", from), ("by", by), ("repeat", repeat), ("description", Some(self.edits[NOTE].text.trim().to_owned()).filter(|note| !note.is_empty()))] {
            if let Some(value) = value { schedule.insert(key.into(), json!(value)); }
        }
        let mut patch = json!({ "schedule": if schedule.is_empty() { Value::Null } else { Value::Object(schedule) } });
        let reminder = self.edits[REMINDER].text.trim();
        if self.one() && reminder != self.reminder_started {
            patch["reminder"] = if reminder.is_empty() { Value::Null } else { json!({ "at": crate::fields::reminder_at(reminder)? }) };
        }
        Ok(patch)
    }

    fn summary(&self) -> (String, String) {
        let (from, by) = (self.date(self.from_input()).unwrap_or_default(), self.date(BY).unwrap_or_default());
        if from.is_empty() && by.is_empty() && (self.mixed[0] || self.mixed[1]) { return ("Mixed".into(), "Save sets one schedule on each todo".into()); }
        ori_view::schedule_summary(&from, &by, &self.today)
    }
}

impl State {
    fn schedule_form(&mut self) -> Option<&mut ScheduleForm> {
        match &mut self.sheet { Some(crate::sheets::Sheet::Schedule(form)) => Some(form), _ => None }
    }

    /// Writes `patch` to the form's todos and closes it, or shows why not.
    fn schedule_write(&mut self, route: &'static str, body: Value) {
        let Some(form) = self.schedule_form() else { return };
        let (id, paths) = (form.tab, form.paths.clone());
        self.sheet = None;
        self.act(id, |tab| tab.write("write", move |worker| {
            let paths: Vec<String> = paths.iter().map(|name| worker.resolve(name)).collect();
            let mut body = body;
            body["paths"] = json!(paths);
            let answer = worker.client.call(route, body)?;
            match answer["failures"].as_array().and_then(|failures| failures.first()) {
                Some(failure) => Err(format!("{}: {}", failure["path"].as_str().unwrap_or_default(), failure["error"].as_str().or(failure["message"].as_str()).unwrap_or("could not schedule it"))),
                None => Ok(answer),
            }
        }));
    }

    pub fn save_schedule(&mut self) {
        let Some(form) = self.schedule_form() else { return };
        match form.patch() {
            Ok(patch) => { let today = form.today.clone(); self.schedule_write("/todo/update-many", json!({ "patch": patch, "asOf": today })) }
            Err(error) => form.error = Some(error),
        }
    }

    fn quick_schedule_all(&mut self, action: &'static str) {
        let Some(form) = self.schedule_form() else { return };
        let today = form.today.clone();
        self.schedule_write("/todo/schedule-many", json!({ "action": action, "asOf": today }));
    }

    fn clear_schedule(&mut self) { self.schedule_write("/todo/update-many", json!({ "patch": { "schedule": null } })); }
}

fn keys(s: &mut State, input: usize, ev: &rune::KeyEvent, tx: &mut Tx) -> bool {
    match ev.key {
        rune::Key::Escape => { s.sheet = None; tx.blur(); true }
        rune::Key::Enter if ev.mods.cmd || input == FROM || input == BY => { s.save_schedule(); if s.sheet.is_none() { tx.blur(); } true }
        _ => false,
    }
}

fn input(form: &ScheduleForm, i: usize, placeholder: &str, t: &Look) -> El {
    text_input(&form.edits[i], look::BODY).key(format!("schedule-input:{i}")).color(t.text).placeholder(placeholder.to_owned(), t.text_secondary).single_line()
        .w_full().px(8.0).py(4.0).radius(6.0).border(1.0, if form.edits[i].focused { t.accent } else { t.card_border })
        .on_edit(move |s: &mut State| s.sheet_edit(i))
        .on_input_key(move |s: &mut State, ev, tx| keys(s, i, ev, tx))
}

/// A typed date with its label and, once something is typed, what it reads as (web's `DateField` on desktop).
fn date_field(form: &ScheduleForm, i: usize, label: &str, mixed: bool, t: &Look) -> El {
    let mut field = col().w_full().gap(4.0).shrink().min_w(0.0)
        .child(text(label.to_owned()).font(look::SMALL).color(t.text_secondary))
        .child(input(form, i, if mixed { "Mixed" } else { "Tomorrow, fri, nov 12…" }, t));
    if !form.edits[i].text.trim().is_empty() {
        let (hint, bad) = match form.date(i) { Some(date) => (ori_view::format_calendar_date(&date, "weekday-year"), false), None => ("Not a date".to_owned(), true) };
        field = field.child(text(hint).font(DETAIL).color(if bad { t.danger } else { t.text_secondary }));
    }
    field
}

fn link(label: &str, t: &Look) -> El { text(label.to_owned()).font(LINK).color(t.accent).py(2.0).mb(8.0) }

fn chip(label: String, pressed: bool, t: &Look) -> El {
    text(label).font(look::BODY).color(if pressed { t.accent } else { t.text }).px(9.0).py(3.0).radius(6.0).fill(t.hover).border(1.0, if pressed { t.accent } else { t.hover })
}

fn row_of(glyph: &'static Icon, label: &str, value: String, panel: Panel, t: &Look) -> El {
    row().key(format!("schedule-row:{label}")).w_full().h(32.0).px(2.0).gap(8.0).center_y().radius(4.0).hover_fill(t.hover).border_sides([1.0, 0.0, 0.0, 0.0], t.separator)
        .child(icon(glyph, 16.0).color(t.faint))
        .child(text(label.to_owned()).font(look::BODY).color(t.text).grow(1.0))
        .child(text(value).font(look::BODY).color(t.text_secondary).max_lines(1).truncate().shrink().max_w(150.0))
        .on_press(move |s: &mut State| if let Some(form) = s.schedule_form() { form.open = if form.open == Some(panel) { None } else { Some(panel) } })
}

pub fn body(form: &ScheduleForm, t: &Look) -> El {
    let mut quick = row().w_full().gap(4.0).flex_wrap().mb(10.0);
    for (action, label) in crate::fields::QUICK {
        quick = quick.child(row().h(26.0).px(10.0).center().radius(6.0).fill(t.hover).hover_fill(t.pressed).child(text(label.to_owned()).font(look::STRONG).color(t.text))
            .key(format!("schedule-quick:{action}")).on_press(move |s: &mut State| s.quick_schedule_all(action)));
    }
    let (title, detail) = form.summary();
    let mut body = col().w_full().child(quick)
        .child(row().w_full().gap(8.0).mb(8.0).child(text(title).font(SUMMARY).color(t.text)).child(text(detail).font(DETAIL).color(t.text_secondary).wrap().shrink()));
    if form.split {
        body = body.child(row().w_full().gap(8.0).mb(8.0).child(date_field(form, FROM, "Start", form.mixed[0], t)).child(date_field(form, BY, "Do by", form.mixed[1], t)))
            .child(link("Use one date", t).key("schedule-one-date").on_press(|s: &mut State| if let Some(form) = s.schedule_form() {
                let date = if form.edits[BY].text.trim().is_empty() { form.edits[FROM].text.clone() } else { form.edits[BY].text.clone() };
                form.edits[BY].replace_text(date);
                form.split = false;
                form.error = None;
            }));
    } else {
        body = body.child(date_field(form, BY, "Date", form.mixed[1], t).mb(8.0))
            .child(link("Split into start and do-by dates", t).key("schedule-split").on_press(|s: &mut State| if let Some(form) = s.schedule_form() {
                let date = form.edits[BY].text.clone();
                form.edits[FROM].replace_text(date);
                form.split = true;
                form.error = None;
            }));
    }
    let repeat = form.repeat_text();
    let mut rows = col().w_full().mb(8.0).border_sides([0.0, 0.0, 1.0, 0.0], t.separator)
        .child(row_of(&look::REPEAT, "Repeat", if !repeat.is_empty() { capitalize(&repeat) } else if form.mixed[2] { "Mixed".into() } else { "None".into() }, Panel::Repeat, t));
    if form.open == Some(Panel::Repeat) {
        let mut choices = row().w_full().gap(6.0).flex_wrap();
        for choice in std::iter::once("").chain(REPEATS) {
            let pressed = !form.repeat_custom && form.repeat == choice;
            choices = choices.child(chip(if choice.is_empty() { "None".into() } else { capitalize(choice) }, pressed, t).key(format!("schedule-repeat:{choice}"))
                .on_press(move |s: &mut State| if let Some(form) = s.schedule_form() { form.repeat = choice.to_owned(); form.repeat_custom = false; form.error = None; }));
        }
        choices = choices.child(chip("Custom".into(), form.repeat_custom, t).key("schedule-repeat-custom").on_press(|s: &mut State| if let Some(form) = s.schedule_form() { form.repeat_custom = true; }));
        let mut panel = col().w_full().gap(8.0).px(2.0).pt(4.0).pb(8.0).child(choices);
        if form.repeat_custom { panel = panel.child(input(form, CUSTOM, "weekly mon,thu, 3 days, 2 weeks…", t)); }
        rows = rows.child(panel);
    }
    if form.one() {
        let reminder = form.edits[REMINDER].text.trim();
        rows = rows.child(row_of(&look::BELL, "Reminder", if reminder.is_empty() { "None".into() } else { reminder.to_owned() }, Panel::Reminder, t));
        if form.open == Some(Panel::Reminder) {
            let mut panel = col().w_full().gap(4.0).px(2.0).pt(4.0).pb(8.0).child(text("Remind at").font(look::SMALL).color(t.text_secondary)).child(input(form, REMINDER, "2026-12-01 09:00", t));
            if !reminder.is_empty() { panel = panel.child(link("Remove reminder", t).key("schedule-reminder-clear").on_press(|s: &mut State| if let Some(form) = s.schedule_form() { form.edits[REMINDER].replace_text(""); })); }
            rows = rows.child(panel);
        }
    }
    let note = form.edits[NOTE].text.trim();
    rows = rows.child(row_of(&look::EDIT, "Note", if !note.is_empty() { note.to_owned() } else if form.mixed[3] { "Mixed".into() } else { "Add".into() }, Panel::Note, t));
    if form.open == Some(Panel::Note) {
        rows = rows.child(col().w_full().gap(4.0).px(2.0).pt(4.0).pb(8.0).child(text("Note").font(look::SMALL).color(t.text_secondary)).child(input(form, NOTE, if form.mixed[3] { "Mixed" } else { "" }, t)));
    }
    body = body.child(rows);
    if form.paths.len() > 1 { body = body.child(text("Save sets this schedule on each selected todo.").font(DETAIL).color(t.text_secondary).mb(8.0)); }
    if let Some(error) = &form.error { body = body.child(text(error.clone()).font(DETAIL).color(t.danger).wrap().w_full().mb(8.0)); }
    let action = |label: &str| text(label.to_owned()).font(look::STRONG).px(12.0).py(4.0).radius(6.0);
    body.child(row().w_full().gap(6.0).justify_end()
        .child(action("Clear").key("schedule-clear").color(t.text).border(1.0, t.card_border).hover_fill(t.hover).on_press(|s: &mut State| s.clear_schedule()))
        .child(action("Save").key("schedule-save").color(rune::Color::WHITE).fill(t.accent).on_press(|s: &mut State| s.save_schedule())))
        .child(el().h(2.0))
}
