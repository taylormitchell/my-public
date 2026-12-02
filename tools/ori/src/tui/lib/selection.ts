import type { SelectionRow } from "../../client/interaction";
import { selectionRowFor } from "../../client/rows";
import type { DirectoryZoom } from "../../client/types";
import type { SelectableRow } from "./types";

/** The TUI's selectable rows in display order: the shared rows' own, and the file lines only the TUI lists. */
export function selectionRowsFor(rows: SelectableRow[], state: { zoomStack: DirectoryZoom[] }): SelectionRow[] {
  return rows.flatMap((row): SelectionRow[] => {
    if (row.kind === "file-line") return [fileLineSelectionRow(row)];
    if (row.kind === "text-item" || row.kind === "item") return [selectionRowFor(row, state.zoomStack.at(-1))].flatMap((selection) => selection ?? []);
    return [];
  });
}

/** The lines of the files the TUI lists, each file's lines a host (INT-02). */
export function fileLineSelectionRows(rows: SelectableRow[]): SelectionRow[] {
  return rows.flatMap((row) => row.kind === "file-line" ? [fileLineSelectionRow(row)] : []);
}

function fileLineSelectionRow(row: Extract<SelectableRow, { kind: "file-line" }>): SelectionRow {
  return { key: row.key, host: { kind: "file", path: row.filePath, scope: row.keyScope }, placementPath: row.filePath, contentPath: row.filePath };
}

export function selectionRowForKey(
  rows: SelectionRow[],
  key: string,
): SelectionRow | null {
  return rows.find((row) => row.key === key) ?? null;
}
