import { TextAttributes } from "@opentui/core";
import type { ReactNode } from "react";
import { leftClick } from "../../lib/mouse";
import { COLORS } from "../../lib/theme";
import { rowPrefix } from "../../lib/row-prefix";
import {
  inlineItemLinkLabel,
  parseInlineItemLinks,
} from "../../lib/inline-item-links";
import { displayTitle } from "../../../client/types";
import { fileGlyph, itemGlyph, itemIconColor } from "../../lib/icons";
import type { IconTheme } from "../../lib/icons";
import type { TextItemRow } from "../../lib/types";
import { directoryTextItemDraftValue } from "../../lib/directory-text-item-text";

export function DirectoryTextItemRow({
  row,
  selected,
  focused,
  onSelect,
  iconTheme = "unicode",
  trailing,
}: {
  row: TextItemRow;
  selected: boolean;
  focused: boolean;
  onSelect?: () => void;
  iconTheme?: IconTheme;
  trailing?: ReactNode;
}) {
  const heading = row.headingLevel !== null;
  return (
    <box
      onMouseUp={onSelect ? leftClick(onSelect) : undefined}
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
        content={rowPrefix(row.depth, row.rails)}
        style={{
          fg: COLORS.border,
          width: 1 + row.depth * 2,
          flexShrink: 0,
        }}
      />
      {row.asFile ? <text content={`${fileGlyph(iconTheme)} `} style={{ fg: COLORS.dimmer, flexShrink: 0 }} /> : null}
      <text>
        {parseInlineItemLinks(rowText(row)).map((part, index) => (
          <span
            key={index}
            style={{
              fg: selected
                ? COLORS.selectedText
                : part.kind === "link" && row.inlineItemsByPath?.[part.path]
                  ? itemIconColor(row.inlineItemsByPath[part.path]!)
                  : heading ? COLORS.amber : COLORS.text,
              bg: part.kind === "link" ? COLORS.inlineLinkBackground : undefined,
              attributes:
                heading || focused
                  ? TextAttributes.BOLD
                  : part.kind === "link"
                    ? TextAttributes.UNDERLINE
                    : undefined,
            }}
          >
            {part.kind === "link"
              ? inlineItemDisplay(part.path, row.inlineItemsByPath?.[part.path], iconTheme)
              : part.text}
          </span>
        ))}
      </text>
      {heading && row.collapsed ? (
        <text content="  …" style={{ fg: COLORS.dimmer }} />
      ) : null}
      {trailing}
    </box>
  );
}

function inlineItemDisplay(path: string, item: Parameters<typeof displayTitle>[0] | undefined, iconTheme: IconTheme): string {
  if (!item) return inlineItemLinkLabel(path);
  return `${itemGlyph(item, iconTheme)} ${displayTitle(item)}${item.type === "folder" ? "/" : ""}`;
}

/** A text item shown as a file reads as its first line. */
function rowText(row: TextItemRow): string {
  const text = directoryTextItemDraftValue(row);
  return (row.asFile ? text.trim().split("\n")[0]! : text).replace(/(^ +)|\s+/g, (_whitespace, leading: string | undefined) => leading ?? " ");
}
