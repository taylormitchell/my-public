export type TextLineEdit = {
  value: string;
  offset: number;
  removedLength: number;
  insertedLength: number;
};

export function indentTextLine(value: string): TextLineEdit | null {
  if (!value.trim()) return null;

  if (/^#{6,}\s/.test(value)) return null;
  if (/^#{1,5}\s/.test(value)) {
    return {
      value: `#${value}`,
      offset: 0,
      removedLength: 0,
      insertedLength: 1,
    };
  }

  if (/^\s*-(?:\s|$)/.test(value)) {
    return {
      value: `  ${value}`,
      offset: 0,
      removedLength: 0,
      insertedLength: 2,
    };
  }

  const leadingWhitespace = /^\s*/.exec(value)?.[0].length ?? 0;
  return {
    value: `${value.slice(0, leadingWhitespace)}- ${value.slice(leadingWhitespace)}`,
    offset: leadingWhitespace,
    removedLength: 0,
    insertedLength: 2,
  };
}

export function dedentTextLine(value: string): TextLineEdit | null {
  const heading = /^(#+)\s/.exec(value);
  if (heading) {
    const removedLength = heading[1]!.length === 1 ? 2 : 1;
    return {
      value: value.slice(removedLength),
      offset: 0,
      removedLength,
      insertedLength: 0,
    };
  }

  const bullet = /^(\s*)-(\s|$)/.exec(value);
  if (bullet) {
    const indentationLength = bullet[1]!.length;
    const removedLength =
      indentationLength > 0
        ? Math.min(2, indentationLength)
        : 1 + bullet[2]!.length;
    return {
      value: value.slice(removedLength),
      offset: 0,
      removedLength,
      insertedLength: 0,
    };
  }

  const leadingWhitespace = /^ +/.exec(value)?.[0].length ?? 0;
  if (leadingWhitespace === 0) return null;
  const removedLength = Math.min(2, leadingWhitespace);
  return {
    value: value.slice(removedLength),
    offset: 0,
    removedLength,
    insertedLength: 0,
  };
}

export function indentTextSelection(
  value: string,
  start: number,
  end: number,
): { value: string; start: number; end: number } | null {
  return transformTextSelection(value, start, end, indentTextLine);
}

export function dedentTextSelection(
  value: string,
  start: number,
  end: number,
): { value: string; start: number; end: number } | null {
  return transformTextSelection(value, start, end, dedentTextLine);
}

function transformTextSelection(
  value: string,
  start: number,
  end: number,
  transformLine: (line: string) => TextLineEdit | null,
): { value: string; start: number; end: number } | null {
  const boundedStart = Math.max(0, Math.min(value.length, start));
  const boundedEnd = Math.max(0, Math.min(value.length, end));
  const selectionStart = Math.min(boundedStart, boundedEnd);
  const selectionEnd = Math.max(boundedStart, boundedEnd);
  const lastSelectedOffset =
    selectionEnd > selectionStart ? selectionEnd - 1 : selectionEnd;
  const firstLineStart = value.lastIndexOf("\n", selectionStart - 1) + 1;
  const edits: Array<{
    lineStart: number;
    lineEnd: number;
    edit: TextLineEdit;
  }> = [];

  for (let lineStart = firstLineStart; lineStart <= value.length; ) {
    const newline = value.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? value.length : newline;
    const edit = transformLine(value.slice(lineStart, lineEnd));
    if (edit) edits.push({ lineStart, lineEnd, edit });
    if (newline === -1 || lineEnd >= lastSelectedOffset) break;
    lineStart = newline + 1;
  }

  if (edits.length === 0) return null;
  let cursor = 0;
  let nextValue = "";
  for (const edit of edits) {
    nextValue += value.slice(cursor, edit.lineStart);
    nextValue += edit.edit.value;
    cursor = edit.lineEnd;
  }
  nextValue += value.slice(cursor);

  const mapOffset = (offset: number) => {
    let shift = 0;
    for (const { lineStart, edit } of edits) {
      const editStart = lineStart + edit.offset;
      const editEnd = editStart + edit.removedLength;
      if (edit.removedLength === 0) {
        if (editStart <= offset) shift += edit.insertedLength;
      } else if (offset >= editEnd) {
        shift += edit.insertedLength - edit.removedLength;
      } else if (offset > editStart) {
        return editStart + shift + edit.insertedLength;
      }
    }
    return offset + shift;
  };

  return {
    value: nextValue,
    start: mapOffset(boundedStart),
    end: mapOffset(boundedEnd),
  };
}
