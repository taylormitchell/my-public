import { TextAttributes } from "@opentui/core";
import { COLORS } from "../../lib/theme";
import { leftClick } from "../../lib/mouse";
import { textInputStyle } from "../../lib/text-input";
import type { CommandOption } from "./CommandBar";

export function SlashCommandMenu({
  query,
  options,
  selectedIndex,
  anchorTop,
  anchorLeft,
  width,
  height,
  onQueryInput,
  onOptionClick,
}: {
  query: string;
  options: CommandOption[];
  selectedIndex: number;
  anchorTop: number;
  anchorLeft: number;
  width: number;
  height: number;
  onQueryInput: (value: string) => void;
  onOptionClick: (index: number) => void;
}) {
  const overlayWidth = Math.max(1, Math.min(58, width - 2));
  const maxHeight = Math.max(3, height - 2);
  const overlayHeight = Math.min(
    maxHeight,
    Math.max(6, options.length + 5),
  );
  const visibleCount = Math.max(1, overlayHeight - 5);
  const startIndex = Math.max(
    0,
    Math.min(selectedIndex - visibleCount + 1, options.length - visibleCount),
  );
  const top = Math.min(
    anchorTop + 1,
    Math.max(0, height - overlayHeight - 1),
  );
  const left = Math.max(
    0,
    Math.min(anchorLeft, Math.max(0, width - overlayWidth - 1)),
  );
  const visibleOptions = options.slice(startIndex, startIndex + visibleCount);

  return (
    <box
      style={{
        position: "absolute",
        top,
        left,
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
      <box
        style={{
          height: 1,
          width: "100%",
          flexDirection: "row",
          backgroundColor: COLORS.overlay,
        }}
      >
        <text
          content="/ "
          style={{ fg: COLORS.bright, width: 2, flexShrink: 0 }}
        />
        <input
          focused
          value={query}
          onInput={onQueryInput}
          style={textInputStyle(COLORS.overlay)}
        />
      </box>
      {visibleOptions.map((option, index) => {
        const selected = startIndex + index === selectedIndex;
        return (
          <box
            key={option.key}
            onMouseUp={leftClick(() => onOptionClick(startIndex + index))}
            style={{
              height: 1,
              width: "100%",
              flexDirection: "row",
              backgroundColor: selected ? COLORS.selected : COLORS.overlay,
            }}
          >
            <text
              content={`${selected ? "▍" : " "} ${option.label}`}
              style={{
                fg: selected ? COLORS.selectedText : COLORS.text,
                height: 1,
                flexShrink: 0,
                attributes: selected ? TextAttributes.BOLD : undefined,
              }}
            />
            {option.description ? (
              <text
                content={`  ${option.description}`}
                style={{
                  fg: selected ? COLORS.selectedText : COLORS.dim,
                  height: 1,
                  wrapMode: "none",
                  truncate: true,
                  flexShrink: 1,
                  minWidth: 0,
                }}
              />
            ) : null}
          </box>
        );
      })}
      {!options.length ? (
        <text
          content="No matching text item types"
          style={{
            fg: COLORS.dimmer,
            width: "100%",
            height: 1,
            wrapMode: "none",
            truncate: true,
          }}
        />
      ) : null}
    </box>
  );
}
