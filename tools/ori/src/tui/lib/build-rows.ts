import { scheduleState, todayLocalDate } from "../../shared/todo";
import type { OriStoreState } from "../../client/store";
import { splitFileLines } from "./file-lines";
import {
  assigneeDisplayLabel,
  type OriContent,
  type OriItem,
  isDirectoryItem,
  displayTitle,
  sessionLink,
  todoBlockedReason,
  todoBlockedBy,
  todoBlocker,
  todoReviewAsk,
  todoReminderAtFromItem,
  todoEventsFromItem,
  todoStatus,
  todoSchedule,
  parentItemPath,
  parentPathSegments,
} from "../../client/types";
import type { ItemRow as SharedItemRow, Row, RowState } from "../../client/rows";
import { pageRows, fieldBlock } from "../../client/view";
import { openedAway, stringFields, type FieldRow, type FieldValueRow } from "../../client/fields";
import { type OriRow, type RailScope, type TodoMetadataRow, type CommentFieldRow as CommentFieldRowModel } from "./types";
import { aboutLabel, aboutTarget, commentAuthorLabel, commentWhenLabel } from "../../client/comments";
import { inlineItemLinkPaths } from "./inline-item-links";
import { truncateTextCells, wrapTextCells } from "./text-width";
import { hasQuerySource, savedListingField } from "../../shared/directory";
import { statusLabel } from "../../shared/todo";
import { calendarEventLabel } from "../../shared/calendar-event";
import { reminderLabel } from "../../shared/reminder";

const OPEN_CONTENT_LINE_LIMIT = 200;
const INLINE_FILE_LINE_LIMIT = 30;

export type BuildRowsState = Omit<RowState, "todoProperties"> & Pick<
  OriStoreState,
  | "currentPath"
  | "routeLevels"
  | "expandedMetadataFields"
  | "indexStatus"
  | "indexDetailsExpanded"
  | "collapsedMetadata"
  | "queryErrorsByPath"
  | "zoomStack"
> & Partial<Pick<OriStoreState, "commentByPath" | "config">>;

export function buildRows(state: BuildRowsState, width = 120): OriRow[] {
  const current = state.itemsByPath[state.currentPath];
  if (!current) return [];
  if (current.type === "comment") return commentPageRows(state, current, width);

  const rows: OriRow[] = [
    {
      kind: "opened-item",
      key: openedItemRowKey(current.path),
      item: current,
      depth: 0,
    },
  ];
  const headingTitles = state.zoomStack
      .filter((scope) => scope.directoryPath === current.path)
      .map((scope) => scope.text);
  const title = [displayTitle(current), ...headingTitles]
    .filter((value): value is string => Boolean(value))
    .join(" # ");
  const openedFields = fieldBlock(state, current, { base: `field:${current.path}`, depth: 0, away: openedAway(state, current) }).rows;
  const showTitleLine =
    !isDirectoryItem(current) ||
    current.type === "todo" ||
    hasSavedListing(current);
  if (showTitleLine && title) {
    rows.push({
      kind: "title",
      key: titleRowKey(current.path),
      item: current,
      title,
      hasMetadata: openedFields.length > 0,
      metadataExpanded: !state.collapsedMetadata[current.path],
      depth: 0,
    });
    if (!state.collapsedMetadata[current.path]) for (const field of openedFields) rows.push(...fieldRowLines(state, field, width, 0, [], true));
  }
  const contentDepth = 0;
  if (isDirectoryItem(current)) {
    if (hasQuerySource(current)) appendQueryStatusRows(rows, state, current.path, width);
    const listed = presentRows(state, pageRows({ ...state, todoProperties: true }, current.path, { scoped: true }), width);
    if (state.directoriesByPath[current.path]?.truncated) {
      // Kept for Taylor: the web does not say a directory was cut at the read limit.
      const comments = listed.findIndex((row) => row.kind === "comments-heading");
      listed.splice(comments < 0 ? listed.length : comments, 0, { kind: "content", key: `directory:${current.path}:truncated`, text: "… directory exceeds read limit", depth: 0, tone: "dim" });
    }
    rows.push(...listed);
  } else if (sessionLink(current)) {
    appendOpenCodeSessionRows(
      rows,
      current,
      `open:${state.currentPath}`,
      contentDepth,
      OPEN_CONTENT_LINE_LIMIT,
    );
  } else if (current.entryKind === "file") {
    appendFileLines(
      rows,
      state.contentByPath[state.currentPath],
      current.path,
      contentDepth,
      `open:${state.currentPath}`,
      null,
    );
  } else {
    appendContentRows(
      rows,
      state,
      state.contentByPath[state.currentPath],
      `open:${state.currentPath}`,
      contentDepth,
      OPEN_CONTENT_LINE_LIMIT,
    );
  }

  return rows;
}

function appendFileLines(
  rows: OriRow[],
  content: OriContent | undefined,
  filePath: string,
  depth = 0,
  keyScope = `open:${filePath}`,
  cap: number | null = null,
  railScopes: RailScope[] = [],
  revealRemaining = false,
  parentRowKey?: string,
): void {
  if (!content) return;
  const contentRailScopes = railScopes.slice(0, -1);
  if (content.body === null) {
    rows.push({
      kind: "content",
      key: `${keyScope}:no-text`,
      text: `[${content.mediaType} · ${formatBytes(content.size)}] · ${content.truncated ? "This file exceeds the edit limit." : "Ori cannot show or edit this file type."}`,
      depth,
      tone: "dim",
      railScopes: contentRailScopes,
    });
    return;
  }
  if (content.truncated || content.contentHash === null) {
    rows.push({
      kind: "content",
      key: `${keyScope}:truncated`,
      text: `[${content.mediaType} · ${formatBytes(content.size)}] · over edit limit`,
      depth,
      tone: "dim",
      railScopes: contentRailScopes,
    });
    return;
  }
  const { contentHash } = content;
  const { lines } = splitFileLines(content.body);
  if (content.body.length === 0) {
    rows.push({
      kind: "content",
      key: `${keyScope}:empty-file`,
      text: "Empty file",
      depth,
      tone: "dim",
      railScopes: contentRailScopes,
    });
    return;
  }
  const lineNumberWidth = String(lines.length).length;
  const visibleLines = cap !== null && !revealRemaining
    ? lines.slice(0, cap)
    : lines;
  visibleLines.forEach((text, lineIndex) => {
    rows.push({
      kind: "file-line",
      key: fileLineRowKey(keyScope, lineIndex),
      filePath,
      contentHash,
      lineIndex,
      lineNumberWidth,
      text,
      depth,
      keyScope,
      railScopes,
    });
  });
  if (visibleLines.length < lines.length) {
    rows.push({
      kind: "file-lines-more",
      key: `${keyScope}:more`,
      parentRowKey: parentRowKey ?? keyScope,
      count: lines.length - visibleLines.length,
      depth,
      railScopes,
    });
  }
}

export function fileLineRowKey(keyScope: string, lineIndex: number): string {
  return `${keyScope}:line:${lineIndex}`;
}

export function openedItemRowKey(path: string): string {
  return `opened:${path}`;
}

export function titleRowKey(path: string): string {
  return `title:${path}`;
}

/** Whether the folder or todo has a query or a saved sort or group, which its page shows as rows under its title. */
function hasSavedListing(item: OriItem): boolean {
  return hasQuerySource(item) || savedListingField(item, "sort") !== null || savedListingField(item, "group") !== null;
}

type FieldLine = { field: TodoMetadataRow["field"]; value: string; text: string; url?: string };

/** What the TUI says for a todo's field: one line per piece, since a blocked reason and its blocker are separate rows here. */
function fieldLines(row: FieldRow, state: BuildRowsState): FieldLine[] {
  const item = row.item;
  const itemsByPath = state.itemsByPath;
  switch (row.name) {
    case "location": {
      const root = state.config?.workspaceRoot?.split("/").filter(Boolean).at(-1) ?? "Workspace";
      return [{ field: "location", value: parentItemPath(item.path), text: parentPathSegments(item.path, itemsByPath, root).join(" / ") }];
    }
    case "status": {
      const status = todoStatus(item);
      return [{ field: "status", value: status, text: statusLabel(status) }];
    }
    case "schedule": {
      const schedule = todoSchedule(item);
      const date = [scheduleState(schedule, todayLocalDate()).label, schedule?.repeat, schedule?.description].filter(Boolean).join(" · ");
      return [{ field: "schedule", value: date, text: date }];
    }
    case "reminder": {
      const reminder = todoReminderAtFromItem(item) ?? "";
      return [{ field: "reminder", value: reminder, text: reminderLabel(reminder) }];
    }
    case "description":
    case "next": {
      const value = String(item.frontmatter[row.name] ?? "");
      return [{ field: row.name, value, text: value }];
    }
    case "url": {
      const url = String(item.frontmatter.url ?? "").trim();
      return [{ field: "url", value: url, text: shortLink(url) }];
    }
    case "links": {
      const links = stringFields(item.frontmatter.links);
      return [{ field: "links", value: links.join(", "), text: links.map(shortLink).join(", ") }];
    }
    case "assignee":
      return item.assignee ? [{ field: "assignee", value: item.assignee.uri, text: assigneeDisplayLabel(item.assignee) }] : [];
    case "blocked": {
      const reason = todoBlockedReason(item);
      const blockedBy = todoBlockedBy(item);
      return [
        ...(reason ? [{ field: "blocker" as const, value: reason, text: reason }] : []),
        ...(blockedBy ? [{ field: "blocked-by" as const, value: blockedBy, text: todoBlocker(item, itemsByPath)?.title ?? "unavailable" }] : []),
      ];
    }
    case "review": {
      const review = todoReviewAsk(item) ?? "";
      return [{ field: "review", value: review, text: review }];
    }
    case "upvotes":
      return [{ field: "upvotes", value: String(item.frontmatter.upvotes), text: String(item.frontmatter.upvotes) }];
    default:
      return [];
  }
}

const CLEARED: Partial<Record<TodoMetadataRow["field"], TodoMetadataRow["clearField"]>> = {
  description: "description",
  next: "next",
  url: "url",
  links: "links",
  schedule: "schedule",
  reminder: "reminder",
  calendar: "events",
  blocker: "blocked.reason",
  "blocked-by": "blocked.by",
  review: "review",
  assignee: "assignee",
};

/** The TUI's rows for one shared field or value row: the field's lines wrapped to the width, or a list item's bullet. What a todo lists shows only in its opened drawer. */
function fieldRowLines(state: BuildRowsState, row: FieldRow | FieldValueRow, width: number, depth: number, railScopes: RailScope[], listing: boolean): OriRow[] {
  const item = row.item;
  if (row.kind === "field-value") {
    if (row.name === "calendar") {
      const event = todoEventsFromItem(item)[row.index]!;
      const fieldKey = row.field;
      return [{
        kind: "todo-metadata",
        key: `${fieldKey}:value:${row.index}:line:0`,
        itemPath: item.path,
        field: "calendar",
        clearField: "events",
        arrayIndex: row.index,
        url: event.url,
        fieldKey,
        expanded: Boolean(state.expandedMetadataFields[fieldKey]),
        value: row.value,
        text: truncateTextCells(calendarEventLabel(event, true), Math.max(1, width - depth * 2 - "calendar".length - 6)),
        continuation: false,
        depth,
        railScopes,
      }];
    }
    const fieldKey = row.field;
    return wrapTextCells(shortLink(row.value), Math.max(1, width - (depth + 1) * 2 - 6)).map((text, line): OriRow => ({
      kind: "todo-metadata",
      key: `${fieldKey}:value:${row.index}:line:${line}`,
      itemPath: item.path,
      field: "link",
      clearField: "links",
      arrayIndex: row.index,
      fieldKey,
      expanded: true,
      value: row.value,
      text,
      bullet: true,
      continuation: line > 0,
      depth: depth + 1,
      railScopes,
    }));
  }
  if (row.name === "expression" || row.name === "sort" || row.name === "group") {
    if (!listing) return [];
    const field = row.name === "expression" ? "query" : row.name;
    const value = field === "query" ? state.queriesByPath[item.path]?.expression ?? String(item.frontmatter.query ?? "") : savedListingField(item, field) ?? "";
    return [{ kind: "detail-field", key: detailFieldRowKey(item.path, field), itemPath: item.path, field, value, optional: field !== "query", away: row.away, depth }];
  }
  const base = row.key.slice(0, -(row.name.length + 1));
  return fieldLines(row, state).flatMap((line): OriRow[] => {
    const fieldKey = line.field === "blocker" || line.field === "blocked-by" ? `${base}:${line.field}` : row.key;
    const expanded = Boolean(state.expandedMetadataFields[fieldKey]);
    const labelWidth = line.field.length + 2;
    const lineWidth = Math.max(1, width - depth * 2 - labelWidth - 4);
    const entries = line.field === "links" ? stringFields(item.frontmatter.links) : null;
    const preview = entries ? entries.map((entry) => truncateTextCells(shortLink(entry), Math.min(18, lineWidth))).join(", ") : line.text;
    const lines = expanded && !entries ? wrapTextCells(line.text, lineWidth) : [expanded ? "" : truncateTextCells(preview, lineWidth)];
    return lines.map((text, index): OriRow => ({
      kind: "todo-metadata",
      key: index === 0 ? fieldKey : `${fieldKey}:line:${index}`,
      itemPath: item.path,
      field: line.field,
      clearField: CLEARED[line.field],
      url: line.url,
      fieldKey,
      expanded,
      value: line.value,
      text,
      continuation: index > 0,
      away: row.away,
      depth,
      railScopes,
    }));
  });
}

function shortLink(value: string): string {
  try {
    const url = new URL(value);
    const pull = /\/pulls?\/(\d+)(?:\/|$)/.exec(url.pathname);
    if (pull) return `PR #${pull[1]}`;
    return `${url.hostname}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return value;
  }
}

export function detailFieldRowKey(
  itemPath: string,
  field: "query" | "sort" | "group",
): string {
  return `detail:${itemPath}:${field}`;
}

export function decorateRowsWithRails(rows: OriRow[]): OriRow[] {
  const bounds = new Map<string, { first: number; last: number }>();
  rows.forEach((row, index) => {
    for (const scope of row.railScopes ?? []) {
      const current = bounds.get(scope.id);
      bounds.set(scope.id, {
        first: current?.first ?? index,
        last: index,
      });
    }
  });

  return rows.map((row, index) => ({
    ...row,
    rails: (row.railScopes ?? []).map((scope) => {
      const bound = bounds.get(scope.id) ?? { first: index, last: index };
      const position =
        bound.first === bound.last
          ? "single"
          : index === bound.first
            ? "start"
            : index === bound.last
              ? "end"
              : "middle";
      return { depth: scope.depth, position };
    }),
  }));
}

/**
 * The shared rows as the TUI draws them: rails along each expansion, a text
 * file's lines in place of its preview so they edit in place (FIL-04), and a
 * todo's properties as its drawer's field rows.
 */
function presentRows(state: BuildRowsState, shared: Row[], width: number): OriRow[] {
  const rows: OriRow[] = [];
  const open: SharedItemRow[] = [];
  for (const row of shared) {
    while (open.length && row.depth <= open.at(-1)!.depth) open.pop();
    const railScopes: RailScope[] = open.map((item) => ({ id: `expansion:${item.key}`, depth: item.depth }));
    switch (row.kind) {
      case "item": {
        rows.push({ ...row, railScopes: row.expanded ? [...railScopes, { id: `expansion:${row.key}`, depth: row.depth }] : railScopes });
        if (row.expanded) open.push(row);
        if (row.content !== undefined && row.content !== "image") appendFileLines(rows, state.contentByPath[row.item.path], row.item.path, row.depth + 1, row.key, null, railScopes, false, row.key);
        break;
      }
      case "preview": {
        const file = open.at(-1);
        if (row.number === 1 && file) appendFileLines(rows, state.contentByPath[file.item.path], file.item.path, row.depth, file.key, INLINE_FILE_LINE_LIMIT, railScopes, Boolean(state.revealedFileRows[file.key]), file.key);
        break;
      }
      case "decision-preview": {
        const file = open.at(-1);
        if (file) appendFileLines(rows, state.contentByPath[file.item.path], file.item.path, row.depth, file.key, INLINE_FILE_LINE_LIMIT, railScopes, Boolean(state.revealedFileRows[file.key]), file.key);
        break;
      }
      case "show-more":
        break;
      case "field":
      case "field-value":
        rows.push(...fieldRowLines(state, row, width, row.depth, railScopes, false));
        break;
      case "properties":
        break;
      case "text-item":
        rows.push({ ...row, inlineItemsByPath: inlineItemsByPath(state, row.rawText), railScopes });
        break;
      case "draft":
        rows.push({ ...row, kind: "pending", railScopes });
        break;
      default:
        rows.push({ ...row, railScopes });
    }
  }
  return rows;
}

/** What the opened query says above its results: the index's state, and why it could not run. */
function appendQueryStatusRows(rows: OriRow[], state: BuildRowsState, queryPath: string, width: number): void {
  const surfaceKey = `query:${queryPath}`;
  const indexError = state.indexStatus?.reconciliation.lastError;
  if (state.indexStatus?.reconciliation.building && !indexError) {
    rows.push({ kind: "content", key: `${surfaceKey}:index-building`, text: "Building index… results may be incomplete", depth: 0, tone: "dim" });
  }
  if (indexError) {
    rows.push({ kind: "index-warning", key: `${surfaceKey}:index-warning`, text: "Results may be stale — index refresh failed", expanded: state.indexDetailsExpanded, depth: 0 });
    if (state.indexDetailsExpanded) {
      const lineWidth = Math.max(20, width - 4);
      const lines = indexError.split("\n").flatMap((line) => {
        const characters = Array.from(line);
        const chunks: string[] = [];
        for (let offset = 0; offset < characters.length; offset += lineWidth) chunks.push(characters.slice(offset, offset + lineWidth).join(""));
        return chunks;
      });
      lines.forEach((text, index) => rows.push({ kind: "content", key: `${surfaceKey}:index-error:${index}`, text, depth: 1, tone: "error" }));
    }
  }
  const error = state.queryErrorsByPath[queryPath];
  if (!state.queriesByPath[queryPath] && error) {
    rows.push({ kind: "content", key: `${surfaceKey}:error`, text: `This query could not run: ${error}`, depth: 0, tone: "error" });
  }
}

/** An opened comment (COM-07): its title, then Author, When, About, and Tag, then its body. */
function commentPageRows(state: BuildRowsState, current: OriItem, width: number): OriRow[] {
  const comment = state.commentByPath?.[current.path];
  const rows: OriRow[] = [{
    kind: "title",
    key: titleRowKey(current.path),
    item: current,
    title: comment?.title ?? displayTitle(current),
    hasMetadata: false,
    metadataExpanded: false,
    depth: 0,
  }];
  if (!comment) return rows;
  const field = (name: Exclude<CommentFieldRowModel["field"], "body">, label: string, text: string, aboutPath?: string) =>
    rows.push({ kind: "comment-field", key: `comment-field:${current.path}:${name}`, commentPath: current.path, field: name, label, text, ...(aboutPath ? { aboutPath } : {}), depth: 0 });
  if (comment.author) field("author", "Author", commentAuthorLabel(comment.author, comment.authorTitle));
  field("when", "When", commentWhenLabel(comment.createdAt));
  const aboutPath = comment.about ? (comment.directoryPath ? `${comment.directoryPath}/${comment.about}` : comment.about) : undefined;
  const child = comment.about ? aboutTarget(comment.directoryPath, comment.about, state.itemsByPath) : null;
  field("about", "About", comment.about ? aboutLabel(comment.about, child) : "none", child ? aboutPath : undefined);
  field("tag", "Tag", comment.tag ?? "none");
  const lines = comment.body.trim() ? comment.body.replace(/\s+$/, "").split(/\r?\n/) : ["Add a body"];
  lines.forEach((line, index) => {
    rows.push({ kind: "comment-field", key: `comment-field:${current.path}:body:${index}`, commentPath: current.path, field: "body", label: "", text: truncateTextCells(line, Math.max(1, width - 4)), depth: 0 });
  });
  return rows;
}

function appendOpenCodeSessionRows(
  rows: OriRow[],
  item: OriItem,
  keyPrefix: string,
  depth: number,
  limit: number,
  railScopes: RailScope[] = [],
): void {
  const link = sessionLink(item);
  if (!link) return;
  const session = link.session;
  const lines = [
    session?.activity ?? "Session state unavailable",
    ...(session?.serverId ? [`server: ${session.serverId}`] : []),
    `session: ${link.target.sessionId}`,
    ...(session?.directory ? [`directory: ${session.directory}`] : []),
    `uri: ${link.uri}`,
  ].slice(0, limit);
  lines.forEach((text, index) => {
    rows.push({
      kind: "content",
      key: `${keyPrefix}:session:${index}`,
      text,
      depth,
      tone:
        index === 0 && session?.availability !== "available" ? "error" : "dim",
      railScopes,
    });
  });
}

function appendContentRows(
  rows: OriRow[],
  state: BuildRowsState,
  content: OriContent | undefined,
  keyPrefix: string,
  depth: number,
  limit: number,
  railScopes: RailScope[] = [],
): void {
  if (!content) return;
  if (content.body === null) {
    if (content.mediaType === "inode/directory") return;
    rows.push({
      kind: "content",
      key: `${keyPrefix}:metadata`,
      text: `[${content.mediaType} · ${formatBytes(content.size)}] · ${content.truncated ? "This file exceeds the edit limit." : "Ori cannot show or edit this file type."}`,
      depth,
      tone: "dim",
      railScopes,
    });
    return;
  }

  const sourceLines = content.body.replace(/\r/g, "").split("\n");
  while (sourceLines.at(-1) === "") sourceLines.pop();
  const lines = sourceLines.slice(0, limit);
  lines.forEach((line, index) => {
    rows.push({
      kind: "content",
      key: `${keyPrefix}:${index}`,
      text: line || " ",
      inlineItemsByPath: inlineItemsByPath(state, line),
      depth,
      tone: "body",
      railScopes,
    });
  });

  if (sourceLines.length > limit || content.truncated) {
    rows.push({
      kind: "content",
      key: `${keyPrefix}:truncated`,
      text: `… ${sourceLines.length > limit ? sourceLines.length - limit : "more"} lines not shown`,
      depth,
      tone: "dim",
      railScopes,
    });
  }
}

function inlineItemsByPath(
  state: BuildRowsState,
  text: string,
): Record<string, OriItem> | undefined {
  const items = Object.fromEntries(
    inlineItemLinkPaths(text)
      .map((path) => [path, state.itemsByPath[path]])
      .filter((entry): entry is [string, OriItem] => entry[1] !== undefined),
  );
  return Object.keys(items).length > 0 ? items : undefined;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}
