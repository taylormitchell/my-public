import { clipboardPlainText, type OriClipboard, type OriClipboardEntry } from "../../client/clipboard";
import { displayTitle } from "../../client/types";
import { parseDirectoryText } from "../../shared/directory";
import { store } from "./api";
import type { Row } from "../../client/rows";

export type PasteItem =
  | { kind: "entry"; path: string; targetPath?: string; paste?: "copy" | "link"; sourcePath?: string }
  | { kind: "heading-link"; directoryPath: string; entryPath: string; text: string }
  | { kind: "text"; text: string };

/** What linking a row refers to: the item it shows, or its heading. Null for rows that cannot be linked. */
function rowReference(row: Row): [string, OriClipboardEntry] | null {
  if (row.kind === "text-item") {
    if (row.headingLevel === null) return [`link:${row.entryPath}`, { kind: "entry", path: row.entryPath, targetPath: row.entryPath, paste: "link" }];
    return [`heading:${row.entryPath}`, { kind: "heading-link", directoryPath: row.directoryPath, entryPath: row.entryPath, text: parseDirectoryText(row.rawText).text }];
  }
  if (row.kind !== "item") return null;
  const target = row.item.link?.target;
  if (target?.kind === "ori-heading") {
    return [`heading:${target.entryPath}`, { kind: "heading-link", directoryPath: target.directoryPath, entryPath: target.entryPath, text: displayTitle(row.item) }];
  }
  if (row.item.type === "error") return null;
  return [`link:${row.item.path}`, { kind: "entry", path: row.item.path, targetPath: row.item.path, paste: "link" }];
}

/** Paste text items that create one link to each row's item or heading, in row order. */
export function linkPasteItems(rows: Row[]): PasteItem[] {
  const unique = new Map(rows.flatMap((row) => {
    const reference = rowReference(row);
    return reference ? [reference] : [];
  }));
  return [...unique.values()].flatMap((entry): PasteItem[] => entry.kind === "entry"
    ? [{ kind: "entry", path: entry.path, ...(entry.targetPath !== undefined ? { targetPath: entry.targetPath } : {}), paste: "link" }]
    : entry.kind === "heading-link" ? [entry] : []);
}

export function writeClipboardText(): void {
  const state = store.getState();
  if (!state.clipboard) return;
  const plainText = clipboardPlainText(state.clipboard);
  void navigator.clipboard?.writeText(plainText).catch(() => undefined);
}

export function canCopyRowsAsLink(rows: Row[]): boolean {
  return rows.every((row) => row.kind === "text-item" || (row.kind === "item" && row.item.type !== "error"));
}

/** What Paste pastes: the system clipboard's text when the browser grants it and it differs from the Ori clipboard (CLP-09). */
export async function readClipboard(): Promise<OriClipboard | null> {
  const clipboard = store.getState().clipboard;
  let text: string | null = null;
  try {
    text = await navigator.clipboard?.readText() ?? null;
  } catch {
    text = null;
  }
  if (!text || (clipboard && text === clipboardPlainText(clipboard))) return clipboard;
  return { entries: text.split(/\r?\n/).map((line) => ({ kind: "text", text: line })) };
}
