import { TextAttributes } from "@opentui/core";
import { COLORS } from "../../lib/theme";
import { rowPrefix } from "../../lib/row-prefix";
import type { ContentRow as ContentRowModel } from "../../lib/types";
import { parseInlineItemLinks, inlineItemLinkLabel } from "../../lib/inline-item-links";
import { itemGlyph, itemIconColor, type IconTheme } from "../../lib/icons";
import { displayTitle } from "../../../client/types";

export function ContentRow({
  row,
  iconTheme = "unicode",
  focused = false,
}: {
  row: ContentRowModel;
  iconTheme?: IconTheme;
  focused?: boolean;
}) {
  const heading = /^#{1,6}\s/.test(row.text);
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
        style={{
          fg: heading
            ? COLORS.amber
            : row.tone === "error"
              ? COLORS.red
              : row.tone === "dim"
                ? COLORS.dim
                : COLORS.text,
          attributes: heading ? TextAttributes.BOLD : undefined,
        }}
        >
          {parseInlineItemLinks(row.text).map((part, index) => (
            <span
              key={index}
              style={{
                 fg: part.kind === "link" && row.inlineItemsByPath?.[part.path]
                    ? itemIconColor(row.inlineItemsByPath[part.path]!)
                    : undefined,
                bg: part.kind === "link" ? COLORS.inlineLinkBackground : undefined,
                attributes: part.kind === "link" ? TextAttributes.UNDERLINE : undefined,
              }}
            >
              {part.kind === "link"
                ? row.inlineItemsByPath?.[part.path]
                  ? `${itemGlyph(row.inlineItemsByPath[part.path]!, iconTheme)} ${displayTitle(row.inlineItemsByPath[part.path]!)}${row.inlineItemsByPath[part.path]!.type === "folder" ? "/" : ""}`
                  : inlineItemLinkLabel(part.path)
                : part.text}
            </span>
          ))}
        </text>
    </box>
  );
}
