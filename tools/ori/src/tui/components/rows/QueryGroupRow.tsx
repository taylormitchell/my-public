import { TextAttributes } from "@opentui/core";
import { COLORS } from "../../lib/theme";
import { rowPrefix } from "../../lib/row-prefix";
import type { GroupRow } from "../../lib/types";

export function QueryGroupRow({ row, focused = false }: { row: GroupRow; focused?: boolean }) {
  return (
    <box
      style={{
        height: 1,
        width: "100%",
        flexDirection: "row",
          backgroundColor: focused ? COLORS.selected : COLORS.background,
        paddingLeft: 0,
        paddingRight: 1,
      }}
    >
      <text
        content={rowPrefix(row.depth, row.rails)}
        style={{
          fg: COLORS.border,
          width: 1 + row.depth * 2,
          flexShrink: 0,
        }}
      />
      <text
        content={row.label}
        style={{
          fg: COLORS.amber,
          attributes: TextAttributes.BOLD,
        }}
      />
    </box>
  );
}
