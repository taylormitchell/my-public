import { TextAttributes, type InputRenderable } from "@opentui/core";
import { useEffect, useRef } from "react";
import { COLORS } from "../../lib/theme";
import { leftClick } from "../../lib/mouse";
import { textInputStyle } from "../../lib/text-input";

export type TodoBlockField = "reason" | "by";

export interface TodoBlockValues {
  reason: string;
  by: string;
}

export function TodoBlockOverlay({
  path,
  values,
  activeField,
  editing,
  width,
  height,
  onInput,
  onFieldSelect,
}: {
  path: string;
  values: TodoBlockValues;
  activeField: TodoBlockField;
  editing: boolean;
  width: number;
  height: number;
  onInput: (value: string) => void;
  onFieldSelect: (field: TodoBlockField) => void;
}) {
  const inputRef = useRef<InputRenderable>(null);
  useEffect(() => {
    const input = inputRef.current;
    if (!input || !editing || activeField !== "reason") return;
    input.value = values.reason;
    input.cursorOffset = input.value.length;
    input.focus();
  }, [activeField, editing]);

  const overlayWidth = Math.max(1, Math.min(88, width - 4));
  const overlayHeight = Math.min(14, Math.max(10, height - 4));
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
        content="Set blocker"
        style={{ fg: COLORS.bright, attributes: TextAttributes.BOLD }}
      />
      <text
        content={`/${path}`}
        style={{ fg: COLORS.dim, height: 1, truncate: true, wrapMode: "none" }}
      />
      <text content="" style={{ height: 1 }} />
      <BlockField
        label="Reason"
        value={values.reason}
        selected={activeField === "reason"}
        editing={editing && activeField === "reason"}
        inputRef={inputRef}
        onInput={onInput}
        onSelect={() => onFieldSelect("reason")}
      />
      <BlockField
        label="Blocked by"
        value={values.by || "(not set)"}
        selected={activeField === "by"}
        editing={false}
        onSelect={() => onFieldSelect("by")}
      />
      <text content="" style={{ height: 1 }} />
      <text
        content={
          activeField === "by"
            ? "i / enter choose a todo · ctrl+x clear"
            : "i edit reason · empty clears"
        }
        style={{ fg: COLORS.dim, height: 1, truncate: true, wrapMode: "none" }}
      />
      <text
        content="tab / shift-tab switch fields · enter save · esc cancel"
        style={{ fg: COLORS.dimmer, height: 1, truncate: true, wrapMode: "none" }}
      />
    </box>
  );
}

function BlockField({
  label,
  value,
  selected,
  editing,
  inputRef,
  onInput,
  onSelect,
}: {
  label: string;
  value: string;
  selected: boolean;
  editing: boolean;
  inputRef?: { current: InputRenderable | null };
  onInput?: (value: string) => void;
  onSelect: () => void;
}) {
  return (
    <box
      onMouseUp={leftClick(onSelect)}
      style={{
        height: 1,
        width: "100%",
        flexDirection: "row",
        backgroundColor: selected ? COLORS.selected : COLORS.overlay,
      }}
    >
      <text
        content={`${selected ? ">" : " "} ${label.padEnd(12)} `}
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
          value={value}
          onInput={onInput}
          style={textInputStyle(COLORS.selected, COLORS.selectedText)}
        />
      ) : (
        <text
          content={value}
          style={{
            fg: value && value !== "(not set)"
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
}
