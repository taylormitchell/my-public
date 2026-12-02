//! Calendar dates as the clients label them, with no clock: today comes in as an input.

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

pub fn parse_date(text: &str) -> Option<(i32, u32, u32)> {
    let bytes = text.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' || !text.chars().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return None;
    }
    let (year, month, day) = (text[..4].parse().ok()?, text[5..7].parse().ok()?, text[8..].parse().ok()?);
    (month >= 1 && month <= 12 && day >= 1 && day <= days_in_month(year, month)).then_some((year, month, day))
}

pub fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        2 if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Days since 1970-01-01.
pub fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let year = i64::from(year) - i64::from(month <= 2);
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let month_index = i64::from((month + 9) % 12);
    let day_of_year = (153 * month_index + 2) / 5 + i64::from(day) - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

pub fn days_between(from: &str, to: &str) -> Option<i64> {
    let (from, to) = (parse_date(from)?, parse_date(to)?);
    Some(days_from_civil(to.0, to.1, to.2) - days_from_civil(from.0, from.1, from.2))
}

fn civil_from_days(days: i64) -> (i32, u32, u32) {
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted - era * 146_097;
    let year_of_era = (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_index = (5 * day_of_year + 2) / 153;
    let day = (day_of_year - (153 * month_index + 2) / 5 + 1) as u32;
    let month = if month_index < 10 { month_index + 3 } else { month_index - 9 } as u32;
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    (year as i32, month, day)
}

pub fn add_days(date: &str, days: i64) -> Option<String> {
    let (year, month, day) = parse_date(date)?;
    let (year, month, day) = civil_from_days(days_from_civil(year, month, day) + days);
    Some(format!("{year:04}-{month:02}-{day:02}"))
}

fn format(date: (i32, u32, u32), kind: &str) -> String {
    let weekday = WEEKDAYS[(days_from_civil(date.0, date.1, date.2) + 4).rem_euclid(7) as usize];
    let day = format!("{} {}", MONTHS[date.1 as usize - 1], date.2);
    match kind {
        "weekday" => weekday.to_string(),
        "weekday-day" => format!("{weekday}, {day}"),
        "weekday-year" => format!("{weekday}, {day}, {}", date.0),
        "year" => format!("{day}, {}", date.0),
        _ => day,
    }
}

pub fn schedule_date_label(date: &str, today: &str) -> String {
    let (Some(days), Some(parsed)) = (days_between(today, date), parse_date(date)) else { return date.to_string() };
    match days {
        0 => "Today".into(),
        1 => "Tomorrow".into(),
        -1 => "Yesterday".into(),
        _ => {
            let same_year = date[..4] == today[..4.min(today.len())];
            format(parsed, if days > 1 && days < 7 { "weekday" } else if same_year { "day" } else { "year" })
        }
    }
}

/// A calendar date in one of the clients' label forms (`formatCalendarDate`): `weekday`, `day`, `year`, `weekday-day`,
/// `weekday-year`.
#[cfg(not(target_arch = "wasm32"))]
pub fn format_calendar_date(date: &str, kind: &str) -> String {
    parse_date(date).map_or_else(|| date.to_string(), |parsed| format(parsed, kind))
}

/// What a schedule sheet says of the dates it holds (`scheduleSummary` in `src/shared/todo.ts`): a title and a detail line.
#[cfg(not(target_arch = "wasm32"))]
pub fn schedule_summary(from: &str, by: &str, today: &str) -> (String, String) {
    if from.is_empty() && by.is_empty() { return ("No date".into(), "Not due".into()); }
    let by = (!by.is_empty()).then_some(by);
    let from = (!from.is_empty()).then(|| match by { Some(by) if from > by => by, _ => from });
    let future = from.is_some_and(|from| from > today);
    let on = from.is_some() && from == by;
    let label = |date: &str| schedule_date_label(date, today);
    let title = match (from, by) {
        (_, Some(by)) if on => label(by),
        (Some(from), Some(by)) if future => format!("{} to {}", label(from), label(by)),
        (_, Some(by)) => format!("by {}", label(by)),
        (Some(from), None) if future => format!("from {}", label(from)),
        _ => String::new(),
    };
    let long = |date: &str| format_calendar_date(date, if date[..4] == today[..4.min(today.len())] { "weekday-day" } else { "weekday-year" });
    let due = by.map(|by| if by < today { format!("overdue since {}", long(by)) } else if by == today { "due today".into() } else { format!("due {}", long(by)) });
    if on {
        let due = due.unwrap_or_default();
        let mut chars = due.chars();
        return (title, chars.next().map_or_else(String::new, |first| first.to_uppercase().chain(chars).collect()));
    }
    let start = if future { format!("Hidden until {}", long(from.unwrap_or_default())) } else { "Can do now".into() };
    let due = due.unwrap_or_else(|| if future { "never due on its own".into() } else { "no due date".into() });
    (if title.is_empty() { "Available now".into() } else { title }, format!("{start} · {due}"))
}

/// A group heading: ISO dates become "Today", "Wed, Nov 4", "Nov 12" or "Jan 3, 2027"; other labels pass through.
pub fn date_group_label(label: &str, today: &str) -> String {
    let (Some(parsed), Some(days)) = (parse_date(label), days_between(today, label)) else { return label.to_string() };
    if days > 1 && days < 7 {
        return format(parsed, if label[..4] == today[..4.min(today.len())] { "weekday-day" } else { "weekday-year" });
    }
    schedule_date_label(label, today)
}

pub fn status_label(status: &str) -> String {
    match status.trim().to_lowercase().as_str() {
        "active" => "In progress".into(),
        "review" => "Your move".into(),
        _ => {
            let mut chars = status.chars();
            chars.next().map_or_else(String::new, |first| first.to_uppercase().chain(chars).collect())
        }
    }
}

/// The calendar date, in the viewer's zone, of an ISO timestamp.
#[cfg(target_arch = "wasm32")]
pub fn local_date_of(text: &str) -> Option<String> {
    let date = js_sys::Date::new(&wasm_bindgen::JsValue::from_str(text));
    if date.get_time().is_nan() {
        return None;
    }
    Some(format!("{:04}-{:02}-{:02}", date.get_full_year(), date.get_month() + 1, date.get_date()))
}

#[cfg(not(target_arch = "wasm32"))]
pub fn local_date_of(text: &str) -> Option<String> {
    use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, TimeZone};
    let local = if let Ok(instant) = DateTime::parse_from_rfc3339(text) {
        instant.with_timezone(&Local)
    } else if let Ok(naive) = NaiveDateTime::parse_from_str(text, "%Y-%m-%dT%H:%M:%S%.f") {
        Local.from_local_datetime(&naive).single()?
    } else {
        let date = NaiveDate::parse_from_str(text, "%Y-%m-%d").ok()?;
        Local.from_local_datetime(&date.and_hms_opt(0, 0, 0)?).single()?
    };
    Some(local.format("%Y-%m-%d").to_string())
}

/// A typed date as `normalizeScheduleDate` reads it: `today`, `tomorrow`, `yesterday`, an ISO date, or an ISO timestamp.
pub fn normalize_date(input: &str, today: &str) -> Option<String> {
    let text = input.trim().to_lowercase();
    match text.as_str() {
        "" => return None,
        "today" => return Some(today.to_string()),
        "tomorrow" => return add_days(today, 1),
        "yesterday" => return add_days(today, -1),
        _ => {}
    }
    if text.len() == 10 && text.as_bytes()[4] == b'-' && text.as_bytes()[7] == b'-' {
        return parse_date(&text).map(|_| text);
    }
    if !text.chars().take(4).all(|c| c.is_ascii_digit()) || text.len() < 4 {
        return None;
    }
    local_date_of(input.trim())
}
