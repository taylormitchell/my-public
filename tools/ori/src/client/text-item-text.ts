export function multilineTextItems(
  value: string,
): Array<{ kind: "text"; text: string }> | null {
  if (!/[\r\n]/.test(value)) return null;
  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length < 2) return null;
  return lines.map((text) => ({ kind: "text" as const, text }));
}

export function splitTextAtCaret(
  value: string,
  caret: number,
): { before: string; after: string } | null {
  const offset = Math.max(0, Math.min(value.length, caret));
  if (offset >= value.length) return null;
  return { before: value.slice(0, offset), after: value.slice(offset) };
}
