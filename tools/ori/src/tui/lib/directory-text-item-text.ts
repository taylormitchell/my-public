import { parseDirectoryText } from "../../shared/directory";
import type { TextItemRow } from "./types";

/**
 * The inverse: seed an edit with exactly what the row renders, `#`s included,
 * so the level is visible and editable rather than stripped out of the field.
 */
export function directoryTextItemDraftValue(row: Pick<TextItemRow, "rawText">): string {
  const text = parseDirectoryText(row.rawText);
  return text.kind === "heading" ? `${"#".repeat(text.level)} ${text.text}` : text.text;
}
