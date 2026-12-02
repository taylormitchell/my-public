import { nextTodoEvent, todoEventsFromItem, todoReminderAtFromItem, type OriItem, type TodoEvent } from "../../client/types";
import { calendarEventLabel, defaultBlockTime } from "../../shared/calendar-event";
import { reminderLabel, reminderLocalDate } from "../../shared/reminder";
import { todayLocalDate } from "../../shared/todo";

export type CalendarValues = { date: string; start: string; end: string; event: string };
export type CalendarField = keyof CalendarValues;

export function calendarMarker(item: OriItem): string {
  const event = nextTodoEvent(todoEventsFromItem(item), todayLocalDate());
  return event ? `▦ ${calendarEventLabel(event)}` : "";
}

export function reminderMarker(item: OriItem): string {
  const at = todoReminderAtFromItem(item);
  if (!at) return "";
  const label = reminderLabel(at);
  return `◷ ${reminderLocalDate(at) === todayLocalDate() ? label.split(", ").at(-1) : label}`;
}

export function initialCalendarValues(now = new Date()): CalendarValues {
  return { ...defaultBlockTime(now), event: "" };
}
