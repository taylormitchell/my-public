import { TextAttributes } from "@opentui/core";
import { leftClick } from "../../lib/mouse";
import { rowPrefix } from "../../lib/row-prefix";
import { COLORS } from "../../lib/theme";
import type { GhostRow } from "../../lib/types";

export function AddEntryRow({ row, selected, focused, onSelect }: {
  row: GhostRow;
  selected: boolean;
  focused: boolean;
  onSelect?: () => void;
}) {
  return (
    <box
      onMouseUp={onSelect ? leftClick(onSelect) : undefined}
      style={{ height: 1, width: "100%", flexDirection: "row", backgroundColor: selected ? COLORS.selected : COLORS.background }}
    >
      <text content={rowPrefix(row.depth, row.rails)} style={{ fg: COLORS.border, width: 1 + row.depth * 2, flexShrink: 0 }} />
      <text content={`+ ${row.label}`} style={{ fg: selected ? COLORS.selectedText : COLORS.dim, attributes: focused ? TextAttributes.BOLD : undefined }} />
    </box>
  );
}
