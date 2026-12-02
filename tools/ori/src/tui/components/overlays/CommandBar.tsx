import { TextAttributes } from "@opentui/core";
import { COLORS } from "../../lib/theme";
import { textInputStyle } from "../../lib/text-input";
import { leftClick } from "../../lib/mouse";

export interface CommandOption {
  key: string;
  label: string;
  description?: string;
  searchText?: string;
  keepOpen?: boolean;
  /** Closes the bar once `run` has applied; a run that returns false leaves it open. */
  closeWhenDone?: boolean;
  run(): void | boolean | Promise<void | boolean>;
}

export function CommandBar({
  query,
  options,
  selectedIndex,
  searching,
  prompt = "› ",
  itemPicker = false,
  chooser = false,
  hint,
  loadingMessage,
  emptyMessage = "No matching commands or items",
  width,
  height,
  onQueryInput,
  onOptionClick,
}: {
  query: string;
  options: CommandOption[];
  selectedIndex: number;
  searching: boolean;
  prompt?: string;
  itemPicker?: boolean;
  chooser?: boolean;
  hint?: string;
  loadingMessage?: string;
  emptyMessage?: string;
  width: number;
  height: number;
  onQueryInput: (value: string) => void;
  onOptionClick: (index: number) => void;
}) {
  const overlayWidth = Math.max(1, Math.min(78, width - 4));
  const overlayHeight = Math.min(18, Math.max(10, height - 4));
  const visibleCount = Math.max(1, overlayHeight - 6);
  const startIndex = Math.max(
    0,
    Math.min(selectedIndex - visibleCount + 1, options.length - visibleCount),
  );
  const visibleOptions = options.slice(startIndex, startIndex + visibleCount);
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
      <box
        style={{
          height: 1,
          width: "100%",
          flexDirection: "row",
          backgroundColor: COLORS.overlay,
        }}
      >
        <text
          content={prompt}
          style={{ fg: COLORS.bright, width: prompt.length, flexShrink: 0 }}
        />
        {chooser ? (
          <text content={query} style={{ fg: COLORS.bright }} />
        ) : (
          <input
            focused
            value={query}
            onInput={onQueryInput}
            style={textInputStyle(COLORS.overlay)}
          />
        )}
      </box>
      {itemPicker || chooser || hint ? (
        <text
          content={
            hint
              ? hint
              : chooser
                ? "j/k · arrows choose · enter open · esc close"
                : "files + directories + queries · enter insert · esc close"
          }
          style={{
            fg: COLORS.dim,
            width: "100%",
            height: 1,
            wrapMode: "none",
            truncate: true,
            flexShrink: 0,
          }}
        />
      ) : null}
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
              style={{
                fg: selected ? COLORS.selectedText : COLORS.text,
                width: "100%",
                height: 1,
                wrapMode: "none",
                truncate: true,
                flexShrink: 0,
                attributes: selected ? TextAttributes.BOLD : undefined,
              }}
            >
              {`${selected ? "▍" : " "} ${option.label}`}
              {option.description ? (
                <span
                  style={{
                    fg: selected ? COLORS.selectedText : COLORS.dim,
                    attributes: undefined,
                  }}
                >
                  {`  ${option.description}`}
                </span>
              ) : null}
            </text>
          </box>
        );
      })}
      {searching && options.length === 0 && loadingMessage ? (
        <text
          content={loadingMessage}
          style={{
            fg: COLORS.dimmer,
            width: "100%",
            height: 1,
            wrapMode: "none",
            truncate: true,
          }}
        />
      ) : null}
      {!searching && options.length === 0 ? (
        <text
          content={emptyMessage}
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
