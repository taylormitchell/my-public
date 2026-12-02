import { TextAttributes } from "@opentui/core";
import { COLORS } from "../../lib/theme";
import { leftClick } from "../../lib/mouse";
import { textInputStyle } from "../../lib/text-input";
import {
  selectableFacetRows,
  type FacetPickerMode,
  type FacetPickerRow,
} from "../../lib/facet-picker";

const TITLES: Record<FacetPickerMode, string> = {
  hidden: "Hidden › ",
  filter: "Filter › ",
  query: "Query › ",
};

export function FacetPickerOverlay({
  mode,
  query,
  adding,
  rows,
  selectedIndex,
  width,
  height,
  onQueryInput,
  onSelectIndex,
}: {
  mode: FacetPickerMode;
  query: string;
  adding: boolean;
  rows: FacetPickerRow[];
  /** Index into the selectable rows (headers excluded). */
  selectedIndex: number;
  width: number;
  height: number;
  onQueryInput(value: string): void;
  onSelectIndex(index: number): void;
}) {
  const overlayWidth = Math.max(1, Math.min(78, width - 4));
  const overlayHeight = Math.min(24, Math.max(10, height - 4));
  const visibleCount = Math.max(1, overlayHeight - 6);
  const selectable = selectableFacetRows(rows);
  const selectedRow = selectable[selectedIndex] ?? null;
  const selectedLine = selectedRow
    ? rows.findIndex((row) => row.key === selectedRow.key)
    : 0;
  const startIndex = Math.max(
    0,
    Math.min(selectedLine - visibleCount + 1, rows.length - visibleCount),
  );
  const hint =
    mode === "hidden"
      ? "tab shown/hidden · enter save · esc cancel"
      : "tab is/is not/off · enter save · esc cancel";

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
      <box style={{ height: 1, width: "100%", flexDirection: "row" }}>
        <text
          content={adding ? "Predicate › " : TITLES[mode]}
          style={{ fg: COLORS.bright, flexShrink: 0 }}
        />
        <input
          focused
          value={query}
          onInput={onQueryInput}
          style={textInputStyle(COLORS.overlay)}
        />
      </box>
      <text
        content={adding ? "enter add · esc cancel" : hint}
        style={{ fg: COLORS.dim, height: 1, wrapMode: "none" }}
      />
      {adding ? (
        <text
          content="Examples: -status:done · -schedule.from>today · type:todo"
          style={{ fg: COLORS.dimmer, height: 1, wrapMode: "none", truncate: true }}
        />
      ) : (
        rows.slice(startIndex, startIndex + visibleCount).map((row) => {
          if (row.kind === "header") {
            return (
              <text
                key={row.key}
                content={` ${row.label}`}
                style={{ fg: COLORS.dimmer, height: 1, wrapMode: "none" }}
              />
            );
          }
          const index = selectable.findIndex((candidate) => candidate.key === row.key);
          const selected = index === selectedIndex;
          const fg = selected ? COLORS.selectedText : COLORS.text;
          return (
            <box
              key={row.key}
              onMouseUp={leftClick(() => onSelectIndex(index))}
              style={{
                height: 1,
                width: "100%",
                backgroundColor: selected ? COLORS.selected : COLORS.overlay,
              }}
            >
              <text
                style={{
                  fg,
                  width: "100%",
                  height: 1,
                  wrapMode: "none",
                  truncate: true,
                  attributes: selected ? TextAttributes.BOLD : undefined,
                }}
              >
                {row.kind === "add"
                  ? `${selected ? "▍" : " "} + Add custom predicate…`
                  : `${selected ? "▍" : " "} ${mark(mode, row.state)} ${row.pinned ? row.label : `  ${row.label}`}`}
                {row.kind === "predicate" ? (
                  <span style={{ fg: selected ? COLORS.selectedText : COLORS.dim, attributes: undefined }}>
                    {`  ${row.count === null ? "" : `${row.count} · `}${row.state === "negated" ? "-" : ""}${row.base}`}
                  </span>
                ) : null}
              </text>
            </box>
          );
        })
      )}
    </box>
  );
}

function mark(mode: FacetPickerMode, state: "off" | "on" | "negated"): string {
  if (state === "off") return "[ ]";
  if (mode === "hidden") return state === "negated" ? "[x]" : "[+]";
  return state === "on" ? "[✓]" : "[✗]";
}
