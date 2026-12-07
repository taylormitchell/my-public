//! Todo schedules and completion: the dates a repeat moves and the metadata `complete` rewrites.

use crate::model::{Error, Fields, Result};
use chrono::{Datelike, Duration, Local, NaiveDate, Offset, TimeZone, Weekday};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

pub fn today() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

fn parse_date(date: &str) -> Result<NaiveDate> {
    let ok = date.len() == 10 && date.as_bytes()[4] == b'-' && date.as_bytes()[7] == b'-';
    NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .ok()
        .filter(|_| ok)
        .ok_or_else(|| Error::Invalid(format!("Invalid completion date: {date}")))
}

fn format_date(date: NaiveDate) -> String {
    date.format("%Y-%m-%d").to_string()
}

pub fn add_days(date: &str, days: i64) -> Result<String> {
    Ok(format_date(parse_date(date)? + Duration::days(days)))
}

pub fn days_between(from: &str, to: &str) -> Result<i64> {
    Ok((parse_date(to)? - parse_date(from)?).num_days())
}

static OFFSET: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:in |\+)?([0-9]+) ?(d|day|days|w|wk|wks|week|weeks)$").unwrap());
static NEXT_WEEK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^next ?(?:week|wk)$").unwrap());
static WEEKDAY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:next |this )?([a-z]{3,9})$").unwrap());
static NAMED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:([a-z]{3,}) ([0-9]{1,2})|([0-9]{1,2}) ([a-z]{3,}))(?: ([0-9]{4}))?$").unwrap());
static FOUR_DIGITS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[0-9]{4}").unwrap());
static TRAILING_TIME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r" [0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?$").unwrap());
static YEAR_FIRST: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^([0-9]{4}) ([a-z]{3,}) ([0-9]{1,2})$").unwrap());
static MONTH_YEAR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^([a-z]{3,}) ([0-9]{4})$").unwrap());
static SLASHED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:([0-9]{4})[/-]([0-9]{1,2})[/-]([0-9]{1,2})|([0-9]{1,2})/([0-9]{1,2})/([0-9]{4}))$").unwrap());

const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAY_NAMES: [&str; 7] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/// JavaScript's whitespace, which is what `trim()` and `\s` of the TypeScript parser see.
fn is_js_space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

/// A real calendar date with a four-digit year, formatted `YYYY-MM-DD`.
fn calendar_date(year: i64, month: u32, day: u32) -> Option<String> {
    let date = NaiveDate::from_ymd_opt(i32::try_from(year).ok()?, month, day)?;
    (1000..=9999).contains(&date.year()).then(|| format_date(date))
}

fn local_date_of_instant(millis: i64) -> Option<String> {
    Local.timestamp_millis_opt(millis).single().and_then(|time| calendar_date(i64::from(time.year()), time.month(), time.day()))
}

/// A typed date as `normalizeScheduleDate` of `src/shared/todo.ts` reads it, relative to `as_of` (`YYYY-MM-DD`): `today`, `tomorrow`, `yesterday`,
/// ISO dates, "+3d", "in 2 weeks", weekdays ("fri", "next friday"), "next week" (the next Monday after `as_of`, as the Next week quick schedule sets), "nov 12", "12 nov 2027", and ISO timestamps or `Y/M/D` and `M/D/Y` dates as the host's calendar date.
pub fn normalize_schedule_date(input: &str, as_of: &str) -> Option<String> {
    let as_of_date = parse_date(as_of).ok()?;
    let lowered = input.trim_matches(is_js_space).to_lowercase();
    let mut collapsed = String::with_capacity(lowered.len());
    for c in lowered.chars() {
        if !is_js_space(c) {
            collapsed.push(c);
        } else if !collapsed.ends_with(' ') {
            collapsed.push(' ');
        }
    }
    let text = collapsed.replace(',', "");
    if text.is_empty() {
        return None;
    }
    let from_as_of = |days: i64| {
        let span = chrono::Days::new(days.unsigned_abs());
        calendar_date_of(if days < 0 { as_of_date.checked_sub_days(span)? } else { as_of_date.checked_add_days(span)? })
    };
    match text.as_str() {
        "today" => return Some(as_of.to_string()),
        "tomorrow" => return from_as_of(1),
        "yesterday" => return from_as_of(-1),
        _ => {}
    }
    if text.len() == 10 && text.as_bytes()[4] == b'-' && text.as_bytes()[7] == b'-' && text.bytes().enumerate().all(|(i, b)| i == 4 || i == 7 || b.is_ascii_digit()) {
        return calendar_date(text[..4].parse().ok()?, text[5..7].parse().ok()?, text[8..].parse().ok()?);
    }
    if let Some(offset) = OFFSET.captures(&text) {
        let count: i64 = offset[1].parse().ok()?;
        return from_as_of(count.checked_mul(if offset[2].starts_with('w') { 7 } else { 1 })?);
    }
    if NEXT_WEEK.is_match(&text) {
        return ori_view::next_monday(as_of);
    }
    if let Some(word) = WEEKDAY.captures(&text) {
        if let Some(index) = WEEKDAY_NAMES.iter().position(|name| name.starts_with(&word[1])) {
            let today = as_of_date.weekday().num_days_from_sunday() as i64;
            return from_as_of(match (index as i64 - today + 7) % 7 {
                0 => 7,
                days => days,
            });
        }
    }
    if let Some(named) = NAMED.captures(&text) {
        let word = named.get(1).or(named.get(4))?.as_str();
        let day: u32 = named.get(2).or(named.get(3))?.as_str().parse().ok()?;
        let month = MONTHS.iter().position(|name| word.starts_with(name))? as u32 + 1;
        if let Some(year) = named.get(5) {
            return calendar_date(year.as_str().parse().ok()?, month, day);
        }
        let year = i64::from(as_of_date.year());
        let candidate = calendar_date(year, month, day)?;
        return if candidate.as_str() < as_of { calendar_date(year + 1, month, day) } else { Some(candidate) };
    }
    if !FOUR_DIGITS.is_match(&text) {
        return None;
    }
    if let Some(date) = legacy_named(&text) {
        return Some(date);
    }
    let original = input.trim_matches(is_js_space);
    if let Some(slashed) = SLASHED.captures(original) {
        let number = |index: usize| slashed.get(index).and_then(|m| m.as_str().parse::<u32>().ok());
        let (year, month, day) = match number(1) {
            Some(year) => (year, number(2)?, number(3)?),
            None => (number(6)?, number(4)?, number(5)?),
        };
        if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
            return None;
        }
        let first = NaiveDate::from_ymd_opt(year as i32, month, 1)?;
        return calendar_date_of(first + Duration::days(i64::from(day) - 1));
    }
    if original.contains(":60") {
        return None;
    }
    crate::query::parse_instant(original).and_then(local_date_of_instant)
}

/// The free-text dates JavaScript's `Date` reads as the host's calendar date and that carry a year: "thu nov 12 2026", "nov 12 2026 10:00", "2027 nov 12", "nov 2027".
fn legacy_named(text: &str) -> Option<String> {
    let month_of = |word: &str| MONTHS.iter().position(|name| word.starts_with(name)).map(|index| index as u32 + 1);
    let without_weekday = match text.split_once(' ') {
        Some((first, rest)) if first.len() >= 3 && WEEKDAY_NAMES.iter().any(|name| name.starts_with(&first[..3])) && !first.chars().any(|c| c.is_ascii_digit()) => rest,
        _ => text,
    };
    let stripped = TRAILING_TIME.replace(without_weekday, "");
    if let Some(named) = NAMED.captures(&stripped) {
        let year = named.get(5)?;
        let word = named.get(1).or(named.get(4))?.as_str();
        let day = named.get(2).or(named.get(3))?.as_str().parse().ok()?;
        return calendar_date(year.as_str().parse().ok()?, month_of(word)?, day);
    }
    if let Some(first) = YEAR_FIRST.captures(&stripped) {
        return calendar_date(first[1].parse().ok()?, month_of(&first[2])?, first[3].parse().ok()?);
    }
    let month_year = MONTH_YEAR.captures(&stripped)?;
    calendar_date(month_year[2].parse().ok()?, month_of(&month_year[1])?, 1)
}

fn calendar_date_of(date: NaiveDate) -> Option<String> {
    calendar_date(i64::from(date.year()), date.month(), date.day())
}

fn string_field<'a>(map: &'a Fields, key: &str) -> Option<&'a str> {
    map.get(key).and_then(Value::as_str)
}

/// A schedule as stored: `from`, `by`, `repeat` and friends, empty strings counting as unset.
pub struct ScheduleState {
    pub from: Option<String>,
    pub by: Option<String>,
    pub scheduled: bool,
}

pub fn schedule_state(schedule: Option<&Fields>) -> ScheduleState {
    let field = |key: &str| schedule.and_then(|s| string_field(s, key)).filter(|v| !v.is_empty()).map(str::to_string);
    let by = field("by");
    let from = field("from").map(|from| match &by {
        Some(by) if from > *by => by.clone(),
        _ => from,
    });
    ScheduleState { scheduled: from.is_some() || by.is_some(), from, by }
}

pub fn normalize_repeat(input: &str) -> Option<String> {
    let text = input.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
    if text.is_empty() {
        return None;
    }
    if ["daily", "weekdays", "weekly", "monthly", "yearly"].contains(&text.as_str()) {
        return Some(text);
    }
    if let Some(days) = text.strip_prefix("weekly ") {
        let mut unique: Vec<String> = Vec::new();
        for day in days.split(',') {
            let day: String = day.trim().chars().take(3).collect::<String>().to_lowercase();
            weekday_of(&day)?;
            if !unique.contains(&day) {
                unique.push(day);
            }
        }
        return Some(format!("weekly {}", unique.join(",")));
    }
    let (count, unit) = text.split_once(char::is_whitespace)?;
    let count: u32 = count.parse().ok().filter(|count| *count >= 1)?;
    let unit = unit.trim().trim_end_matches('s');
    ["day", "week", "month", "year"].contains(&unit).then(|| format!("{count} {unit}{}", if count == 1 { "" } else { "s" }))
}

fn weekday_of(day: &str) -> Option<Weekday> {
    ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
        .iter()
        .position(|name| *name == day)
        .map(|index| [Weekday::Mon, Weekday::Tue, Weekday::Wed, Weekday::Thu, Weekday::Fri, Weekday::Sat, Weekday::Sun][index])
}

fn add_months(date: NaiveDate, months: u32) -> Result<NaiveDate> {
    if date.day() > 28 {
        return Err(Error::Invalid("Monthly repeats on days 29-31 are not supported yet".into()));
    }
    date.checked_add_months(chrono::Months::new(months)).ok_or_else(|| Error::Invalid("Monthly repeat produced an invalid date".into()))
}

fn add_years(date: NaiveDate, years: u32) -> Result<NaiveDate> {
    if date.month() == 2 && date.day() == 29 {
        return Err(Error::Invalid("Yearly repeats on Feb 29 are not supported yet".into()));
    }
    date.checked_add_months(chrono::Months::new(12 * years)).ok_or_else(|| Error::Invalid("Invalid yearly repeat".into()))
}

fn advance_once(date: NaiveDate, repeat: &str) -> Result<NaiveDate> {
    let one_day = Duration::days(1);
    Ok(match repeat {
        "daily" => date + one_day,
        "weekdays" => {
            let mut next = date + one_day;
            while matches!(next.weekday(), Weekday::Sat | Weekday::Sun) {
                next += one_day;
            }
            next
        }
        "weekly" => date + Duration::days(7),
        "monthly" => add_months(date, 1)?,
        "yearly" => add_years(date, 1)?,
        _ => {
            if let Some(days) = repeat.strip_prefix("weekly ") {
                let wanted: Vec<Weekday> = days.split(',').filter_map(weekday_of).collect();
                if wanted.is_empty() {
                    return Err(Error::Invalid("weekly repeat needs at least one weekday".into()));
                }
                let mut next = date + one_day;
                while !wanted.contains(&next.weekday()) {
                    next += one_day;
                }
                return Ok(next);
            }
            let (count, unit) = repeat.split_once(' ').ok_or_else(|| Error::Invalid(format!("Invalid repeat: {repeat}")))?;
            let count: u32 = count.parse().map_err(|_| Error::Invalid(format!("Invalid repeat: {repeat}")))?;
            match unit.trim_end_matches('s') {
                "day" => date + Duration::days(count.into()),
                "week" => date + Duration::days(i64::from(count) * 7),
                "month" => add_months(date, count)?,
                "year" => add_years(date, count)?,
                _ => return Err(Error::Invalid(format!("Invalid repeat: {repeat}"))),
            }
        }
    })
}

pub fn advance_schedule_date(date: &str, repeat: &str, as_of: &str) -> Result<String> {
    let repeat = normalize_repeat(repeat).ok_or_else(|| Error::Invalid(format!("Invalid repeat: {repeat}")))?;
    let as_of = parse_date(as_of)?;
    let mut next = advance_once(parse_date(date)?, &repeat)?;
    let mut guard = 1;
    while next <= as_of {
        next = advance_once(next, &repeat)?;
        guard += 1;
        if guard > 10000 {
            return Err(Error::Invalid(format!("Could not advance schedule date for repeat: {repeat}")));
        }
    }
    Ok(format_date(next))
}

/// An ISO date-time with `Z` or a numeric offset, as `isTimezoneAwareIsoDatetime` accepts.
pub fn is_zoned_date_time(value: &str) -> bool {
    static PATTERN: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let pattern = PATTERN.get_or_init(|| regex::Regex::new(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})$").unwrap());
    let Some(caps) = pattern.captures(value) else { return false };
    let number = |index: usize| caps.get(index).map_or(0, |m| m.as_str().parse::<u32>().unwrap_or(0));
    let valid_date = NaiveDate::from_ymd_opt(number(1) as i32, number(2), number(3)).is_some();
    let zone = caps[8].trim_start_matches(['+', '-']).replace(':', "");
    let zone_ok = &caps[8] == "Z" || (zone[..2].parse::<u32>().unwrap_or(99) <= 23 && zone[2..].parse::<u32>().unwrap_or(99) <= 59);
    valid_date && number(4) <= 23 && number(5) <= 59 && number(6) <= 59 && zone_ok
}

/// The reminder moved `days` calendar days on the wall clock of `time_zone` (an IANA name, the device's when none), keeping the wall time as `advanceReminder` does, including its pick for a time that falls in a clock change.
pub fn advance_reminder(at: &str, days: i64, time_zone: Option<&str>) -> Result<String> {
    let zone = time_zone.map(|name| name.parse::<chrono_tz::Tz>().map_err(|_| Error::Invalid(format!("Invalid time zone: {name}")))).transpose()?;
    let offset_ms = |timestamp: i64| -> i64 {
        let utc = chrono::DateTime::from_timestamp_millis(timestamp).unwrap_or_default().naive_utc();
        let seconds = match &zone {
            Some(zone) => zone.offset_from_utc_datetime(&utc).fix().local_minus_utc(),
            None => Local.offset_from_utc_datetime(&utc).fix().local_minus_utc(),
        };
        i64::from(seconds) * 1000
    };
    let instant = chrono::DateTime::parse_from_rfc3339(at).map_err(|_| Error::Invalid(format!("Invalid reminder time: {at}")))?.timestamp_millis();
    let wall = instant.div_euclid(1000) * 1000 + offset_ms(instant) + days * 86_400_000 + instant.rem_euclid(1000);
    let mut timestamp = wall - offset_ms(instant);
    let mut candidates = vec![timestamp];
    for _ in 0..4 {
        let next = wall - offset_ms(timestamp);
        if next == timestamp {
            break;
        }
        if candidates.contains(&next) {
            timestamp = next.max(timestamp);
            break;
        }
        candidates.push(next);
        timestamp = next;
    }
    let offset_minutes = offset_ms(timestamp) / 60_000;
    let local = chrono::DateTime::from_timestamp_millis(timestamp + offset_minutes * 60_000).unwrap_or_default().naive_utc();
    let absolute = offset_minutes.abs();
    let text = local.format("%Y-%m-%dT%H:%M:%S.%3f").to_string();
    Ok(format!("{}{}{:02}:{:02}", text.strip_suffix(".000").unwrap_or(&text), if offset_minutes < 0 { "-" } else { "+" }, absolute / 60, absolute % 60))
}

pub fn is_completed(metadata: &Fields) -> bool {
    string_field(metadata, "status").is_some_and(|status| ["done", "closed", "completed"].contains(&status.to_lowercase().as_str()))
}

fn reset_later_count(metadata: &mut Fields) {
    if let Some(Value::Object(schedule)) = metadata.get_mut("schedule") {
        schedule.shift_remove("laterCount");
    }
}

/// Rewrites a todo's metadata for completing or reopening it. Returns whether a repeat advanced the schedule.
pub fn complete_metadata(next: &mut Fields, completed: bool, as_of: Option<&str>, time_zone: Option<&str>, now_iso: &str) -> Result<bool> {
    if !completed {
        next.insert("status".into(), "ready".into());
        next.shift_remove("completedAt");
        return Ok(false);
    }
    let schedule = match next.get("schedule") {
        Some(Value::Object(schedule)) => Some(schedule.clone()),
        _ => None,
    };
    let repeat = schedule.as_ref().and_then(|s| string_field(s, "repeat")).filter(|r| !r.is_empty()).map(str::to_string);
    let mut advanced = false;
    if let Some(repeat) = repeat {
        let completion_date = as_of.map(str::to_string).unwrap_or_else(today);
        parse_date(&completion_date)?;
        let state = schedule_state(schedule.as_ref());
        let date = state.by.clone().or(state.from.clone()).unwrap_or(completion_date.clone());
        let next_date = advance_schedule_date(&date, &repeat, &completion_date)?;
        let days = days_between(&date, &next_date)?;
        let reminder = next.get("reminder").and_then(Value::as_object).and_then(|r| string_field(r, "at")).map(str::trim).filter(|at| is_zoned_date_time(at)).map(str::to_string);
        if let Some(at) = reminder {
            next.insert("reminder".into(), serde_json::json!({ "at": advance_reminder(&at, days, time_zone)? }));
        }
        let mut moved = schedule.unwrap_or_default();
        if let Some(from) = &state.from {
            moved.insert("from".into(), add_days(from, days)?.into());
        }
        if let Some(by) = &state.by {
            moved.insert("by".into(), add_days(by, days)?.into());
        }
        if !state.scheduled {
            moved.insert("from".into(), next_date.clone().into());
            moved.insert("by".into(), next_date.into());
        }
        next.insert("schedule".into(), Value::Object(moved));
        if is_completed(next) {
            next.insert("status".into(), "ready".into());
        }
        next.shift_remove("completedAt");
        next.shift_remove("events");
        next.shift_remove("assignee");
        advanced = true;
    } else {
        next.insert("status".into(), "done".into());
        next.insert("completedAt".into(), now_iso.into());
        next.shift_remove("reminder");
    }
    reset_later_count(next);
    next.shift_remove("review");
    Ok(advanced)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn next_week_is_the_next_monday_after_the_as_of_date() {
        for (as_of, monday) in [("2026-12-05", "2026-12-07"), ("2026-12-06", "2026-12-07"), ("2026-12-07", "2026-12-14"), ("2026-12-02", "2026-12-07"), ("2026-12-30", "2027-01-04")] {
            for input in ["next week", "Next Week", "NEXT WEEK", " next  week ", "next wk", "Next Wk", "nextweek", "nextwk", "next, week"] {
                assert_eq!(normalize_schedule_date(input, as_of).as_deref(), Some(monday), "{input} on {as_of}");
            }
        }
    }

    #[test]
    fn next_week_does_not_swallow_nearby_text() {
        for input in ["next", "next weeks", "next month", "next year", "this week", "next weekend", "week", "nextweeks"] {
            assert_eq!(normalize_schedule_date(input, "2026-12-05"), None, "{input}");
        }
        assert_eq!(normalize_schedule_date("next fri", "2026-12-05").as_deref(), Some("2026-12-11"));
        assert_eq!(normalize_schedule_date("in 1 week", "2026-12-05").as_deref(), Some("2026-12-12"));
    }

    #[test]
    fn reminder_keeps_the_wall_clock_across_clock_changes() {
        let toronto = Some("America/Toronto");
        assert_eq!(advance_reminder("2026-11-27T09:00:00-05:00", 1, toronto).unwrap(), "2026-11-28T09:00:00-05:00");
        assert_eq!(advance_reminder("2026-03-07T02:30:00-05:00", 1, toronto).unwrap(), "2026-03-08T03:30:00-04:00");
        assert_eq!(advance_reminder("2026-10-31T01:30:00.250-04:00", 1, toronto).unwrap(), "2026-11-01T01:30:00.250-04:00");
        assert_eq!(advance_reminder("2026-11-01T01:30:00-05:00", 7, toronto).unwrap(), "2026-11-08T01:30:00-05:00");
    }

    #[test]
    fn only_zoned_date_times_are_reminders() {
        assert!(is_zoned_date_time("2026-11-27T09:00:00-05:00"));
        assert!(is_zoned_date_time("2026-11-27T09:00Z"));
        assert!(!is_zoned_date_time("2026-11-27T09:00:00"));
        assert!(!is_zoned_date_time("2026-02-30T09:00:00Z"));
    }
}
