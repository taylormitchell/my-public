import type { TodoEvent } from "../shared/calendar-event";
import { OriRepositoryError } from "./repository-error";

/** Google Calendar as Ori uses it; injectable so tests never call Google. */
export interface OriCalendar {
  createEvent(input: {
    calendarId: string;
    title: string;
    description: string;
    start: string;
    end: string;
    todoId?: string;
  }): Promise<TodoEvent>;
  /** The event's current times, or null when it was deleted or cancelled. */
  getEvent(input: { calendarId: string; id: string }): Promise<TodoEvent | null>;
}

type GoogleEvent = {
  id?: string;
  status?: string;
  htmlLink?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
};

export function createGoogleCalendar(): OriCalendar {
  const google = async () => ({
    createCalendarEvent: async (_input: unknown): Promise<GoogleEvent> => { throw new Error("Google Calendar is unavailable in my-public"); },
    getCalendarEvent: async (_input: unknown): Promise<GoogleEvent> => { throw new Error("Google Calendar is unavailable in my-public"); },
    GoogleRequestError: class extends Error { status = 0; },
  });
  return {
    async createEvent({ calendarId, title, description, start, end, todoId }) {
      const { createCalendarEvent } = await google();
      const created = await createCalendarEvent({
        calendarId,
        event: {
          summary: title,
          description,
          start: { dateTime: start },
          end: { dateTime: end },
          ...(todoId ? { extendedProperties: { private: { oriTodoId: todoId } } } : {}),
        },
      });
      const event = toTodoEvent(calendarId, created);
      if (!event) throw new OriRepositoryError("Google Calendar returned an event without times");
      return event;
    },
    async getEvent({ calendarId, id }) {
      const { getCalendarEvent, GoogleRequestError } = await google();
      try {
        const event = await getCalendarEvent({ calendarId, eventId: id });
        if (event.status === "cancelled") return null;
        const parsed = toTodoEvent(calendarId, event);
        if (!parsed) throw new OriRepositoryError("Only timed calendar events can be linked to a todo");
        return parsed;
      } catch (error) {
        if (error instanceof GoogleRequestError && (error.status === 404 || error.status === 410)) return null;
        throw error;
      }
    },
  };
}

function toTodoEvent(calendarId: string, event: GoogleEvent): TodoEvent | null {
  const start = event.start?.dateTime;
  const end = event.end?.dateTime;
  if (!event.id || !start || !end) return null;
  return { calendarId, id: event.id, start, end, ...(event.htmlLink ? { url: event.htmlLink } : {}) };
}

/**
 * Reads an event ID, or a Google Calendar event page URL whose `eid` encodes
 * the event ID and the calendar it belongs to.
 */
export function parseCalendarEventReference(
  reference: string,
  calendarId: string,
): { calendarId: string; id: string } {
  const trimmed = reference.trim();
  if (!/^https?:\/\//.test(trimmed)) return { calendarId, id: trimmed };
  const url = new URL(trimmed);
  const eid = url.searchParams.get("eid") ?? url.pathname.split("/").filter(Boolean).at(-1);
  const decoded = eid ? Buffer.from(eid.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8") : "";
  const [id, owner] = decoded.split(" ");
  if (!id || !/^[a-zA-Z0-9_]+$/.test(id)) throw new OriRepositoryError(`Not a Google Calendar event link: ${reference}`);
  return { calendarId: owner ? (owner.endsWith("@m") ? `${owner.slice(0, -2)}@gmail.com` : owner) : calendarId, id };
}
