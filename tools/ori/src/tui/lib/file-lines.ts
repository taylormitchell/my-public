export interface FileLines {
  lines: string[];
  trailingNewline: boolean;
  /** CRLF when the file used it exclusively, as FIL-07 keeps it. */
  eol: "\r\n" | "\n";
}

export function splitFileLines(body: string): FileLines {
  const eol = body.includes("\r\n") && !body.replace(/\r\n/g, "").includes("\n") ? "\r\n" : "\n";
  const normalized = body.replace(/\r/g, "");
  const trailingNewline = normalized.endsWith("\n");
  const lines = normalized.split("\n");
  if (trailingNewline) lines.pop();
  return { lines: lines.length > 0 ? lines : [""], trailingNewline, eol };
}

export function joinFileLines(file: FileLines): string {
  const body = file.lines.join(file.eol);
  if (!body) return "";
  return file.trailingNewline ? `${body}${file.eol}` : body;
}

export function replaceFileLines(
  body: string,
  start: number,
  count: number,
  replacement: string[],
): string {
  const file = splitFileLines(body);
  file.lines.splice(start, count, ...replacement);
  return joinFileLines(file);
}

export function removeFileLines(body: string, indexes: number[]): string {
  const file = splitFileLines(body);
  const removed = new Set(indexes);
  file.lines = file.lines.filter((_, index) => !removed.has(index));
  if (file.lines.length === 0) file.lines = [""];
  return joinFileLines(file);
}

export function nextFileLineIndex(body: string, indexes: number[]): number {
  const first = Math.min(...indexes);
  return Math.min(first, splitFileLines(removeFileLines(body, indexes)).lines.length - 1);
}

export function moveFileLines(
  body: string,
  indexes: number[],
  direction: -1 | 1,
): { body: string; moved: boolean } {
  const file = splitFileLines(body);
  const ordered = [...indexes].sort((left, right) => left - right);
  const selected = new Set(ordered);
  const first = ordered[0];
  const last = ordered.at(-1);
  if (first === undefined || last === undefined) return { body, moved: false };
  const swapIndex = direction === -1 ? first - 1 : last + 1;
  if (first < 0 || last >= file.lines.length || swapIndex < 0 || swapIndex >= file.lines.length) {
    return { body, moved: false };
  }
  if (
    ordered.some((index, position) => index !== first + position) ||
    selected.has(swapIndex)
  ) {
    return { body, moved: false };
  }
  const block = file.lines.slice(first, last + 1);
  const neighbor = file.lines[swapIndex];
  if (neighbor === undefined) return { body, moved: false };
  if (direction === -1) {
    file.lines.splice(first - 1, block.length + 1, ...block, neighbor);
  } else {
    file.lines.splice(first, block.length + 1, neighbor, ...block);
  }
  return { body: joinFileLines(file), moved: true };
}
