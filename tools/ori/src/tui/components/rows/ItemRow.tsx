import { TextAttributes } from "@opentui/core";
import { memo } from "react";
import { useTerminalDimensions } from "@opentui/react";
import { itemGlyph, itemIconColor, type IconTheme } from "../../lib/icons";
import { chipParts } from "../../lib/chips";
import { rowPrefix } from "../../lib/row-prefix";
import { leftClick } from "../../lib/mouse";
import { COLORS } from "../../lib/theme";
import { displayTitle } from "../../../client/types";
import { calendarMarker, reminderMarker } from "../../lib/calendar";
import { readSchedule, scheduleState, todayLocalDate } from "../../../shared/todo";
import { openCodeSessionRowMetadata, type ItemRow as ItemRowModel } from "../../lib/types";
import { useOriStore } from "../../../client/store";
import { aboutLabel, aboutTarget, commentDirectoryPath, commentFields } from "../../../client/comments";
import { commentMeta } from "./CommentRows";

export const ItemRow = memo(function ItemRow({
  row,
  selected,
  focused,
  iconTheme,
  onSelect,
}: {
  row: ItemRowModel;
  selected: boolean;
  focused: boolean;
  iconTheme: IconTheme;
  onSelect?: (rowKey: string) => void;
}) {
  const { width } = useTerminalDimensions();
  const iconPrefix = itemIconPrefix(row, iconTheme);
  const displayItem = targetDisplayItem(row);
  const title = `${displayTitle(row.item)}${row.item.type === "folder" ? "/" : ""}`;
  const chips = chipParts(row.chips, iconTheme);
  // An error entry whose message is not a string has no error chip, but still says what is wrong.
  const error = row.item.type === "error" && !row.chips?.some((chip) => chip.kind === "error") ? "Invalid typed metadata" : null;
  const sessionMetadata = width >= 80 ? openCodeSessionRowMetadata(row.item) : null;
  const comment = row.item.type === "comment" && row.resultOf !== undefined;
  const parent = row.chips?.some((chip) => chip.kind === "symlink" || chip.kind === "result") ?? false;
  const later = scheduleState(readSchedule(row.item.frontmatter.schedule), todayLocalDate()).state === "scheduled";
  const calendar = row.item.type === "todo" ? [reminderMarker(row.item), calendarMarker(row.item)].filter(Boolean).join("  ") : "";
  const rails =
    row.item.entryKind === "file" && row.expanded
      ? row.rails?.slice(0, -1)
      : row.rails;

  return (
    <box
      onMouseUp={onSelect ? leftClick(() => onSelect(row.key)) : undefined}
      style={{
        height: 1,
        width: "100%",
        flexDirection: "row",
        backgroundColor: selected ? COLORS.selected : COLORS.background,
        paddingLeft: 0,
        paddingRight: 1,
      }}
    >
      <text
         content={rowPrefix(row.depth, rails)}
        style={{
          fg: COLORS.border,
          width: 1 + row.depth * 2,
          flexShrink: 0,
        }}
      />
      <text
        content={iconPrefix}
        style={{
          fg: selected ? COLORS.selectedText : itemIconColor(displayItem),
          width: iconPrefix.length,
          flexShrink: 0,
        }}
      />
      <text
        content={title}
        style={{
          fg: selected ? COLORS.selectedText : later ? COLORS.dim : COLORS.text,
          attributes: focused ? TextAttributes.BOLD : undefined,
          flexShrink: parent || comment || sessionMetadata ? 0 : 1,
          minWidth: 0,
          truncate: true,
          wrapMode: "none",
        }}
      />
      {chips.map((part, index) => (
        <text key={index} content={`  ${part.text}`} style={{ fg: selected ? COLORS.selectedText : part.color, flexShrink: part.shrink ? 8 : 0, minWidth: 0, truncate: part.shrink, wrapMode: "none" }} />
      ))}
      {calendar ? <text content={`  ${calendar}`} style={{ fg: selected ? COLORS.selectedText : COLORS.cyan, flexShrink: 0 }} /> : null}
      {error ? (
        <text
          content={` · ${error}`}
          style={{
            fg: selected ? COLORS.selectedText : COLORS.red,
            flexShrink: 1,
            minWidth: 0,
            truncate: true,
            wrapMode: "none",
          }}
        />
      ) : null}
      {comment ? <CommentResultMeta row={row} selected={selected} /> : null}
      {sessionMetadata ? (
        <>
          <box style={{ flexGrow: 1 }} />
          <text
            content={sessionMetadata}
            style={{ fg: selected ? COLORS.selectedText : COLORS.dim, flexShrink: 1, minWidth: 0, truncate: true, wrapMode: "none" }}
          />
        </>
      ) : null}
    </box>
  );
});

/**
 * Every item shows exactly one glyph. Plain directories use the disclosure
 * triangle as that glyph (in the unicode theme), so nothing gets a separate
 * toggle in front of its icon.
 */
export function itemIconPrefix(
  row: ItemRowModel,
  iconTheme: IconTheme,
): string {
  return `${itemGlyph(targetDisplayItem(row), iconTheme, { expanded: row.expanded })} `;
}

/** A comment result's chips and dim line, ending with where it lives (COM-12). */
function CommentResultMeta({ row, selected }: { row: ItemRowModel; selected: boolean }) {
  const fields = commentFields(row.item);
  const directoryPath = commentDirectoryPath(row.item.path);
  const child = useOriStore((state) => fields.about ? aboutTarget(directoryPath, fields.about, state.itemsByPath) : null);
  return (
    <>
      {commentMeta(fields.tag, fields.about ? aboutLabel(fields.about, child) : null, fields.author, fields.authorTitle, fields.createdAt, row.resultParent).map((part, index) => (
        <text key={index} content={part.text} style={{ fg: selected ? COLORS.selectedText : part.color, flexShrink: index === 3 ? 1 : 0, minWidth: 0, truncate: true, wrapMode: "none" }} />
      ))}
    </>
  );
}

function targetDisplayItem(row: ItemRowModel): ItemRowModel["item"] {
  return row.item.entryKind === "symlink"
    ? { ...row.item, type: "file", entryKind: "file" }
    : row.item;
}
