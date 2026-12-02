import { TextAttributes } from "@opentui/core";
import { leftClick } from "../../lib/mouse";
import { COLORS } from "../../lib/theme";
import { fileLineIndentWidth, fileLinePrefix } from "../../lib/row-prefix";
import type { FileLineRow as FileLineRowModel } from "../../lib/types";

export function FileLineRow({
  row,
  selected,
  focused,
  onSelect,
}: {
  row: FileLineRowModel;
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
        backgroundColor: COLORS.background,
        paddingLeft: 0,
        paddingRight: 0,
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
      <box
        style={{
          width: row.lineNumberWidth + 2,
          backgroundColor: COLORS.fileGutter,
          flexShrink: 0,
        }}
      >
        <text
          content={` ${String(row.lineIndex + 1).padStart(row.lineNumberWidth, " ")} `}
          style={{
            fg: selected ? COLORS.selectedText : COLORS.dimmer,
            width: row.lineNumberWidth + 2,
          }}
        />
      </box>
      <box
        style={{
          flexGrow: 1,
          flexDirection: "row",
          backgroundColor: selected ? COLORS.selected : COLORS.fileContent,
          paddingRight: 1,
        }}
      >
        <text
          content={row.text}
          style={{
            fg: selected ? COLORS.selectedText : COLORS.text,
            attributes: focused ? TextAttributes.BOLD : undefined,
          }}
        />
      </box>
    </box>
  );
}
