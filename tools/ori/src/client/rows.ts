import type { OriStoreState } from "./store";
import type { SelectionRow } from "./interaction";
import { isDirectoryItem, type OriDirectory, type OriItem } from "./types";
import type { DisplayKind } from "../shared/item-display";
import type { FieldRow, FieldValueRow } from "./fields";
import type { AgentGlyphState, LinkMark, LinkSignal, TodoDisplayState } from "./todo-state";
import type { DraftType } from "./drafts";

export type { FieldRow, FieldValueRow };

export type TextItemRow = {
  kind: "text-item";
  key: string;
  directoryPath: string;
  entryPath: string;
  rawText: string;
  headingLevel: number | null;
  collapsed: boolean;
  depth: number;
  /** Document shows this text item as a file row. */
  asFile?: boolean;
  /** Set by `ori-view`: whether that file row reveals contents beneath it (DIS-02). */
  expandable?: boolean;
};

/** What a row shows about its item's state, decided by `ori-view`: a todo's display state with its agent's state and dimming, a session link's signal, and an unread reply. */
export type TodoRowState = {
  todo?: { display: TodoDisplayState; label: string; agent: AgentGlyphState | null; mark: LinkMark | null; agentLabel: string | null; title: string; deferred: boolean };
  signal?: LinkSignal;
  activity?: string;
  reply: boolean;
  /** A decision's status, which its glyph shows (DCN-05). */
  decision?: "open" | "answered" | "withdrawn";
};

/** What clicking a chip does, decided by `ori-view`: open a URL, open the session the item's `link` or `assignee` names, the assignee's main action (`url` where a client without agent actions opens), or reveal a symlink's target. */
export type ChipAction = { kind: "url"; url: string } | { kind: "link"; field: "link" | "assignee" } | { kind: "agent"; url: string } | { kind: "reveal"; path: string };
export type ChipKind = "error" | "reply" | "review" | "decisions" | "questions" | "answered" | "withdrawn" | "author" | "overdue" | "schedule" | "blocked" | "waiting" | "url" | "away" | "agent" | "status" | "symlink" | "result";

/** One of a row's chips (PRE-04), from `ori-view`: what it reads (empty for an icon-only chip), its tooltip, whether it shows without hover, and what a click does with its accessible name. */
export type Chip = { kind: ChipKind; text: string; title?: string; standing: boolean; label?: string; action?: ChipAction; repeat?: true; unavailable?: true; tone?: "neutral" | "good" | "warn" | "bad" };

export type ItemRow = Partial<TodoRowState> & {
  kind: "item";
  key: string;
  directoryPath: string | null;
  entryPath: string;
  item: OriItem;
  symlink: boolean;
  /** Whether the row reveals contents beneath it (DIS-02): set by `ori-view`, and for rows the client makes itself by `itemExpandable`. */
  expandable: boolean;
  /** Set on query results: the label of the directory the matched item lives in. */
  resultParent?: string;
  /** Set on query results: the query that matched the item. */
  resultOf?: string;
  /** Set on a comment row in a page's Comments section: the directory the comments belong to. */
  commentsOf?: string;
  /** The row's chips in display order, set by `ori-view` on the rows it builds; absent when there are none. */
  chips?: Chip[];
  expanded: boolean;
  depth: number;
  /** What Document shows in place of this row. */
  content?: DisplayKind;
};

export type FilteredRow = {
  kind: "filtered";
  key: string;
  collectionPath: string;
  count: number;
  revealed: boolean;
  depth: number;
};

export type GroupRow = {
  kind: "group";
  key: string;
  pagePath: string;
  label: string;
  depth: number;
  /** How many entries the group holds. */
  count: number;
  collapsed: boolean;
};
export type DetailRow = { kind: "detail"; key: string; label: string; value: string; depth: number };
/** The foot of a todo's properties block, below its field rows: the drawer seam. */
export type PropertiesRow = { kind: "properties"; key: string; item: OriItem; depth: number };
export type GhostRow = { kind: "ghost"; key: string; label: string; directoryPath: string; depth: number };
export type PreviewRow = { kind: "preview"; key: string; path: string; line: string; number: number; depth: number };
export type DecisionPreviewRow = { kind: "decision-preview"; key: string; path: string; item: OriItem; depth: number };
export type ShowMoreRow = { kind: "show-more"; key: string; count: number; depth: number };
export type LoadingRow = { kind: "loading"; key: string; depth: number };
export type ExpansionErrorRow = { kind: "expansion-error"; key: string; path: string; message: string; depth: number };

/** The Comments section's heading, which folds it (COM-04). */
export type CommentsHeadingRow = { kind: "comments-heading"; key: string; directoryPath: string; count: number; collapsed: boolean; depth: number };
export type CommentAddRow = { kind: "comment-add"; key: string; directoryPath: string; depth: number };
export type CommentsOlderRow = { kind: "comments-older"; key: string; directoryPath: string; count: number; depth: number };
export type CommentSectionRow = CommentsHeadingRow | CommentAddRow | CommentsOlderRow;

/** A creation draft among the page's rows (`compose.rs`): `editing` while open, `saving` until its entry is listed, or `failed`; its key is the draft's id. */
export type DraftRow = { kind: "draft"; key: string; directoryPath: string; depth: number; type: DraftType; text: string; headingLevel?: number; state: "editing" | "saving" | "failed"; error?: string; replaces?: string };

export type Row = TextItemRow | ItemRow | FilteredRow | GroupRow | DetailRow | PropertiesRow | FieldRow | FieldValueRow | GhostRow | PreviewRow | DecisionPreviewRow | ShowMoreRow | LoadingRow | ExpansionErrorRow | CommentSectionRow | DraftRow;

const sameValue = (a: unknown, b: unknown): boolean =>
  Object.is(a, b) || (typeof a === "object" && a !== null && typeof b === "object" && b !== null && Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([field, value]) => sameValue(value, Reflect.get(b, field))));

/** Keeps a row's previous object when none of its fields changed (`item` by identity, the others by value), so memoized row views skip rendering. */
export function reuseRows<T extends { key: string }>(previous: ReadonlyMap<string, T>, rows: T[]): T[] {
  return rows.map((row) => {
    const before = previous.get(row.key);
    return before && Object.keys(row).length === Object.keys(before).length && Object.entries(row).every(([field, value]) => (field === "item" ? Object.is(value, Reflect.get(before, field)) : sameValue(value, Reflect.get(before, field)))) ? before : row;
  });
}

export type RowState = Pick<
  OriStoreState,
  | "collapsedHeadings"
  | "contentByPath"
  | "directoriesByPath"
  | "expandedRows"
  | "itemsByPath"
  | "queriesByPath"
  | "revealedCollections"
  | "revealedFileRows"
  | "showHidden"
> & Partial<Pick<OriStoreState, "zoomStack" | "pendingRemovals" | "expansionErrors" | "queryErrorsByPath" | "layout" | "groupings" | "commentsByPath" | "collapsedMetadata" | "expandedMetadataFields" | "addingField" | "editingLink" | "config">> & {
  /** Whether an expanded todo shows its properties block. The web's phone layout passes false: it keeps an expanded todo to its entries, and its fields are in its own Location sheet (ORI-102). */
  todoProperties: boolean;
};

/** The editing key of a content row's text; the row's own key renames it. */
export function contentEditKey(rowKey: string): string {
  return `content:${rowKey}`;
}

/** The editing key of a text item's filename; the row's own key edits its text. */
export function renameEditKey(rowKey: string): string {
  return `rename:${rowKey}`;
}

export function entryRowKey(directoryPath: string, entryPath: string): string {
  return `directory:${directoryPath}:entry:${entryPath}`;
}

/** A text item's label where it gets one line: its first line with text, and where that starts. */
export function firstTextLine(text: string): { text: string; start: number } {
  const start = text.search(/\S/);
  if (start < 0) return { text: "", start: 0 };
  const end = text.indexOf("\n", start);
  return { text: text.slice(start, end < 0 ? undefined : end), start };
}

export function isContainer(item: OriItem): boolean {
  return isDirectoryItem(item) && item.type !== "error";
}

export function commentRowKey(directoryPath: string, commentPath: string): string {
  return `comments:${directoryPath}:item:${commentPath}`;
}

/** A row of a page's Comments section, which is its own host after the page's entries. */
export function isCommentSectionRow(row: { kind: string; commentsOf?: string }): boolean {
  return row.kind === "comments-heading" || row.kind === "comment-add" || row.kind === "comments-older" || (row.kind === "item" && row.commentsOf !== undefined);
}

/** The selectable rows among `rows` with their hosts, in display order (INT-05): item and text item rows, comments included (COM-05). */
export function selectionRowsOf(rows: readonly Row[], section?: { directoryPath: string; entryPath: string }): SelectionRow[] {
  return rows.flatMap((row) => selectionRowFor(row, section) ?? []);
}

export function selectionRowFor(row: Row, section?: { directoryPath: string; entryPath: string }): SelectionRow | null {
  if (row.kind === "text-item") {
    const scoped = section?.directoryPath === row.directoryPath ? section.entryPath : undefined;
    return { key: row.key, host: { kind: scoped ? "section" : "directory", path: row.directoryPath, ...(scoped ? { scope: scoped } : {}) }, placementPath: row.entryPath, contentPath: row.entryPath };
  }
  if (row.kind !== "item") return null;
  if (row.commentsOf !== undefined) return { key: row.key, host: { kind: "comments", path: row.commentsOf }, placementPath: row.item.path, contentPath: row.item.path };
  if (row.directoryPath === null) {
    const queryKey = row.key.slice("query:".length, row.key.lastIndexOf(":item:"));
    return { key: row.key, host: { kind: "query", path: queryKey }, placementPath: row.item.path, contentPath: row.item.path };
  }
  const scoped = section?.directoryPath === row.directoryPath ? section.entryPath : undefined;
  return {
    key: row.key,
    host: { kind: scoped ? "section" : "directory", path: row.directoryPath, ...(scoped ? { scope: scoped } : {}) },
    placementPath: row.entryPath,
    contentPath: row.item.path,
  };
}

/** The listing an entry or result row is placed in: its directory, or the query that lists a result, whose entries and results share one order. */
export function listingPath(row: Row): string | null {
  if (row.kind === "text-item") return row.directoryPath;
  return row.kind === "item" ? row.resultOf ?? row.directoryPath : null;
}

export type PlacedRow = TextItemRow | ItemRow;
/** A row that is a physical entry of a listing, so it can be moved. */
export type EntryRow = PlacedRow & { directoryPath: string };

export function isEntryRow(row: Row): row is EntryRow {
  return (row.kind === "text-item" || row.kind === "item") && row.directoryPath !== null && !isQueryResultRow(row);
}

/** Where a row is placed: its entry, or for a query's result the item itself. */
export function placementPath(row: PlacedRow): string {
  return row.kind === "item" && row.directoryPath === null ? row.item.path : row.entryPath;
}

export function isQueryResultRow(row: Row): row is ItemRow {
  return row.kind === "item" && row.directoryPath === null && row.commentsOf === undefined;
}
