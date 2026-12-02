import type { TodoReminder } from "../../client/types";
import { isTimezoneAwareIsoDatetime } from "../../shared/reminder";

const LOCAL_REMINDER_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2}) ([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Parse the compact reminder input accepted by the TUI.
 *
 * `null` means the user intentionally cleared the reminder. `undefined`
 * means the input is not a valid local date/time or zoned ISO timestamp.
 */
export function parseReminderInput(
  input: string,
): TodoReminder | null | undefined {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const local = LOCAL_REMINDER_PATTERN.exec(trimmed);
  if (local) {
    const year = Number(local[1]);
    const month = Number(local[2]);
    const day = Number(local[3]);
    const hour = Number(local[4]);
    const minute = Number(local[5]);
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(hour, minute, 0, 0);
    if (
      Number.isNaN(date.getTime()) ||
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day ||
      date.getHours() !== hour ||
      date.getMinutes() !== minute
    ) {
      return undefined;
    }
    return { at: date.toISOString() };
  }

  return isTimezoneAwareIsoDatetime(trimmed) ? { at: trimmed } : undefined;
}

export const REMINDER_INPUT_HINT =
  "local YYYY-MM-DD HH:mm (converted to UTC) · or ISO with timezone";
