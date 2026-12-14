import type {
  OriConfigGetResponse,
  OriFacetsResponse,
  OriFsReadResponse,
  OriGetResponse,
  OriIndexStatusResponse,
  OriListResponse,
  OriOpencodeSessionsSearchResponse,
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
export type OriOpenCodeSessionSummary =
  OriOpencodeSessionsSearchResponse["sessions"][number];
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
  const session = sessionLink(item);
  if (session) return sessionDisplayLabel(item.title, session, item.name);
  return displayEntryText(item);
}

/** `<title> (opencode/<host>)` for an OpenCode session. */
export function sessionDisplayLabel(title: string | null, link: Pick<SessionLink, "target" | "session">, fallback: string): string {
  const serverId = link.session?.serverId ?? null;
  const provider = serverId ? `opencode/${serverId}` : "opencode";
  return `${title?.trim() || fallback} (${provider})`;
}

export function assigneeDisplayLabel(assignee: NonNullable<OriItem["assignee"]>): string {
  return isSessionTarget(assignee.target)
    ? sessionDisplayLabel(assignee.title, { target: assignee.target, session: assignee.session }, assignee.uri)
    : assignee.title?.trim() || assignee.uri;
}

type LinkTarget = NonNullable<NonNullable<OriItem["link"]>["target"]>;
export type SessionTarget = Extract<LinkTarget, { kind: "opencode-session" }>;

export type SessionLink = Omit<NonNullable<OriItem["link"]>, "target"> & { target: SessionTarget };

/** Whether a link target names an agent session. */
export function isSessionTarget(target: LinkTarget | null | undefined): target is SessionTarget {
  return target?.kind === "opencode-session";
}

/** The session a placed link item points at. */
export function sessionLink(item: OriItem): SessionLink | null {
  const link = item.link;
  if (!link || !isSessionTarget(link.target)) return null;
  return { ...link, target: link.target };
}

/** The session a session link item points at, or the session a todo is assigned to. */
export function itemSession(item: OriItem): SessionLink | null {
  const placed = sessionLink(item);
  if (placed) return placed;
  if (item.assignee && isSessionTarget(item.assignee.target)) {
    return { ...item.assignee, target: item.assignee.target };
  }
  return null;
}

type LiveSession = NonNullable<NonNullable<OriItem["link"]>["session"]>;

/** A session as it shows beside its unread reply, which is a summary of its own (AGT-02): the state and activity it returns to once the reply is read. */
export function sessionWithReplyRead<Session extends LiveSession>(session: Session): Session {
  if (session.state !== "replied") return session;
  return { ...session, state: session.reply?.state ?? "idle", activity: session.reply?.activity ?? "Idle", reply: null } as Session;
}

/** Whether an item names a session, or a link a plugin recognises, that the service has no live details for yet; reads do not wait for them, and `ori.live` fills them in. */
export function awaitsLiveSession(item: OriItem): boolean {
  return [item.link, item.assignee, item.reviewLink, ...(item.sessionLinks ?? [])]
    .some((link) => isSessionTarget(link?.target) && !link?.session)
    || (item.linkDetails !== undefined && item.linkDetails.updatedAt === null && item.linkDetails.error === null);
}

/** Whether an item carries live session state, or a link provider's details, worth refreshing. */
export function hasLiveSession(item: OriItem): boolean {
  return itemSession(item) !== null
    || isSessionTarget(item.reviewLink?.target)
    || Boolean(item.sessionLinks?.length)
    || item.linkDetails !== undefined;
}

/** The live title of the session an item's session actions act on. */
export function itemSessionTitle(item: OriItem): string | null {
  if (sessionLink(item)) return item.title;
  return item.assignee?.title ?? null;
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

/** Where a message about an item goes by default: the session a todo is assigned to or a session link names, else a new session on the first server (AGT-12). */
export function agentMessageTarget(item: OriItem, servers: string[]): { kind: "session"; serverId: string; sessionId: string } | { kind: "new"; serverId: string } | null {
  const own = itemSession(item);
  const serverId = own?.session?.serverId ?? servers[0];
  if (!serverId) return null;
  return own ? { kind: "session", serverId, sessionId: own.target.sessionId } : { kind: "new", serverId };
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
