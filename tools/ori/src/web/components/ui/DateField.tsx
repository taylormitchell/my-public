import { useState } from "react";
import { useDesktop } from "../../lib/desktop";
import { formatCalendarDate, normalizeScheduleDate } from "../../../shared/todo";

function dateLabel(date: string): string {
  return formatCalendarDate(date, "weekday-year");
}

/** A native date input on touch screens; a typed date ("fri", "next week", "nov 12", "2026-11-12") on desktop. */
export function DateField({ label, value, placeholder, autoFocus, onChange }: { label: string; value: string; placeholder?: string; autoFocus?: boolean; onChange(date: string, valid: boolean): void }) {
  const desktop = useDesktop();
  const [text, setText] = useState(value);
  if (!desktop) {
    return (
      <label className="field">
        <span>{label}</span>
        <input type="date" value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value, true)} />
      </label>
    );
  }
  const parsed = normalizeScheduleDate(text);
  const invalid = parsed === null && text.trim() !== "";
  return (
    <label className="field">
      <span>{label}</span>
      <input
        value={text}
        placeholder={placeholder ?? "Tomorrow, fri, nov 12…"}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-invalid={invalid || undefined}
        data-autofocus={autoFocus || undefined}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing || invalid) return;
          const save = event.currentTarget.closest("[role=dialog]")?.querySelector<HTMLButtonElement>("button[data-dialog-save]");
          if (!save) return;
          event.preventDefault();
          if (!event.repeat && !save.disabled) save.click();
        }}
        onChange={(event) => {
          setText(event.target.value);
          const date = normalizeScheduleDate(event.target.value);
          onChange(date ?? "", date !== null || !event.target.value.trim());
        }}
      />
      {text.trim() ? <small className="date-hint" data-invalid={invalid || undefined}>{parsed ? dateLabel(parsed) : "Not a date"}</small> : null}
    </label>
  );
}
