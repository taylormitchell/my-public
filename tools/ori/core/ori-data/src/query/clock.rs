//! The acting client's dates: what `today` means to a query, and the calendar date of an instant in the client's time zone.

use crate::model::{Error, Result};
use crate::schedule::add_days;
use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, TimeZone, Utc};
use regex::Regex;
use std::cell::OnceCell;
use std::sync::LazyLock;

static RELATIVE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^today([+-])(\d+)d$").unwrap());

/// `asOf` (a calendar date, `YYYY-MM-DD`) and `timeZone` (an IANA name) as a client sends them. Omitted values mean the host's.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DateContext {
    pub as_of: Option<String>,
    pub time_zone: Option<String>,
}

pub struct Clock {
    context: DateContext,
    today: OnceCell<std::result::Result<String, String>>,
}

impl Clock {
    pub fn new(context: DateContext) -> Clock {
        Clock { context, today: OnceCell::new() }
    }

    /// Checks what a client sent, as the API boundary does: the time zone must be an IANA name.
    pub fn checked(context: DateContext) -> Result<Clock> {
        if context.time_zone.as_ref().is_some_and(|name| name.parse::<chrono_tz::Tz>().is_err()) {
            return Err(Error::Invalid("Expected an IANA time zone".into()));
        }
        if let Some(as_of) = &context.as_of {
            Clock::new(DateContext { as_of: Some(as_of.clone()), time_zone: None }).today().map_err(|_| Error::Invalid("Expected a valid local calendar date".into()))?;
        }
        Ok(Clock::new(context))
    }

    pub fn context(&self) -> &DateContext {
        &self.context
    }

    pub fn today(&self) -> Result<&str> {
        self.today
            .get_or_init(|| match &self.context.as_of {
                Some(as_of) => {
                    let valid = as_of.len() == 10 && NaiveDate::parse_from_str(as_of, "%Y-%m-%d").is_ok_and(|date| date.format("%Y-%m-%d").to_string() == *as_of);
                    if valid { Ok(as_of.clone()) } else { Err(format!("Invalid query date: {as_of}. Use YYYY-MM-DD.")) }
                }
                None => self.local_date(Utc::now().timestamp_millis()).map_err(|error| error.to_string()),
            })
            .as_deref()
            .map_err(|message| Error::Invalid(message.clone()))
    }

    /// The calendar date of an instant in the client's time zone.
    pub fn local_date(&self, instant_ms: i64) -> Result<String> {
        let instant = DateTime::from_timestamp_millis(instant_ms).ok_or_else(|| Error::Invalid("Invalid time value".into()))?;
        Ok(match &self.context.time_zone {
            Some(name) => {
                let zone: chrono_tz::Tz = name.parse().map_err(|_| Error::Invalid(format!("Invalid query time zone: {name}")))?;
                instant.with_timezone(&zone).format("%Y-%m-%d").to_string()
            }
            None => instant.with_timezone(&Local).format("%Y-%m-%d").to_string(),
        })
    }

    /// A predicate's value with `today`, `today+Nd` and `today-Nd` read against the client's date.
    pub fn resolve(&self, value: &str) -> Result<String> {
        if let Some(caps) = RELATIVE.captures(value) {
            let days: i64 = caps[2].parse().map_err(|_| Error::Invalid(format!("Invalid query value: {value}")))?;
            return add_days(self.today()?, if &caps[1] == "+" { days } else { -days });
        }
        if value == "today" {
            return Ok(self.today()?.to_string());
        }
        Ok(value.to_string())
    }
}

/// An instant as JavaScript's `Date` reads an ISO string: with an offset it is exact, a date alone is UTC, a date and time without an offset is the host's local time.
pub fn parse_instant(text: &str) -> Option<i64> {
    let text = text.trim();
    if let Ok(time) = DateTime::parse_from_rfc3339(text) {
        return Some(time.timestamp_millis());
    }
    for format in ["%Y-%m-%dT%H:%M:%S%.f%z", "%Y-%m-%dT%H:%M%z"] {
        if let Ok(time) = DateTime::parse_from_str(text, format) {
            return Some(time.timestamp_millis());
        }
    }
    if let Ok(date) = NaiveDate::parse_from_str(text, "%Y-%m-%d") {
        return Some(date.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis());
    }
    for format in ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%d %H:%M"] {
        if let Ok(local) = NaiveDateTime::parse_from_str(text, format) {
            return Local.from_local_datetime(&local).earliest().map(|time| time.timestamp_millis());
        }
    }
    None
}
