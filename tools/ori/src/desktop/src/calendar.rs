//! Block time and Link event (web's `CalendarSheets.tsx`): a todo's Google Calendar forms. Block time takes a date and a
//! start and end time (local, an end before the start ending the next day, as `blockTimeRange` reads them) and posts
//! `/todo/block-time`; Link event takes an event's link or ID and posts `/todo/link-event`.

use crate::app::State;
use crate::look::{self, Look};
use crate::panes::TabId;
use chrono::{Duration, Local, NaiveDate, NaiveTime, TimeZone, Timelike};
use rune::{El, TextEdit, Tx, col, el, row, text, text_input};
use serde_json::json;

pub struct CalendarForm { pub tab: TabId, path: String, pub block: bool, pub edits: Vec<TextEdit>, error: Option<String>, today: String }

impl CalendarForm {
    /// Block time starts at the next half hour for an hour (`defaultBlockTime`).
    pub fn new(tab: TabId, path: String, block: bool, today: String) -> CalendarForm {
        let now = Local::now();
        let start = now.with_second(0).and_then(|now| now.with_nanosecond(0)).unwrap_or(now) - Duration::minutes(i64::from(now.minute() % 30)) + Duration::minutes(30);
        let end = start + Duration::hours(1);
        let texts = if block { vec![start.format("%Y-%m-%d").to_string(), start.format("%H:%M").to_string(), end.format("%H:%M").to_string()] } else { vec![String::new()] };
        let mut edits: Vec<TextEdit> = texts.into_iter().map(TextEdit::new).collect();
        edits[0].focused = true;
        CalendarForm { tab, path, block, edits, error: None, today }
    }

    /// The instants Block time asks for, or what is wrong.
    fn range(&self) -> Result<(String, String), String> {
        let invalid = || "Enter a valid date, start time and end time.".to_owned();
        let date = ori_data::normalize_schedule_date(&self.edits[0].text, &self.today).and_then(|date| NaiveDate::parse_from_str(&date, "%Y-%m-%d").ok()).ok_or_else(invalid)?;
        let time = |i: usize| NaiveTime::parse_from_str(self.edits[i].text.trim(), "%H:%M").map_err(|_| invalid());
        let (start, end) = (date.and_time(time(1)?), date.and_time(time(2)?));
        if start == end { return Err("End time must be after start time.".into()); }
        let end = if end < start { end + Duration::days(1) } else { end };
        let local = |at: chrono::NaiveDateTime| Local.from_local_datetime(&at).single().map(|at| at.to_rfc3339()).ok_or_else(invalid);
        Ok((local(start)?, local(end)?))
    }
}

impl State {
    fn calendar_form(&mut self) -> Option<&mut CalendarForm> {
        match &mut self.sheet { Some(crate::sheets::Sheet::Calendar(form)) => Some(form), _ => None }
    }

    pub fn save_calendar(&mut self) {
        let Some(form) = self.calendar_form() else { return };
        let body = if form.block {
            match form.range() { Ok((start, end)) => json!({ "start": start, "end": end }), Err(error) => { form.error = Some(error); return } }
        } else if form.edits[0].text.trim().is_empty() {
            form.error = Some("Enter a Google Calendar event link or ID.".into());
            return;
        } else { json!({ "event": form.edits[0].text.trim() }) };
        let (id, path, route, today) = (form.tab, form.path.clone(), if form.block { "/todo/block-time" } else { "/todo/link-event" }, form.today.clone());
        self.sheet = None;
        self.act(id, |tab| tab.write("write", move |worker| {
            let mut body = body;
            body["path"] = json!(worker.resolve(&path));
            body["asOf"] = json!(today);
            worker.client.call(route, body)
        }));
    }
}

pub fn body(form: &CalendarForm, t: &Look) -> El {
    let input = |i: usize, label: &str, placeholder: &str| col().w_full().gap(4.0).shrink().min_w(0.0)
        .child(text(label.to_owned()).font(look::SMALL).color(t.text_secondary))
        .child(text_input(&form.edits[i], look::BODY).key(format!("calendar-input:{i}")).color(t.text).placeholder(placeholder.to_owned(), t.text_secondary).single_line()
            .w_full().px(8.0).py(4.0).radius(6.0).border(1.0, if form.edits[i].focused { t.accent } else { t.card_border })
            .on_edit(move |s: &mut State| s.sheet_edit(i))
            .on_input_key(|s: &mut State, ev, tx: &mut Tx| match ev.key {
                rune::Key::Escape => { s.sheet = None; tx.blur(); true }
                rune::Key::Enter => { s.save_calendar(); if s.sheet.is_none() { tx.blur(); } true }
                _ => false,
            }));
    let mut body = col().w_full().gap(10.0);
    body = if form.block {
        body.child(input(0, "Date", "Tomorrow, fri, nov 12…")).child(row().w_full().gap(8.0).child(input(1, "Start time", "09:00")).child(input(2, "End time", "10:00")))
    } else {
        body.child(input(0, "Google Calendar event link or ID", ""))
    };
    if let Some(error) = &form.error { body = body.child(text(error.clone()).font(look::SMALL).color(t.danger).wrap().w_full()); }
    let action = |label: &str| text(label.to_owned()).font(look::STRONG).px(12.0).py(4.0).radius(6.0);
    body.child(row().w_full().gap(6.0).justify_end()
        .child(action("Cancel").key("calendar-cancel").color(t.text).border(1.0, t.card_border).hover_fill(t.hover).on_press(|s: &mut State| s.sheet = None))
        .child(action("Save").key("calendar-save").color(rune::Color::WHITE).fill(t.accent).on_press(|s: &mut State| s.save_calendar())))
        .child(el().h(2.0))
}
