import { displayTitle } from "../../client/types";
import { inlineItemLinkLabel, parseInlineItemLinks } from "./inline-item-links";
import { itemGlyph, type IconTheme } from "./icons";
import { chipsText } from "./chips";
import { isCommentSectionRow } from "../../client/rows";
import { directoryTextItemDraftValue } from "./directory-text-item-text";
import { isSelectableRow, noticeText, openCodeSessionRowMetadata, type OriRow, type SelectableRow } from "./types";

export interface RowNavigation {
  rows: OriRow[];
  rowByKey: ReadonlyMap<string, OriRow>;
  rowIndexByKey: ReadonlyMap<string, number>;
  selectableRows: SelectableRow[];
  selectableIndexByKey: ReadonlyMap<string, number>;
  selectableRowIndexes: number[];
  lastNonHiddenSelectableRow: SelectableRow | null;
}

/** Build the indexes shared by selection, actions, search, and rendering. */
export function buildRowNavigation(rows: OriRow[]): RowNavigation {
  const rowByKey = new Map<string, OriRow>();
  const rowIndexByKey = new Map<string, number>();
  const selectableRows: SelectableRow[] = [];
  const selectableIndexByKey = new Map<string, number>();
  const selectableRowIndexes: number[] = [];
  let lastNonHiddenSelectableRow: SelectableRow | null = null;

  rows.forEach((row, rowIndex) => {
    rowByKey.set(row.key, row);
    rowIndexByKey.set(row.key, rowIndex);
    if (!isSelectableRow(row)) return;
    selectableIndexByKey.set(row.key, selectableRows.length);
    selectableRows.push(row);
    selectableRowIndexes.push(rowIndex);
    if (row.kind !== "filtered" && !isCommentSectionRow(row)) lastNonHiddenSelectableRow = row;
  });

  return {
    rows,
    rowByKey,
    rowIndexByKey,
    selectableRows,
    selectableIndexByKey,
    selectableRowIndexes,
    lastNonHiddenSelectableRow,
  };
}

export function selectedRowsInRange(
  navigation: RowNavigation,
  cursorKey: string | null,
  anchorKey: string | null,
): SelectableRow[] {
  const cursorIndex = cursorKey === null
    ? undefined
    : navigation.selectableIndexByKey.get(cursorKey);
  if (cursorIndex === undefined) return [];
  if (anchorKey === null) return [navigation.selectableRows[cursorIndex]!];
  const anchorIndex = navigation.selectableIndexByKey.get(anchorKey);
  if (anchorIndex === undefined)
    return [navigation.selectableRows[cursorIndex]!];
  const start = Math.min(cursorIndex, anchorIndex);
  const end = Math.max(cursorIndex, anchorIndex);
  return navigation.selectableRows.slice(start, end + 1);
}

export function pageTargetKey(
  navigation: RowNavigation,
  selectedRowKey: string | null,
  direction: -1 | 1,
  distance: number,
): string | null {
  if (navigation.selectableRows.length === 0) return null;

  const currentIndex = selectedRowKey === null
    ? 0
    : navigation.rowIndexByKey.get(selectedRowKey) ?? 0;
  const targetIndex = Math.max(
    0,
    Math.min(
      navigation.rows.length - 1,
      currentIndex + direction * distance,
    ),
  );
  const right = lowerBound(navigation.selectableRowIndexes, targetIndex);
  const left = Math.max(0, right - 1);
  const rightBound = Math.min(
    navigation.selectableRows.length - 1,
    right,
  );
  const leftDistance = Math.abs(
    navigation.selectableRowIndexes[left]! - targetIndex,
  );
  const rightDistance = Math.abs(
    navigation.selectableRowIndexes[rightBound]! - targetIndex,
  );
  const target = rightDistance < leftDistance
    ? rightBound
    : rightDistance > leftDistance
      ? left
      : direction === 1
        ? Math.max(left, rightBound)
        : Math.min(left, rightBound);
  return navigation.selectableRows[target]?.key ?? null;
}

export function listSearchTargetKey(
  navigation: RowNavigation,
  selectedRowKey: string | null,
  query: string,
  direction: -1 | 1,
  textForRow: (row: OriRow) => string = rowSearchText,
): string | null {
  const needle = query.trim();
  if (!needle) return null;
  const normalizedNeedle = normalizeSearchText(needle, needle);
  const rows = navigation.rows;
  if (rows.length === 0) return null;

  const selectedIndex = selectedRowKey === null
    ? undefined
    : navigation.rowIndexByKey.get(selectedRowKey);
  const origin = selectedIndex === undefined
    ? direction === 1
      ? -1
      : 0
    : selectedIndex;
  for (let offset = 1; offset <= rows.length; offset += 1) {
    const index = (origin + direction * offset + rows.length) % rows.length;
    const row = rows[index];
    if (
      row &&
      normalizeSearchText(textForRow(row), needle).includes(
        normalizedNeedle,
      )
    ) {
      return row.key;
    }
  }
  return null;
}

export function rowSearchText(row: OriRow, iconTheme: IconTheme = "unicode"): string {
  switch (row.kind) {
    case "opened-item":
      return row.item.path;
    case "item": {
      if (row.commentsOf !== undefined) return displayTitle(row.item);
      const item: typeof row.item = row.item.entryKind === "symlink"
        ? { ...row.item, type: "file", entryKind: "file" }
        : row.item;
      const title = `${displayTitle(row.item)}${row.item.type === "folder" ? "/" : ""}`;
      const metadata = openCodeSessionRowMetadata(row.item);
      return `${itemGlyph(item, iconTheme, { expanded: row.expanded })} ${title}${chipsText(row.chips, iconTheme)}${metadata ? ` ${metadata}` : ""}`;
    }
    case "title":
      return `${itemGlyph(row.item, iconTheme, { expanded: row.item.type === "folder" })} ${row.title}${row.hasMetadata ? ` ${row.metadataExpanded ? "▾" : "▸"}` : ""}`;
    case "todo-metadata":
      return `${row.continuation ? "" : row.bullet ? "- " : `${row.field}: `}${row.text}`;
    case "detail-field":
      return `${row.field}: ${row.value || "(empty)"}`;
    case "filtered":
      return `${row.count} filtered · ${row.revealed ? "hide" : "show"}`;
    case "index-warning":
      return `⚠ ${row.text} · ${row.expanded ? "hide details" : "details"}`;
    case "file-line":
      return `${row.lineIndex + 1} ${row.text}`;
    case "file-lines-more":
      return `… ${row.count} more lines`;
    case "group":
      return row.label;
    case "detail":
    case "loading":
    case "expansion-error":
      return noticeText(row).text;
    case "comments-heading":
      return `Comments${row.collapsed ? ` ${row.count}` : ""}`;
    case "comment-add":
      return "Add a comment";
    case "ghost":
      return row.label;
    case "comments-older":
      return `Show ${row.count} older`;
    case "comment-field":
      return `${row.label} ${row.text}`;
    case "draft":
      return `${row.fieldLabel ? `${row.fieldLabel}: ` : ""}${row.value}`;
    case "pending":
      return row.draft.text;
    case "content":
    case "text-item": {
      const text = row.kind === "text-item"
        ? row.headingLevel !== null
          ? `${directoryTextItemDraftValue(row)}${row.collapsed ? "  …" : ""}`
          : row.rawText.replace(/\s+/g, " ")
        : row.text;
      return parseInlineItemLinks(text).map((part) => {
        if (part.kind !== "link") return part.text;
        const item = row.inlineItemsByPath?.[part.path];
        return item
          ? `${itemGlyph(item, iconTheme)} ${displayTitle(item)}${item.type === "folder" ? "/" : ""}`
          : inlineItemLinkLabel(part.path);
      }).join("");
    }
  }
}

function lowerBound(values: number[], target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle]! < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function normalizeSearchText(value: string, query: string): string {
  return query === query.toLowerCase() ? value.toLowerCase() : value;
}
