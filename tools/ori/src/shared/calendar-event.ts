import { isTimezoneAwareIsoDatetime, reminderLocalDate } from "./reminder";
import { scheduleDateLabel, todayLocalDate } from "./todo";

/** A Google Calendar event that time-blocks a todo; see SCH-10. */
export interface TodoEvent {
  calendarId: string;
  id: string;
  start: string;
  end: string;
  url?: string;
}

export function parseTodoEvent(value: unknown): TodoEvent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = Object.fromEntries(Object.entries(value));
  const { calendarId, id, start, end, url } = record;
  if (typeof calendarId !== "string" || !calendarId.trim()) return null;
  if (typeof id !== "string" || !id.trim()) return null;
  if (typeof start !== "string" || !isTimezoneAwareIsoDatetime(start)) return null;
  if (typeof end !== "string" || !isTimezoneAwareIsoDatetime(end)) return null;
  if (Date.parse(end) < Date.parse(start)) return null;
  return {
    calendarId: calendarId.trim(),
    id: id.trim(),
    start,
    end,
    ...(typeof url === "string" && url.trim() ? { url: url.trim() } : {}),
  };
}

/** Valid stored events, earliest first; malformed entries are ignored. */
export function parseTodoEvents(value: unknown): TodoEvent[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(parseTodoEvent)
    .filter((event): event is TodoEvent => event !== null)
    .sort((left, right) => Date.parse(left.start) - Date.parse(right.start));
}

export function eventLocalDate(event: TodoEvent, timeZone?: string): string {
  return reminderLocalDate(event.start, timeZone);
}

/** The earliest event on or after today, which keeps the todo booked. */
export function nextTodoEvent(value: unknown, today: string, timeZone?: string): TodoEvent | undefined {
  return parseTodoEvents(value).find((event) => eventLocalDate(event, timeZone) >= today);
}

export function sameTodoEvent(left: Pick<TodoEvent, "calendarId" | "id">, right: Pick<TodoEvent, "calendarId" | "id">): boolean {
  return left.calendarId === right.calendarId && left.id === right.id;
}

function localIso(value: Date): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  const offset = -value.getTimezoneOffset();
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T${pad(value.getHours())}:${pad(value.getMinutes())}:00${offset < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
}

/** Default Block time values: the next half hour for one hour, possibly ending after midnight. */
export function defaultBlockTime(now = new Date()): { date: string; start: string; end: string } {
  const start = new Date(now);
  start.setMinutes(Math.floor(start.getMinutes() / 30) * 30 + 30, 0, 0);
  const iso = localIso(start);
  const end = localIso(new Date(start.getTime() + 3_600_000));
  return { date: iso.slice(0, 10), start: iso.slice(11, 16), end: end.slice(11, 16) };
}

/**
 * Local date and HH:MM times as instants with the local offset. An end time
 * earlier than the start ends on the following day.
 */
export function blockTimeRange(date: string, startTime: string, endTime: string): { start: string; end: string } | { error: string } {
  const time = (value: string) => /^\d{1,2}:\d{2}$/.test(value.trim()) ? value.trim().padStart(5, "0") : "invalid";
  const start = new Date(`${date}T${time(startTime)}`);
  const end = new Date(`${date}T${time(endTime)}`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()))
    return { error: "Enter a valid date, start time and end time." };
  if (end.getTime() === start.getTime()) return { error: "End time must be after start time." };
  if (end < start) end.setDate(end.getDate() + 1);
  return { start: localIso(start), end: localIso(end) };
}

const timeFormat = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

/** An event's day and start time, and with `range` its end: "Tomorrow 7:00 PM to 8:00 PM". */
export function calendarEventLabel(event: TodoEvent, range = false): string {
  const start = new Date(event.start);
  const end = new Date(event.end);
  const day = todayLocalDate(start);
  const endDay = todayLocalDate(end);
  return `${scheduleDateLabel(day)} ${timeFormat.format(start)}${range ? ` to ${endDay === day ? "" : `${scheduleDateLabel(endDay)} `}${timeFormat.format(end)}` : ""}`;
}
