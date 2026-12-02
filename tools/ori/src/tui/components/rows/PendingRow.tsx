import { TextAttributes } from "@opentui/core";
import { parseDirectoryText } from "../../../shared/directory";
import { draftGlyph, type IconTheme } from "../../lib/icons";
import { leftClick } from "../../lib/mouse";
import { rowPrefix } from "../../lib/row-prefix";
import { COLORS } from "../../lib/theme";
import type { PendingRow as PendingRowModel } from "../../lib/types";
import { DirectoryTextItemRow } from "./DirectoryTextItemRow";

/** A submitted creation drawn as the committed row it becomes, so the swap changes nothing; only a failure shows, with Retry on Enter (EDT-09). */
export function PendingRow({ row, selected, focused, iconTheme, onSelect }: {
  row: PendingRowModel;
  selected: boolean;
  focused: boolean;
  iconTheme: IconTheme;
  onSelect?: () => void;
}) {
  const { draft } = row;
  const failure = draft.status === "failed" ? ` · failed: ${draft.error ?? "Creation failed"} · Enter to retry` : null;
  const failureText = failure ? <text content={failure} style={{ fg: selected ? COLORS.selectedText : COLORS.red, flexShrink: 1 }} /> : null;
  if (draft.type === "text") {
    const presentation = parseDirectoryText(draft.text);
    return (
      <DirectoryTextItemRow
        row={{ kind: "text-item", key: row.key, directoryPath: draft.anchor.directoryPath, entryPath: "", rawText: draft.text, headingLevel: presentation.kind === "heading" ? presentation.level : null, collapsed: false, depth: row.depth, rails: row.rails }}
        selected={selected}
        focused={focused}
        onSelect={onSelect}
        iconTheme={iconTheme}
        trailing={failureText}
      />
    );
  }
  const { glyph, color } = draftGlyph(draft.type, iconTheme);
  const name = draft.type === "md" && !/\.md$/i.test(draft.text) ? `${draft.text}.md` : draft.text;
  const title = draft.type === "folder" || draft.type === "query" ? `${name}/` : name;
  return (
    <box
      onMouseUp={onSelect ? leftClick(onSelect) : undefined}
      style={{ height: 1, width: "100%", flexDirection: "row", backgroundColor: selected ? COLORS.selected : COLORS.background, paddingLeft: 0, paddingRight: 1 }}
    >
      <text content={rowPrefix(row.depth, row.rails)} style={{ fg: COLORS.border, width: 1 + row.depth * 2, flexShrink: 0 }} />
      <text content={`${glyph} `} style={{ fg: selected ? COLORS.selectedText : color, width: glyph.length + 1, flexShrink: 0 }} />
      <text
        content={title.replace(/\s+/g, " ")}
        style={{ fg: selected ? COLORS.selectedText : COLORS.text, attributes: focused ? TextAttributes.BOLD : undefined, flexShrink: 1, minWidth: 0, truncate: true, wrapMode: "none" }}
      />
      {failureText}
    </box>
  );
}
