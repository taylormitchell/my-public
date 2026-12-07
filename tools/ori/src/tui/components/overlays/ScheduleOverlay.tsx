import { TextAttributes, type InputRenderable } from "@opentui/core";
import { useEffect, useRef } from "react";
import { COLORS } from "../../lib/theme";
import { leftClick } from "../../lib/mouse";
import { textInputStyle } from "../../lib/text-input";
import {
  normalizeScheduleDate,
  scheduleSummary,
  TODO_SCHEDULE_FIELDS,
  type TodoScheduleField,
} from "../../../shared/todo";

export type ScheduleValues = Record<TodoScheduleField, string>;

const FIELD_LABELS: Record<TodoScheduleField, string> = {
  from: "From",
  by: "By",
  repeat: "Repeat",
  description: "Description",
};

export function ScheduleOverlay({
  target,
  values,
  activeField,
  editing,
  width,
  height,
  onInput,
  onFieldSelect,
}: {
  /** The todo or todos it edits, as the title shows them. */
  target: string;
  values: ScheduleValues;
  activeField: TodoScheduleField;
  editing: boolean;
  width: number;
  height: number;
  onInput: (value: string) => void;
  onFieldSelect: (field: TodoScheduleField) => void;
}) {
  const inputRef = useRef<InputRenderable>(null);
  useEffect(() => {
    const input = inputRef.current;
    if (!input || !editing) return;
    input.value = values[activeField];
    input.cursorOffset = input.value.length;
    input.focus();
  }, [activeField, editing]);

  const overlayWidth = Math.max(1, Math.min(88, width - 4));
  const overlayHeight = Math.min(16, Math.max(13, height - 4));
  return (
    <box
      style={{
        position: "absolute",
        top: 2,
        left: Math.max(2, Math.floor((width - overlayWidth) / 2)),
        width: overlayWidth,
        height: overlayHeight,
        zIndex: 50,
        border: true,
        borderStyle: "single",
        borderColor: COLORS.border,
        backgroundColor: COLORS.overlay,
        padding: 1,
        flexDirection: "column",
      }}
    >
      <text
        content="Set schedule"
        style={{ fg: COLORS.bright, attributes: TextAttributes.BOLD }}
      />
      <text
        content={target}
        style={{ fg: COLORS.dim, height: 1, truncate: true, wrapMode: "none" }}
      />
      <text content="" style={{ height: 1 }} />
      {TODO_SCHEDULE_FIELDS.map((field) => {
        const selected = field === activeField;
        return (
          <box
            key={field}
            onMouseUp={leftClick(() => onFieldSelect(field))}
            style={{
              height: 1,
              width: "100%",
              flexDirection: "row",
              backgroundColor: selected ? COLORS.selected : COLORS.overlay,
            }}
          >
            <text
              content={`${selected ? ">" : " "} ${FIELD_LABELS[field].padEnd(12)} `}
              style={{
                fg: selected ? COLORS.selectedText : COLORS.amber,
                width: 16,
                flexShrink: 0,
                attributes: selected ? TextAttributes.BOLD : undefined,
              }}
            />
            {selected && editing ? (
              <input
                ref={inputRef}
                focused
                value={values[field]}
                onInput={onInput}
                style={textInputStyle(COLORS.selected, COLORS.selectedText)}
              />
            ) : (
              <text
                content={values[field] || "(not set)"}
                style={{
                  fg: values[field]
                    ? selected
                      ? COLORS.selectedText
                      : COLORS.text
                    : COLORS.dim,
                  width: "100%",
                  truncate: true,
                  wrapMode: "none",
                }}
              />
            )}
          </box>
        );
      })}
      <text content="" style={{ height: 1 }} />
      <text
        content={summaryText(values)}
        style={{ fg: COLORS.text, height: 1, truncate: true, wrapMode: "none" }}
      />
      <text
        content={fieldHint(activeField)}
        style={{ fg: COLORS.dim, height: 1, truncate: true, wrapMode: "none" }}
      />
      <text
        content="tab switch · ctrl+o On (set both) · i edit · enter save · ctrl+x clear · esc cancel"
        style={{ fg: COLORS.dimmer, height: 1, truncate: true, wrapMode: "none" }}
      />
    </box>
  );
}

function summaryText(values: ScheduleValues): string {
  const from = values.from.trim() ? normalizeScheduleDate(values.from) : "";
  const by = values.by.trim() ? normalizeScheduleDate(values.by) : "";
  if (from === null || by === null) return "Unrecognized date";
  const summary = scheduleSummary(from, by);
  return `${summary.title} · ${summary.detail}`;
}

function fieldHint(field: TodoScheduleField): string {
  if (field === "from" || field === "by") return "tomorrow, fri, next week, nov 12, +2w, YYYY-MM-DD · ctrl+o sets both · empty clears";
  if (field === "repeat") {
    return "daily / weekdays / weekly mon,wed / 2 weeks · empty clears";
  }
  return "why this should resurface · empty clears";
}
