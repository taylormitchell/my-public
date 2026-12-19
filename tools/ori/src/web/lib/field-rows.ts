import { fieldBlock } from "../../client/view";
import { isFieldRow, openedAway, type FieldBlockRow, type FieldName } from "../../client/fields";
import type { OriItem } from "../../client/types";
import type { Row } from "../../client/rows";
import { editQueryField } from "../components/page/ListingFields";
import { store } from "./api";
import { isDesktop } from "./desktop";
import { keepKeyboardOpen } from "./keyboard";
import { useSheet } from "./sheet";

export type FieldAction = "remove" | "toggle" | "edit" | "copy";

/** The row key of the opened item's identity line, whose actions target the opened item itself (INT-06, VW-12). */
export function titleRowKey(path: string): string {
  return `title:${path}`;
}

export function isTitleRowKey(key: string | null): key is string {
  return key !== null && key.startsWith("title:");
}

/** Marks an element of the opened page's drawer as a row the keyboard cursor can stop on; `parent` is the field row that discloses it. */
export function rowAttributes(key: string | undefined, parent?: string): Record<string, string> {
  if (key === undefined) return {};
  return parent === undefined ? { "data-row-key": key, "data-field": "" } : { "data-row-key": key, "data-field": "", "data-field-parent": parent };
}

/** The control that runs `action` for this field row itself, not for a row nested inside it. */
export function fieldAction(row: HTMLElement, action: FieldAction): HTMLElement | undefined {
  return Array.from(row.querySelectorAll<HTMLElement>(`[data-field-action="${action}"]`)).find((control) => control.closest("[data-row-key]") === row);
}

/** The control that edits a field row or, failing an explicit edit control, its first button or link. */
export function fieldPrimary(row: HTMLElement): HTMLElement | undefined {
  return fieldAction(row, "edit") ?? Array.from(row.querySelectorAll<HTMLElement>("button:not(.field-icon):not(.property-remove), a[href]")).find((control) => control.closest("[data-row-key]") === row && !control.closest(".row-gutter"));
}

/** The field row with this key: one listed among `rows` for an inline block, else one of the opened item's drawer. */
export function fieldRowByKey(key: string, rows: Row[]): FieldBlockRow | null {
  const listed = rows.find((row) => row.key === key);
  if (listed) return isFieldRow(listed) ? listed : null;
  const state = store.getState();
  const item = state.itemsByPath[state.currentPath];
  return item ? fieldBlock(state, item, { base: `field:${item.path}`, depth: 0, away: openedAway(state, item) }).rows.find((row) => row.key === key) ?? null : null;
}

/** Opens the editor of a field just placed in an item's order, as a click on its value would: in place where a row can hold it, else a form. `base` is the key prefix of the block the row shows in. */
export function startField(item: OriItem, name: FieldName, base: string): void {
  const path = item.path;
  const sheets = useSheet.getState();
  switch (name) {
    case "schedule":
      return sheets.open({ kind: "schedule", paths: [path] });
    case "reminder":
      return sheets.open({ kind: "reminder", path });
    case "sort":
    case "group":
      return editQueryField(path, name);
    case "blocked":
      // PA-38: web desktop edits every text-only drawer field, the blocked reason included, inline in its row; web phone uses the Blocked sheet (ORI-62). Reason: typing in place is cheap on a wide screen.
      if (!isDesktop()) return sheets.open({ kind: "blocked", path });
    default:
      keepKeyboardOpen();
      if (!isDesktop() && item.type === "todo") {
        sheets.open({ kind: "details", path });
        store.getState().setAddingField({ base: `sheet:${path}`, name });
        return;
      }
      store.getState().setAddingField({ base, name });
  }
}
