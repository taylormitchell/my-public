export interface TodoReminder {
  at: string;
}

const ISO_DATETIME_WITH_TIMEZONE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,}))?)?(Z|[+-]\d{2}:?\d{2})$/;

/**
 * Return whether a value is an ISO date-time with an explicit UTC designator
 * or numeric offset. Local date-times are deliberately not accepted because a
 * reminder must have one unambiguous instant when read by another process.
 */
export function isTimezoneAwareIsoDatetime(value: string): boolean {
  const match = ISO_DATETIME_WITH_TIMEZONE.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  const timezone = match[8] ?? "";

  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return false;
  }
  if (hour > 23 || minute > 59 || second > 59) return false;
  if (timezone !== "Z") {
    const offset = timezone.slice(1).replace(":", "");
    const offsetHour = Number(offset.slice(0, 2));
    const offsetMinute = Number(offset.slice(2, 4));
    if (offsetHour > 23 || offsetMinute > 59) return false;
  }

  return Number.isFinite(Date.parse(value));
}

/**
 * Parse the persisted reminder shape. Unknown fields are intentionally
 * ignored: `at` is the complete one-shot reminder domain for now.
 */
export function parseTodoReminder(value: unknown): TodoReminder | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const at = "at" in value ? value.at : undefined;
  if (typeof at !== "string") return null;
  const trimmed = at.trim();
  return isTimezoneAwareIsoDatetime(trimmed) ? { at: trimmed } : null;
}

export function reminderLocalDate(at: string, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone): string {
  const parts = zonedParts(new Date(at), timeZone);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function advanceReminder(at: string, days: number, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone): TodoReminder {
  const instant = new Date(at);
  const parts = zonedParts(instant, timeZone);
  const wallTime = new Date(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
  wallTime.setUTCDate(wallTime.getUTCDate() + days);
  wallTime.setUTCMilliseconds(instant.getUTCMilliseconds());
  const offsetAt = (timestamp: number): number => {
    const local = zonedParts(new Date(timestamp), timeZone);
    return Date.parse(`${local.year}-${local.month}-${local.day}T${local.hour}:${local.minute}:${local.second}Z`) - Math.floor(timestamp / 1000) * 1000;
  };
  let timestamp = wallTime.getTime() - offsetAt(instant.getTime());
  const candidates = [timestamp];
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const next = wallTime.getTime() - offsetAt(timestamp);
    if (next === timestamp) break;
    if (candidates.includes(next)) {
      timestamp = Math.max(next, timestamp);
      break;
    }
    candidates.push(next);
    timestamp = next;
  }
  const offsetMinutes = offsetAt(timestamp) / 60_000;
  const local = new Date(timestamp + offsetMinutes * 60_000).toISOString().replace(/Z$/, "");
  const absoluteOffset = Math.abs(offsetMinutes);
  const offset = `${offsetMinutes < 0 ? "-" : "+"}${String(Math.floor(absoluteOffset / 60)).padStart(2, "0")}:${String(absoluteOffset % 60).padStart(2, "0")}`;
  return { at: `${local.replace(/\.000$/, "")}${offset}` };
}

function zonedParts(date: Date, timeZone: string): Record<string, string> {
  return Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date).map((part) => [part.type, part.value]));
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

const reminderFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** A reminder instant in local time: "Nov 12, 9:00 AM". */
export function reminderLabel(at: string): string {
  const value = new Date(at);
  return Number.isNaN(value.getTime()) ? at : reminderFormat.format(value);
}
