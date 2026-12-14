import {
  itemSession,
  sessionWithReplyRead,
  type CreatableItemType,
  type OriItem,
  type TodoDetailField,
} from "../../client/types";
import { isTodoTerminalStatus } from "../../shared/todo";
import type {
  CommentAddRow as SharedCommentAddRow,
  CommentsHeadingRow as SharedCommentsHeadingRow,
  CommentsOlderRow as SharedCommentsOlderRow,
  DetailRow as SharedDetailRow,
  DraftRow as SharedDraftRow,
  ExpansionErrorRow as SharedExpansionErrorRow,
  FilteredRow as SharedFilteredRow,
  GhostRow as SharedGhostRow,
  GroupRow as SharedGroupRow,
  ItemRow as SharedItemRow,
  LoadingRow as SharedLoadingRow,
  TextItemRow as SharedTextItemRow,
} from "../../client/rows";

export type RailScope = { id: string; depth: number };
export type RailSegment = {
  depth: number;
  position: "start" | "middle" | "end" | "single";
};
type RowDecoration = {
  railScopes?: RailScope[];
  rails?: RailSegment[];
};

/** How a row that is not the item's own placement points at it, with the item's parent. */
/**
 * The rows a view shows come from `src/client/rows.ts`; the TUI adds rails and
 * what its renderer needs to draw them, and builds only the rows that present
 * the opened item itself.
 */
export type ItemRow = SharedItemRow & RowDecoration;
export type TextItemRow = SharedTextItemRow & RowDecoration & { inlineItemsByPath?: Record<string, OriItem> };
export type FilteredRow = SharedFilteredRow & RowDecoration;
export type GroupRow = SharedGroupRow & RowDecoration;
export type GhostRow = SharedGhostRow & RowDecoration;
export type DetailRow = SharedDetailRow & RowDecoration;
export type LoadingRow = SharedLoadingRow & RowDecoration;
export type ExpansionErrorRow = SharedExpansionErrorRow & RowDecoration;
export type CommentsHeadingRow = SharedCommentsHeadingRow & RowDecoration;
export type CommentAddRow = SharedCommentAddRow & RowDecoration;
export type CommentsOlderRow = SharedCommentsOlderRow & RowDecoration;
/** A comment in its directory's Comments section (COM-05). */
export type CommentRow = ItemRow & { commentsOf: string };

export function isCommentRow(row: OriRow): row is CommentRow {
  return row.kind === "item" && row.commentsOf !== undefined;
}

/** Show as content: the file's lines follow this row, and its text must be loaded. An image keeps its file row. */
export function showsContentLines(row: ItemRow): boolean {
  return row.content !== undefined && row.content !== "image";
}

export type OpenedItemRow = {
  kind: "opened-item";
  key: string;
  item: OriItem;
  depth: 0;
} & RowDecoration;

export type TitleRow = {
  kind: "title";
  key: string;
  item: OriItem;
  title: string;
  hasMetadata: boolean;
  metadataExpanded: boolean;
  depth: 0;
} & RowDecoration;

export type TodoMetadataRow = {
  kind: "todo-metadata";
  key: string;
  itemPath: string;
  field: "location" | "status" | "description" | "next" | "url" | "links" | "link" | "schedule" | "reminder" | "calendar" | "blocker" | "blocked-by" | "review" | "assignee" | "upvotes";
  url?: string;
  /** The row's block starts with Location. */
  away?: boolean;
  clearField?: TodoDetailField;
  arrayIndex?: number;
  fieldKey: string;
  expanded: boolean;
  value: string;
  text: string;
  continuation?: boolean;
  bullet?: boolean;
  depth: number;
} & RowDecoration;

export type DetailFieldRow = {
  kind: "detail-field";
  key: string;
  itemPath: string;
  field: "query" | "sort" | "group";
  value: string;
  optional: boolean;
  away?: boolean;
  depth: number;
} & RowDecoration;

export type ContentRow = {
  kind: "content";
  key: string;
  text: string;
  inlineItemsByPath?: Record<string, OriItem>;
  depth: number;
  tone: "body" | "dim" | "error";
} & RowDecoration;

export type IndexWarningRow = {
  kind: "index-warning";
  key: string;
  text: string;
  expanded: boolean;
  depth: number;
} & RowDecoration;

export type FileLineRow = {
  kind: "file-line";
  key: string;
  filePath: string;
  contentHash: string;
  lineIndex: number;
  lineNumberWidth: number;
  text: string;
  depth: number;
  keyScope: string;
} & RowDecoration;

export type FileLinesMoreRow = {
  kind: "file-lines-more";
  key: string;
  parentRowKey: string;
  count: number;
  depth: number;
} & RowDecoration;

export type DraftRow = {
  kind: "draft";
  key: string;
  mode: "create" | "rename" | "file-line";
  itemType: CreatableItemType | "text";
  value: string;
  fieldLabel?: string;
  lineIndex?: number;
  lineNumberWidth?: number;
  identityRow?: ItemRow | TitleRow;
  depth: number;
} & RowDecoration;

/** A creation draft `ori-view` places among the rows (`compose.rs`): a submitted one is shown in place until its entry exists (EDT-09), and Enter on a failed one retries it; the open one is replaced by its editor's row. */
export type PendingRow = Omit<SharedDraftRow, "kind"> & { kind: "pending" } & RowDecoration;

/** One line of an opened comment's page below its title: Author, When, About, Tag, or a line of its body (COM-07). */
export type CommentFieldRow = {
  kind: "comment-field";
  key: string;
  commentPath: string;
  field: "author" | "when" | "about" | "tag" | "body";
  label: string;
  text: string;
  /** The child About names, when it exists. */
  aboutPath?: string;
  depth: number;
} & RowDecoration;

/** Text a row only reads out: the TUI draws these as content lines. */
export type NoticeRow = DetailRow | LoadingRow | ExpansionErrorRow;

export type OriRow =
  | ItemRow
  | TextItemRow
  | FilteredRow
  | GroupRow
  | GhostRow
  | NoticeRow
  | CommentsHeadingRow
  | CommentAddRow
  | CommentsOlderRow
  | CommentFieldRow
  | OpenedItemRow
  | TitleRow
  | TodoMetadataRow
  | IndexWarningRow
  | ContentRow
  | FileLineRow
  | FileLinesMoreRow
  | DetailFieldRow
  | DraftRow
  | PendingRow;
export type SelectableRow = Exclude<OriRow, ContentRow | GroupRow | NoticeRow>;

const UNSELECTABLE: ReadonlySet<OriRow["kind"]> = new Set(["content", "group", "detail", "loading", "expansion-error"]);

export function isSelectableRow(row: OriRow): row is SelectableRow {
  return !UNSELECTABLE.has(row.kind);
}

export function isNoticeRow(row: OriRow): row is NoticeRow {
  return row.kind === "detail" || row.kind === "loading" || row.kind === "expansion-error";
}

export function noticeText(row: NoticeRow): { text: string; tone: ContentRow["tone"] } {
  switch (row.kind) {
    case "detail":
      return { text: row.label ? `${row.label}: ${row.value}` : row.value, tone: "dim" };
    case "loading":
      return { text: "Loading…", tone: "dim" };
    case "expansion-error":
      return { text: `Could not load: ${row.message} (collapse and expand to retry)`, tone: "error" };
  }
}

export function physicalEntryPath(row: OriRow): string | null {
  if (row.kind === "text-item") return row.entryPath;
  return row.kind === "item" && row.directoryPath !== null ? row.entryPath : null;
}

export type OpenCodeSessionTarget =
  | { kind: "place"; parentPath: string; relativeTo?: string; position: "top" | "below" | "end" }
  | { kind: "blank-replacement"; path: string; baseVersion: string; directoryPath: string }
  | { kind: "todo"; todoPath: string }
  | { kind: "message"; path: string; text: string };

export function openCodeSessionRowMetadata(item: OriItem): string | null {
  if (item.type === "todo" && isTodoTerminalStatus(String(item.frontmatter.status ?? ""))) return null;
  const link = itemSession(item);
  if (!link) return null;
  const session = link.session ? sessionWithReplyRead(link.session) : null;
  if (!session) return "? opencode";
  const state =
    session.state === "working"
      ? "●"
      : session.state === "watching"
        ? "◎"
      : session.state === "blocked" || session.state === "permission"
        ? "!"
        : session.state === "question"
          ? "?"
          : session.state === "failed"
            ? "×"
        : session.state === "idle"
          ? "○"
          : "?";
  return `${state} ${session.activity ?? session.state} · ${session.serverId ?? "opencode"}`;
}
