import { readdir } from "node:fs/promises";
import { inlineItemLinkLabel, todoTextFromDirectoryTextItem } from "../shared/directory";

const MAX_WORDS = 6;
const MAX_BYTES = 60;

function truncateBytes(value: string): string {
  let result = "";
  for (const character of value) {
    if (Buffer.byteLength(result + character) > MAX_BYTES) break;
    result += character;
  }
  return result;
}

/** A new text file's name without its extension, from its first words (MOD-07). */
export function textFileStem(text: string): string {
  const line = text.split("\n").find((candidate) => candidate.trim()) ?? "";
  const plain = (todoTextFromDirectoryTextItem(line)?.title ?? "").replace(/\[\[([^\]]*)\]\]/g, (_, path: string) => inlineItemLinkLabel(path));
  const words = plain.normalize("NFC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  let stem = "";
  for (const word of words.slice(0, MAX_WORDS)) {
    const next = stem ? `${stem}-${word}` : word;
    if (Buffer.byteLength(next) > MAX_BYTES) {
      stem ||= truncateBytes(word);
      break;
    }
    stem = next;
  }
  return stem || "untitled";
}

/** Lowercased, so a name free here is free on a filesystem that ignores case. */
export async function takenFileNames(directory: string): Promise<Set<string>> {
  return new Set((await readdir(directory)).map((name) => name.toLowerCase()));
}

/** The first free name for `stem` (NEW-09), which it then reserves in `taken`. */
export function reserveFileName(stem: string, extension: string, taken: Set<string>): string {
  for (let copy = 1; ; copy += 1) {
    const name = `${stem}${copy === 1 ? "" : `-${copy}`}${extension}`;
    if (taken.has(name.toLowerCase())) continue;
    taken.add(name.toLowerCase());
    return name;
  }
}
