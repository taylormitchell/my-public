import { parseDirectoryText } from "./directory";
import { mergeQueryOrder } from "./query-order";

export function headingSectionPaths(
  entries: Array<{ path: string; rawText: string | null }>,
  scope: { entryPath: string; level: number },
  results: string[] = [],
  order: string[] = [],
): Set<string> {
  const sequence = mergeQueryOrder(entries.map((entry) => entry.path), results, order);
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  const start = sequence.findIndex((slot) => slot.kind === "entry" && slot.path === scope.entryPath);
  if (start < 0) return new Set();
  let end = start + 1;
  for (; end < sequence.length; end++) {
    const slot = sequence[end]!;
    const rawText = slot.kind === "entry" ? byPath.get(slot.path)?.rawText : null;
    const heading = rawText == null ? null : parseDirectoryText(rawText);
    if (heading?.kind === "heading" && heading.level <= scope.level) break;
  }
  const blank = (index: number) => {
    const slot = sequence[index]!;
    return slot.kind === "entry" && byPath.get(slot.path)?.rawText?.trim() === "";
  };
  while (end > start + 1 && blank(end - 1)) end--;
  return new Set(sequence.slice(start, end).map((slot) => slot.path));
}
