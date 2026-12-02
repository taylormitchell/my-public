export type TextIndentDirection = "indent" | "outdent";

export interface ShiftedTextItem {
  value: string;
  changedLines: number;
}

export function shiftTextItem(value: string, direction: TextIndentDirection): ShiftedTextItem | null {
  let changedLines = 0;
  const lines = value.split("\n").map((line) => {
    const result = direction === "indent" ? indentTextLine(line) : outdentTextLine(line);
    if (result === null) return line;
    changedLines += 1;
    return result;
  });
  return changedLines ? { value: lines.join("\n"), changedLines } : null;
}

function indentTextLine(value: string): string | null {
  if (!value.trim() || /^#{6,}\s/.test(value)) return null;
  if (/^#{1,5}\s/.test(value)) return `#${value}`;
  if (/^\s*-(?:\s|$)/.test(value)) return `  ${value}`;
  const leadingWhitespace = /^\s*/.exec(value)?.[0].length ?? 0;
  return `${value.slice(0, leadingWhitespace)}- ${value.slice(leadingWhitespace)}`;
}

function outdentTextLine(value: string): string | null {
  const heading = /^(#+)\s/.exec(value);
  if (heading) return value.slice(heading[1]!.length === 1 ? 2 : 1);
  const bullet = /^(\s*)-(\s|$)/.exec(value);
  if (bullet) {
    const indentationLength = bullet[1]!.length;
    return value.slice(indentationLength > 0 ? Math.min(2, indentationLength) : 1 + bullet[2]!.length);
  }
  const leadingWhitespace = /^ +/.exec(value)?.[0].length ?? 0;
  return leadingWhitespace ? value.slice(Math.min(2, leadingWhitespace)) : null;
}
