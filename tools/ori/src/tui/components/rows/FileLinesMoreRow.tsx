import { TextAttributes } from "@opentui/core";
import { leftClick } from "../../lib/mouse";
import { COLORS } from "../../lib/theme";
import { fileLineIndentWidth, fileLinePrefix } from "../../lib/row-prefix";
import type { FileLinesMoreRow as FileLinesMoreRowModel } from "../../lib/types";

export function FileLinesMoreRow({
  row,
  selected,
  focused,
  onSelect,
}: {
  row: FileLinesMoreRowModel;
  selected: boolean;
  focused: boolean;
  onSelect?: () => void;
}) {
  return (
    <box
      onMouseUp={onSelect ? leftClick(onSelect) : undefined}
      style={{
        height: 1,
        width: "100%",
        flexDirection: "row",
        backgroundColor: selected ? COLORS.selected : COLORS.background,
        paddingLeft: 0,
      }}
    >
      <text
        content={fileLinePrefix(row.depth, row.rails?.slice(0, -1))}
        style={{
          fg: COLORS.border,
          width: fileLineIndentWidth(row.depth),
          flexShrink: 0,
        }}
      />
      <text
        content={`… ${row.count} more lines`}
        style={{
          fg: selected ? COLORS.selectedText : COLORS.dim,
          attributes: focused ? TextAttributes.BOLD : undefined,
        }}
      />
    </box>
  );
}
