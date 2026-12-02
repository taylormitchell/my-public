import type { Row } from "../../client/rows";
import { hasFinePointer } from "./desktop";

/** Dispatched on a row that is still a placeholder to mount it, synchronously, with the rows around it. */
export const MOUNT_ROW_EVENT = "ori:mount-row";

/** What the registered list tells the rest of the app about itself. */
export type RowCursorList = { rows(): Row[]; cursorKey(): string | null };

let focusCursor: ((key?: string) => void) | null = null;
let list: RowCursorList | null = null;
let arriveAtRows: (() => void) | null = null;
let watchRestoredRows: ((key?: string) => void) | null = null;

export function registerRowCursor(focus: (key?: string) => void, arrive: () => void, watchRestored: (key?: string) => void, source: RowCursorList): () => void {
  focusCursor = focus;
  list = source;
  arriveAtRows = arrive;
  watchRestoredRows = watchRestored;
  return () => {
    if (focusCursor !== focus) return;
    focusCursor = null;
    list = null;
    arriveAtRows = null;
    watchRestoredRows = null;
  };
}

/** The registered list's rows without drafts, and the key of the row its cursor is on. */
export function currentRowList(): RowCursorList | null {
  return list;
}

/** Moves the row cursor to the first row that appears after this call, such as one Undo restores, or to the row `key` once it shows. */
export function watchRestoredRow(key?: string): void {
  watchRestoredRows?.(key);
}

/** Puts the row cursor on the remembered or first row of a view that was just opened. */
export function arriveAtRowCursor(): void {
  arriveAtRows?.();
}

/** Puts focus back on the row the keyboard cursor is on, or on the row `key` once it shows. */
export function focusRowCursor(key?: string): boolean {
  if (!focusCursor) return false;
  focusCursor(key);
  return true;
}

/** Where focus goes when an overlay closes: its opener, or the row cursor when the opener was a row's hidden handle, a control inside a drawer field, or is gone. */
export function returnFocus(opener: HTMLElement | null | undefined): void {
  const active = document.activeElement;
  if (active && active !== document.body && active !== document.documentElement) return;
  const hidden = !opener?.isConnected || opener.classList.contains("row-handle") || opener.closest("[data-field]") !== null;
  if (hidden && hasFinePointer() && focusRowCursor()) return;
  // The keyboard proxy only held focus for the gesture that opened the layer; refocusing it would raise the keyboard again.
  if (opener?.isConnected && !opener.classList.contains("keyboard-proxy")) opener.focus({ preventScroll: true });
}

/**
 * The first entry row of the list whose bottom is below `y`, found by bisecting
 * the list's chunks and then a chunk's rows. Measuring every row would lay out
 * the chunks that are off screen.
 */
export function rowAtViewportY(y: number): HTMLElement | undefined {
  const bisect = (parent: Element) => {
    let low = 0;
    let high = parent.children.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (parent.children[middle]!.getBoundingClientRect().bottom < y) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  let parent = document.querySelector(".entry-list");
  if (!parent?.children.length) return undefined;
  const chunk = parent.children[bisect(parent)];
  if (chunk?.classList.contains("entry-chunk")) parent = chunk;
  const start = bisect(parent);
  for (let index = start; index < Math.min(start + 4, parent.children.length); index++) {
    const child = parent.children[index];
    if (child instanceof HTMLElement && child.dataset.entryPath !== undefined) return child;
  }
  return undefined;
}
