import { TextAttributes, type InputRenderable } from "@opentui/core";
import { useEffect, useRef } from "react";
import { COLORS } from "../../lib/theme";
import { leftClick } from "../../lib/mouse";
import { REMINDER_INPUT_HINT } from "../../lib/reminder";
import { textInputStyle } from "../../lib/text-input";

export function ReminderOverlay({
  path,
  value,
  editing,
  width,
  height,
  onInput,
  onFieldSelect,
}: {
  path: string;
  value: string;
  editing: boolean;
  width: number;
  height: number;
  onInput: (value: string) => void;
  onFieldSelect: () => void;
}) {
  const inputRef = useRef<InputRenderable>(null);
  useEffect(() => {
    const input = inputRef.current;
    if (!input || !editing) return;
    input.value = value;
    input.cursorOffset = input.value.length;
    input.focus();
  }, [editing]);

  const overlayWidth = Math.max(1, Math.min(88, width - 4));
  const overlayHeight = Math.min(12, Math.max(10, height - 4));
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
        content="Set reminder"
        style={{ fg: COLORS.bright, attributes: TextAttributes.BOLD }}
      />
      <text
        content={`/${path}`}
        style={{ fg: COLORS.dim, height: 1, truncate: true, wrapMode: "none" }}
      />
      <text content="" style={{ height: 1 }} />
      <box
        onMouseUp={leftClick(onFieldSelect)}
        style={{
          height: 1,
          width: "100%",
          flexDirection: "row",
          backgroundColor: editing ? COLORS.selected : COLORS.overlay,
        }}
      >
        <text
          content={`${editing ? ">" : " "} At           `}
          style={{
            fg: editing ? COLORS.selectedText : COLORS.amber,
            width: 14,
            flexShrink: 0,
            attributes: editing ? TextAttributes.BOLD : undefined,
          }}
        />
        {editing ? (
          <input
            ref={inputRef}
            focused
            value={value}
            onInput={onInput}
            style={textInputStyle(COLORS.selected, COLORS.selectedText)}
          />
        ) : (
          <text
            content={value || "(not set)"}
            style={{
              fg: value ? COLORS.text : COLORS.dim,
              width: "100%",
              truncate: true,
              wrapMode: "none",
            }}
          />
        )}
      </box>
      <text content="" style={{ height: 1 }} />
      <text
        content={REMINDER_INPUT_HINT}
        style={{ fg: COLORS.dim, height: 1, truncate: true, wrapMode: "none" }}
      />
      <text
        content="empty clears · i edit · enter save · ctrl+x clear · esc close"
        style={{ fg: COLORS.dimmer, height: 1, truncate: true, wrapMode: "none" }}
      />
    </box>
  );
}
