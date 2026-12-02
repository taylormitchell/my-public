export const STATUS_CATEGORIES = [
  "backlog",
  "ready",
  "active",
  "review",
  "done",
  "closed",
] as const;

export type StatusCategory = (typeof STATUS_CATEGORIES)[number];

export interface StatusConfig {
  [category: string]: string[];
}

export const TODO_STATUS_VALUES = [
  "ready",
  "active",
  "backlog",
  "done",
  "closed",
] as const;

/** Statuses that no longer keep a todo's dependents blocked. */
export function isTodoTerminalStatus(status: string): boolean {
  return ["done", "closed", "completed", "cancelled", "canceled"].includes(
    status.trim().toLowerCase(),
  );
}

export const DEFAULT_STATUSES: StatusConfig = {
  backlog: ["backlog"],
  ready: ["ready"],
  active: ["active"],
  done: ["done"],
  closed: ["closed"],
};

const CATEGORY_ICONS: Record<StatusCategory, string> = {
  backlog: "◇",
  ready: "○",
  active: "◒",
  review: "◉",
  done: "✓",
  closed: "✕",
};

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const WEEKDAY_INDEX = new Map<string, number>(
  WEEKDAYS.map((day, index) => [day, index]),
);

export interface TodoSchedule {
  from?: string;
  by?: string;
  repeat?: string;
  description?: string;
  /** Number of times the persisted Schedule later action has been used. */
  laterCount?: number;
}

export const TODO_SCHEDULE_FIELDS = [
  "from",
  "by",
  "repeat",
  "description",
] as const;

export type TodoScheduleField = (typeof TODO_SCHEDULE_FIELDS)[number];

export function isStatusCategory(value: string): value is StatusCategory {
  return STATUS_CATEGORIES.includes(value as StatusCategory);
}

export function getStatusCategory(
  status: string,
  statuses: StatusConfig = DEFAULT_STATUSES,
): StatusCategory {
  for (const [category, values] of Object.entries(statuses)) {
    if (values.includes(status) && isStatusCategory(category)) {
      return category;
    }
  }
  return "ready";
}

export function statusIcon(
  status: string,
  statuses: StatusConfig = DEFAULT_STATUSES,
): string {
  return CATEGORY_ICONS[getStatusCategory(status, statuses)] || "?";
}

export function statusLabel(status: string): string {
  const normalized = status.trim().toLowerCase();
  if (normalized === "active") return "In progress";
  if (normalized === "review") return "Your move";
  return status.charAt(0).toUpperCase() + status.slice(1);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function calendarDate(year: number, month: number, day: number): string | null {
  const date = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return formatLocalDate(new Date(year, month, day)) === date ? date : null;
}

/** A typed date such as "tomorrow", "fri", "nov 12", "12 nov 2027", "in 3 days", "+2w" or "2026-11-12", as a calendar date. */
export function normalizeScheduleDate(input: string, asOf = todayLocalDate()): string | null {
  const text = input.trim().toLowerCase().replace(/\s+/g, " ").replace(/,/g, "");
  if (!text) return null;
  if (text === "today") return asOf;
  if (text === "tomorrow") return addDays(asOf, 1);
  if (text === "yesterday") return addDays(asOf, -1);

  const dateOnly = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) return calendarDate(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));

  const offset = text.match(/^(?:in |\+)?(\d+) ?(d|day|days|w|wk|wks|week|weeks)$/);
  if (offset) return addDays(asOf, Number(offset[1]) * (offset[2]!.startsWith("w") ? 7 : 1));

  const weekday = text.match(/^(?:next |this )?([a-z]{3,9})$/);
  const weekdayIndex = weekday ? WEEKDAY_NAMES.findIndex((name) => name.startsWith(weekday[1]!)) : -1;
  if (weekdayIndex >= 0) return addDays(asOf, (weekdayIndex - parseDate(asOf).getDay() + 7) % 7 || 7);

  const named = text.match(/^(?:([a-z]{3,}) (\d{1,2})|(\d{1,2}) ([a-z]{3,}))(?: (\d{4}))?$/);
  if (named) {
    const word = named[1] ?? named[4]!;
    const month = MONTHS.findIndex((name) => word.startsWith(name));
    const day = Number(named[2] ?? named[3]);
    if (month < 0) return null;
    if (named[5]) return calendarDate(Number(named[5]), month, day);
    const year = Number(asOf.slice(0, 4));
    const candidate = calendarDate(year, month, day);
    return candidate && candidate < asOf ? calendarDate(year + 1, month, day) : candidate;
  }

  // Other full dates, such as an ISO timestamp, keep their own year.
  if (!/\d{4}/.test(text)) return null;
  const date = new Date(input.trim());
  return Number.isNaN(date.getTime()) ? null : formatLocalDate(date);
}

export function normalizeRepeat(input: string): string | null {
  const trimmed = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (!trimmed) return null;
  if (["daily", "weekdays", "weekly", "monthly", "yearly"].includes(trimmed)) {
    return trimmed;
  }

  const weekly = trimmed.match(/^weekly\s+(.+)$/);
  if (weekly) {
    const days = weekly[1]
      .split(",")
      .map((day) => day.trim().slice(0, 3).toLowerCase());
    if (days.some((day) => !WEEKDAY_INDEX.has(day))) return null;
    const unique = Array.from(new Set(days));
    return unique.length > 0 ? `weekly ${unique.join(",")}` : null;
  }

  const interval = trimmed.match(
    /^(\d+)\s+(day|days|week|weeks|month|months|year|years)$/,
  );
  if (!interval) return null;
  const count = Number(interval[1]);
  if (!Number.isInteger(count) || count < 1) return null;
  const unit = interval[2].replace(/s$/, "");
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

export function isScheduledForFuture(
  schedule: TodoSchedule | undefined,
  asOf: string,
): boolean {
  return scheduleState(schedule, asOf).state === "scheduled";
}

export function readSchedule(value: unknown): TodoSchedule | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const field = (key: string) => { const v: unknown = Reflect.get(value, key); return typeof v === "string" && v ? v : undefined; };
  const from = field("from");
  const by = field("by");
  const count: unknown = Reflect.get(value, "laterCount");
  return {
    ...(from ? { from } : {}), ...(by ? { by } : {}),
    ...(field("repeat") ? { repeat: field("repeat") } : {}),
    ...(field("description") ? { description: field("description") } : {}),
    ...(typeof count === "number" ? { laterCount: count } : {}),
  };
}

export function scheduleState(schedule: TodoSchedule | null | undefined, today: string) {
  const by = schedule?.by;
  const from = schedule?.from && by && schedule.from > by ? by : schedule?.from;
  const future = Boolean(from && from > today);
  const on = Boolean(from && from === by);
  const nextDate = future ? from : by;
  const state = by && by < today ? "overdue" : future ? "scheduled" : by === today ? "due" : "available";
  const label = on && by ? scheduleDateLabel(by, today)
    : from && by && future ? `${scheduleDateLabel(from, today)} to ${scheduleDateLabel(by, today)}`
    : by ? `by ${scheduleDateLabel(by, today)}`
    : from && future ? `from ${scheduleDateLabel(from, today)}` : "";
  return { state, nextDate, label, from, by, on, scheduled: Boolean(from || by), actionable: !future, overdue: Boolean(by && by < today) };
}

export function scheduleDateLabel(date: string, today = todayLocalDate()): string {
  const days = calendarDaysBetween(today, date);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  const sameYear = date.slice(0, 4) === today.slice(0, 4);
  return formatCalendarDate(date, days > 1 && days < 7 ? "weekday" : sameYear ? "day" : "year");
}

/** A query group heading: ISO dates become "Today", "Wed, Nov 4", "Nov 12", or "Jan 3, 2027"; other labels pass through. */
export function dateGroupLabel(label: string, today = todayLocalDate()): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(label) || Number.isNaN(parseDate(label).getTime())) return label;
  const days = calendarDaysBetween(today, label);
  if (days > 1 && days < 7) return formatCalendarDate(label, label.slice(0, 4) === today.slice(0, 4) ? "weekday-day" : "weekday-year");
  return scheduleDateLabel(label, today);
}

/** What a schedule means: when the todo is hidden, actionable, and due (SCH-03, SCH-06). */
export function scheduleSummary(from: string, by: string, today = todayLocalDate()): { title: string; detail: string } {
  if (!from && !by) return { title: "No date", detail: "Not due" };
  const state = scheduleState({ ...(from ? { from } : {}), ...(by ? { by } : {}) }, today);
  const long = (date: string) => formatCalendarDate(date, date.slice(0, 4) === today.slice(0, 4) ? "weekday-day" : "weekday-year");
  const due = !state.by ? null
    : state.by < today ? `overdue since ${long(state.by)}`
    : state.by === today ? "due today"
    : `due ${long(state.by)}`;
  if (state.on) return { title: state.label, detail: due!.charAt(0).toUpperCase() + due!.slice(1) };
  const start = state.actionable ? "Can do now" : `Hidden until ${long(state.from!)}`;
  return {
    title: state.label || "Available now",
    detail: `${start} · ${due ?? (state.actionable ? "no due date" : "never due on its own")}`,
  };
}

// Building a DateTimeFormat is costly, and queries and todo rows label every scheduled todo.
const dateLabelFormats = new Map<string, Intl.DateTimeFormat>();
const dateLabelOptions = {
  weekday: { weekday: "short" },
  day: { month: "short", day: "numeric" },
  year: { month: "short", day: "numeric", year: "numeric" },
  "weekday-day": { weekday: "short", month: "short", day: "numeric" },
  "weekday-year": { weekday: "short", month: "short", day: "numeric", year: "numeric" },
} as const;

/** A calendar date in one of the clients' shared label forms, the same on every device. */
export function formatCalendarDate(date: string, kind: keyof typeof dateLabelOptions): string {
  let format = dateLabelFormats.get(kind);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", dateLabelOptions[kind]);
    dateLabelFormats.set(kind, format);
  }
  return format.format(parseDate(date));
}

export function calendarDaysBetween(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
}

export function quickSchedule(schedule: TodoSchedule | undefined, action: "today" | "tomorrow" | "this-weekend" | "next-week" | "later", today: string): TodoSchedule {
  const current = scheduleState(schedule, today);
  const { laterCount: _, ...rest } = schedule ?? {};
  if (action === "today" || action === "tomorrow") {
    const date = action === "today" ? today : addDays(today, 1);
    return { ...rest, from: date, by: date };
  }
  const sunday = addDays(today, (7 - parseDate(today).getDay()) % 7);
  if (action === "this-weekend") {
    const saturday = addDays(sunday, -1);
    return { ...rest, from: saturday > today ? saturday : today, by: sunday };
  }
  if (action === "next-week") {
    const nextSunday = addDays(sunday, 7);
    const from = current.on ? undefined : current.from;
    return { ...rest, from, by: from && from > nextSunday ? from : nextSunday };
  }
  const laterCount = (schedule?.laterCount ?? 0) + 1;
  const anchor = current.by ?? current.from ?? today;
  const moved = scheduleLaterDate(anchor > today ? anchor : today, laterCount);
  if (current.on || !current.scheduled) return { ...rest, from: moved, by: moved, laterCount };
  if (!current.by) return { ...rest, from: moved, laterCount };
  return { ...rest, from: current.from, by: current.from && current.from > moved ? current.from : moved, laterCount };
}

export function todayLocalDate(asOf: Date = new Date()): string {
  return formatLocalDate(asOf);
}

export function scheduleLaterDays(useCount: number): number {
  if (!Number.isSafeInteger(useCount) || useCount < 1) {
    throw new Error(`Invalid schedule later use count: ${useCount}`);
  }
  const days = 2 ** useCount;
  if (!Number.isSafeInteger(days) || days > 100_000_000) {
    throw new Error("Schedule later backoff is too large");
  }
  return days;
}

export function scheduleLaterDate(asOf: string, useCount: number): string {
  const normalizedAsOf = normalizeScheduleDate(asOf);
  if (!normalizedAsOf) throw new Error(`Invalid as-of date: ${asOf}`);
  const next = parseDate(normalizedAsOf);
  next.setDate(next.getDate() + scheduleLaterDays(useCount));
  if (Number.isNaN(next.getTime())) {
    throw new Error("Schedule later date is outside the supported range");
  }
  return formatLocalDate(next);
}

export function advanceScheduleDate(
  date: string,
  repeat: string,
  asOf: string,
): string {
  const normalizedDate = normalizeScheduleDate(date);
  if (!normalizedDate) throw new Error(`Invalid schedule date: ${date}`);
  const normalizedRepeat = normalizeRepeat(repeat);
  if (!normalizedRepeat) throw new Error(`Invalid repeat: ${repeat}`);
  const normalizedAsOf = normalizeScheduleDate(asOf);
  if (!normalizedAsOf) throw new Error(`Invalid as-of date: ${asOf}`);

  let next = advanceOnce(normalizedDate, normalizedRepeat);
  let guard = 1;
  while (next <= normalizedAsOf) {
    next = advanceOnce(next, normalizedRepeat);
    guard += 1;
    if (guard > 10000) {
      throw new Error(`Could not advance schedule date for repeat: ${repeat}`);
    }
  }
  return next;
}

function advanceOnce(date: string, repeat: string): string {
  if (repeat === "daily") return addDays(date, 1);
  if (repeat === "weekdays") return addWeekday(date);
  if (repeat === "weekly") return addDays(date, 7);
  if (repeat === "monthly") return addMonths(date, 1);
  if (repeat === "yearly") return addYears(date, 1);

  const weekly = repeat.match(/^weekly\s+(.+)$/);
  if (weekly) return nextListedWeekday(date, weekly[1].split(","));

  const interval = repeat.match(/^(\d+)\s+(day|days|week|weeks|month|months|year|years)$/);
  if (interval) {
    const count = Number(interval[1]);
    const unit = interval[2]!.replace(/s$/, "");
    if (unit === "day") return addDays(date, count);
    if (unit === "week") return addDays(date, count * 7);
    if (unit === "month") return addMonths(date, count);
    if (unit === "year") return addYears(date, count);
  }

  throw new Error(`Invalid repeat: ${repeat}`);
}

function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDate(date: string): Date {
  return new Date(`${date}T00:00:00`);
}

export function addDays(date: string, days: number): string {
  const next = parseDate(date);
  next.setDate(next.getDate() + days);
  return formatLocalDate(next);
}

function addWeekday(date: string): string {
  let next = addDays(date, 1);
  while ([0, 6].includes(parseDate(next).getDay())) next = addDays(next, 1);
  return next;
}

function nextListedWeekday(date: string, days: string[]): string {
  const wanted = days
    .map((day) => WEEKDAY_INDEX.get(day))
    .filter((day): day is number => day !== undefined);
  if (wanted.length === 0) throw new Error("weekly repeat needs at least one weekday");
  let next = addDays(date, 1);
  while (!wanted.includes(parseDate(next).getDay())) next = addDays(next, 1);
  return next;
}

function addMonths(date: string, months: number): string {
  const current = parseDate(date);
  const day = current.getDate();
  if (day > 28) {
    throw new Error("Monthly repeats on days 29-31 are not supported yet");
  }
  const next = new Date(current);
  next.setMonth(next.getMonth() + months);
  if (next.getDate() !== day) throw new Error("Monthly repeat produced an invalid date");
  return formatLocalDate(next);
}

function addYears(date: string, years: number): string {
  const current = parseDate(date);
  if (current.getMonth() === 1 && current.getDate() === 29) {
    throw new Error("Yearly repeats on Feb 29 are not supported yet");
  }
  const next = new Date(current);
  next.setFullYear(next.getFullYear() + years);
  return formatLocalDate(next);
}
