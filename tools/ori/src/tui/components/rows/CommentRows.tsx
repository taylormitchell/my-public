import { TextAttributes } from "@opentui/core";
import { useOriStore } from "../../../client/store";
import { displayTitle } from "../../../client/types";
import { aboutLabel, aboutTarget, commentAuthorLabel, commentFields, commentTimeLabel, isAgentAuthor } from "../../../client/comments";
import { COMMENT_GLYPH } from "../../lib/icons";
import { leftClick } from "../../lib/mouse";
import { COLORS } from "../../lib/theme";
import type { CommentAddRow, CommentFieldRow, CommentRow, CommentsHeadingRow, CommentsOlderRow } from "../../lib/types";

type SectionRow = CommentsHeadingRow | CommentAddRow | CommentsOlderRow | CommentRow | CommentFieldRow;

/** The Comments section's rows and an opened comment's field rows (COM-04, COM-05, COM-07), one line each. */
export function CommentSectionRow({
  row,
  selected,
  focused,
  onSelect,
}: {
  row: SectionRow;
  selected: boolean;
  focused: boolean;
  onSelect?: () => void;
}) {
  const fg = (color: (typeof COLORS)[keyof typeof COLORS]) => (selected ? COLORS.selectedText : color);
  const bold = focused ? TextAttributes.BOLD : undefined;
  const line = (parts: Array<{ text: string; color: (typeof COLORS)[keyof typeof COLORS]; bold?: boolean; grow?: boolean }>) => (
    <box
      onMouseUp={onSelect ? leftClick(onSelect) : undefined}
      style={{ height: 1, width: "100%", flexDirection: "row", backgroundColor: selected ? COLORS.selected : COLORS.background, paddingLeft: 1, paddingRight: 1 }}
    >
      {parts.map((part, index) => (
        <text
          key={index}
          content={part.text}
          style={{ fg: fg(part.color), attributes: part.bold ? TextAttributes.BOLD : undefined, flexShrink: part.grow ? 1 : 0, minWidth: 0, truncate: true, wrapMode: "none" }}
        />
      ))}
    </box>
  );
  switch (row.kind) {
    case "comments-heading":
      return line([
        { text: `${COMMENT_GLYPH} `, color: COLORS.dim },
        { text: "Comments", color: COLORS.dim, bold: focused },
        { text: row.collapsed ? `  ${row.count} ▸` : "  ▾", color: COLORS.dim },
      ]);
    case "comment-add":
      return line([{ text: "+ Add a comment", color: COLORS.dim, bold: focused }]);
    case "comments-older":
      return line([{ text: `Show ${row.count} older`, color: COLORS.dim, bold: focused }]);
    case "item":
      return <CommentLine row={row} line={line} bold={Boolean(bold)} />;
    case "comment-field":
      return row.field === "body"
        ? line([{ text: row.text, color: COLORS.text, bold: focused, grow: true }])
        : line([
            { text: row.label.padEnd(8), color: COLORS.dim },
            { text: row.text, color: row.field === "about" && row.aboutPath ? COLORS.cyan : COLORS.text, bold: focused, grow: true },
          ]);
  }
}

function CommentLine({ row, line, bold }: {
  row: CommentRow;
  line: (parts: Array<{ text: string; color: (typeof COLORS)[keyof typeof COLORS]; bold?: boolean; grow?: boolean }>) => ReturnType<typeof CommentSectionRow>;
  bold: boolean;
}) {
  const fields = commentFields(row.item);
  const child = useOriStore((state) => fields.about ? aboutTarget(row.commentsOf, fields.about, state.itemsByPath) : null);
  return line([
    { text: `${COMMENT_GLYPH} `, color: COLORS.dim },
    { text: displayTitle(row.item), color: COLORS.text, bold, grow: true },
    ...commentMeta(fields.tag, fields.about ? aboutLabel(fields.about, child) : null, fields.author, fields.authorTitle, fields.createdAt),
  ]);
}

/** A comment's chips and dim line, after its title on one terminal line. */
export function commentMeta(tag: string | null, about: string | null, author: string | null, authorTitle: string | null, createdAt: string | null, place?: string) {
  const rest = [createdAt ? commentTimeLabel(createdAt) : "", place ? `in ${place}` : ""].filter(Boolean).join(" · ");
  return [
    ...(tag ? [{ text: `  [${tag}]`, color: COLORS.amber }] : []),
    ...(about ? [{ text: `  ↳ ${about}`, color: COLORS.cyan }] : []),
    ...(author ? [{ text: `  ${commentAuthorLabel(author, authorTitle)}`, color: isAgentAuthor(author) ? COLORS.blue : COLORS.dim }] : []),
    { text: rest ? `${author ? " · " : "  "}${rest}` : "", color: COLORS.dim },
  ];
}
