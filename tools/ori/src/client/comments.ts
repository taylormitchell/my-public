import { commentDirectoryPath, isCommentPath } from "../shared/storage-paths";
import { headingLinkUri } from "../shared/heading-link";
import type { OriComment, OriDirectory, OriItem } from "./types";

export { commentDirectoryPath, isCommentPath };

/** How many comments an open Comments section shows before "Show N older" (COM-04). */
export const COMMENTS_SHOWN = 3;

/** A comment as an item, so comment rows share item rows' keys, selection, and menus (COM-05). */
export function commentItem(comment: OriComment): OriItem {
  const frontmatter: Record<string, unknown> = {};
  if (comment.createdAt) frontmatter.createdAt = comment.createdAt;
  if (comment.summary) frontmatter.summary = comment.summary;
  if (comment.author) frontmatter.author = comment.author;
  if (comment.tag) frontmatter.tag = comment.tag;
  if (comment.about) frontmatter.about = comment.about;
  return {
    path: comment.path,
    name: comment.name,
    type: "comment",
    entryKind: "file",
    targetPath: null,
    title: comment.title,
    frontmatter,
    link: null,
    assignee: null,
    ...(comment.authorTitle ? { authorTitle: comment.authorTitle } : {}),
    hasChildren: false,
    editableSource: true,
  };
}

export function isCommentItem(item: OriItem): boolean {
  return item.type === "comment";
}

/** The fields a comment row shows, from a comment item in the section or in query results. */
export function commentFields(item: OriItem): { createdAt: string | null; author: string | null; authorTitle: string | null; tag: string | null; about: string | null } {
  const text = (value: unknown) => (typeof value === "string" && value ? value : null);
  const { frontmatter } = item;
  return { createdAt: text(frontmatter.createdAt), author: text(frontmatter.author), authorTitle: item.authorTitle ?? null, tag: text(frontmatter.tag), about: text(frontmatter.about) };
}

/** An author that is a URI is an agent a link provider can name. */
export function isAgentAuthor(author: string | null): boolean {
  return author !== null && /^[a-z][a-z0-9+.-]*:\/\//i.test(author);
}

/** A comment's author for display (AGT-09): no author shows nothing, an agent its live title when known, anything else as written. */
export function commentAuthorLabel(author: string | null, authorTitle?: string | null): string {
  if (!author) return "";
  return isAgentAuthor(author) && authorTitle ? authorTitle : author;
}

/** A comment's time on its row: the time today, the month and day this year, otherwise with the year. */
export function commentTimeLabel(createdAt: string | null, now = new Date()): string {
  if (!createdAt) return "";
  const value = new Date(createdAt);
  if (Number.isNaN(value.getTime())) return createdAt;
  if (value.toDateString() === now.toDateString()) return value.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return value.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(value.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** A comment's time on its page: "Today, 9:12 AM" or "Oct 30, 2026, 4:05 PM". */
export function commentWhenLabel(createdAt: string | null, now = new Date()): string {
  if (!createdAt) return "Unknown";
  const value = new Date(createdAt);
  if (Number.isNaN(value.getTime())) return createdAt;
  const time = value.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (value.toDateString() === now.toDateString()) return `Today, ${time}`;
  if (value.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  return `${value.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}, ${time}`;
}

/** The label of the child a comment is about (COM-10): a todo's title, otherwise its name; null when the child is gone. */
export function aboutTarget(directoryPath: string, about: string, itemsByPath: Record<string, OriItem>): OriItem | null {
  return itemsByPath[directoryPath ? `${directoryPath}/${about}` : about] ?? null;
}

export function aboutLabel(about: string, child: OriItem | null): string {
  if (child && child.type === "todo" && child.title) return child.title;
  return about;
}

/**
 * The shared disclosure key of a page's Comments section (COM-04). It uses the
 * directory placement form so the fold persists with heading folds (ST-05).
 */
/** The Comments section starts folded; unfolding it is stored as an expansion of its fold key (COM-04). */
export function commentsOpen(expandedRows: Record<string, string>, directoryPath: string): boolean {
  return expandedRows[commentsFoldKey(directoryPath)] !== undefined;
}

export function commentsFoldKey(directoryPath: string): string {
  return `directory:${directoryPath}:entry:${directoryPath ? `${directoryPath}/` : ""}.ori/comments`;
}

/** Where a comment result lives, after "in" (COM-12): a todo's title, otherwise the directory's path. */
export function commentPlaceLabel(directoryPath: string, itemsByPath: Record<string, OriItem>): string {
  const directory = itemsByPath[directoryPath];
  if (directory && directory.type === "todo" && directory.title) return directory.title;
  return directoryPath || "the workspace root";
}

/** A comment's address (COM-08): the heading link form, with the comment's path as the fragment. */
export function commentLinkUri(commentPath: string): string {
  return headingLinkUri({ directoryPath: commentDirectoryPath(commentPath), entryPath: commentPath });
}

/** Where Add comment… on an item lands (COM-06): a directory takes the comment, any other entry gives it to its directory with About set. */
export function commentTargetFor(item: { path: string; entryKind: string; type: string }): { path: string; about?: string } | null {
  if (item.type === "comment" || item.type === "error") return null;
  if (item.entryKind === "directory") return { path: item.path };
  if (item.path === "") return null;
  const slash = item.path.lastIndexOf("/");
  return { path: slash < 0 ? "" : item.path.slice(0, slash), about: item.path.slice(slash + 1) };
}

/** What the Add comment form's About chooser offers: the directory's shown children that are not text items, plus a preset entry. */
export function aboutChoices(listing: OriDirectory | null, preset?: string): Array<{ name: string; label: string }> {
  const hidden = new Set(listing?.hiddenPaths ?? []);
  return (listing?.entries ?? [])
    .filter((entry) => entry.name === preset || (entry.rawText === null && !hidden.has(entry.path)))
    .map((entry) => ({ name: entry.name, label: aboutLabel(entry.name, entry) }));
}
