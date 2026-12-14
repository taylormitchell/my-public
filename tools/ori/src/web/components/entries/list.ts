import { createContext, useContext, type CSSProperties } from "react";
import { useCompose } from "../../lib/compose";
import { canRenameRow, renameValue } from "../../lib/item";
import { displayTitle, isTitledItem } from "../../../client/types";
import { keepKeyboardOpen } from "../../lib/keyboard";
import type { Row } from "../../../client/rows";
import { parseDirectoryText } from "../../../shared/directory";
import { fieldRowTitle, isFieldRow } from "../../../client/fields";

/**
 * The rows on screen, for editors that move focus to a neighbouring row. A
 * getter rather than the array, so rows that did not change do not re-render
 * when another row does.
 */
export const ListRowsContext = createContext<() => Row[]>(() => []);

export function useListRows(): () => Row[] {
  return useContext(ListRowsContext);
}

export function indentStyle(depth: number): CSSProperties {
  return { paddingLeft: "calc(var(--row-pad) + var(--indent-depth) * var(--indent))", "--indent-depth": depth } as CSSProperties;
}

export function autosize(element: HTMLTextAreaElement): void {
  element.style.height = "auto";
  element.style.height = `${element.scrollHeight}px`;
}

/** Continues editing at the end of the text item or item title above `key`, if there is one. */
export function editPreviousRow(rows: Row[], key: string): void {
  const index = rows.findIndex((row) => row.key === key);
  const previous = index > 0 ? rows[index - 1] : undefined;
  const caret = previous?.kind === "text-item" ? previous.rawText.length : previous?.kind === "item" && isTitledItem(previous.item) && canRenameRow(previous) ? renameValue(previous.item).length : null;
  if (!previous || caret === null) return;
  keepKeyboardOpen();
  useCompose.getState().edit(previous.key, caret);
}

/** What a row is called in its controls' labels. */
export function rowName(row: Row): string {
  return row.kind === "item" ? displayTitle(row.item) : row.kind === "text-item" ? parseDirectoryText(row.rawText).text.trim() || "text item" : isFieldRow(row) ? fieldRowTitle(row) : "row";
}
