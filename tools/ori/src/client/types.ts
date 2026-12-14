import type {
  OriConfigGetResponse,
  OriFacetsResponse,
  OriFsReadResponse,
  OriGetResponse,
  OriIndexStatusResponse,
  OriListResponse,
  OriQueryGetResponse,
  OriTodoGetResponse,
  OriTodoLogsListResponse,
  OriSettingsUpdateData,
  OriCommentsGetResponse,
} from "../sdk/client";
import {
  getStatusCategory,
  isScheduledForFuture,
  readSchedule,
  todayLocalDate,
  type StatusCategory,
  type TodoSchedule,
} from "../shared/todo";
import { displayEntryText } from "../shared/directory";
import {
  parseTodoReminder,
} from "../shared/reminder";

export type { TodoReminder } from "../shared/reminder";
import { parseTodoEvents, type TodoEvent } from "../shared/calendar-event";
export { nextTodoEvent, type TodoEvent } from "../shared/calendar-event";

export type OriItem = OriGetResponse;
export type OriContent = Omit<OriFsReadResponse, "content"> & {
  body: OriFsReadResponse["content"];
};
export type OriConfig = OriConfigGetResponse;
export type SettingsPatch = OriSettingsUpdateData["body"]["patch"];
export type SaveOutcome =
  | { ok: true; path: string }
  | { ok: false; path: string; kind: "conflict" | "unavailable" | "error"; message: string };

export function actingClock(): { asOf: string; timeZone: string } {
  return { asOf: todayLocalDate(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}
export type OriDirectory = OriListResponse;
export type OriQuery = OriQueryGetResponse;
export type OriIndexStatus = OriIndexStatusResponse;
export type OriTodo = OriTodoGetResponse;
export type TodoDetailField = "description" | "next" | "url" | "links" | "schedule" | "reminder" | "events" | "blocked.reason" | "blocked.by" | "review" | "assignee";
export type OriTodoLogEntry = OriTodoLogsListResponse["entries"][number];
export type OriComment = OriCommentsGetResponse;
/** A directory's newest `limit` comments, and how many it has. */
export interface OriCommentPage {
  total: number;
  entries: OriComment[];
  limit: number;
}
export type OriFacetField = OriFacetsResponse["fields"][number];
/** `query` creates a folder with a query. */
export type CreatableItemType =
  | "todo"
  | "query"
  | "file"
  | "md"
  | "folder"
  | "symlink";

export type DirectoryZoom = {
  directoryPath: string;
  entryPath: string;
  level: number;
  text: string;
};

export type NavigationLocation = {
  path: string;
  zoomStack: DirectoryZoom[];
  routeLevels: RouteLevel[];
  focusKey?: string | null;
};

export type RouteLevel = {
  label: string;
  path: string;
  crossedSymlink: boolean;
};

/** The row an expanded container with no entries shows; activating it starts an entry inside, as Add inside does (DIS-13). */
export function addEntryLabel(item: OriItem): string {
  return item.type === "todo" ? "Add a sub-item" : "Add an item";
}

/** A todo, whose label is a title in its metadata (glossary: titled item). */
export function isTitledItem(item: OriItem): boolean {
  return item.type === "todo";
}

export function isDirectoryItem(item: OriItem): boolean {
  return item.entryKind === "directory";
}

/** The emoji an item's metadata `icon` field sets in place of its type icon; a todo keeps its state shape. */
export function itemEmoji(item: OriItem): string | null {
  const icon = item.type === "todo" ? undefined : item.frontmatter.icon;
  return typeof icon === "string" && icon.trim() ? icon.trim() : null;
}

export function displayTitle(item: OriItem): string {
  const link = item.link?.details;
  if (link) return linkDisplayLabel(item.title, link, item.name);
  return displayEntryText(item);
}

/** `<title> (<source>)` for a link a provider recognises, such as `opencode/my-pc` for a session. */
export function linkDisplayLabel(title: string | null, details: Pick<LinkDetails, "source">, fallback: string): string {
  const label = title?.trim() || fallback;
  return details.source ? `${label} (${details.source})` : label;
}

export function assigneeDisplayLabel(assignee: NonNullable<OriItem["assignee"]>): string {
  return assignee.details ? linkDisplayLabel(assignee.title ?? assignee.details.title, assignee.details, assignee.uri) : assignee.title?.trim() || assignee.uri;
}

export type LinkObject = NonNullable<OriItem["link"]>;
export type LinkDetails = NonNullable<LinkObject["details"]>;
/** A link a provider recognises; `title` is an assignee's, or a link item's own title. */
export type LinkWithDetails = LinkObject & { details: LinkDetails; title?: string | null };

/** Every link an item carries: its own, a todo's assignee and review link, and the links of its `links` field. */
export function itemLinks(item: OriItem): LinkObject[] {
  return [item.link, item.assignee, item.reviewLink, ...(item.sessionLinks ?? [])].flatMap((link) => link ? [link] : []);
}

/** The link whose details an item's link commands act on: a link item's own, else a todo's assignee. */
export function itemLink(item: OriItem): LinkWithDetails | null {
  if (item.link?.details) return { ...item.link, title: item.title } as LinkWithDetails;
  return item.assignee?.details ? item.assignee as LinkWithDetails : null;
}

/** The link of an item's `links` (or its other link fields) that names `uri`. */
export function linkNamed(item: OriItem, uri: string): LinkWithDetails | null {
  return (itemLinks(item).find((link) => link.details && (link.uri === uri || link.details.uri === uri)) ?? null) as LinkWithDetails | null;
}

/** The live title of the link an item's link commands act on. */
export function itemLinkTitle(item: OriItem): string | null {
  if (item.link?.details) return item.title;
  return item.assignee?.title ?? null;
}

/** Whether a link has details a provider has not answered yet; reads do not wait for them, and `ori.live` fills them in. */
function awaiting(details: LinkDetails | undefined): boolean {
  return details !== undefined && details.updatedAt === null && details.error === null;
}

/** Whether an item names a link a provider recognises that has no answer yet. */
export function awaitsLiveSession(item: OriItem): boolean {
  return itemLinks(item).some((link) => awaiting(link.details)) || awaiting(item.linkDetails);
}

/** Whether an item carries live details from a link provider worth refreshing. */
export function hasLiveSession(item: OriItem): boolean {
  return itemLinks(item).some((link) => link.details) || item.linkDetails !== undefined;
}

export function todoEventsFromItem(item: OriItem): TodoEvent[] {
  return parseTodoEvents(item.frontmatter.events);
}

export function todoSchedule(item: OriItem): TodoSchedule | null {
  return readSchedule(item.frontmatter.schedule) ?? null;
}

export function todoStatus(item: OriItem): string {
  const status = item.frontmatter.status;
  return typeof status === "string" ? status.toLowerCase() : "ready";
}

export function todoReminderAtFromItem(item: OriItem): string | null {
  return parseTodoReminder(item.frontmatter.reminder)?.at ?? null;
}

export type TodoVisualState = StatusCategory | "blocked" | "scheduled";

export function todoBlockedReason(item: OriItem): string | null {
  const blocked = item.frontmatter.blocked;
  if (typeof blocked !== "object" || blocked === null || Array.isArray(blocked)) {
    return null;
  }
  const reason = Object.fromEntries(Object.entries(blocked)).reason;
  return typeof reason === "string" && reason.trim()
    ? reason.trim()
    : null;
}

export function todoReviewAsk(item: OriItem): string | null {
  const review = item.frontmatter.review;
  if (typeof review !== "object" || review === null || Array.isArray(review)) {
    return null;
  }
  const ask = Object.fromEntries(Object.entries(review)).ask;
  return typeof ask === "string" && ask.trim() ? ask.trim() : null;
}

export function todoBlockedBy(item: OriItem): string | null {
  const blocked = item.frontmatter.blocked;
  if (typeof blocked !== "object" || blocked === null || Array.isArray(blocked)) {
    return null;
  }
  const by = Object.fromEntries(Object.entries(blocked)).by;
  return typeof by === "string" && by.trim() ? by.trim() : null;
}

/** The todo a blocked todo waits on: the loaded todo with that ID, else the summary the server sent with the item. Null when it is unavailable. */
export function todoBlocker(item: OriItem, itemsByPath: Record<string, OriItem>): { title: string; path: string } | null {
  const id = todoBlockedBy(item);
  if (!id) return null;
  const loaded = Object.values(itemsByPath).find((candidate) => candidate.type === "todo" && candidate.frontmatter.id === id);
  if (loaded) return { title: displayTitle(loaded), path: loaded.path };
  const sent = item.blocker;
  return sent ? { title: sent.title ?? sent.path.split("/").at(-1) ?? sent.path, path: sent.path } : null;
}

export function todoHasBlockCondition(item: OriItem): boolean {
  return Boolean(todoBlockedReason(item) || todoBlockedBy(item));
}

export function isPendingRemoval(pendingRemovals: Record<string, string[]> | undefined, path: string): boolean {
  return Object.values(pendingRemovals ?? {}).some((paths) => paths.some((removed) => path === removed || path.startsWith(`${removed}/`)));
}

export function parentItemPath(path: string): string {
  const separator = path.lastIndexOf("/");
  return separator === -1 ? "" : path.slice(0, separator);
}

/** Every directory above an item, outermost first, by title where it has one; just the workspace's own label when it lives at the root. */
export function parentPathSegments(path: string, itemsByPath: Record<string, OriItem>, rootLabel: string): string[] {
  const parent = parentItemPath(path);
  if (!parent) return [rootLabel];
  const segments = parent.split("/");
  return segments.map((segment, index) => {
    const ancestor = itemsByPath[segments.slice(0, index + 1).join("/")];
    return ancestor ? displayTitle(ancestor) : segment;
  });
}

/** Where an item lives, such as "todo / Plan the trip". */
export function parentPathLabel(path: string, itemsByPath: Record<string, OriItem>, rootLabel: string): string {
  return parentPathSegments(path, itemsByPath, rootLabel).join(" / ");
}

/** The label of the directory an item lives in, shown beside references to it. */
export function parentLabel(path: string, itemsByPath: Record<string, OriItem>): string {
  const parentPath = parentItemPath(path);
  const parent = itemsByPath[parentPath];
  if (parent?.type === "todo") return displayTitle(parent);
  return parent?.name || parentPath.split("/").at(-1) || ".";
}
