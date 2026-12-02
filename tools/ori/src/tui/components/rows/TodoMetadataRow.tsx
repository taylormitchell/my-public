import { leftClick } from "../../lib/mouse";
import { COLORS } from "../../lib/theme";
import type { TodoMetadataRow as TodoMetadataRowModel } from "../../lib/types";
import { rowPrefix } from "../../lib/row-prefix";
import { textCellWidth } from "../../lib/text-width";

export function TodoMetadataRow({
  row,
  selected,
  onSelect,
}: {
  row: TodoMetadataRowModel;
  selected: boolean;
  onSelect?: () => void;
}) {
  return (
    <box
      onMouseUp={onSelect ? leftClick(onSelect) : undefined}
      style={{
        height: 1,
        width: "100%",
        flexDirection: "row",
        backgroundColor: selected ? COLORS.selected : row.depth ? COLORS.background : COLORS.itemHeader,
        paddingLeft: 0,
        paddingRight: 1,
      }}
    >
      <text
        content={rowPrefix(row.depth, row.rails)}
        style={{ fg: COLORS.border, width: 1 + row.depth * 2, flexShrink: 0 }}
      />
      <text
        content={row.bullet ? row.continuation ? "  " : "- " : row.continuation ? " ".repeat(row.field.length + 2) : `${row.field}: `}
        style={{ fg: selected ? COLORS.selectedText : COLORS.dim, flexShrink: 0 }}
      />
      <text
        content={row.text}
        style={{
          fg: selected ? COLORS.selectedText : COLORS.text,
          width: textCellWidth(row.text),
          flexShrink: 0,
          wrapMode: "none",
        }}
      />
    </box>
  );
}
