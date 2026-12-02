import { useState, type ReactNode } from "react";
import { useOriStore, type TodoBulkPatch } from "../../../client/store";
import { todoReminderAtFromItem, type OriItem } from "../../../client/types";
import { formatCalendarDate, normalizeRepeat, normalizeScheduleDate, quickSchedule, scheduleSummary, statusLabel, todayLocalDate, TODO_STATUS_VALUES } from "../../../shared/todo";
import { store } from "../../lib/api";
import { reminderLabel } from "../../../shared/reminder";
import { todoSchedule, todoStatus } from "../../../client/types";
import { useSheet } from "../../lib/sheet";
import { BottomSheet } from "../ui/BottomSheet";
import { DateField } from "../ui/DateField";
import { Icon, type IconName } from "../ui/Icon";
import { useCapturedTodoField, useCapturedTodoFields } from "../todos/todo-field-target";

const QUICK_SCHEDULES = [
  { action: "today", label: "Today" },
  { action: "tomorrow", label: "Tomorrow" },
  { action: "this-weekend", label: "This weekend" },
  { action: "next-week", label: "Next week" },
  { action: "later", label: "Later" },
] as const;

const REPEAT_CHOICES = ["daily", "weekdays", "weekly", "monthly", "yearly"];

const REPEAT_SUGGESTIONS = ["daily", "weekdays", "weekly", "monthly", "yearly", "2 weeks"];

/** The todos a form edits, in the order given; missing ones are left out. */
function useTodos(paths: string[]): OriItem[] {
  const itemsByPath = useOriStore((state) => state.itemsByPath);
  return paths.flatMap((path) => itemsByPath[path] ? [itemsByPath[path]] : []);
}

/** The value every todo shares, or undefined when they differ. */
function shared<T>(items: OriItem[], value: (item: OriItem) => T): T | undefined {
  const values = items.map(value);
  return values.every((candidate) => candidate === values[0]) ? values[0] : undefined;
}

function formTitle(label: string, paths: string[]): string {
  return paths.length > 1 ? `${label} ${paths.length} todos` : label;
}

function unavailable(paths: string[]): string {
  return paths.length > 1 ? "Some of these todos are no longer available." : `/${paths[0]} is no longer the same todo.`;
}

export function StatusSheet({ paths }: { paths: string[] }) {
  const items = useTodos(paths);
  const close = useSheet((state) => state.close);
  const revalidate = useCapturedTodoFields(items, "status");
  const [error, setError] = useState<string | null>(null);
  const missing = items.length < paths.length;
  const current = shared(items, todoStatus);
  return (
    <BottomSheet title={formTitle("Status", paths)} menu onClose={close}>
      {missing ? <p role="alert">{paths.length > 1 ? "Some of these todos are no longer available." : "This todo is no longer available."}</p> : null}
      <div className="sheet-actions">
        {TODO_STATUS_VALUES.map((status) => (
          <button
            key={status}
            type="button"
            className={`sheet-action${status === current ? " selected" : ""}`}
            disabled={missing}
            onClick={async () => {
              if (status === current) {
                close();
                return;
              }
              const targets = await revalidate();
              if (!targets) {
                setError(store.getState().error ?? unavailable(paths));
                return;
              }
              if (await store.getState().updateTodos(targets.map((target) => target.path), { status })) close();
              else setError(store.getState().error ?? "Could not update the status.");
            }}
          >
            {statusLabel(status)}
            {status === current ? <span className="menu-only menu-check"><Icon name="check" size={16} /></span> : null}
          </button>
        ))}
      </div>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </BottomSheet>
  );
}

export function ScheduleSheet({ paths }: { paths: string[] }) {
  const items = useTodos(paths);
  const close = useSheet((state) => state.close);
  const revalidate = useCapturedTodoFields(items, "schedule");
  const one = paths.length === 1 ? items[0] : undefined;
  const revalidateReminder = useCapturedTodoField(one, "reminder");
  const missing = items.length < paths.length;
  const many = paths.length > 1;
  const today = todayLocalDate();
  const [from, setFrom] = useState(() => shared(items, (item) => todoSchedule(item)?.from ?? "") ?? "");
  const [by, setBy] = useState(() => shared(items, (item) => todoSchedule(item)?.by ?? "") ?? "");
  const [split, setSplit] = useState(() => from !== by);
  const [repeat, setRepeat] = useState(() => shared(items, (item) => todoSchedule(item)?.repeat ?? "") ?? "");
  const [customRepeat, setCustomRepeat] = useState(() => Boolean(repeat) && !REPEAT_CHOICES.includes(repeat));
  const [description, setDescription] = useState(() => shared(items, (item) => todoSchedule(item)?.description ?? "") ?? "");
  const [initialReminder] = useState(() => localDateTime(one ? todoReminderAtFromItem(one) : null));
  const [reminder, setReminder] = useState(initialReminder);
  const [open, setOpen] = useState<"repeat" | "reminder" | "note" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [badDates, setBadDates] = useState<string[]>([]);
  const mixed = (field: "from" | "by" | "repeat" | "description") => shared(items, (item) => todoSchedule(item)?.[field] ?? "") === undefined ? "Mixed" : undefined;
  const summary = !from && !by && (mixed("from") || mixed("by"))
    ? { title: "Mixed", detail: "Save sets one schedule on each todo" }
    : scheduleSummary(from, by, today);
  const reminderInstant = reminder ? new Date(reminder) : null;
  const edit = (change: () => void) => { change(); setError(null); };
  const dateChange = (field: string, apply: (date: string) => void) => (date: string, valid: boolean) => edit(() => {
    setBadDates((current) => valid ? current.filter((candidate) => candidate !== field) : [...new Set([...current, field])]);
    apply(date);
  });
  const toggle = (row: NonNullable<typeof open>) => setOpen((current) => current === row ? null : row);

  const apply = async (change: (paths: string[]) => Promise<unknown>, failure: string) => {
    const targets = await revalidate();
    if (!targets) {
      setError(store.getState().error ?? unavailable(paths));
      return;
    }
    await change(targets.map((target) => target.path));
    if (store.getState().error) setError(store.getState().error ?? failure);
    else close();
  };

  const save = async () => {
    if (badDates.length) {
      setError("Enter a valid calendar date.");
      return;
    }
    const normalizedRepeat = repeat.trim() ? normalizeRepeat(repeat) : null;
    if (repeat.trim() && !normalizedRepeat) {
      setError("Repeat must look like daily, weekdays, weekly mon,thu, monthly, yearly, or 3 days.");
      return;
    }
    let normalizedFrom = from.trim() ? normalizeScheduleDate(from) : null;
    let normalizedBy = by.trim() ? normalizeScheduleDate(by) : null;
    if ((from.trim() && !normalizedFrom) || (by.trim() && !normalizedBy)) {
      setError("Enter a valid calendar date.");
      return;
    }
    if (normalizedFrom && normalizedBy && normalizedFrom > normalizedBy) { setError("Start must be on or before Do by."); return; }
    if (!normalizedFrom && !normalizedBy && normalizedRepeat) normalizedFrom = normalizedBy = todayLocalDate();
    const effectiveDate = normalizedBy ?? normalizedFrom;
    if (effectiveDate && normalizedRepeat && /month/.test(normalizedRepeat) && Number(effectiveDate.slice(-2)) > 28) {
      setError("Monthly repeats on days 29 to 31 are not supported.");
      return;
    }
    if (effectiveDate && normalizedRepeat && /year/.test(normalizedRepeat) && effectiveDate.slice(5) === "02-29") {
      setError("Yearly repeats on February 29 are not supported.");
      return;
    }
    if (reminderInstant && Number.isNaN(reminderInstant.getTime())) {
      setError("Enter a valid reminder time.");
      return;
    }
    const next = {
      ...(normalizedFrom ? { from: normalizedFrom } : {}),
      ...(normalizedBy ? { by: normalizedBy } : {}),
      ...(normalizedRepeat ? { repeat: normalizedRepeat } : {}),
      ...(description.trim() ? { description: description.trim() } : {}),
    };
    const patch: TodoBulkPatch = { schedule: Object.keys(next).length ? next : null };
    if (one && reminder !== initialReminder) {
      if (!(await revalidateReminder())) {
        setError(store.getState().error ?? unavailable(paths));
        return;
      }
      patch.reminder = reminderInstant ? { at: reminderInstant.toISOString() } : null;
    }
    await apply((targets) => store.getState().updateTodos(targets, patch), "Could not save the schedule.");
  };

  return (
    <BottomSheet title={formTitle("Schedule", paths)} onClose={close}>
      {!missing ? (
        <div className="schedule-quick">
          {QUICK_SCHEDULES.map(({ action, label }) => {
            const hint = quickScheduleHint(action, today);
            return (
              <button
                key={action}
                type="button"
                title={hint ?? undefined}
                onClick={() => void apply((targets) => store.getState().scheduleTodos(targets, action), "Could not apply the schedule.")}
              >
                {label}
                {hint ? <small aria-hidden="true">{hint}</small> : null}
              </button>
            );
          })}
        </div>
      ) : null}
      {missing ? <p role="alert">{many ? "Some of these todos are no longer available." : "This todo is no longer available."} Your schedule edits are still here.</p> : null}
      <div className="schedule-summary" aria-live="polite">
        <strong>{summary.title}</strong>
        <span>{summary.detail}</span>
      </div>
      {split ? (
        <>
          <div className="schedule-dates">
            <DateField label="Start" autoFocus value={from} placeholder={mixed("from")} onChange={dateChange("from", setFrom)} />
            <DateField label="Do by" value={by} placeholder={mixed("by")} onChange={dateChange("by", setBy)} />
          </div>
          <button type="button" className="schedule-link" onClick={() => edit(() => { const date = by || from; setFrom(date); setBy(date); setBadDates([]); setSplit(false); })}>
            Use one date
          </button>
        </>
      ) : (
        <>
          <DateField label="Date" autoFocus value={by} placeholder={mixed("by")} onChange={dateChange("by", (date) => { setFrom(date); setBy(date); })} />
          <button type="button" className="schedule-link" onClick={() => edit(() => { setBadDates([]); setSplit(true); })}>
            Split into start and do-by dates
          </button>
        </>
      )}
      <div className="schedule-rows">
        <ScheduleRow icon="repeat" label="Repeat" value={repeat ? capitalize(repeat) : mixed("repeat") ?? "None"} open={open === "repeat"} onToggle={() => toggle("repeat")}>
          <div className="schedule-choices">
            {["", ...REPEAT_CHOICES].map((choice) => (
              <button
                key={choice || "none"}
                type="button"
                aria-pressed={!customRepeat && repeat === choice}
                onClick={() => edit(() => { setRepeat(choice); setCustomRepeat(false); })}
              >
                {choice ? capitalize(choice) : "None"}
              </button>
            ))}
            <button type="button" aria-pressed={customRepeat} onClick={() => edit(() => setCustomRepeat(true))}>Custom</button>
          </div>
          {customRepeat ? (
            <label className="field">
              <span>Custom repeat</span>
              <input list="repeat-suggestions" value={repeat} placeholder="weekly mon,thu, 3 days, 2 weeks…" onChange={(event) => edit(() => setRepeat(event.target.value))} />
            </label>
          ) : null}
        </ScheduleRow>
        {one ? (
          <ScheduleRow icon="bell" label="Reminder" value={reminderInstant && !Number.isNaN(reminderInstant.getTime()) ? reminderLabel(reminderInstant.toISOString()) : "None"} open={open === "reminder"} onToggle={() => toggle("reminder")}>
            <label className="field">
              <span>Remind at</span>
              <input type="datetime-local" value={reminder} onChange={(event) => edit(() => setReminder(event.target.value))} />
            </label>
            {reminderInstant && reminderInstant.getTime() < Date.now() ? <p className="sheet-hint">This time is in the past and will be delivered on the next delivery pass.</p> : null}
            {reminder ? <button type="button" className="schedule-link" onClick={() => edit(() => setReminder(""))}>Remove reminder</button> : null}
          </ScheduleRow>
        ) : null}
        <ScheduleRow icon="edit" label="Note" value={description || mixed("description") || "Add"} open={open === "note"} onToggle={() => toggle("note")}>
          <label className="field">
            <span>Note</span>
            <input value={description} placeholder={mixed("description")} onChange={(event) => edit(() => setDescription(event.target.value))} />
          </label>
        </ScheduleRow>
      </div>
      <datalist id="repeat-suggestions">
        {REPEAT_SUGGESTIONS.map((value) => (
          <option key={value} value={value} />
        ))}
      </datalist>
      {many ? <p className="sheet-hint">Save sets this schedule on each selected todo.</p> : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="sheet-buttons">
        <button
          type="button"
          className="secondary"
          disabled={missing}
          onClick={() => void apply((targets) => store.getState().updateTodos(targets, { schedule: null }), "Could not clear the schedule.")}
        >
          Clear
        </button>
        <button type="button" className="primary" data-dialog-save aria-keyshortcuts="Meta+Enter Control+Enter" onClick={() => void save()}>
          Save
        </button>
      </div>
    </BottomSheet>
  );
}

function ScheduleRow({ icon, label, value, open, onToggle, children }: { icon: IconName; label: string; value: string; open: boolean; onToggle(): void; children: ReactNode }) {
  return (
    <>
      <button type="button" className="schedule-row" aria-expanded={open} onClick={onToggle}>
        <Icon name={icon} size={18} />
        <span className="schedule-row-label">{label}</span>
        <span className="schedule-row-value">{value}</span>
      </button>
      {open ? <div className="schedule-row-panel">{children}</div> : null}
    </>
  );
}

function capitalize(value: string): string {
  return value[0]!.toUpperCase() + value.slice(1);
}

function quickScheduleHint(action: (typeof QUICK_SCHEDULES)[number]["action"], today: string): string | null {
  if (action === "later") return null;
  const date = quickSchedule(undefined, action, today).by!;
  return action === "today" || action === "tomorrow" ? formatCalendarDate(date, "weekday") : `by ${formatCalendarDate(date, date.slice(0, 4) === today.slice(0, 4) ? "day" : "year")}`;
}

/** `datetime-local` value for an instant, in this device's time zone. */
function localDateTime(at: string | null): string {
  if (!at) return "";
  const value = new Date(at);
  if (Number.isNaN(value.getTime())) return "";
  const offset = value.getTimezoneOffset() * 60_000;
  return new Date(value.getTime() - offset).toISOString().slice(0, 16);
}

export function ReminderSheet({ path }: { path: string }) {
  const item = useOriStore((state) => state.itemsByPath[path]);
  const close = useSheet((state) => state.close);
  const revalidate = useCapturedTodoField(item, "reminder");
  const [value, setValue] = useState(() => localDateTime(item ? todoReminderAtFromItem(item) : null));
  const [error, setError] = useState<string | null>(null);
  const instant = value ? new Date(value) : null;
  const valid = instant !== null && !Number.isNaN(instant.getTime());
  return (
    <BottomSheet title="Reminder" onClose={close}>
      {!item ? <p role="alert">This todo is no longer available. Your reminder edit is still here.</p> : null}
      <label className="field">
        <span>Remind at</span>
        <input type="datetime-local" value={value} onChange={(event) => { setValue(event.target.value); setError(null); }} />
      </label>
      {valid && instant && instant.getTime() < Date.now() ? <p>This time is in the past and will be delivered on the next delivery pass.</p> : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="sheet-buttons">
        <button
          type="button"
          className="secondary"
          disabled={!item}
          onClick={async () => {
            const target = await revalidate();
            if (!target) {
              setError(store.getState().error ?? `/${path} is no longer the same todo.`);
              return;
            }
            if (await store.getState().setTodoReminder(target.path, null)) close();
            else setError(store.getState().error ?? "Could not clear the reminder.");
          }}
        >
          Clear
        </button>
        <button
          type="button"
          className="primary"
          data-dialog-save
          aria-keyshortcuts="Meta+Enter Control+Enter"
          disabled={!valid || !item}
          onClick={async () => {
            if (!instant || !valid) return;
            const target = await revalidate();
            if (!target) {
              setError(store.getState().error ?? `/${path} is no longer the same todo.`);
              return;
            }
            if (await store.getState().setTodoReminder(target.path, { at: instant.toISOString() })) close();
            else setError(store.getState().error ?? "Could not save the reminder.");
          }}
        >
          Save
        </button>
      </div>
    </BottomSheet>
  );
}
