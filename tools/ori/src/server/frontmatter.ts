import { parseDocument } from "yaml";
import { stringify } from "yaml";

export interface OriDocument {
  frontmatter: Record<string, unknown>;
  body: string;
}

/**
 * Splits `---`-fenced frontmatter from the body, as
 * /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/ does. A lazy regex over the
 * whole text costs about 30 us per small file, which a directory listing pays for every file.
 */
export function splitFrontmatter(source: string): { yaml: string; rest: string } | null {
  const opening = source.startsWith("---\n") ? 4 : source.startsWith("---\r\n") ? 5 : 0;
  if (!opening) return null;
  for (let fence = source.indexOf("\n---", opening); fence !== -1; fence = source.indexOf("\n---", fence + 1)) {
    const after = fence + 4;
    const end = source.startsWith("\r\n", after) ? after + 2 : source.startsWith("\n", after) ? after + 1 : after === source.length ? after : -1;
    if (end === -1) continue;
    const lineStart = source[fence - 1] === "\r" && fence - 1 >= opening ? fence - 1 : fence;
    return { yaml: source.slice(opening, lineStart), rest: source.slice(end) };
  }
  return null;
}

export function parseOriDocument(source: string): OriDocument {
  const split = splitFrontmatter(source);
  if (!split) return { frontmatter: {}, body: source };

  try {
    const document = parseDocument(split.yaml, { logLevel: "silent" });
    if (document.errors.length > 0) return { frontmatter: {}, body: source };
    const parsed: unknown = document.toJS();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { frontmatter: {}, body: source };
    }
    return {
      frontmatter: Object.fromEntries(Object.entries(parsed)),
      body: split.rest.replace(/^\r?\n/, ""),
    };
  } catch {
    return { frontmatter: {}, body: source };
  }
}

export function serializeOriDocument(
  frontmatter: Record<string, unknown>,
  body: string,
): string {
  const clean = Object.fromEntries(
    Object.entries(frontmatter).filter(([, value]) => value !== undefined),
  );
  const yaml = stringify(clean, { lineWidth: 0 }).trimEnd();
  const normalizedBody = body.replace(/^\r?\n/, "").replace(/\s+$/, "");
  return `---\n${yaml}${yaml ? "\n" : ""}---\n${normalizedBody ? `\n${normalizedBody}\n` : ""}`;
}
