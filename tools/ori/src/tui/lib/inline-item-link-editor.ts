export interface InlineItemLinkInput {
  value: string;
  cursorOffset: number;
  getSelection(): { start: number; end: number } | null;
  setSelection(start: number, end: number): void;
  clearSelection(): boolean;
  insertText(text: string): void;
}

export interface InlineItemLinkInsertionPoint {
  cursorOffset: number;
  selection: { start: number; end: number } | null;
}

export function captureInlineItemLinkInsertionPoint(
  input: InlineItemLinkInput,
): InlineItemLinkInsertionPoint {
  return {
    cursorOffset: input.cursorOffset,
    selection: input.getSelection(),
  };
}

export function insertInlineItemLink(
  input: InlineItemLinkInput,
  path: string,
  point: InlineItemLinkInsertionPoint,
): string {
  if (point.selection) {
    input.setSelection(point.selection.start, point.selection.end);
  } else {
    input.clearSelection();
    input.cursorOffset = point.cursorOffset;
  }
  input.insertText(`[[${path}]]`);
  return input.value;
}
