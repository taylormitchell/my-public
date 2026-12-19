use crate::dates::{add_days, days_from_civil, format_calendar_date, parse_date};
use crate::todo::{read_schedule, schedule_state};
use serde_json::{Map, Value};

/// The next Monday strictly after `today`: what Next week means, as a quick schedule and as a typed date.
pub fn next_monday(today: &str) -> Option<String> {
    add_days(today, 7 - (weekday(today) + 6) % 7)
}

/// The weekday of `today`, 0 for Sunday.
fn weekday(today: &str) -> i64 {
    let (year, month, day) = parse_date(today).unwrap_or((1970, 1, 1));
    (days_from_civil(year, month, day) + 4).rem_euclid(7)
}

/// The schedule a quick schedule action writes, the one rule every client and the service share; None when it cannot be computed.
pub fn quick_schedule(schedule: &Value, action: &str, today: &str) -> Option<Map<String, Value>> {
    parse_date(today)?;
    let item = serde_json::json!({ "frontmatter": { "schedule": schedule } });
    let parsed = read_schedule(&item);
    let current = schedule_state(parsed.as_ref(), today);
    let on = current.from.is_some() && current.from == current.by;
    let scheduled = parsed.as_ref().is_some_and(|parsed| parsed.from.is_some() || parsed.by.is_some());
    let mut rest = schedule.as_object().cloned().unwrap_or_default();
    let later_count = rest.shift_remove("laterCount").and_then(|count| count.as_f64()).unwrap_or(0.0);
    let set = |rest: &mut Map<String, Value>, key: &str, value: Option<String>| match value {
        Some(value) => drop(rest.insert(key.into(), Value::String(value))),
        None => drop(rest.shift_remove(key)),
    };
    match action {
        "today" | "tomorrow" => {
            let date = if action == "today" { today.to_string() } else { add_days(today, 1)? };
            set(&mut rest, "from", Some(date.clone()));
            set(&mut rest, "by", Some(date));
        }
        "this-weekend" => {
            let sunday = add_days(today, (7 - weekday(today)) % 7)?;
            let saturday = add_days(&sunday, -1)?;
            set(&mut rest, "from", Some(if saturday.as_str() > today { saturday } else { today.to_string() }));
            set(&mut rest, "by", Some(sunday));
        }
        "next-week" => {
            let monday = next_monday(today)?;
            let from = if on { None } else { current.from.clone() };
            let by = match &from { Some(from) if *from > monday => from.clone(), _ => monday };
            set(&mut rest, "from", from);
            set(&mut rest, "by", Some(by));
        }
        "later" => {
            let count = later_count + 1.0;
            if count.fract() != 0.0 || !(1.0..=26.0).contains(&count) {
                return None;
            }
            let anchor = current.by.clone().or_else(|| current.from.clone()).unwrap_or_else(|| today.to_string());
            let moved = add_days(if anchor.as_str() > today { &anchor } else { today }, 1 << count as i64)?;
            if on || !scheduled {
                set(&mut rest, "from", Some(moved.clone()));
                set(&mut rest, "by", Some(moved));
            } else if current.by.is_none() {
                set(&mut rest, "from", Some(moved));
            } else {
                let by = match &current.from { Some(from) if *from > moved => from.clone(), _ => moved };
                set(&mut rest, "from", current.from.clone());
                set(&mut rest, "by", Some(by));
            }
            rest.insert("laterCount".into(), serde_json::json!(count as i64));
        }
        _ => return None,
    }
    Some(rest)
}

/// What a quick schedule tile shows under its name: the weekday for today and tomorrow, "by <date>" for the weekend and next week, nothing for later.
pub fn quick_schedule_hint(action: &str, today: &str) -> String {
    let by = || quick_schedule(&Value::Null, action, today).and_then(|schedule| schedule.get("by").and_then(Value::as_str).map(str::to_string));
    match action {
        "today" | "tomorrow" => by().map_or_else(String::new, |date| format_calendar_date(&date, "weekday")),
        "this-weekend" | "next-week" => by().map_or_else(String::new, |date| format!("by {}", format_calendar_date(&date, if date[..4] == today[..4.min(today.len())] { "day" } else { "year" }))),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn by_and_from(schedule: Value, action: &str, today: &str) -> (Option<String>, Option<String>) {
        let next = quick_schedule(&schedule, action, today).unwrap();
        let read = |key: &str| next.get(key).and_then(Value::as_str).map(str::to_string);
        (read("from"), read("by"))
    }

    #[test]
    fn next_week_is_the_next_monday_after_today_on_every_weekday() {
        let cases = [
            ("2026-11-30", "2026-12-07"), // Monday: the following Monday
            ("2026-12-01", "2026-12-07"),
            ("2026-12-02", "2026-12-07"),
            ("2026-12-03", "2026-12-07"),
            ("2026-12-04", "2026-12-07"),
            ("2026-12-05", "2026-12-07"), // Saturday
            ("2026-12-06", "2026-12-07"), // Sunday
            ("2026-12-07", "2026-12-14"),
            ("2026-12-28", "2027-01-04"),
        ];
        for (today, monday) in cases {
            assert_eq!(by_and_from(Value::Null, "next-week", today), (None, Some(monday.to_string())), "{today}");
        }
    }

    #[test]
    fn next_week_keeps_a_later_start_and_drops_a_single_day() {
        assert_eq!(by_and_from(json!({ "from": "2026-12-20", "by": "2026-12-22" }), "next-week", "2026-12-05"), (Some("2026-12-20".into()), Some("2026-12-20".into())));
        assert_eq!(by_and_from(json!({ "from": "2026-12-05", "by": "2026-12-05" }), "next-week", "2026-12-05"), (None, Some("2026-12-07".into())));
        assert_eq!(by_and_from(json!({ "from": "2026-12-05", "by": "2026-12-09" }), "next-week", "2026-12-05"), (Some("2026-12-05".into()), Some("2026-12-07".into())));
    }

    #[test]
    fn the_weekend_ends_on_sunday_and_starts_no_earlier_than_today() {
        assert_eq!(by_and_from(Value::Null, "this-weekend", "2026-12-02"), (Some("2026-12-05".into()), Some("2026-12-06".into())));
        assert_eq!(by_and_from(Value::Null, "this-weekend", "2026-12-05"), (Some("2026-12-05".into()), Some("2026-12-06".into())));
        assert_eq!(by_and_from(Value::Null, "this-weekend", "2026-12-06"), (Some("2026-12-06".into()), Some("2026-12-06".into())));
        assert_eq!(by_and_from(Value::Null, "this-weekend", "2026-12-07"), (Some("2026-12-12".into()), Some("2026-12-13".into())));
    }

    #[test]
    fn later_backs_off_exponentially_and_never_goes_before_the_start() {
        let first = quick_schedule(&Value::Null, "later", "2026-12-05").unwrap();
        assert_eq!((first["from"].as_str(), first["by"].as_str(), first["laterCount"].as_i64()), (Some("2026-12-07"), Some("2026-12-07"), Some(1)));
        let second = quick_schedule(&Value::Object(first), "later", "2026-12-05").unwrap();
        assert_eq!((second["by"].as_str(), second["laterCount"].as_i64()), (Some("2026-12-11"), Some(2)));
        let window = json!({ "from": "2026-12-20", "by": "2026-12-21" });
        assert_eq!(quick_schedule(&window, "later", "2026-12-05").unwrap()["from"].as_str(), Some("2026-12-20"));
    }

    #[test]
    fn today_and_tomorrow_set_one_day() {
        assert_eq!(by_and_from(Value::Null, "today", "2026-12-05"), (Some("2026-12-05".into()), Some("2026-12-05".into())));
        assert_eq!(by_and_from(Value::Null, "tomorrow", "2026-12-31"), (Some("2027-01-01".into()), Some("2027-01-01".into())));
    }

    #[test]
    fn hints_name_the_date_each_tile_sets() {
        assert_eq!(quick_schedule_hint("today", "2026-12-05"), "Sat");
        assert_eq!(quick_schedule_hint("tomorrow", "2026-12-05"), "Sun");
        assert_eq!(quick_schedule_hint("this-weekend", "2026-12-05"), "by Dec 6");
        assert_eq!(quick_schedule_hint("next-week", "2026-12-05"), "by Dec 7");
        assert_eq!(quick_schedule_hint("next-week", "2026-12-30"), "by Jan 4, 2027");
        assert_eq!(quick_schedule_hint("later", "2026-12-05"), "");
    }
}
