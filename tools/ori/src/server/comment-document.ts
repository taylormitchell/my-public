import { randomUUID } from "node:crypto";

/** A new comment's file name: its creation time, with `:` and `.` made safe, and a random suffix. */
export function newCommentFileName(createdAt: string): string {
  return `${createdAt.replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.md`;
}

/**
 * When a comment was written: its `createdAt`, else the time in its file name,
 * since older log entries have no frontmatter.
 */
export function commentCreatedAt(frontmatter: Record<string, unknown>, name: string): string | null {
  if (typeof frontmatter.createdAt === "string") return frontmatter.createdAt;
  if (frontmatter.createdAt instanceof Date && Number.isFinite(frontmatter.createdAt.getTime())) return frontmatter.createdAt.toISOString();
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2})-(\d{2})(?:-(\d{2}))?(?:-(\d{3}))?Z?)?/.exec(name);
  if (!match) return null;
  const [, date, hours = "00", minutes = "00", seconds = "00", milliseconds = "000"] = match;
  const instant = new Date(`${date}T${hours}:${minutes}:${seconds}.${milliseconds}Z`);
  return Number.isFinite(instant.getTime()) ? instant.toISOString() : null;
}

/** A comment's title: its `summary`, else its body's first nonblank line without Markdown markers. */
export function commentTitle(frontmatter: Record<string, unknown>, body: string): string | null {
  if (typeof frontmatter.summary === "string" && frontmatter.summary.trim()) return frontmatter.summary.trim();
  const line = body.split(/\r?\n/).map((value) => value.trim()).find(Boolean);
  if (!line) return null;
  const text = line
    .replace(/^#{1,6}\s+/, "")
    .replace(/^>\s*/, "")
    .replace(/^(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, path: string, label?: string) => label ?? path)
    .replace(/(\*\*|__|\*|_|~~|`)(.+?)\1/g, "$2")
    .trim();
  return text || null;
}

/** Comment bodies are stored without the trailing newline the file ends with. */
export function storedCommentBody(body: string): string {
  return body.replace(/\r?\n$/, "");
}
