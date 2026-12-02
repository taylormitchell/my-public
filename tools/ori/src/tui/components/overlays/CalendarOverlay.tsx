import { TextAttributes, type InputRenderable } from "@opentui/core";
import { useEffect, useRef } from "react";
import type { CalendarField, CalendarValues } from "../../lib/calendar";
import { leftClick } from "../../lib/mouse";
import { textInputStyle } from "../../lib/text-input";
import { COLORS } from "../../lib/theme";

export function CalendarOverlay({ path, mode, values, activeField, error, saving, width, height, onInput, onFieldSelect }: {
  path: string;
  mode: "block" | "link";
  values: CalendarValues;
  activeField: CalendarField;
  error: string;
  saving: boolean;
  width: number;
  height: number;
  onInput: (value: string) => void;
  onFieldSelect: (field: CalendarField) => void;
}) {
  const inputRef = useRef<InputRenderable>(null);
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.value = values[activeField];
    input.cursorOffset = input.value.length;
    input.focus();
  }, [activeField]);
  const fields: { field: CalendarField; label: string }[] = mode === "link"
    ? [{ field: "event", label: "Event" }]
    : [{ field: "date", label: "Date" }, { field: "start", label: "Start time" }, { field: "end", label: "End time" }];
  const overlayWidth = Math.max(1, Math.min(88, width - 4));
  return <box style={{ position: "absolute", top: 2, left: Math.max(2, Math.floor((width - overlayWidth) / 2)), width: overlayWidth, height: Math.min(14, height - 4), zIndex: 50, border: true, borderStyle: "single", borderColor: COLORS.border, backgroundColor: COLORS.overlay, padding: 1, flexDirection: "column" }}>
    <text content={mode === "block" ? "Block time" : "Link event"} style={{ fg: COLORS.bright, attributes: TextAttributes.BOLD }} />
    <text content={`/${path}`} style={{ fg: COLORS.dim, height: 1, truncate: true, wrapMode: "none" }} />
    <text content="" style={{ height: 1 }} />
    {fields.map(({ field, label }) => <box key={field} onMouseUp={leftClick(() => onFieldSelect(field))} style={{ height: 1, width: "100%", flexDirection: "row", backgroundColor: activeField === field ? COLORS.selected : COLORS.overlay }}>
      <text content={`${activeField === field ? ">" : " "} ${label.padEnd(12)}`} style={{ fg: activeField === field ? COLORS.selectedText : COLORS.amber, width: 14, flexShrink: 0 }} />
      {activeField === field ? <input key={field} ref={inputRef} focused value={values[field]} onInput={onInput} style={textInputStyle(COLORS.selected, COLORS.selectedText)} /> : <text content={values[field]} style={{ fg: COLORS.text }} />}
    </box>)}
    <text content="" style={{ height: 1 }} />
    <text content={mode === "block" ? "tomorrow, fri, nov 12, YYYY-MM-DD · time HH:mm (local)" : "Google Calendar event link or event ID"} style={{ fg: COLORS.dim, height: 1, truncate: true }} />
    <text content={saving ? "Saving…" : error} style={{ fg: COLORS.red, height: 1, truncate: true }} />
    <text content="tab next field · enter save · esc close" style={{ fg: COLORS.dimmer, height: 1 }} />
  </box>;
}
