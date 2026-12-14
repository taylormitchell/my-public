import { remoteLinkName } from "./remote-file";

export type DirectoryTextPresentation =
  | { kind: "text"; text: string }
  | { kind: "heading"; level: number; text: string };

export type InlineItemLinkPart =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; path: string };

const HEADING = /^(#{1,6})(?:[^\S\n\r]+([^\n\r]*))?$/;

export function textItemStorageText(value: string): string {
  return `${value.replace(/\r\n?/g, "\n").replace(/\n+$/, "")}\n`;
}

export function textItemEditorText(value: string): string {
  return value.replace(/\r\n?/g, "\n").replace(/\n$/, "");
}

export function todoTextFromDirectoryTextItem(value: string): { title: string; completed: boolean } | null {
  let remaining = value;
  let completed = false;
  while (true) {
    const task = /^\s*(?:[-+*]\s*)?\[([ xX]?)\]\s*/.exec(remaining);
    if (task) {
      completed = task[1]?.toLowerCase() === "x";
      remaining = remaining.slice(task[0].length);
      continue;
    }
    const heading = /^\s*#{1,6}\s+/.exec(remaining);
    if (heading) {
      remaining = remaining.slice(heading[0].length);
      continue;
    }
    const bullet = /^\s*[-+*](?:\s+|$)/.exec(remaining);
    if (bullet) {
      remaining = remaining.slice(bullet[0].length);
      continue;
    }
    break;
  }
  const title = remaining.trim();
  return title ? { title, completed } : null;
}

export function compareCodePoints(left: string, right: string): number {
  let index = 0;
  while (index < left.length && index < right.length) {
    const leftPoint = left.codePointAt(index)!;
    const rightPoint = right.codePointAt(index)!;
    if (leftPoint !== rightPoint) return leftPoint - rightPoint;
    index += leftPoint > 0xffff ? 2 : 1;
  }
  return left.length - right.length;
}

export function parseDirectoryText(value: string): DirectoryTextPresentation {
  const heading = HEADING.exec(value);
  if (!heading) return { kind: "text", text: value };
  return { kind: "heading", level: heading[1]!.length, text: (heading[2] ?? "").trimEnd() };
}

export function renderedDirectoryText(value: string): string {
  const presentation = parseDirectoryText(value);
  const text = presentation.kind === "heading"
    ? `${"#".repeat(presentation.level)} ${presentation.text}`
    : value.replace(/\s+/g, " ");
  return renderInlineItemLinks(text);
}

/** Splits [[root-relative/path]] references from otherwise untouched prose. */
export function parseInlineItemLinks(value: string): InlineItemLinkPart[] {
  const parts: InlineItemLinkPart[] = [];
  const pattern = /\[\[([^\[\]\n]+)\]\]/g;
  let offset = 0;
  for (const match of value.matchAll(pattern)) {
    const index = match.index;
    if (index > offset)
      parts.push({ kind: "text", text: value.slice(offset, index) });
    parts.push({ kind: "link", text: match[0], path: match[1]! });
    offset = index + match[0].length;
  }
  if (offset < value.length)
    parts.push({ kind: "text", text: value.slice(offset) });
  return parts.length > 0 ? parts : [{ kind: "text", text: value }];
}

export function inlineItemLinkPaths(value: string): string[] {
  return parseInlineItemLinks(value).flatMap((part) =>
    part.kind === "link" ? [part.path] : [],
  );
}

export function inlineItemLinkLabel(path: string): string {
  const pathWithoutTrailingSeparator = path.endsWith("/")
    ? path.slice(0, -1)
    : path;
  return pathWithoutTrailingSeparator.slice(
    pathWithoutTrailingSeparator.lastIndexOf("/") + 1,
  );
}

export type TitleLinkPart =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; label: string; named: boolean; path: string | null; href: string | null };

const TITLE_LINK = /\[\[([^\[\]\n|]+)(?:\|([^\[\]\n]*))?\]\]|\[([^\[\]\n]+)\]\(([^()\s]+)\)/g;

/** Splits a todo title into prose and its `[[path]]`, `[label](/path)`, `[label](ori:/path#entry)` and `[label](https://...)` links. */
export function parseTitleLinks(value: string): TitleLinkPart[] {
  const parts: TitleLinkPart[] = [];
  let offset = 0;
  for (const match of value.matchAll(TITLE_LINK)) {
    if (match.index > offset) parts.push({ kind: "text", text: value.slice(offset, match.index) });
    if (match[1] !== undefined) {
      const path = match[1].trim();
      parts.push({ kind: "link", text: match[0], label: match[2]?.trim() || inlineItemLinkLabel(path), named: Boolean(match[2]?.trim()), path, href: null });
    } else {
      const destination = match[4]!;
      const rooted = destination.startsWith("ori:/") ? destination.slice(5) : destination.startsWith("/") ? destination.slice(1) : null;
      let path: string | null = null;
      if (rooted !== null) {
        const directory = rooted.split("#")[0]!;
        try {
          path = decodeURIComponent(directory).replace(/\/$/, "");
        } catch {
          path = directory.replace(/\/$/, "");
        }
      }
      parts.push({ kind: "link", text: match[0], label: match[3]!, named: true, path, href: path === null ? destination : null });
    }
    offset = match.index + match[0].length;
  }
  if (offset < value.length) parts.push({ kind: "text", text: value.slice(offset) });
  return parts;
}

/** A todo title as plain text: each link shows only its label. */
export function plainTitleText(value: string): string {
  return parseTitleLinks(value).map((part) => (part.kind === "link" ? part.label : part.text)).join("");
}

export function renderInlineItemLinks(value: string): string {
  return parseInlineItemLinks(value)
    .map((part) => (part.kind === "link" ? inlineItemLinkLabel(part.path) : part.text))
    .join("");
}

interface QuerySourceCandidate {
  entryKind: string;
  frontmatter: Record<string, unknown>;
}

export function listingQuery(item: QuerySourceCandidate): string | null {
  return item.entryKind === "directory" && typeof item.frontmatter.query === "string" ? item.frontmatter.query : null;
}

export function hasQuerySource(item: QuerySourceCandidate): boolean {
  return listingQuery(item) !== null;
}

/** The sort or group a folder or todo saves for its listing, whether or not it has a query (QRY-04). */
export function savedListingField(item: QuerySourceCandidate | null | undefined, field: "sort" | "group"): string | null {
  const value = item?.entryKind === "directory" ? item.frontmatter[field] : undefined;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** A todo with a query shows results but fills nothing: what is made or dropped in it is physical (QRY-13, QRY-14). */
export function isTodoWithQuery(item: (QuerySourceCandidate & { type: string }) | null | undefined): boolean {
  return item?.type === "todo" && hasQuerySource(item);
}

export interface DisplayEntry {
  name: string;
  type: string;
  entryKind: "file" | "directory" | "symlink";
  title: string | null;
  link: { target: { kind: string } | null; uri?: string } | null;
  targetPath: string | null;
  linkDetails?: unknown;
}

export function displayEntryText(entry: DisplayEntry): string {
  const usesTitle =
    entry.entryKind === "directory" ||
    entry.type === "comment" ||
    entry.link?.target !== null && entry.link?.target !== undefined ||
    // A link a plugin's provider recognises shows the provider's title (docs/PLUGINS.md).
    entry.linkDetails !== undefined;
  const name = remoteLinkName(entry.name, entry.link?.uri);
  return (usesTitle && entry.title ? plainTitleText(entry.title).trim() : null) || name || ".";
}

export function renderedEntryText(
  entry: DisplayEntry,
  target: DisplayEntry | null = null,
): string {
  const subject =
    entry.entryKind === "symlink" && target?.type !== "todo"
      ? entry
      : target ?? entry;
  const isFolderSymlink = entry.entryKind === "symlink" && target?.type === "folder";
  const label = `${displayEntryText(subject)}${subject.type === "folder" || isFolderSymlink ? "/" : ""}`;
  if (entry.entryKind !== "symlink") return label;
  return `${label}  -> ${entry.targetPath === null ? "[unavailable]" : entry.targetPath || "."}`;
}
