import { leftClick } from "../../lib/mouse";
import { COLORS } from "../../lib/theme";
import type { DetailFieldRow as DetailFieldRowModel } from "../../lib/types";

export function DetailFieldRow({
  row,
  selected,
  onSelect,
}: {
  row: DetailFieldRowModel;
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
        backgroundColor: selected ? COLORS.selected : COLORS.itemHeader,
        paddingLeft: 1,
        paddingRight: 1,
      }}
    >
      <text
        content={`${row.field}: `}
        style={{ fg: selected ? COLORS.selectedText : COLORS.dim }}
      />
      <text
        content={row.value || "(empty)"}
        style={{
          fg: selected ? COLORS.selectedText : COLORS.text,
        }}
      />
    </box>
  );
}
