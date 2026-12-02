import { parseTodoEvent, parseTodoEvents, sameTodoEvent, type TodoEvent } from "../shared/calendar-event";
import { advanceReminder, parseTodoReminder } from "../shared/reminder";
import {
  addDays,
  advanceScheduleDate,
  calendarDaysBetween,
  normalizeRepeat,
  normalizeScheduleDate,
  readSchedule,
  scheduleState,
  todayLocalDate,
} from "../shared/todo";
import { parseLinkFile } from "./link";
import { OriRepositoryError } from "./repository-error";

/**
 * Pure todo metadata rules shared by Ori's writes and `ori check`. They
 * import no repository, index, or service code so the check bundles small.
 */

export function normalizeIdentity(uri: string): string {
  const parsed = parseLinkFile(uri);
  if (!parsed || parsed.target?.kind === "ori-heading") {
    throw new OriRepositoryError(`Invalid agent identity URI: ${uri}`);
  }
  return parsed.uri;
}

export function stringField(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function normalizeTodoReminder(value: unknown): Record<string, string> | null {
  if (value === undefined || value === null) return null;
  const reminder = parseTodoReminder(value);
  if (!reminder) {
    throw new OriRepositoryError(
      "Invalid reminder: at must be an ISO datetime with an explicit offset or Z",
    );
  }
  return { at: reminder.at };
}

export function normalizeTodoEvents(value: unknown): TodoEvent[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) throw new OriRepositoryError("Invalid events: expected a list");
  const events: TodoEvent[] = [];
  for (const entry of value) {
    const event = parseTodoEvent(entry);
    if (!event) throw new OriRepositoryError("Invalid event: needs calendarId, id, and start and end ISO datetimes with an offset, ending no earlier than it starts");
    if (!events.some((existing) => sameTodoEvent(existing, event))) events.push(event);
  }
  return events.length ? parseTodoEvents(events) : null;
}

export function recordField(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;
}

export function normalizeTodoSchedule(
  value: Record<string, unknown> | null,
  asOf = todayLocalDate(),
): Record<string, string> | null {
  if (!value) return null;
  const schedule: Record<string, string> = {};
  const input = readSchedule(value);
  for (const field of ["from", "by"] as const) {
    const date = input?.[field]?.trim();
    if (!date) continue;
    const normalized = normalizeScheduleDate(date, asOf);
    if (!normalized) throw new OriRepositoryError(`Invalid schedule ${field}: ${date}`);
    schedule[field] = normalized;
  }
  if (schedule.from && schedule.by && schedule.from > schedule.by) throw new OriRepositoryError("From must be on or before By");
  const repeat = stringField(value.repeat)?.trim();
  if (repeat) {
    const normalized = normalizeRepeat(repeat);
    if (!normalized)
      throw new OriRepositoryError(`Invalid schedule repeat: ${repeat}`);
    schedule.repeat = normalized;
    if (!schedule.from && !schedule.by) schedule.from = schedule.by = normalizeDate(asOf);
    const anchor = schedule.by ?? schedule.from!;
    try {
      advanceScheduleDate(anchor, normalized, anchor);
    } catch (error) {
      throw new OriRepositoryError(`Invalid schedule repeat: ${errorMessage(error)}`);
    }
  }
  const description = stringField(value.description)?.trim();
  if (description) schedule.description = description;
  return Object.keys(schedule).length > 0 ? schedule : null;
}

export function normalizeTodoBlocked(
  value: unknown,
): { reason?: string; by?: string } | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new OriRepositoryError("Invalid blocked todo metadata");
  }
  const record = Object.fromEntries(Object.entries(value));
  const reason = stringField(record.reason)?.trim();
  const by = stringField(record.by)?.trim();
  if (!reason && !by) {
    throw new OriRepositoryError("A blocked todo needs a reason or another todo");
  }
  return { ...(reason ? { reason } : {}), ...(by ? { by } : {}) };
}

export function normalizeTodoReview(value: unknown): { ask: string; url?: string } | null {
  if (value === null || value === undefined) return null;
  const ask = stringField(recordField(value)?.ask)?.trim();
  if (!ask) throw new OriRepositoryError("A review ask must be nonempty");
  const url = stringField(recordField(value)?.url)?.trim();
  const parsed = url ? parseLinkFile(url) : null;
  if (url && !parsed) throw new OriRepositoryError(`Review URL is not a link: ${url}`);
  return parsed ? { ask, url: parsed.uri } : { ask };
}

export function normalizeDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || normalizeScheduleDate(value) !== value) {
    throw new OriRepositoryError(`Invalid completion date: ${value}`);
  }
  return value;
}

export function localDateInTimeZone(timeZone?: string): string | undefined {
  if (!timeZone) return undefined;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) throw new OriRepositoryError(`Could not determine today's date in ${timeZone}`);
  return `${year}-${month}-${day}`;
}

export function resetLaterCount(metadata: Record<string, unknown>): void {
  const schedule = recordField(metadata.schedule);
  if (!schedule || schedule.laterCount === undefined) return;
  delete schedule.laterCount;
  metadata.schedule = schedule;
}

export function completeTodoMetadata(next: Record<string, unknown>, completed: boolean, asOf?: string, timeZone?: string): boolean {
  if (!completed) {
    next.status = "ready";
    delete next.completedAt;
    return false;
  }
  const schedule = recordField(next.schedule);
  const repeat = stringField(schedule?.repeat);
  let advanced = false;
  if (repeat) {
    const completionDate = normalizeDate(asOf ?? todayLocalDate());
    const state = scheduleState(readSchedule(schedule), completionDate);
    const date = state.by ?? state.from ?? completionDate;
    const nextDate = advanceScheduleDate(date, repeat, completionDate);
    const days = calendarDaysBetween(date, nextDate);
    const reminder = parseTodoReminder(next.reminder);
    if (reminder) {
      next.reminder = advanceReminder(reminder.at, days, timeZone);
    }
    next.schedule = { ...schedule, ...(state.from ? { from: addDays(state.from, days) } : {}), ...(state.by ? { by: addDays(state.by, days) } : {}), ...(!state.scheduled ? { from: nextDate, by: nextDate } : {}) };
    if (isCompletedMetadata(next)) next.status = "ready";
    delete next.completedAt;
    delete next.events;
    delete next.assignee;
    advanced = true;
  } else {
    next.status = "done";
    next.completedAt = new Date().toISOString();
    delete next.reminder;
  }
  resetLaterCount(next);
  delete next.review;
  return advanced;
}

export function isCompletedMetadata(metadata: Record<string, unknown>): boolean {
  return ["done", "closed", "completed"].includes(stringField(metadata.status)?.toLowerCase() ?? "");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
