import { TextAttributes } from "@opentui/core";
import { itemGlyph, itemIconColor, type IconTheme } from "../../lib/icons";
import { leftClick } from "../../lib/mouse";
import { COLORS } from "../../lib/theme";
import type { TitleRow as TitleRowModel } from "../../lib/types";
import { calendarMarker, reminderMarker } from "../../lib/calendar";

export function TitleRow({
  row,
  selected,
  iconTheme,
  onSelect,
}: {
  row: TitleRowModel;
  selected: boolean;
  iconTheme: IconTheme;
  onSelect?: () => void;
}) {
  const calendar = row.item.type === "todo" ? [reminderMarker(row.item), calendarMarker(row.item)].filter(Boolean).join("  ") : "";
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
        content={`${itemGlyph(row.item, iconTheme, { expanded: row.item.type === "folder" })} `}
        style={{
          fg: selected ? COLORS.selectedText : itemIconColor(row.item),
          width: 2,
        }}
      />
      <text
        content={row.title}
        style={{
          fg: selected ? COLORS.selectedText : COLORS.text,
          attributes: TextAttributes.BOLD,
          flexShrink: 1,
          minWidth: 0,
          truncate: true,
          wrapMode: "none",
        }}
      />
      {calendar ? <text content={`  ${calendar}`} style={{ fg: selected ? COLORS.selectedText : COLORS.cyan, flexShrink: 0 }} /> : null}
      {row.hasMetadata ? (
        <>
          <box style={{ flexGrow: 1 }} />
          <text
            content={row.metadataExpanded ? "▾" : "▸"}
            style={{ fg: selected ? COLORS.selectedText : COLORS.dim, flexShrink: 0 }}
          />
        </>
      ) : null}
    </box>
  );
}
