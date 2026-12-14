import type { InteractionSummary } from "./interaction-timing";
import type { CommandUseSummary } from "./command-usage";
import type {
  OriFileReplaceBlankData,
  OriDecisionsUpdateData,
  OriFileShiftManyResponse,
  OriFileConvertToTodosResponse,
  OriClient,
  OriMigrationsStatusResponse,
  OriHistoryRedoResponse,
  OriHistoryUndoResponse,
  OriMoveAndLeaveLinksResponse,
  OriRemoveResponse,
  OriViewRemoveResponse,
  OriTodoScheduleManyResponse,
  OriTodoUpdateManyData,
  OriTrashDeletePermanentlyResponse,
  OriTrashListResponse,
  OriTrashPasteCutManyResponse,
  OriTrashPasteCutResponse,
  OriTrashPreviewResponse,
  OriTrashRestoreResponse,
} from "../sdk/client";
import {
  createContext,
  createElement,
  useContext,
  type ReactNode,
} from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type {
  OriConfig,
  OriContent,
  CreatableItemType,
  OriItem,
  OriOpenCodeSessionSummary,
  OriDirectory,
  OriQuery,
  OriIndexStatus,
  OriTodo,
  OriComment,
  OriCommentPage,
  DirectoryZoom,
  NavigationLocation,
  OriFacetField,
  RouteLevel,
  TodoReminder,
  SettingsPatch,
  SaveOutcome,
  TodoDetailField,
} from "./types";
import { actingClock } from "./types";
import { remapClipboard, type OriClipboard, type OriClipboardEntry } from "./clipboard";
import {
  apiResponseFields,
  historyResultMessage,
  responseErrorMessage,
  responseReceipt,
  responseUncapturedEffects,
  type ApiResponseFields,
  type HistoryStep,
} from "./history";
import {
  sameSelectionHost, selectedRowsInOrder, targetMismatch, remapTarget,
  type CapturedTarget, type SelectionHost, type SelectionRow,
} from "./interaction";
import {
  disclosureFromService, disclosurePatch, disclosurePlacement, disclosureRowKey,
  type DisclosureState,
} from "./disclosure";
import { awaitsLiveSession, hasLiveSession, todoReminderAtFromItem, todoSchedule, type SessionLink } from "./types";
import { reminderLabel } from "../shared/reminder";
import type { FieldName } from "./fields";
import { parentItemPath } from "./types";
import { isDirectoryItem } from "./types";
import {
  queryTokens,
  withoutDefaultFilter,
  type VisibilitySettings,
} from "../shared/filter";
import { keepIfSame } from "../shared/equal";
import type { ClientCommand } from "./running-client";
import { hasQuerySource, parseDirectoryText, renderedEntryText } from "../shared/directory";
import { displayKind, placeDefaultDisplay, placeDisplay, type ItemDisplay } from "../shared/item-display";
import { GROUPING_LABELS, isFlatLayout, LAYOUT_LABELS, type Grouping, type Layout, type PageGrouping } from "../shared/layout";
import { commentRowKey, entryRowKey } from "./rows";
import { COMMENTS_SHOWN, commentDirectoryPath, commentsFoldKey, commentsOpen, isCommentPath } from "./comments";
import type { ViewContext, ViewGroup } from "../shared/view-fill";
import { createStoreCore, predict, viewContext, viewLoaded, type MovePlanRow, type Prediction, type PredictRequest, type RemovePlan } from "./view";
import {
  isTodoTerminalStatus,
  scheduleState,
  statusLabel,
  todayLocalDate,
} from "../shared/todo";

const requestOptions = { throwOnError: true as const };
const historyRequestOptions = { responseStyle: "fields" as const, throwOnError: false as const };

/**
 * Where the TUI opens. Explicit targets come from the CLI argument and must
 * fail loudly so a mistyped path is not silently swallowed. Derived targets
 * come from the working directory, which is routinely outside the base or
 * ignored, so they fall back to the root instead.
 */
export interface OriHydrateTarget {
  path: string;
  explicit: boolean;
  /** What the path read as last time, so its view loads beside the item read instead of after it. */
  read?: ViewRead;
}

export type ViewRead = "query" | "directory" | "content:raw" | "content:parsed";

const queryAt = (item: OriItem | undefined): boolean => item !== undefined && hasQuerySource(item);

/** The read that fills a view, decided by the opened item's own type. */
export const viewReadKey = (item: OriItem): ViewRead =>
  hasQuerySource(item)
    ? "query"
    : isDirectoryItem(item)
      ? "directory"
      : item.entryKind === "file"
        ? "content:raw"
        : "content:parsed";

/** How a save refreshes: a text item's text and Markdown shown as content can change how the directory reads. */
type TextSaveKind = "text-item" | "content" | "file";

export interface OriStoreState {
  migrations: OriMigrationsStatusResponse | null;
  migrationPrompt: boolean;
  migrationRunning: boolean;
  openMigrations(): Promise<void>;
  dismissMigrations(): void;
  runMigrations(): Promise<void>;
  config: OriConfig | null;
  itemsByPath: Record<string, OriItem>;
  todoStatusesById: Record<string, string>;
  contentByPath: Record<string, OriContent>;
  directoriesByPath: Record<string, OriDirectory>;
  queriesByPath: Record<string, OriQuery>;
  /** The opened page's comments by directory path; `reloadComments` keeps them current. */
  commentsByPath: Record<string, OriCommentPage>;
  /** The opened comment, by its path. */
  commentByPath: Record<string, OriComment>;
  queryRefreshingByPath: Record<string, boolean>;
  /** Why a query that opened could not run. */
  queryErrorsByPath: Record<string, string>;
  indexGeneration: number;
  indexRefreshing: boolean;
  indexStatus: OriIndexStatus | null;
  indexDetailsExpanded: boolean;
  /** Per collection, the entry paths the workspace `hidden` rules drop. */
  /** Per collection, the entry paths the workspace `filter` rules fold. */
  expandedRows: Record<string, string>;
  /** Per expansion content path, why its contents could not be loaded. */
  expansionErrors: Record<string, string>;
  /** Per field row key, whether the field is open: its text shown in full, or its list as one row per item (DIS-12). Lasts for the client session. */
  expandedMetadataFields: Record<string, boolean>;
  /** The field the user is adding in a drawer or properties block, which shows with its editor open. `base` is the block's row key prefix. */
  addingField: { base: string; name: FieldName } | null;
  /** The link the user is adding or renaming in an expanded Links list, which shows with its editor open. `field` is the Links row's key and `index` the place in the stored list, and `from` the key of the row the cursor was on. */
  editingLink: { field: string; index: number; replace: boolean; from: string } | null;
  revealedFileRows: Record<string, boolean>;
  collapsedHeadings: Record<string, boolean>;
  zoomStack: DirectoryZoom[];
  revealedCollections: Record<string, boolean>;
  /** Items whose metadata section is closed, shared disclosure (DIS-09). */
  collapsedMetadata: Record<string, true>;
  showHidden: boolean;
  /** The device's current layout; each client restores and saves its own. */
  layout: Layout;
  groupings: Record<string, PageGrouping>;
  searchResults: string[];
  searchLoading: boolean;
  currentPath: string;
  routeLevels: RouteLevel[];
  history: NavigationLocation[];
  future: NavigationLocation[];
  selectedRowKey: string | null;
  selectionHost: SelectionHost | null;
  selectionRowKeys: string[];
  selectionPickAnchor: string | null;
  protectedInteractionRows: Record<string, string[]>;
  capturedTargets: Record<string, CapturedTarget[]>;
  pendingRemovals: Record<string, string[]>;
  lastSaveOutcome: SaveOutcome | null;
  connectionError: string | null;
  clipboard: OriClipboard | null;
  undoSteps: HistoryStep[];
  redoSteps: HistoryStep[];
  historyOpen: boolean;
  historyNotice: string | null;
  trash: OriTrashListResponse | null;
  pendingRemovalKey: string | null;
  loading: boolean;
  hydrated: boolean;
  status: string;
  error: string | null;
  hydrate(target?: OriHydrateTarget): Promise<void>;
  /** Opens `path`, adding a history entry unless `replace` takes the current one's place. */
  open(path: string, options?: { symlinkPath?: string; physical?: boolean; preserveZoom?: boolean; replace?: boolean }): Promise<void>;
  openHeading(target: { directoryPath: string; entryPath: string; route?: "physical" | "projection" }): Promise<void>;
  goParent(): Promise<void>;
  goBack(): Promise<void>;
  goForward(): Promise<void>;
  toggleExpand(rowKey: string, path: string): Promise<void>;
  expandRows(targets: Array<{ rowKey: string; path: string }>): Promise<void>;
  loadExpansion(path: string): Promise<void>;
  /** Loads a page shown beside the opened one (another pane's tab) without opening it. */
  loadPage(path: string): Promise<void>;
  retryExpansion(path: string): Promise<void>;
  collapse(rowKey: string, path: string): void;
  collapseRows(
    rowKeys: string[],
    options?: { forgetSubtreesOf?: string[] },
  ): void;
  revealFileRows(rowKey: string): void;
  toggleHeading(rowKey: string): void;
  zoomIn(scope: DirectoryZoom): void;
  zoomOut(): void;
  toggleDisclosure(collectionPath: string): void;
  /** Opens or closes one item's metadata section, the opened item's by default. */
  toggleMetadata(path?: string): void;
  toggleMetadataField(rowKey: string): void;
  setMetadataFieldOpen(rowKey: string, open: boolean): void;
  setAddingField(field: { base: string; name: FieldName } | null): void;
  setEditingLink(link: { field: string; index: number; replace: boolean; from: string } | null): void;
  toggleHidden(): void;
  setLayout(layout: Layout): void;
  setGrouping(path: string, by: Grouping | undefined): void;
  toggleGroup(path: string, key: string): void;
  getTodo(path: string): Promise<OriTodo | null>;
  setTodoStatus(path: string, status: string): Promise<boolean>;
  clearTodoAssignee(path: string): Promise<boolean>;
  assignTodo(path: string, uri: string): Promise<boolean>;
  setTodoDescription(path: string, description: string | null): Promise<boolean>;
  setTodoNext(path: string, next: string | null): Promise<boolean>;
  setTodoLinks(path: string, links: string[]): Promise<boolean>;
  setTodoUrl(path: string, url: string | null): Promise<boolean>;
  setTodoReview(path: string, ask: string | null): Promise<boolean>;
  removeTodoDetail(path: string, field: TodoDetailField, arrayIndex?: number, expectedValue?: string): Promise<boolean>;
  setTodoSchedule(
    path: string,
    schedule: {
      from?: string;
      by?: string;
      repeat?: string;
      description?: string;
    } | null,
  ): Promise<boolean>;
  setTodoReminder(path: string, reminder: TodoReminder | null): Promise<boolean>;
  /** Creates a Google Calendar event for the todo and links it (SCH-10). */
  blockTodoTime(path: string, time: { start: string; end: string }): Promise<boolean>;
  /** Links an existing Google Calendar event by ID or event page URL (SCH-10). */
  linkTodoEvent(path: string, event: string): Promise<boolean>;
  scheduleTodoLater(path: string): Promise<boolean>;
  scheduleTodos(paths: string[], action: "today" | "tomorrow" | "this-weekend" | "next-week" | "later"): Promise<OriTodoScheduleManyResponse | null>;
  /** Applies one patch to every todo in `paths` as a single undo step. */
  updateTodos(paths: string[], patch: TodoBulkPatch): Promise<boolean>;
  setTodoBlocked(path: string, reason: string, by?: string | null): Promise<boolean>;
  clearTodoBlocked(path: string): Promise<boolean>;
  setTodoBlockedBy(path: string, by: string | null): Promise<boolean>;
  /** Loads a directory's newest `limit` comments (default 3, or the page's current limit) into `commentsByPath`. */
  loadComments(path: string, limit?: number): Promise<OriCommentPage | null>;
  addComment(input: { path: string; body: string; summary?: string; tag?: string; about?: string }): Promise<OriComment | null>;
  /** Edits a comment's title (its summary) or body; undo restores the previous text. */
  updateComment(input: { path: string; summary?: string | null; body?: string }): Promise<OriComment | null>;
  /** Reloads the loaded comment page and opened comment, as other clients' changes, undo, and redo arrive. */
  reloadComments(): Promise<void>;
  /** A directory's entries, read without changing what is shown, such as for the Add comment form's About chooser. */
  readDirectory(path: string): Promise<OriDirectory | null>;
  /** Loads one comment for its page into `commentByPath`. */
  loadComment(path: string): Promise<OriComment | null>;
  /** Folds or unfolds a page's Comments section, shared like heading folds (COM-04). */
  toggleComments(path: string): void;
  toggleTodo(path: string): Promise<void>;
  setTodosCompleted(paths: string[], completed: boolean): Promise<boolean>;
  removeEntries(paths: string[], command?: "Remove" | "Cut", targets?: CapturedTarget[]): Promise<OriRemoveResponse | null>;
  /** Remove on rows (ORG-04): `rows` are what `ori-view`'s plan says each row's Remove does; one undo step, and the feedback names what happened. */
  removeRows(rows: RemovePlan["rows"], targets?: CapturedTarget[], command?: "Remove" | "Cut"): Promise<OriViewRemoveResponse | null>;
  /** Move by `ori-view`'s plan (ORI-213), one undo step whose feedback names what happened. */
  viewMove(rows: MovePlanRow[], parentPath: string, placement?: { relativeTo?: string; position?: "top" | "above" | "below" | "end" }): Promise<boolean>;
  /** Cut by a Delete plan (CLP-08): deleted entries become cut entries, and a query match taken off the page becomes a link to paste. */
  cutRows(rows: RemovePlan["rows"], targets?: CapturedTarget[]): Promise<OriViewRemoveResponse | null>;
  createItem(input: {
    parentPath: string;
    title: string;
    name?: string;
    type: CreatableItemType;
    status?: string;
    targetPath?: string;
    body?: string;
    reminder?: TodoReminder;
    relativeTo?: string;
    position: "top" | "above" | "below" | "end";
    onCreated?: (path: string) => void;
  }): Promise<OriItem | null>;
  /** Adds a file to a folder as one undo step: editable text becomes a file, a database a link, anything else a plain file (LNK-17). */
  addFile(input: { parentPath: string; file: File }): Promise<OriItem | null>;
  createDatabase(input: { parentPath: string; name: string }): Promise<OriItem | null>;
  renameItem(
    path: string,
    title: string,
    field?: "title" | "name",
  ): Promise<OriItem | null>;
  moveItem(input: {
    path: string;
    parentPath: string;
    relativeTo?: string;
    position: "top" | "above" | "below" | "end";
  }): Promise<OriItem | null>;
  moveItems(input: {
    paths: string[];
    parentPath: string;
    relativeTo?: string;
    position: "top" | "above" | "below" | "end";
  }): Promise<Array<{ oldPath: string; item: OriItem }> | null>;
  moveAndReplaceWithSymlink(input: {
    paths: string[];
    parentPath: string;
  }): Promise<Array<{ oldPath: string; item: OriItem }> | null>;
  moveAndLeaveLinks(input: {
    paths: string[];
    parentPath: string;
  }): Promise<Array<{ oldPath: string; item: OriItem }> | null>;
  /** Moves some entries into a container and links other items there, in the order given, as one undo step. */
  moveAndLink(input: {
    parentPath: string;
    items: Array<
      | { kind: "move"; path: string }
      | { kind: "entry"; path: string; targetPath?: string; paste: "link" }
      | { kind: "heading-link"; directoryPath: string; entryPath: string; text: string }
    >;
  }): Promise<{ moved: Array<{ oldPath: string; item: OriItem }>; linked: OriItem[] } | null>;
  reorderEntries(input: {
    hostKind: "listing" | "query";
    hostPath: string;
    paths: string[];
    relativeTo?: string;
    position: "above" | "below" | "end";
  }): Promise<boolean>;
  createDirectoryTextEntry(input: {
    directoryPath: string;
    text: string;
    relativeTo?: string;
    position: "top" | "above" | "below" | "end";
    onCreated?: (path: string) => void;
  }): Promise<string | null>;
  createSymlink(input: {
    directoryPath: string;
    targetPath: string;
    relativeTo?: string;
    position: "top" | "above" | "below" | "end";
    onCreated?: (path: string) => void;
  }): Promise<string | null>;
  createSymlinks(input: {
    directoryPath: string;
    targetPaths: string[];
    relativeTo?: string;
    position: "top" | "above" | "below" | "end";
  }): Promise<string[] | null>;
  pasteEntries(input: {
    directoryPath: string;
    items: Array<
      | {
          kind: "entry";
          path: string;
          targetPath?: string;
          paste?: "copy" | "link";
          sourcePath?: string;
        }
      | { kind: "heading-link"; directoryPath: string; entryPath: string; text: string }
      | { kind: "cut-entry"; path: string; trashPath: string; recordId?: string; groupId?: string }
      | { kind: "text"; text: string }
    >;
    relativeTo?: string;
    position: "top" | "above" | "below" | "end";
    onCreated?: (path: string) => void;
  }): Promise<string[] | null>;
  updateDirectoryTextEntry(
    path: string,
    body: string,
    expectedHash?: string,
  ): Promise<boolean>;
  readTextVersion(path: string): Promise<OriContent | null>;
  saveText(input: { path: string; body: string; expectedHash: string; kind: TextSaveKind }): Promise<SaveOutcome>;
  saveSettings(patch: SettingsPatch, expected?: SettingsPatch): Promise<boolean>;
  saveFavourites(favourites: string[]): Promise<boolean>;
  /** Flips how entries show in Document, as one undo step. */
  setItemDisplay(paths: string[], display: ItemDisplay): Promise<boolean>;
  /** Sets a directory's default for its Markdown files. */
  setDirectoryDisplay(path: string, display: ItemDisplay): Promise<boolean>;
  replaceBlankTextItem(input: OriBlankTextItemReplacementInput): Promise<OriItem | null>;
  loadTrash(): Promise<OriTrashListResponse | null>;
  previewTrash(id: string): Promise<OriTrashPreviewResponse | null>;
  restoreTrash(ids: string[]): Promise<OriTrashRestoreResponse | null>;
  pasteCutEntry(input: {
    id: string;
    placement: { parentPath: string; beforePath?: string; afterPath?: string; positionAvailable?: boolean };
    currentPath?: string;
  }): Promise<OriTrashPasteCutResponse | null>;
  pasteCutEntries(input: {
    entries: Array<{ id: string; currentPath?: string }>;
    placement: { parentPath: string; beforePath?: string; afterPath?: string; positionAvailable?: boolean };
  }): Promise<OriTrashPasteCutManyResponse | null>;
  deleteTrashPermanently(ids: string[]): Promise<OriTrashDeletePermanentlyResponse | null>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  reloadSharedDisclosure(): Promise<void>;
  flushDisclosure(): Promise<void>;
  dispose(): Promise<void>;
  protectInteraction(owner: string, rowKeys: string[]): void;
  releaseInteraction(owner: string): void;
  captureTargets(owner: string, targets: CapturedTarget[]): void;
  releaseTargets(owner: string): void;
  revalidateTargets(targets: CapturedTarget[]): Promise<OriItem[] | null>;
  revalidateCapturedTargets(owner: string): Promise<OriItem[] | null>;
  remapClientPaths(oldPath: string, newPath: string): void;
  toggleSelectionRow(row: SelectionRow): boolean;
  extendRowSelection(row: SelectionRow, rows: SelectionRow[]): boolean;
  extendRun(from: SelectionRow, to: SelectionRow, rows: SelectionRow[]): boolean;
  setRowSelection(host: SelectionHost, keys: string[], anchor?: string): void;
  /** Keeps what the selection machine answered (`selection.ts`): the anchor outlives an ended selection until the next press. */
  applySelection(host: SelectionHost | null, keys: string[], anchor: string | null): void;
  clearRowSelection(): void;
  reconcileRowSelection(rows: SelectionRow[]): void;
  selectedRows(rows: SelectionRow[]): SelectionRow[];
  setClipboard(clipboard: OriClipboard | null): void;
  /** Answers, sends, reopens or withdraws a decision (DCN-03); the change is written to its file and is one undo step. */
  decide(path: string, change: OriDecisionsUpdateData["body"]["change"]): Promise<OriItem | null>;
  updateFileContent(
    path: string,
    body: string,
    expectedHash?: string,
  ): Promise<boolean>;
  createQuery(title: string, expression: string): Promise<void>;
  updateListingField(
    path: string,
    field: "query" | "sort" | "group",
    value: string | null,
  ): Promise<boolean>;
  /** Stores the order a folder's or todo's drawer lists its fields in, as one undo step (TDO-05). */
  setFieldOrder(path: string, names: string[]): Promise<boolean>;
  removeQuery(path: string): Promise<boolean>;
  clearQueryManualOrder(path: string): Promise<boolean>;
  shiftTextItems(
    entries: Array<{ path: string; expectedHash: string }>,
    direction: "indent" | "outdent",
  ): Promise<OriFileShiftManyResponse | null>;
  convertTextItemsToTodos(entries: Array<{ path: string; expectedHash: string }>): Promise<OriFileConvertToTodosResponse | null>;
  /** Writes a group's value on rows dropped on it and places them, as one undo step (LAY-23). */
  dropOnGroup(input: {
    paths: string[];
    group: ViewGroup;
    hostKind: "listing" | "query";
    hostPath: string;
    relativeTo?: string;
    position: "above" | "below" | "end";
  }): Promise<boolean>;
  /** Writes `hidden` and/or `filter` to workspace settings and reloads. */
  saveVisibility(patch: Partial<VisibilitySettings>): Promise<void>;
  /** Facet counts over the current query view, or the whole index. */
  readFacets(scope: "view" | "all"): Promise<OriFacetField[]>;
  /** Saves what the view shows as a query (VIS-06). */
  saveViewAsQuery(title: string): Promise<void>;
  search(query: string): Promise<void>;
  searchOpenCodeSessions(query: string): Promise<OriOpenCodeSessionSummary[]>;
  /** Agents per configured server; servers that fail to answer are omitted. */
  listOpenCodeAgents(): Promise<Array<{ serverId: string; agent: string }>>;
  startTodoAgent(input: {
    path: string;
    serverId: string;
    agent: string;
  }): Promise<boolean>;
  /** Sends a message to a session, or to a new one, about an item; resolves to where it went, or null on failure. */
  messageAgent(input: {
    path: string;
    text: string;
    target: { kind: "session"; serverId: string; sessionId: string } | { kind: "new"; serverId: string };
  }): Promise<{ uri: string; sessionId: string; assigned: boolean } | null>;
  /** Marks a session's unread reply read with its provider, and stops showing it at once (AGT-02); resolves to whether it worked. */
  markReplyRead(link: SessionLink): Promise<boolean>;
  refreshIndex(): Promise<void>;
  refreshIndexStatus(): Promise<void>;
  toggleIndexDetails(): void;
  refreshLiveItems(): Promise<void>;
  /** Loads items missing from the store; resolves to the paths that could not be read. */
  loadItems(paths: string[]): Promise<string[]>;
  /** Starts reading the rows of a known query or directory the user is about to open, so opening it finds them held. */
  prefetchView(path: string): void;
  pollChanges(): Promise<void>;
  reportInteractions(kind: "tui" | "web", summaries: InteractionSummary[]): Promise<void>;
  reportCommandUsage(kind: "tui" | "web", summaries: CommandUseSummary[]): Promise<void>;
  /** Reports the opened view to the service clients share and returns the commands agents sent this client (NAV-16). */
  reportRunningClient(client: { id: string; kind: "tui" | "web"; device: string; inView: boolean; inUse: boolean }): Promise<ClientCommand[]>;
  refresh(): Promise<void>;
  reloadCurrentView(): Promise<void>;
  reloadSettings(): Promise<void>;
  /**
   * Re-fetches config and the current view without reconciling the index;
   * enough after a `hidden` or `filter` change, which the index ignores.
   */
  reloadVisibility(): Promise<void>;
  selectRow(key: string | null): void;
  /** Puts the row cursor on `key` without ending the selection, for a cursor that follows the selection or a replaced row. */
  placeCursor(key: string | null): void;
  confirmRemoval(key: string, prompt: string): boolean;
  clearRemovalConfirmation(): void;
  setStatus(status: string): void;
  canEditSource: boolean;
  workspaceSettingsPath: string | null;
  resolveSource(path: string): Promise<string | null>;
}

export type OriStore = StoreApi<OriStoreState>;

/** The item at a path, whether it is held as an item or only as an entry of its directory, as a text item is. */
export function placedItem(state: OriStoreState, path: string): OriItem | undefined {
  return state.itemsByPath[path] ?? state.directoriesByPath[parentItemPath(path)]?.entries.find((entry) => entry.path === path);
}

export type TodoBulkPatch = Pick<OriTodoUpdateManyData["body"]["patch"], "status" | "schedule" | "reminder">;

type BlankTextItemReplacementBase = { path: string; baseVersion: string; directoryPath: string; onCreated?: (path: string) => void };

export type OriBlankTextItemReplacementChoice =
  | { type: "todo" | "query"; title: string }
  | { type: "folder" | "file" | "md"; name: string }
  | { type: "symlink"; targetPath: string }
  | { type: "session-link"; title: string; sessionUri: string };

export type OriBlankTextItemReplacementInput = BlankTextItemReplacementBase & OriBlankTextItemReplacementChoice;

/**
 * What a client can do on the workspace's own filesystem. The TUI embeds the
 * server and edits sources and settings in place; remote clients have none.
 */
export interface OriLocalCapabilities {
  resolveSource(path: string): Promise<string | null>;
  workspaceSettingsPath: string;
  saveVisibility(patch: Partial<VisibilitySettings>): void;
}

export function createOriStore(
  client: OriClient,
  local: OriLocalCapabilities | null = null,
  /** How long a just-completed todo stays visible before reloading can hide it. */
  completionBeatMs = 0,
): OriStore {
  let searchSequence = 0;
  // What a page reads and when it reads it again is `ori-store`'s (core/README.md, "Store"); the web keeps its own copy of
  // the answers in the state below, for React and its `View`.
  // Made at first use, since the web makes its store before the wasm has loaded.
  let loadedCore: ReturnType<typeof createStoreCore> | null = null;
  const core = () => (loadedCore ??= createStoreCore());
  let indexRefreshPromise: Promise<void> | null = null;
  let indexStatusRead: Promise<OriIndexStatus> | null = null;
  let liveRefreshPromise: Promise<void> | null = null;
  let changePollPromise: Promise<void> | null = null;
  let changeRevision: number | null = null;
  let applyingDisclosure = false;
  let disclosureWrites = Promise.resolve();
  let deferredDisclosure: DisclosureState | null = null;
  let disclosureReadSequence = 0;
  const disclosureReads = new Set<Promise<void>>();
  let navigationSequence = 0;
  let disposePromise: Promise<void> | null = null;
  let closing = false;
  let historyQueue = Promise.resolve();
  let removalSequence = 0;
  let unsubscribeDisclosure: (() => void) | null = null;

  const todoItemWithComputedBlockState = (
    item: OriItem,
    statusesById: Record<string, string>,
  ): OriItem => {
    if (item.type !== "todo") return item;
    const blocked = item.frontmatter.blocked;
    const blockedRecord =
      typeof blocked === "object" &&
      blocked !== null &&
      !Array.isArray(blocked)
        ? Object.fromEntries(Object.entries(blocked))
        : null;
    const reason =
      typeof blockedRecord?.reason === "string" &&
      blockedRecord.reason.trim()
        ? true
        : false;
    const blockerId =
      typeof blockedRecord?.by === "string"
        ? blockedRecord.by
        : null;
    const computedBlocked =
      reason ||
      Boolean(
        blockerId &&
          statusesById[blockerId] !== undefined &&
          !isTodoTerminalStatus(statusesById[blockerId]),
      );
    return {
      ...item,
      frontmatter: {
        ...item.frontmatter,
        __oriComputedBlocked: computedBlocked,
      },
    };
  };

  const readListing = (path: string): Promise<OriDirectory> =>
    client.ori.list({ path, includeHidden: true, ...actingClock() }, requestOptions).then((listing) => ({
      ...listing,
      entries: listing.entries.filter((entry) => !entry.isResult),
    }));

  const readItem = (path: string): Promise<OriItem> => client.ori.get({ path }, requestOptions);

  /** Always read afresh: callers use the hash as a save's base. */
  const readFreshContent = (path: string): Promise<OriContent> =>
    client.ori.fs.read({ path }, requestOptions).then(({ content, ...result }) => ({
      ...result,
      body: content,
    }));

  const store = createStore<OriStoreState>((set, get) => {
    const backgroundTasks = new Set<Promise<void>>();
    const trackBackground = (task: Promise<unknown>): void => {
      let tracked: Promise<void>;
      tracked = task.then(
        () => undefined,
        (error) => {
          const message = formatError(error);
          set({ error: message, status: message });
        },
      ).finally(() => backgroundTasks.delete(tracked));
      backgroundTasks.add(tracked);
    };

    const serializeHistory = <T>(run: () => Promise<T>): Promise<T> => {
      const result = historyQueue.then(run);
      historyQueue = result.then(() => undefined, () => undefined);
      return result;
    };

    const releaseHistoryReceipts = async (receiptIds: string[]): Promise<void> => {
      if (!receiptIds.length) return;
      try {
        await client.ori.history.release({ receiptIds }, requestOptions);
      } catch (error) {
        const message = `Could not release unused history receipts: ${formatError(error)}`;
        set({ historyNotice: message });
      }
    };

    const reportUncapturedEffects = (effects: ReturnType<typeof responseUncapturedEffects>): void => {
      if (!effects.length) return;
      set({
        historyNotice: `Undo may be incomplete: ${effects.map(({ effect, error }) => `${effect}: ${error}`).join("; ")}`,
      });
    };

    const readHistoryFields = async <T>(
      request: (options: typeof historyRequestOptions) => Promise<T | undefined>,
    ) => {
      const raw: unknown = await request(historyRequestOptions);
      const fields = apiResponseFields<T>(raw);
      if (fields) return fields;
      const error = typeof raw === "object" && raw !== null ? Reflect.get(raw, "error") : raw;
      throw new Error(responseErrorMessage(error));
    };

    const runHistoryMutation = <T>(
      fallbackLabel: string,
      request: (options: typeof historyRequestOptions) => Promise<T | undefined>,
    ): Promise<T> => {
      if (closing) return Promise.reject(new Error("The Ori store is closing"));
      return serializeHistory(async () => {
        if (closing) throw new Error("The Ori store is closing");
        if (!get().historyOpen) throw new Error("Undo history is not available; reload the workspace before changing it");
        let fields: ApiResponseFields<T>;
        try {
          fields = await readHistoryFields(request);
        } catch (error) {
          const message = formatError(error);
          if (isConnectionFailure(message)) set({ connectionError: message });
          throw error;
        }
        const receipt = responseReceipt(fields.response, fallbackLabel);
        const uncaptured = responseUncapturedEffects(fields.response);
        reportUncapturedEffects(uncaptured);
        if (receipt) {
          const redo = get().redoSteps;
          set((state) => ({
            undoSteps: [...state.undoSteps, receipt],
            redoSteps: [],
            historyNotice: uncaptured.length ? state.historyNotice : null,
          }));
          await releaseHistoryReceipts(redo.map((step) => step.receiptId));
        } else if (uncaptured.length) {
          const redo = get().redoSteps;
          if (redo.length) {
            set({ redoSteps: [] });
            await releaseHistoryReceipts(redo.map((step) => step.receiptId));
          }
        }
        if (!fields.response.ok || fields.error !== undefined) {
          const message = responseErrorMessage(fields.error ?? `Request failed (${fields.response.status})`);
          if (isConnectionFailure(message)) set({ connectionError: message });
          throw new Error(uncaptured.length
            ? `${message}; ${uncaptured.map(({ effect, error }) => `${effect}: ${error}`).join("; ")}`
            : message);
        }
        if (fields.data === undefined) throw new Error("Mutation returned no result");
        set({ connectionError: null });
        return fields.data;
      });
    };

    /**
     * Applies a predicted listing change; the reload that follows replaces it.
     * Like that reload, it reveals placed entries hidden by collapsed headings,
     * and moved collapsed headings whose sections took in other entries.
     */
    const patchDirectory = (
      path: string,
      update: (directory: OriDirectory) => OriDirectory,
      placedPaths: string[] = [],
    ): (() => void) => {
      if (!get().directoriesByPath[path]) return () => {};
      set((state) => {
        const current = state.directoriesByPath[path];
        if (!current) return {};
        const directory = update(current);
        return {
          directoriesByPath: { ...state.directoriesByPath, [path]: directory },
          collapsedHeadings: uncollapseMovedEntries(
            state.collapsedHeadings,
            directory,
            path,
            placedPaths,
          ),
        };
      });
      return () => {};
    };

    /**
     * Shows what `ori-view` predicts `request` makes of what the store holds (ASY-01) until the service answers.
     * `release` lets reads of the predicted listings through again; `revert` also takes back the predicted items and query
     * orders no newer read has replaced, for a mutation the service refused.
     */
    const showPrediction = (request: PredictRequest): { prediction: Prediction; release: () => void; revert: () => void } => {
      const prediction = predict(get(), request);
      const write = core().beginWrite();
      core().predicted(write, JSON.stringify(prediction));
      prediction.listings.forEach((listing) => patchDirectory(listing.path, (directory) => {
        const byPath = new Map([...directory.entries, ...(listing.added as DirectoryEntry[])].map((entry) => [entry.path, entry] as const));
        return { ...directory, entries: listing.entries.flatMap((path) => byPath.get(path) ?? []) };
      }, prediction.placed));
      const shown: Array<{ path: string; item?: [OriItem | undefined, OriItem]; query?: [OriQuery, OriQuery] }> = [];
      set((state) => {
        const itemsByPath = { ...state.itemsByPath };
        const queriesByPath = { ...state.queriesByPath };
        for (const { path, item } of prediction.items) {
          shown.push({ path, item: [itemsByPath[path], item] });
          itemsByPath[path] = item;
        }
        for (const { path, order, children } of prediction.queries) {
          const previous = queriesByPath[path];
          if (!previous) continue;
          const byPath = new Map(previous.children.map((entry) => [entry.path, entry] as const));
          const next = { ...previous, query: { ...previous.query, frontmatter: { ...previous.query.frontmatter, order } }, children: children.flatMap((child) => byPath.get(child) ?? []) };
          shown.push({ path, query: [previous, next] });
          queriesByPath[path] = next;
        }
        return prediction.items.length || prediction.queries.length ? { itemsByPath, queriesByPath } : {};
      });
      // What the write wrote is the reload's to say (`reloadAfterMutation`), so finishing it reads nothing.
      let finished = false;
      const finish = (ok: boolean) => {
        if (finished) return;
        finished = true;
        core().finish(write, ok, ok ? JSON.stringify({ paths: [] }) : undefined);
      };
      return {
        prediction,
        release: () => finish(true),
        revert: () => {
          finish(false);
          set((state) => {
            const itemsByPath = { ...state.itemsByPath };
            const queriesByPath = { ...state.queriesByPath };
            for (const { path, item, query } of shown) {
              if (item && itemsByPath[path] === item[1]) {
                if (item[0]) itemsByPath[path] = item[0];
                else delete itemsByPath[path];
              }
              if (query && queriesByPath[path] === query[1]) queriesByPath[path] = query[0];
            }
            return { itemsByPath, queriesByPath };
          });
        },
      };
    };

    const mergeItems = (items: OriItem[]) => {
      set((state) => {
        const itemsByPath = { ...state.itemsByPath };
        let changed = false;
        for (const item of items) {
          const next = keepIfSame(state.itemsByPath[item.path], todoItemWithComputedBlockState(item, state.todoStatusesById));
          if (next !== state.itemsByPath[item.path]) changed = true;
          itemsByPath[item.path] = next;
        }
        return changed ? { itemsByPath } : state;
      });
      // Live details come at once rather than on the next tick (ASY-04), after the read that brought these items in has placed its rows.
      if (items.some(awaitsLiveSession)) queueMicrotask(refreshUndetailedSessions);
    };

    const refreshUndetailedSessions = (): void => {
      if (hasUndetailedSessions(get())) trackBackground(get().refreshLiveItems().catch(() => undefined));
    };

    /** Reads items not yet loaded, such as the directories comment results say they are "in" (COM-12). */
    const loadMissingItems = (paths: string[]): void => {
      for (const path of new Set(paths)) {
        if (get().itemsByPath[path]) continue;
        trackBackground(readItem(path)
          .then((item) => mergeItems([item]))
          .catch(() => undefined));
      }
    };

    const loadSymlinkParentItems = (
      entries: OriDirectory["entries"],
    ): void => {
      const parentPaths = new Set(
        entries.flatMap((entry) =>
          entry.entryKind === "symlink" && entry.target?.type === "todo"
            ? [parentItemPath(entry.target.path)]
            : [],
        ),
      );
      for (const path of parentPaths) {
        if (get().itemsByPath[path]) continue;
        trackBackground(readItem(path)
          .then((item) => mergeItems([item]))
          .catch(() => undefined));
      }
    };

    const refreshTodoStatuses = async (): Promise<void> => {
      try {
        const fetched = await client.ori.todo.statuses(requestOptions);
        set((state) => {
          const statusesById = keepIfSame(state.todoStatusesById, fetched);
          let changed = statusesById !== state.todoStatusesById;
          const itemsByPath = Object.fromEntries(
            Object.values(state.itemsByPath).map((item) => {
              const next = keepIfSame(item, todoItemWithComputedBlockState(item, statusesById));
              if (next !== item) changed = true;
              return [item.path, next];
            }),
          );
          return changed ? { todoStatusesById: statusesById, itemsByPath } : state;
        });
      } catch {
        // The local item projection remains usable if the workspace index is unavailable.
      }
    };

    /** Entries to reveal from collapsed headings when their listing next commits (a move's or creation's). */
    const reveals = new Map<string, string[]>();

    const commitDirectory = (path: string, directory: OriDirectory): void => {
      const entryPaths = reveals.get(path) ?? [];
      reveals.delete(path);
      const embeddedItems = directory.entries.flatMap((entry) =>
        [entry, entry.target].filter(
          (embedded): embedded is OriItem => embedded !== null,
        ),
      );
      mergeItems([directory.directory, ...embeddedItems]);
      loadSymlinkParentItems(directory.entries);
      set((state) => ({
        directoriesByPath: { ...state.directoriesByPath, [path]: directory },
        expandedRows: expandedRowsWithHostListing(state.expandedRows, path, directory),
        collapsedHeadings: uncollapseMovedEntries(
          state.collapsedHeadings,
          directory,
          path,
          entryPaths,
        ),
      }));
    };

    const commitQuery = (path: string, query: OriQuery): void => {
      mergeItems([
        query.query,
        ...query.children,
        ...query.children.flatMap((entry) =>
          entry.target ? [entry.target] : [],
        ),
        ...query.items,
      ]);
      commitDirectory(path, {
        directory: query.query,
        entries: query.children.map((entry) => ({
          ...entry,
          isResult: false,
          renderedText: entry.rawText === null ? renderedEntryText(entry, entry.target) : entry.renderedText,
        })),
        display: query.display,
        hiddenPaths: query.hiddenPaths,
        filteredPaths: query.filteredPaths,
        truncated: false,
        notices: query.notices,
      });
      set((state) => ({
        queriesByPath: { ...state.queriesByPath, [path]: query },
        queryRefreshingByPath: omitKey(state.queryRefreshingByPath, path),
        queryErrorsByPath: omitKey(state.queryErrorsByPath, path),
        indexGeneration: Math.max(state.indexGeneration, query.generation),
      }));
      loadMissingItems(query.items.flatMap((item) => {
        if (!isCommentPath(item.path)) return [];
        const directoryPath = commentDirectoryPath(item.path);
        const about = typeof item.frontmatter.about === "string" ? item.frontmatter.about : null;
        return about ? [directoryPath, directoryPath ? `${directoryPath}/${about}` : about] : [directoryPath];
      }));
    };

    type CoreKind = "item" | "listing" | "query" | "content" | "comments" | "viewState";
    type CoreRead = { id: number; kind: CoreKind; path: string; route: string; body: Record<string, unknown> };
    type CorePage = { path: string; expanded: Record<string, string>; comments: number | null };
    const readsInFlight = new Set<Promise<unknown>>();

    /** Lets the store read a path's contents beside its item, from what this client last saw the item as. */
    const hintFrom = (path: string, read?: ViewRead): void => {
      const item = get().itemsByPath[path];
      const kind = item?.path === path ? viewReadKey(item) : read;
      if (kind) core().hint(path, kind === "query" || kind === "directory" ? kind : "file");
    };

    /** What `path` loads as a page: the current page with its expanded rows and comments, any other just its contents. */
    const pageOf = (path: string, options: { comments?: number | null } = {}): CorePage => {
      const state = get();
      const current = path === state.currentPath && options.comments === undefined;
      const expanded = current ? Object.fromEntries(expandedRowsInView(state)) : {};
      hintFrom(path);
      for (const shown of Object.values(expanded)) hintFrom(shown);
      return { path, expanded, comments: options.comments !== undefined ? options.comments : current ? state.commentsByPath[path]?.limit ?? null : null };
    };
    const currentPage = () => pageOf(get().currentPath);

    const fetchRead = (read: CoreRead): Promise<unknown> => {
      const body = read.body as never;
      switch (read.route) {
        case "/get": return client.ori.get(body, requestOptions);
        case "/list": return client.ori.list({ ...read.body, ...actingClock() } as never, requestOptions);
        case "/query/get": return client.ori.query.get({ ...read.body, ...actingClock() } as never, requestOptions);
        case "/fs/read": return client.ori.fs.read(body, requestOptions);
        case "/comments/list": return client.ori.comments.list(body, requestOptions);
        // The shared disclosure is the web's to apply; the store only says when to read it.
        case "/view-state": return get().reloadSharedDisclosure().then(() => ({}));
        default: return Promise.reject(new Error(`ori-store asked for ${read.route}`));
      }
    };

    /** Puts what the store took from a read into the state; a merged targeted read's answer is the store's. */
    const commitRead = (read: CoreRead, answer: unknown, taken: Array<{ kind: CoreKind; path: string; merged: boolean }>): void => {
      for (const { kind, path, merged } of taken) {
        const value = merged ? JSON.parse(core().held(kind, path)!) : answer;
        switch (kind) {
          // A listing, query or file read brings its item along, and its own commit merges it.
          case "item": if (read.kind === "item") mergeItems([value as OriItem]); break;
          case "listing": {
            const directory = value as OriDirectory;
            commitDirectory(path, merged ? directory : { ...directory, entries: directory.entries.filter((entry) => !entry.isResult) });
            break;
          }
          case "query": {
            const query = value as OriQuery;
            // An answer from before the index last refreshed is read again.
            if (query.generation >= get().indexGeneration) commitQuery(path, query);
            else core().forget("query", path);
            break;
          }
          case "content": {
            const { content, ...result } = value as Omit<OriContent, "body"> & { content: OriContent["body"] };
            mergeItems([result.item]);
            set((state) => ({ contentByPath: { ...state.contentByPath, [path]: { ...result, body: content } } }));
            break;
          }
          case "comments": {
            const { total, entries } = value as OriCommentPage;
            const page = keepIfSame(get().commentsByPath[path], { total, entries, limit: Number(read.body.limit) });
            set((state) => ({ commentsByPath: { ...state.commentsByPath, [path]: page } }));
            break;
          }
          case "viewState": break;
        }
      }
    };

    const failRead = (read: CoreRead, message: string): void => {
      if (read.kind === "query") set((state) => ({ queryErrorsByPath: { ...state.queryErrorsByPath, [read.path]: message } }));
      // The directory moved or went away; its comment page goes with it.
      if (read.kind === "comments") set((state) => ({ commentsByPath: omitKey(state.commentsByPath, read.path) }));
    };

    /**
     * Reads what `page` needs that the store does not hold fresh, committing each answer as it lands, until the page is
     * all held. Answers each failed read's error by `kind:path`; the failed resources are read again next time. The current
     * page is asked for afresh each round, since the shared disclosure it reads can expand rows.
     */
    const load = async (page: CorePage | (() => CorePage)): Promise<Map<string, string>> => {
      const failures = new Map<string, string>();
      const failed: CoreRead[] = [];
      let json = "";
      for (;;) {
        json = JSON.stringify(typeof page === "function" ? page() : page);
        const reads = JSON.parse(core().reads(json)) as CoreRead[];
        if (reads.length === 0) {
          // Another load's reads of this page are still out.
          if (readsInFlight.size === 0 || core().ready(json)) break;
          await Promise.race(readsInFlight);
          continue;
        }
        await Promise.all(reads.map((read) => {
          if (read.kind === "query") set((state) => ({ queryRefreshingByPath: { ...state.queryRefreshingByPath, [read.path]: true } }));
          const done = fetchRead(read).then(
            (answer) => {
              const taken = JSON.parse(core().receive(read.id, JSON.stringify(answer), undefined));
              if (!closing) commitRead(read, answer, taken);
            },
            (error) => {
              const message = formatError(error);
              core().receive(read.id, undefined, message);
              failures.set(`${read.kind}:${read.path}`, message);
              failed.push(read);
              failRead(read, message);
            },
          ).finally(() => {
            readsInFlight.delete(done);
            if (read.kind === "query") set((state) => ({ queryRefreshingByPath: omitKey(state.queryRefreshingByPath, read.path) }));
          });
          readsInFlight.add(done);
          return done;
        }));
      }
      for (const read of failed) core().forget(read.kind, read.path);
      core().settleFresh(json);
      return failures;
    };

    /** A failed read of the page's own item, listing or file text, which the page cannot show without. */
    const pageFailure = (path: string, failures: Map<string, string>): string | undefined =>
      failures.get(`item:${path}`) ?? failures.get(`listing:${path}`) ?? failures.get(`content:${path}`);

    const loadView = async (path: string, read?: ViewRead): Promise<OriItem> => {
      hintFrom(path, read);
      const failures = await load(pageOf(path));
      const item = get().itemsByPath[path];
      const failure = pageFailure(path, failures);
      if (failure !== undefined || !item) throw new Error(failure ?? `/${path} did not load`);
      return item;
    };

    /** Reads `kind` of `path` again whole, and whatever else its page lacks. The item goes too: a write can change what it is. */
    const reload = async (kind: "listing" | "query" | "content", path: string): Promise<void> => {
      core().forget("item", path);
      core().forget(kind, path);
      core().hint(path, kind === "listing" ? "directory" : kind === "query" ? "query" : "file");
      const failures = await load(pageOf(path, { comments: null }));
      const failure = failures.get(`${kind}:${path}`) ?? failures.get(`item:${path}`);
      if (failure !== undefined) throw new Error(failure);
    };

    const loadContent = (path: string): Promise<void> => reload("content", path);

    /**
     * Fetches whatever an expanded row of `path` renders. A failure stays on
     * that expansion as an error row with Retry instead of a view-wide error,
     * so one bad expansion never disturbs the rest of the view.
     */
    const settleExpansion = async (path: string, reuseCached: boolean): Promise<void> => {
      if (!reuseCached) for (const kind of ["listing", "query", "content"] as const) core().forget(kind, path);
      const failures = await load(pageOf(path, { comments: null }));
      const failure = pageFailure(path, failures) ?? failures.get(`query:${path}`);
      set((current) => failure !== undefined
        ? { expansionErrors: { ...current.expansionErrors, [path]: failure } }
        : current.expansionErrors[path] !== undefined ? { expansionErrors: omitKey(current.expansionErrors, path) } : {});
    };

    const loadExpansion = (path: string): Promise<void> => settleExpansion(path, true);

    const loadDirectory = async (
      path: string,
      reveal: { entryPaths?: string[] } = {},
      afterCommit?: () => void,
    ): Promise<void> => {
      if (reveal.entryPaths?.length) reveals.set(path, reveal.entryPaths);
      await reload("listing", path);
      afterCommit?.();
    };

    const loadQuery = (path: string): Promise<void> => reload("query", path);

    /** Reads what the current page shows that is stale, its expanded rows included. */
    const reloadExpandedRows = async (): Promise<void> => {
      await load(currentPage);
    };

    /** Reads the queries the current page shows again, after a write that did not say what it wrote. */
    const reloadVisibleQueries = async (): Promise<void> => {
      const page = currentPage();
      for (const path of [page.path, ...Object.values(page.expanded)]) if (queryAt(get().itemsByPath[path])) core().forget("query", path);
      await load(page);
    };

    /** A creation placed beside an entry another client has since removed lands at the end of its container, and its feedback says so (PLC-07). */
    const anchorGoneNote = async (placement: { relativeTo?: string; position?: string }): Promise<string> => {
      if (!placement.relativeTo || (placement.position !== "above" && placement.position !== "below")) return "";
      return client.ori.get({ path: placement.relativeTo }, requestOptions).then(
        () => "",
        (error) => /not found/i.test(formatError(error)) ? "; its anchor entry was removed, so it is at the end" : "",
      );
    };

    /**
     * Runs a creation's reload and calls `onCreated` in the commit that first lists `path` in
     * `parentPath`, so the draft standing in for it is gone in the frame the entry appears (EDT-09).
     * When no commit lists it, `onCreated` runs once the reload is done.
     */
    const whenListed = async (
      parentPath: string,
      path: string,
      onCreated: ((path: string) => void) | undefined,
      reload: () => Promise<unknown>,
    ): Promise<void> => {
      if (!onCreated) {
        await reload();
        return;
      }
      let called = false;
      const created = () => {
        if (called) return;
        called = true;
        onCreated(path);
      };
      // A query page lists its own entries from the query read, not from its directory listing, and a todo made there
      // lands in the Todos destination and is listed as one of its results (QRY-14).
      const listing = (state: OriStoreState) => [state.directoriesByPath[parentPath]?.entries, state.queriesByPath[parentPath]?.children, state.queriesByPath[parentPath]?.items] as const;
      const unsubscribe = store.subscribe((state, previous) => {
        const now = listing(state);
        const before = listing(previous);
        if (now.some((listed, index) => listed !== before[index]) && now.some((listed) => listed?.some((entry) => entry.path === path))) created();
      });
      try {
        await reload();
      } finally {
        unsubscribe();
      }
      created();
    };

    /** A listing the web shows outside the current page (another pane) that a write changed. */
    const loadShownListing = (path: string): Promise<unknown> | null =>
      path !== get().currentPath && get().directoriesByPath[path] ? load(pageOf(path, { comments: null })) : null;

    const reloadAfterCreate = async (
      parentPath: string,
      createdPaths: string[],
      placement: { relativeTo: string | undefined; position: "top" | "above" | "below" | "end" },
      onCreated?: (path: string) => void,
    ): Promise<void> => {
      await whenListed(parentPath, createdPaths[0]!, onCreated, async () => {
        core().wrote(JSON.stringify({ paths: createdPaths, placement: { parentPath, ...placement } }));
        await Promise.all([load(currentPage), loadShownListing(parentPath)]);
      });
    };

    /**
     * The reload every mutation performs: what the write made stale on the current page, its expanded rows and comments.
     * With `changedPaths` the store reads only those entries of the listings and queries that hold them (an empty list
     * reads nothing); `replaces` maps changed paths to the paths they replaced. Without, everything is read again, and
     * `directory`, the mutated one, with it.
     */
    const reloadAfterMutation = async (
      directory?: { path: string; entryPaths?: string[] },
      changedPaths?: string[],
      replaces?: Record<string, string>,
    ): Promise<void> => {
      trackBackground(refreshTodoStatuses());
      core().wrote(changedPaths && !directory ? JSON.stringify({ paths: changedPaths, replaces }) : undefined);
      if (directory?.entryPaths?.length) reveals.set(directory.path, directory.entryPaths);
      const currentPath = get().currentPath;
      const [failures] = await Promise.all([
        load(currentPage),
        directory ? loadShownListing(directory.path) : null,
        reloadComments(currentPath),
      ]);
      const failure = pageFailure(currentPath, failures);
      if (failure !== undefined) throw new Error(failure);
    };

    const fetchComments = async (path: string, limit: number): Promise<OriCommentPage> => {
      const result = await client.ori.comments.list({ path, limit }, requestOptions);
      const page = keepIfSame(get().commentsByPath[path], { total: result.total, entries: result.entries, limit });
      set((state) => ({ commentsByPath: { ...state.commentsByPath, [path]: page } }));
      return page;
    };

    const fetchComment = async (path: string): Promise<OriComment> => {
      const comment = await client.ori.comments.get({ path }, requestOptions);
      set((state) => ({ commentByPath: { ...state.commentByPath, [path]: keepIfSame(state.commentByPath[path], comment) } }));
      return comment;
    };

    /** Reloads the loaded comment pages, but `skip`'s, which its page's load reads, and the opened comment. */
    const reloadComments = async (skip?: string): Promise<void> => {
      await Promise.all([
        ...Object.entries(get().commentsByPath).filter(([path]) => path !== skip).map(async ([path, page]) => {
          try {
            await fetchComments(path, page.limit);
          } catch {
            // The directory moved or went away; its page goes with it.
            set((state) => ({ commentsByPath: omitKey(state.commentsByPath, path) }));
          }
        }),
        ...Object.keys(get().commentByPath).map(async (path) => {
          try {
            await fetchComment(path);
          } catch {
            set((state) => ({ commentByPath: omitKey(state.commentByPath, path) }));
          }
        }),
      ]);
    };

    const refreshConfig = async (): Promise<void> => {
      const config = await client.ori.config.get(requestOptions);
      if (JSON.stringify(config) !== JSON.stringify(get().config)) set({ config });
    };

    const loadViewThroughSymlink = async (path: string, hint?: ViewRead): Promise<{ item: OriItem; symlinkPath: string | null }> => {
      const item = await loadView(path, hint);
      if (item.entryKind !== "symlink" || item.targetPath === null) return { item, symlinkPath: null };
      return { item: await loadView(item.targetPath), symlinkPath: path };
    };

    /** A query or directory whose rows are already held opens at once, and what is stale reads behind them. */
    const cachedContainer = (path: string): OriItem | null => {
      const state = get();
      const item = state.itemsByPath[path];
      if (!item || item.path !== path) return null;
      const read = viewReadKey(item);
      return (read === "query" && state.queriesByPath[path]) || (read === "directory" && state.directoriesByPath[path]) ? item : null;
    };

    const navigate = async (
      location: NavigationLocation,
      nextHistory: NavigationLocation[],
      nextFuture: NavigationLocation[],
      focusKey: string | null = null,
    ): Promise<void> => {
      const sequence = ++navigationSequence;
      const cached = cachedContainer(location.path);
      if (cached) {
        set({
          currentPath: cached.path,
          history: nextHistory,
          future: nextFuture,
          zoomStack: [...location.zoomStack],
          routeLevels: [...location.routeLevels],
          selectedRowKey: focusKey ?? location.focusKey ?? null,
          selectionHost: null,
          selectionRowKeys: [],
          selectionPickAnchor: null,
          loading: false,
          error: null,
          pendingRemovalKey: null,
          status: `Opened ${cached.path || "."}`,
        });
        // The web and the TUI still read a page they open again whole, behind what they hold (their selection follows that read).
        for (const kind of ["listing", "query", "content"] as const) core().forget(kind, location.path);
        trackBackground(loadView(location.path));
        return;
      }
      set({
        loading: true,
        error: null,
        pendingRemovalKey: null,
        status: `Opening /${location.path}`,
      });
      try {
        const { item, symlinkPath } = await loadViewThroughSymlink(location.path);
        if (sequence !== navigationSequence) return;
        set({
          currentPath: item.path,
          history: nextHistory,
          future: nextFuture,
          zoomStack: [...location.zoomStack],
          routeLevels: symlinkPath ? throughSymlink(location.routeLevels, symlinkPath, item.path) : [...location.routeLevels],
          selectedRowKey: focusKey ?? location.focusKey ?? null,
          selectionHost: null,
          selectionRowKeys: [],
          selectionPickAnchor: null,
          loading: false,
          status: `Opened ${item.path || "."}`,
        });
        trackBackground(reloadExpandedRows());
      } catch (error) {
        if (sequence !== navigationSequence) return;
        set({
          loading: false,
          error: formatError(error),
          status: formatError(error),
        });
      }
    };

    const applySharedDisclosure = (incoming: DisclosureState): void => {
      const state = get();
      const protectedKeys = [
        ...Object.values(state.protectedInteractionRows).flat(),
        ...state.selectionRowKeys,
      ];
      const conceals = (key: string, includeSelf = true): boolean => {
        const placement = disclosurePlacement(key);
        return protectedKeys.some((protectedKey) => {
          if (includeSelf && protectedKey === key) return true;
          const target = disclosurePlacement(protectedKey);
          if (!placement || !target) return false;
          const contentPath = state.expandedRows[key] ?? placement.path;
          if (target.hostPath === contentPath || target.hostPath.startsWith(`${contentPath}/`)) return true;
          if (placement.hostKind !== "directory" || target.hostKind !== "directory" || placement.hostPath !== target.hostPath) return false;
          const entries = state.directoriesByPath[placement.hostPath]?.entries ?? [];
          const start = entries.findIndex((entry) => entry.path === placement.path);
          const end = entries.findIndex((entry) => entry.path === target.path);
          const heading = entries[start]?.rawText;
          const presentation = heading === null || heading === undefined ? null : parseDirectoryText(heading);
          if (presentation?.kind !== "heading" || end <= start) return false;
          return !entries.slice(start + 1, end + 1).some((entry) => {
            const next = entry.rawText === null ? null : parseDirectoryText(entry.rawText);
            return next?.kind === "heading" && next.level <= presentation.level;
          });
        });
      };
      const expandedRows = Object.fromEntries(Object.entries(incoming.expandedRows).map(([key, path]) =>
        [key, expansionContentPath(state, key, path) ?? path]));
      const collapsedHeadings = { ...incoming.collapsedHeadings };
      let deferred = false;
      for (const [key, path] of Object.entries(state.expandedRows)) {
        if (expandedRows[key] === undefined && conceals(key)) {
          expandedRows[key] = path;
          deferred = true;
        }
      }
      for (const key of Object.keys(collapsedHeadings)) {
        if (!state.collapsedHeadings[key] && conceals(key, false)) {
          delete collapsedHeadings[key];
          deferred = true;
        }
      }
      const protectDrawer = protectedKeys.some((key) => key.startsWith("todo-meta:") || key.startsWith("detail:") || key.startsWith("metadata:") || key.startsWith("title:"));
      const collapsedMetadata = { ...incoming.collapsedMetadata };
      if (protectDrawer) {
        for (const path of Object.keys(collapsedMetadata)) {
          if (!state.collapsedMetadata[path]) {
            delete collapsedMetadata[path];
            deferred = true;
          }
        }
      }
      deferredDisclosure = deferred ? incoming : null;
      applyingDisclosure = true;
      try {
        set({ expandedRows, collapsedHeadings, collapsedMetadata });
      } finally {
        applyingDisclosure = false;
      }
    };

    const writeText = async (path: string, body: string, expectedHash: string | undefined, kind: TextSaveKind): Promise<SaveOutcome> => {
      const write = core().beginWrite();
      core().guard(write, "content", path);
      if (kind !== "file") core().guard(write, "listing", parentItemPath(path));
      try {
        await runHistoryMutation(`Edit ${path}`, (options) => client.ori.fs.write(
          { path, content: kind === "text-item" ? `${body.replace(/\r\n?/g, "\n").replace(/\n*$/, "")}\n` : body, expectedHash },
          options,
        ));
        core().finish(write, true, JSON.stringify({ paths: [path] }));
      } catch (error) {
        core().finish(write, false, undefined);
        const message = formatError(error);
        const failureKind = /changed|conflict|version/i.test(message) ? "conflict"
          : isConnectionFailure(message) ? "unavailable" : "error";
        if (failureKind === "conflict") {
          if (kind === "text-item") await loadDirectory(parentItemPath(path)).catch(() => undefined);
          else await loadContent(path).catch(() => undefined);
        }
        const outcome: SaveOutcome = { ok: false, path, kind: failureKind, message };
        set({ error: message, status: message, lastSaveOutcome: outcome });
        return outcome;
      }
      const outcome: SaveOutcome = { ok: true, path };
      set({ error: null, lastSaveOutcome: outcome, status: `Updated /${path}` });
      try {
        await Promise.all([kind === "text-item" ? null : load(pageOf(path, { comments: null })), load(currentPage)]);
      } catch (error) {
        const message = `Saved /${path}; refresh failed: ${formatError(error)}`;
        set({ error: message, status: message });
      }
      return outcome;
    };

    /** Hides `uniquePaths` while `call` deletes or changes them, then drops what was deleted from what the store holds and reloads; `changed` are items that stay but leave their query. */
    async function removing<Result extends { results: Array<{ path: string; trashPath: string }>; failures: Array<{ path: string; error: string; trashPath?: string }>; records?: Array<unknown> }>(
      uniquePaths: string[],
      changed: string[],
      pending: string,
      call: () => Promise<Result>,
      message: (result: Result, movedCount: number) => string,
    ): Promise<Result | null> {
      const removalId = String(++removalSequence);
      set((state) => ({
        pendingRemovals: { ...state.pendingRemovals, [removalId]: predict(state, { kind: "remove", paths: uniquePaths }).removals },
        status: pending,
      }));
      const directoryPaths = [...new Set(uniquePaths.map(parentItemPath))];
      const write = core().beginWrite();
      for (const path of directoryPaths) core().guard(write, "listing", path);
      for (const path of Object.keys(get().queriesByPath)) core().guard(write, "query", path);
      try {
        const result = await call().finally(() => core().finish(write, true, JSON.stringify({ paths: uniquePaths })));
        const movedPaths = [
          ...new Set([
            ...result.results.map((entry) => entry.path),
            ...result.failures
              .filter((entry) => entry.trashPath !== undefined)
              .map((entry) => entry.path),
          ]),
        ];
        const failureDetail = result.failures
          .map((failure) => `${failure.path}: ${failure.error}`)
          .join("; ");
        const movedCount = movedPaths.length;
        for (const cachedPath of Object.keys(get().queriesByPath)) {
          if (isPathInAnySubtree(cachedPath, movedPaths)) core().forget("query", cachedPath);
        }
        set((state) => ({
          itemsByPath: omitPathSubtrees(state.itemsByPath, movedPaths),
          contentByPath: omitPathSubtrees(state.contentByPath, movedPaths),
          directoriesByPath: Object.fromEntries(Object.entries(omitPathSubtrees(state.directoriesByPath, movedPaths))
            .map(([path, directory]) => [path, withoutEntries(directory, movedPaths)])),
          queriesByPath: omitQueriesForPaths(state.queriesByPath, movedPaths),
          pendingRemovals: omitKey(state.pendingRemovals, removalId),
          queryRefreshingByPath: omitPathSubtrees(
            state.queryRefreshingByPath,
            movedPaths,
          ),
          expandedRows: omitRowsForPathSubtrees(
            state.expandedRows,
            movedPaths,
          ),
          revealedFileRows: omitRevealedFileRowsForPaths(
            state.revealedFileRows,
            state.expandedRows,
            movedPaths,
          ),
          collapsedHeadings: omitDirectoryRowsForPaths(
            state.collapsedHeadings,
            movedPaths,
          ),
          revealedCollections: omitPathSubtrees(
            state.revealedCollections,
            movedPaths,
          ),
          searchResults: state.searchResults.filter(
            (searchPath) => !isPathInAnySubtree(searchPath, movedPaths),
          ),
        }));
        if (isPathInAnySubtree(get().currentPath, movedPaths)) trackBackground(refreshTodoStatuses());
        else {
          const listingPatched = result.failures.length === 0 && movedPaths.every((path) => parentItemPath(path) === get().currentPath);
          await reloadAfterMutation(undefined, listingPatched && changed.length === 0 ? movedPaths : undefined);
        }
        if (movedPaths.some(isCommentPath)) await reloadComments();
        // Let App's row-diff fallback restore a removed cursor. Null would
        // temporarily default the list selection to its first row.
        set({
          pendingRemovalKey: null,
          error: result.failures.length > 0 ? failureDetail : null,
          status: message(result, movedCount),
        });
        return result;
      } catch (error) {
        set((state) => ({
          pendingRemovals: omitKey(state.pendingRemovals, removalId),
          pendingRemovalKey: null,
          error: formatError(error),
          status: formatError(error),
        }));
        await Promise.all(
          directoryPaths.map((directoryPath) =>
            loadDirectory(directoryPath).catch(() => undefined),
          ),
        );
        return null;
      }
    }

    return {
      migrations: null,
      migrationPrompt: false,
      migrationRunning: false,
      openMigrations: async () => {
        set({ migrationPrompt: true });
        try { set({ migrations: await client.ori.migrations.preview({}, requestOptions) }); }
        catch (error) { set({ error: formatError(error) }); }
      },
      dismissMigrations: () => set({ migrationPrompt: false }),
      runMigrations: async () => {
        if (get().migrationRunning) return;
        set({ migrationRunning: true });
        try {
          const result = await client.ori.migrations.run({ apply: true }, requestOptions);
          set({ migrations: result.status, migrationPrompt: false, status: `Migrations complete: ${result.changed} records changed` });
          await get().refresh();
          set({ status: `Migrations complete: ${result.changed} records changed` });
        } catch (error) { set({ error: formatError(error), status: formatError(error) }); }
        finally { set({ migrationRunning: false }); }
      },
      config: null,
      itemsByPath: {},
      todoStatusesById: {},
      contentByPath: {},
      directoriesByPath: {},
      queriesByPath: {},
      commentsByPath: {},
      commentByPath: {},
      queryRefreshingByPath: {},
      queryErrorsByPath: {},
      indexGeneration: 0,
      indexRefreshing: false,
      indexStatus: null,
      indexDetailsExpanded: false,
      expandedRows: {},
      expansionErrors: {},
      expandedMetadataFields: {},
      addingField: null,
      editingLink: null,
      revealedFileRows: {},
      collapsedHeadings: {},
      zoomStack: [],
      revealedCollections: {},
      collapsedMetadata: {},
      showHidden: false,
      layout: "document",
      groupings: {},
      searchResults: [],
      searchLoading: false,
      currentPath: "",
      routeLevels: [],
      history: [],
      future: [],
      selectedRowKey: null,
      selectionHost: null,
      selectionRowKeys: [],
      selectionPickAnchor: null,
      protectedInteractionRows: {},
      capturedTargets: {},
      pendingRemovals: {},
      lastSaveOutcome: null,
      connectionError: null,
      clipboard: null,
      undoSteps: [],
      redoSteps: [],
      historyOpen: false,
      historyNotice: null,
      trash: null,
      pendingRemovalKey: null,
      loading: false,
      hydrated: false,
      status: "Starting",
      error: null,
      canEditSource: Boolean(local),
      workspaceSettingsPath: local?.workspaceSettingsPath ?? null,
      resolveSource: async (path) => local?.resolveSource(path) ?? null,

      undo: () => closing ? Promise.resolve() : serializeHistory(async () => {
        const step = get().undoSteps.at(-1);
        if (!step) {
          set({ status: "Nothing to undo" });
          return;
        }
        if (!get().historyOpen) {
          set({ error: "Undo history is not available", status: "Undo history is not available" });
          return;
        }
        set({ error: null, status: `Undoing ${step.label}` });
        try {
          const fields = await readHistoryFields<OriHistoryUndoResponse>((options) =>
            client.ori.history.undo({ receiptId: step.receiptId }, options),
          );
          if (!fields.response.ok || fields.error !== undefined || !fields.data) {
            throw new Error(responseErrorMessage(fields.error ?? `Undo failed (${fields.response.status})`));
          }
          const result = fields.data;
          if (result.retryable) {
            const message = result.error ?? `Undo of ${step.label} can be retried`;
            set({ error: message, status: message });
            return;
          }
          const state = get();
          set({
            undoSteps: state.undoSteps.slice(0, -1),
            redoSteps: result.nextReceipt
              ? [...state.redoSteps, { receiptId: result.nextReceipt.id, label: result.nextReceipt.label }]
              : state.redoSteps,
          });
          await releaseHistoryReceipts([step.receiptId]);
          const message = historyResultMessage({
            verb: "Undid",
            label: step.label,
            applied: result.applied,
            conflicts: result.conflicts,
            residualEffects: result.residualEffects,
            error: result.error,
          });
          try {
            await Promise.all([reloadAfterMutation(), refreshConfig()]);
            set({ error: result.conflicts.length || result.error ? message : null, status: message });
          } catch (error) {
            const refreshError = `${message}; refresh failed: ${formatError(error)}`;
            set({ error: refreshError, status: refreshError });
          }
        } catch (error) {
          const message = formatError(error);
          if (isConnectionFailure(message)) set({ connectionError: message });
          set({ error: message, status: message });
        }
      }),
      redo: () => closing ? Promise.resolve() : serializeHistory(async () => {
        const step = get().redoSteps.at(-1);
        if (!step) {
          set({ status: "Nothing to redo" });
          return;
        }
        if (!get().historyOpen) {
          set({ error: "Undo history is not available", status: "Undo history is not available" });
          return;
        }
        set({ error: null, status: `Redoing ${step.label}` });
        try {
          const fields = await readHistoryFields<OriHistoryRedoResponse>((options) =>
            client.ori.history.redo({ receiptId: step.receiptId }, options),
          );
          if (!fields.response.ok || fields.error !== undefined || !fields.data) {
            throw new Error(responseErrorMessage(fields.error ?? `Redo failed (${fields.response.status})`));
          }
          const result = fields.data;
          if (result.retryable) {
            const message = result.error ?? `Redo of ${step.label} can be retried`;
            set({ error: message, status: message });
            return;
          }
          const state = get();
          set({
            redoSteps: state.redoSteps.slice(0, -1),
            undoSteps: result.nextReceipt
              ? [...state.undoSteps, { receiptId: result.nextReceipt.id, label: result.nextReceipt.label }]
              : state.undoSteps,
          });
          await releaseHistoryReceipts([step.receiptId]);
          const message = historyResultMessage({
            verb: "Redid",
            label: step.label,
            applied: result.applied,
            conflicts: result.conflicts,
            residualEffects: result.residualEffects,
            error: result.error,
          });
          try {
            await Promise.all([reloadAfterMutation(), refreshConfig()]);
            set({ error: result.conflicts.length || result.error ? message : null, status: message });
          } catch (error) {
            const refreshError = `${message}; refresh failed: ${formatError(error)}`;
            set({ error: refreshError, status: refreshError });
          }
        } catch (error) {
          const message = formatError(error);
          if (isConnectionFailure(message)) set({ connectionError: message });
          set({ error: message, status: message });
        }
      }),
      reloadSharedDisclosure: () => {
        const sequence = ++disclosureReadSequence;
        const read = (async () => {
          await disclosureWrites;
          try {
            const value = await client.ori.viewState.get(requestOptions);
            if (sequence !== disclosureReadSequence) return;
            applySharedDisclosure(disclosureFromService(value));
          } catch {}
        })();
        disclosureReads.add(read);
        return read.finally(() => disclosureReads.delete(read));
      },
      flushDisclosure: async () => { await disclosureWrites; },
      dispose: () => {
        if (disposePromise) return disposePromise;
        closing = true;
        unsubscribeDisclosure?.();
        disposePromise = (async () => {
          await historyQueue;
          while (true) {
            const pending = [
              ...backgroundTasks,
              ...readsInFlight,
              ...disclosureReads,
              indexRefreshPromise,
              liveRefreshPromise,
              changePollPromise,
            ].filter((promise): promise is Promise<unknown> => promise !== null);
            if (pending.length === 0) {
              await get().flushDisclosure();
              if (get().historyOpen) {
                await releaseHistoryReceipts(get().redoSteps.map((step) => step.receiptId));
                await client.ori.history.close(requestOptions);
                set({ historyOpen: false, undoSteps: [], redoSteps: [] });
              }
              return;
            }
            await Promise.allSettled(pending);
          }
        })();
        return disposePromise;
      },
      protectInteraction: (owner, rowKeys) => set((state) => ({
        protectedInteractionRows: { ...state.protectedInteractionRows, [owner]: [...new Set(rowKeys)] },
      })),
      releaseInteraction: (owner) => {
        set((state) => ({ protectedInteractionRows: omitKey(state.protectedInteractionRows, owner) }));
        if (deferredDisclosure) applySharedDisclosure(deferredDisclosure);
      },
      captureTargets: (owner, targets) => set((state) => ({
        capturedTargets: { ...state.capturedTargets, [owner]: targets.map((target) => ({ ...target })) },
      })),
      releaseTargets: (owner) => set((state) => ({ capturedTargets: omitKey(state.capturedTargets, owner) })),
      revalidateTargets: async (targets) => {
        const items: OriItem[] = [];
        for (const target of targets) {
          try {
            const item = await client.ori.get({ path: target.path }, requestOptions);
            const mismatch = targetMismatch(target, item);
            if (mismatch) {
              set({ error: mismatch, status: mismatch });
              return null;
            }
            items.push(item);
          } catch (error) {
            const message = `Cannot apply to /${target.path}: ${formatError(error)}`;
            set({ error: message, status: message });
            return null;
          }
        }
        mergeItems(items);
        return items;
      },
      revalidateCapturedTargets: (owner) => get().revalidateTargets(get().capturedTargets[owner] ?? []),
      remapClientPaths: (oldPath, newPath) => {
        const remap = (path: string) => remapPathPrefix(path, oldPath, newPath);
        const remapKey = (key: string) => remapClientRowKey(key, oldPath, newPath);
        const movedEntryKey = `directory:${parentItemPath(oldPath)}:entry:${oldPath}`;
        const remapEntryKey = (key: string) => key === movedEntryKey ? `directory:${parentItemPath(newPath)}:entry:${newPath}` : remapKey(key);
        applyingDisclosure = true;
        try {
          set((state) => ({
            config: state.config ? {
              ...state.config,
              defaultParent: remap(state.config.defaultParent),
              todoParent: remap(state.config.todoParent),
              viewParent: remap(state.config.viewParent),
              notesParent: remap(state.config.notesParent),
              favourites: state.config.favourites.map(remap),
            } : null,
            currentPath: remap(state.currentPath),
            routeLevels: remapNavigationLocation(currentLocation(state), oldPath, newPath).routeLevels,
            zoomStack: remapZoomStack(state.zoomStack, oldPath, newPath),
            history: state.history.map((location) => remapNavigationLocation(location, oldPath, newPath)),
            future: state.future.map((location) => remapNavigationLocation(location, oldPath, newPath)),
            selectedRowKey: state.selectedRowKey === null ? null : remapKey(state.selectedRowKey),
            selectionRowKeys: state.selectionRowKeys.map(remapKey),
            selectionPickAnchor: state.selectionPickAnchor === null ? null : remapKey(state.selectionPickAnchor),
            pendingRemovalKey: state.pendingRemovalKey === null ? null : remapKey(state.pendingRemovalKey),
            selectionHost: state.selectionHost ? { ...state.selectionHost, path: remap(state.selectionHost.path), ...(state.selectionHost.scope ? { scope: remap(state.selectionHost.scope) } : {}) } : null,
            protectedInteractionRows: Object.fromEntries(Object.entries(state.protectedInteractionRows).map(([owner, keys]) => [owner, keys.map(remapKey)])),
            capturedTargets: Object.fromEntries(Object.entries(state.capturedTargets).map(([owner, targets]) => [owner, targets.map((target) => remapTarget(target, oldPath, newPath))])),
            clipboard: remapClipboard(state.clipboard, oldPath, newPath),
            expandedRows: Object.fromEntries(Object.entries(state.expandedRows).map(([key, path]) => [remapEntryKey(key), remap(path)])),
            collapsedHeadings: Object.fromEntries(Object.entries(state.collapsedHeadings).map(([key, value]) => [remapEntryKey(key), value])),
            revealedFileRows: Object.fromEntries(Object.entries(state.revealedFileRows).map(([key, value]) => [remapKey(key), value])),
            revealedCollections: Object.fromEntries(Object.entries(state.revealedCollections).map(([path, value]) => [remap(path), value])),
            collapsedMetadata: Object.fromEntries(Object.keys(state.collapsedMetadata).map((path) => [remap(path), true as const])),
          }));
          if (deferredDisclosure) deferredDisclosure = {
            ...deferredDisclosure,
            expandedRows: Object.fromEntries(Object.entries(deferredDisclosure.expandedRows).map(([key, path]) => [remapEntryKey(key), remap(path)])),
            collapsedHeadings: Object.fromEntries(Object.entries(deferredDisclosure.collapsedHeadings).map(([key, value]) => [remapEntryKey(key), value])),
            collapsedMetadata: Object.fromEntries(Object.keys(deferredDisclosure.collapsedMetadata).map((path) => [remap(path), true as const])),
          };
        } finally {
          applyingDisclosure = false;
        }
      },
      toggleSelectionRow: (row) => {
        const state = get();
        if (state.selectionHost && !sameSelectionHost(row.host, state.selectionHost)) {
          set({ status: "Selection must stay in one host" });
          return false;
        }
        const keys = state.selectionRowKeys.includes(row.key)
          ? state.selectionRowKeys.filter((key) => key !== row.key)
          : [...state.selectionRowKeys, row.key];
        get().setRowSelection(row.host, keys, row.key);
        return true;
      },
      extendRowSelection: (row, rows) => {
        const state = get();
        if (state.selectionHost && !sameSelectionHost(row.host, state.selectionHost)) {
          set({ status: "Selection must stay in one host" });
          return false;
        }
        const hostRows = rows.filter((candidate) => sameSelectionHost(candidate.host, row.host));
        const start = hostRows.findIndex((candidate) => candidate.key === (state.selectionPickAnchor ?? state.selectedRowKey ?? row.key));
        const end = hostRows.findIndex((candidate) => candidate.key === row.key);
        if (start === -1 || end === -1) {
          set({ status: "Selection anchor is no longer visible" });
          return false;
        }
        const keys = [...new Set([...state.selectionRowKeys, ...hostRows.slice(Math.min(start, end), Math.max(start, end) + 1).map((candidate) => candidate.key)])];
        get().setRowSelection(row.host, keys, state.selectionPickAnchor ?? hostRows[start]!.key);
        return true;
      },
      extendRun: (from, to, rows) => {
        const state = get();
        if (!sameSelectionHost(from.host, to.host)) {
          set({ status: "Selection must stay in one host" });
          return false;
        }
        // The selection becomes the run from its anchor to `to`, so it shrinks when `to` moves back toward the anchor; from an unselected row it starts there.
        const hostRows = rows.filter((candidate) => sameSelectionHost(candidate.host, from.host));
        const selected = state.selectionHost !== null && sameSelectionHost(state.selectionHost, from.host) && state.selectionRowKeys.includes(from.key);
        const anchorKey = selected ? state.selectionPickAnchor ?? state.selectionRowKeys[0]! : from.key;
        const start = Math.max(0, hostRows.findIndex((candidate) => candidate.key === anchorKey));
        const end = hostRows.findIndex((candidate) => candidate.key === to.key);
        if (end === -1) return false;
        const keys = hostRows.slice(Math.min(start, end), Math.max(start, end) + 1).map((candidate) => candidate.key);
        get().setRowSelection(from.host, keys, hostRows[start]!.key);
        set({ status: `${keys.length} selected` });
        return true;
      },
      setRowSelection: (host, keys, anchor) => {
        const selected = [...new Set(keys)];
        set({
          selectionHost: selected.length ? host : null,
          selectionRowKeys: selected,
          selectionPickAnchor: selected.length ? anchor && selected.includes(anchor) ? anchor : selected.at(-1)! : null,
          pendingRemovalKey: null,
        });
        if (deferredDisclosure) applySharedDisclosure(deferredDisclosure);
      },
      applySelection: (selectionHost, selectionRowKeys, selectionPickAnchor) => {
        set({ selectionHost, selectionRowKeys, selectionPickAnchor, pendingRemovalKey: null });
        if (deferredDisclosure) applySharedDisclosure(deferredDisclosure);
      },
      clearRowSelection: () => {
        set({ selectionHost: null, selectionRowKeys: [], selectionPickAnchor: null, pendingRemovalKey: null });
        if (deferredDisclosure) applySharedDisclosure(deferredDisclosure);
      },
      reconcileRowSelection: (rows) => {
        const state = get();
        if (Object.keys(state.pendingRemovals).length) return;
        if (!state.selectionHost) return;
        const surviving = selectedRowsInOrder(rows, state.selectionRowKeys, state.selectionHost).map((row) => row.key);
        if (surviving.length === state.selectionRowKeys.length) return;
        get().setRowSelection(state.selectionHost, surviving, state.selectionPickAnchor ?? undefined);
        // With none left the selection just ends (INT-05), and the change that took them keeps its own message.
        if (surviving.length) set({ status: `${state.selectionRowKeys.length - surviving.length} selected rows are no longer available` });
      },
      selectedRows: (rows) => selectedRowsInOrder(rows, get().selectionRowKeys, get().selectionHost),
      setClipboard: (clipboard) => set({ clipboard }),
      readTextVersion: async (path) => {
        try {
          const content = await readFreshContent(path);
          set((state) => ({ contentByPath: { ...state.contentByPath, [path]: content } }));
          return content;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },
      saveText: ({ path, body, expectedHash, kind }) => writeText(path, body, expectedHash, kind),
      saveSettings: async (patch, expected) => {
        try {
          const config = await runHistoryMutation("Update workspace settings", (options) =>
            client.ori.settings.update({ patch, expected }, options),
          );
          set({ config });
          await reloadAfterMutation();
          set({ error: null, status: "Workspace settings saved" });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },
      setItemDisplay: async (paths, display) => {
        const releases = [...new Set(paths.map(parentItemPath))].map((parent) => patchDirectory(parent, (directory) => ({
          ...directory,
          display: directory.entries.filter((entry) => paths.includes(entry.path)).reduce((next, entry) => {
            const kind = displayKind(entry.target ? { ...entry.target, name: entry.name } : entry);
            return kind ? placeDisplay(next, kind, entry.name, display) : next;
          }, directory.display),
        })));
        const label = display === "content" ? "Show as content" : "Show as file";
        try {
          await runHistoryMutation(label, (options) => client.ori.display.set({ paths, display }, options));
          releases.forEach((release) => release());
          await reloadAfterMutation();
          set({ error: null, status: `Showing ${paths.length} ${paths.length === 1 ? "entry" : "entries"} as ${display}` });
          return true;
        } catch (error) {
          releases.forEach((release) => release());
          await reloadAfterMutation().catch(() => undefined);
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },
      setDirectoryDisplay: async (path, display) => {
        const release = patchDirectory(path, (directory) => ({ ...directory, display: placeDefaultDisplay(directory.display, display) }));
        try {
          await runHistoryMutation(display === "content" ? "Show Markdown as content" : "Show Markdown as files", (options) => client.ori.display.setDefault({ path, display }, options));
          release();
          await reloadAfterMutation();
          set({ error: null, status: `Markdown shows as ${display} in this folder` });
          return true;
        } catch (error) {
          release();
          await reloadAfterMutation().catch(() => undefined);
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },
      saveFavourites: async (favourites) => {
        const previous = get().config?.favourites;
        if (!previous) return false;
        set((state) => ({ config: state.config ? { ...state.config, favourites } : null }));
        try {
          await runHistoryMutation("Update favourites", (options) =>
            client.ori.settings.update({ patch: { favourites }, expected: { favourites: previous } }, options),
          );
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          try { await refreshConfig(); } catch {}
          return false;
        }
      },
      replaceBlankTextItem: async (input) => {
        try {
          const common = {
            path: input.path,
            baseVersion: input.baseVersion,
            directoryPath: input.directoryPath,
            ...actingClock(),
          };
          let body: OriFileReplaceBlankData["body"];
          switch (input.type) {
            case "todo": {
              const view = viewContext(get(), input.directoryPath, input.path);
              body = { ...common, type: input.type, title: input.title, ...(view ? { view } : {}) };
              break;
            }
            case "query":
              body = { ...common, type: input.type, title: input.title };
              break;
            case "folder":
            case "file":
            case "md":
              body = { ...common, type: input.type, name: input.name };
              break;
            case "symlink":
              body = { ...common, type: input.type, targetPath: input.targetPath };
              break;
            case "session-link":
              body = { ...common, type: input.type, title: input.title, sessionUri: input.sessionUri };
              break;
          }
          const item = await runHistoryMutation("Replace blank text item", (options) =>
            client.ori.file.replaceBlank({ body }, options),
          );
          mergeItems([item]);
          await whenListed(input.directoryPath, item.path, input.onCreated, async () => {
            await loadDirectory(input.directoryPath, { entryPaths: [item.path] });
            await reloadVisibleQueries();
          });
          set({ error: null, status: `Replaced blank text item with /${item.path}` });
          return item;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return null;
        }
      },
      loadTrash: async () => {
        try {
          const trash = await client.ori.trash.list(requestOptions);
          set({ trash });
          return trash;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return null;
        }
      },
      previewTrash: async (id) => {
        try {
          return await client.ori.trash.preview({ id }, requestOptions);
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return null;
        }
      },
      restoreTrash: async (ids) => {
        if (!ids.length) return null;
        try {
          const trash = get().trash ?? await get().loadTrash();
          const originalPaths = new Map((trash?.entries ?? []).map((entry) => [entry.id, entry.originalPath]));
          const result = await runHistoryMutation("Restore entries", (options) => client.ori.trash.restore({ ids }, options));
          for (const restored of result.results) {
            const oldPath = originalPaths.get(restored.id);
            if (oldPath && oldPath !== restored.path) get().remapClientPaths(oldPath, restored.path);
          }
          await Promise.all([get().loadTrash(), reloadAfterMutation()]);
          const failures = result.failures.map((failure) => `${failure.path}: ${failure.error}`);
          const message = `Restored ${result.results.length} entries${failures.length ? `; ${failures.join("; ")}` : ""}`;
          set({ error: failures.length ? message : null, status: message });
          return result;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return null;
        }
      },
      pasteCutEntry: async (input) => {
        const result = await get().pasteCutEntries({
          entries: [{ id: input.id, ...(input.currentPath ? { currentPath: input.currentPath } : {}) }],
          placement: input.placement,
        });
        return result?.results[0] ?? null;
      },
      pasteCutEntries: async (input) => {
        if (!input.entries.length) return null;
        try {
          const clipboardById = new Map<string, string>();
          for (const entry of get().clipboard?.entries ?? []) {
            if (entry.kind === "cut-entry" && entry.recordId) clipboardById.set(entry.recordId, entry.path);
          }
          const known = input.entries.every((entry) => entry.currentPath ?? clipboardById.get(entry.id));
          const trash = known ? null : await get().loadTrash();
          const recordsById = new Map((trash?.entries ?? []).map((entry) => [entry.id, entry]));
          const entries = input.entries.map((entry) => {
            const record = recordsById.get(entry.id);
            const currentPath = entry.currentPath ?? (!record ? clipboardById.get(entry.id) : undefined);
            if (!record && !currentPath) throw new Error("Cut entry location is unavailable; reload Trash and retry");
            return { id: entry.id, ...(currentPath ? { currentPath } : {}) };
          });
          const originalPaths = new Map(input.entries.map((entry) => [
            entry.id,
            entry.currentPath ?? recordsById.get(entry.id)?.originalPath ?? clipboardById.get(entry.id) ?? "",
          ]));
          const result = await runHistoryMutation("Paste cut entries", (options) =>
            client.ori.trash.pasteCutMany({ entries, placement: input.placement }, options),
          );
          for (const pasted of result.results) {
            if (pasted.mode !== "moved") continue;
            const oldPath = originalPaths.get(pasted.id);
            if (oldPath && oldPath !== pasted.path) get().remapClientPaths(oldPath, pasted.path);
          }
          const movedPaths = new Map(result.results
            .filter((pasted) => pasted.mode === "moved")
            .map((pasted) => [pasted.id, pasted.path]));
          set((state) => ({
            clipboard: state.clipboard ? {
              entries: state.clipboard.entries.map((entry) => {
                if (entry.kind === "cut-entry" && entry.recordId) {
                  const path = movedPaths.get(entry.recordId);
                  if (path) return { ...entry, path };
                }
                return entry;
              }),
            } : null,
          }));
          trackBackground(get().loadTrash());
          await Promise.all([
            loadDirectory(input.placement.parentPath),
            reloadVisibleQueries(),
          ]);
          const failures = result.failures.map((failure) => `${failure.path}: ${failure.error}`);
          const modes = result.results.map((pasted) => `${pasted.mode === "moved" ? "Moved" : "Duplicated"} /${pasted.path}`);
          const message = `${modes.join("; ")}${failures.length ? `${modes.length ? "; " : ""}${failures.join("; ")}` : ""}`;
          set({ error: failures.length ? message : null, status: message || "No cut entries were pasted" });
          return result;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return null;
        }
      },
      deleteTrashPermanently: async (ids) => {
        if (!ids.length) return null;
        try {
          const result = await client.ori.trash.deletePermanently({ ids }, requestOptions);
          await get().loadTrash();
          const failures = result.failures.map((failure) => `${failure.path}: ${failure.error}`);
          const message = `Permanently deleted ${result.results.length} entries${failures.length ? `; ${failures.join("; ")}` : ""}`;
          set({ error: failures.length ? message : null, status: message });
          return result;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return null;
        }
      },

      hydrate: async (target) => {
        set({ loading: true, error: null, status: "Loading base" });
        try {
          const targetPath = target?.path ?? "";
          // The view loads beside the base reads, so a cold start is one round of requests; its reads wait for the wasm store.
          const opened = viewLoaded().then(() => loadViewThroughSymlink(targetPath, target?.read));
          opened.catch(() => undefined);
          const [migrations, config, changes, historySession] = await Promise.all([
            client.ori.migrations.status(requestOptions),
            client.ori.config.get(requestOptions),
            client.ori.changes.poll(undefined, requestOptions),
            client.ori.history.open(requestOptions),
          ]);
          set({ migrations, migrationPrompt: migrations.pending.length > 0 });
          if (!historySession.open) throw new Error("Could not open undo history");
          changeRevision = changes.revision;
          set({ config, historyOpen: true });
          try {
            const { item, symlinkPath } = await opened;
            set({
              currentPath: item.path,
              routeLevels: symlinkPath ? throughSymlink([], symlinkPath, item.path) : routeLevelsForPath(item.path),
              loading: false,
              hydrated: true,
              status: `Opened ${item.path || "."}`,
            });
            trackBackground(refreshTodoStatuses());
            trackBackground(reloadExpandedRows());
          } catch (error) {
            if (target?.explicit !== false || targetPath === "") throw error;
            const root = await loadView("");
            set({
              currentPath: root.path,
              routeLevels: routeLevelsForPath(root.path),
              loading: false,
              hydrated: true,
              status: `/${targetPath} is not an ori item; opened root`,
            });
            trackBackground(refreshTodoStatuses());
          }
        } catch (error) {
          set({
            loading: false,
            hydrated: true,
            error: formatError(error),
            status: formatError(error),
          });
        }
      },

      open: async (path, options) => {
        const state = get();
        if (path === state.currentPath && state.zoomStack.length === 0 && !options?.symlinkPath && !options?.physical) {
          set({ status: `Already at /${path}` });
          return;
        }
        await navigate(
          {
            path,
            zoomStack: options?.preserveZoom ? [...state.zoomStack] : [],
            routeLevels: options?.physical ? routeLevelsForPath(path) : routeForOpen(state, path, options?.symlinkPath),
          },
          options?.replace ? state.history : [...state.history, currentLocation(state)],
          options?.replace ? state.future : [],
        );
      },

      openHeading: async (target) => {
        if (!get().directoriesByPath[target.directoryPath]) {
          await loadView(target.directoryPath);
        }
        const entry = get().directoriesByPath[target.directoryPath]?.entries.find(
          (candidate) => candidate.path === target.entryPath,
        );
        const presentation = entry?.rawText
          ? parseDirectoryText(entry.rawText)
          : null;
        if (!presentation || presentation.kind !== "heading") {
          set({ status: `Heading target is unavailable: ${target.entryPath}` });
          return;
        }
        const scope: DirectoryZoom = {
          directoryPath: target.directoryPath,
          entryPath: target.entryPath,
          level: presentation.level,
          text: presentation.text,
        };
        const state = get();
        await navigate(
          {
            path: scope.directoryPath,
            zoomStack: target.route === "projection" ? [...state.zoomStack, scope] : [scope],
            routeLevels: target.route === "projection" ? routeForOpen(state, scope.directoryPath) : routeLevelsForPath(scope.directoryPath),
          },
          [...state.history, currentLocation(state)],
          [],
        );
      },

      goParent: async () => {
        const state = get();
        if (state.currentPath === "" && state.routeLevels.length === 0) {
          set({ status: "Already at root" });
          return;
        }
        const routeLevels = state.routeLevels.slice(0, -1);
        const parentPath = routeLevels.at(-1)?.path ?? "";
        const cameFrom = state.routeLevels.at(-1);
        await navigate(
          {
            path: parentPath,
            zoomStack: [...state.zoomStack],
            routeLevels,
          },
          [...state.history, currentLocation(state)],
          [],
          cameFrom ? (isCommentPath(cameFrom.path) ? commentRowKey(parentPath, cameFrom.path) : entryRowKey(parentPath, parentPath ? `${parentPath}/${cameFrom.label}` : cameFrom.label)) : null,
        );
      },

      goBack: async () => {
        const state = get();
        const target = state.history.at(-1);
        if (target === undefined) {
          set({ status: "No back history" });
          return;
        }
        await navigate(target, state.history.slice(0, -1), [
          currentLocation(state),
          ...state.future,
        ]);
      },

      goForward: async () => {
        const state = get();
        const [target, ...rest] = state.future;
        if (target === undefined) {
          set({ status: "No forward history" });
          return;
        }
        await navigate(target, [...state.history, currentLocation(state)], rest);
      },

      loadExpansion,

      loadPage: async (path) => {
        await settleExpansion(path, true);
      },

      retryExpansion: async (path) => {
        set((current) => ({ expansionErrors: omitKey(current.expansionErrors, path) }));
        await settleExpansion(path, false);
      },

      toggleExpand: async (rowKey, path) => {
        const state = get();
        if (isFlatLayout(state.layout)) return;
        if (state.expandedRows[rowKey] !== undefined) {
          get().collapse(rowKey, path);
          return;
        }
        set({ status: `Expanding /${path}` });
        if (queryAt(get().itemsByPath[path])) {
          // Cached results show immediately while a stale query reloads.
          set((current) => ({
            expandedRows: { ...current.expandedRows, [rowKey]: path },
          }));
        }
        await loadExpansion(path);
        const failure = get().expansionErrors[path];
        set((current) => ({
          expandedRows: { ...current.expandedRows, [rowKey]: path },
          status: failure ? `Could not load /${path}: ${failure}` : `Expanded /${path}`,
        }));
      },

      expandRows: async (targets) => {
        if (targets.length === 0 || isFlatLayout(get().layout)) return;
        set({ status: `Expanding ${targets.length} items` });
        await Promise.all(
          [...new Set(targets.map((target) => target.path))].map(
            loadExpansion,
          ),
        );
        set((current) => ({
          expandedRows: {
            ...current.expandedRows,
            ...Object.fromEntries(
              targets.map((target) => [target.rowKey, target.path]),
            ),
          },
        }));
      },

      collapse: (rowKey, path) => {
        set((state) => ({
          expandedRows: omitKey(state.expandedRows, rowKey),
          revealedFileRows: omitKey(state.revealedFileRows, rowKey),
          status: `Collapsed /${path}`,
        }));
      },

      collapseRows: (rowKeys, options) => {
        set((state) => {
          const forget = options?.forgetSubtreesOf ?? [];
          return {
            expandedRows: omitRowsForPathSubtrees(
              omitKeys(state.expandedRows, rowKeys),
              forget,
            ),
            revealedFileRows: omitRevealedFileRowsForPaths(
              omitKeys(state.revealedFileRows, rowKeys),
              state.expandedRows,
              forget,
            ),
          };
        });
      },

      revealFileRows: (rowKey) => {
        set((state) => ({
          revealedFileRows: { ...state.revealedFileRows, [rowKey]: true },
          status: "Showing remaining file lines",
        }));
      },

      toggleHeading: (rowKey) => {
        if (isFlatLayout(get().layout)) return;
        set((state) => {
          const collapsed = !state.collapsedHeadings[rowKey];
          return {
            collapsedHeadings: collapsed
              ? { ...state.collapsedHeadings, [rowKey]: true }
              : omitKey(state.collapsedHeadings, rowKey),
            status: `${collapsed ? "Collapsed" : "Expanded"} heading`,
          };
        });
      },

      zoomIn: (scope) => {
        set((state) => ({
          history: [...state.history, currentLocation(state)],
          future: [],
          zoomStack: [...state.zoomStack, scope],
          selectedRowKey: null,
          selectionHost: null,
          selectionRowKeys: [],
          selectionPickAnchor: null,
          pendingRemovalKey: null,
          status: `Zoomed into ${scope.text}`,
        }));
      },

      zoomOut: () => {
        set((state) => {
          const scope = state.zoomStack.at(-1);
          if (!scope) return { status: "Already at directory" };
          const parent: NavigationLocation = {
            path: state.currentPath,
            zoomStack: enclosingZoomStack(
              state.zoomStack,
              state.directoriesByPath[scope.directoryPath]?.entries ?? [],
            ),
            routeLevels: [...state.routeLevels],
          };
          const previous = state.history.at(-1);
          const returningToHistoryParent =
            previous !== undefined && sameLocation(previous, parent);
          return {
            history: returningToHistoryParent
              ? state.history.slice(0, -1)
              : [...state.history, currentLocation(state)],
            future: returningToHistoryParent
              ? [currentLocation(state), ...state.future]
              : [],
            zoomStack: parent.zoomStack,
            selectedRowKey: `directory:${scope.directoryPath}:entry:${scope.entryPath}`,
            selectionHost: null,
            selectionRowKeys: [],
            selectionPickAnchor: null,
            pendingRemovalKey: null,
            status: `Zoomed out of ${scope.text}`,
          };
        });
      },

      toggleDisclosure: (collectionPath) => {
        set((state) => {
          const revealed = !state.revealedCollections[collectionPath];
          return {
            revealedCollections: {
              ...state.revealedCollections,
              [collectionPath]: revealed,
            },
            status: `${revealed ? "Showing" : "Hiding"} filtered items`,
          };
        });
      },

      toggleMetadata: (path) => {
        set((state) => {
          const target = path ?? state.currentPath;
          const open = !state.collapsedMetadata[target];
          return {
            collapsedMetadata: open ? { ...state.collapsedMetadata, [target]: true } : omitKey(state.collapsedMetadata, target),
            status: `${open ? "Collapsed" : "Expanded"} metadata`,
          };
        });
      },

      toggleMetadataField: (rowKey) => {
        set((state) => ({
          selectedRowKey: rowKey,
          pendingRemovalKey: null,
          expandedMetadataFields: state.expandedMetadataFields[rowKey]
            ? omitKey(state.expandedMetadataFields, rowKey)
            : { ...state.expandedMetadataFields, [rowKey]: true },
        }));
      },

      setMetadataFieldOpen: (rowKey, open) => {
        set((state) => (Boolean(state.expandedMetadataFields[rowKey]) === open ? state : {
          expandedMetadataFields: open ? { ...state.expandedMetadataFields, [rowKey]: true } : omitKey(state.expandedMetadataFields, rowKey),
        }));
      },

      setAddingField: (field) => set({ addingField: field }),
      setEditingLink: (link) => set({ editingLink: link }),

      toggleHidden: () => {
        set((state) => ({
          showHidden: !state.showHidden,
          pendingRemovalKey: null,
          status: `${state.showHidden ? "Hiding" : "Showing"} hidden items`,
        }));
      },

      setLayout: (layout) => {
        set({ layout, status: `Viewing as ${LAYOUT_LABELS[layout]}` });
      },

      setGrouping: (path, by) => {
        const page = { by, collapsed: get().groupings[path]?.collapsed ?? [] };
        set({ groupings: { ...get().groupings, [path]: page }, status: by && by !== "none" ? `Grouped by ${GROUPING_LABELS[by]}` : "Ungrouped" });
      },

      toggleGroup: (path, key) => {
        const page = get().groupings[path] ?? { collapsed: [] };
        const collapsed = page.collapsed.includes(key) ? page.collapsed.filter((candidate) => candidate !== key) : [...page.collapsed, key];
        set({ groupings: { ...get().groupings, [path]: { ...page, collapsed } } });
      },

      getTodo: async (path) => {
        try {
          return await client.ori.todo.get({ path }, requestOptions);
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      removeTodoDetail: async (path, field, arrayIndex, expectedValue) => {
        try {
          const todo = await client.ori.todo.get({ path }, requestOptions);
          const current = field === "blocked.reason" || field === "blocked.by" ? undefined : todo[field];
          const array = Array.isArray(current) ? current : null;
          if (arrayIndex !== undefined) {
            const value = array?.[arrayIndex];
            if (value === undefined || (typeof value === "string" ? value : JSON.stringify(value)) !== expectedValue) {
              set({ status: "Details changed; refresh before deleting this value" });
              return false;
            }
          }
          const patch = field === "blocked.reason"
            ? { blocked: todo.blocked?.by ? { by: todo.blocked.by } : null }
            : field === "blocked.by"
              ? { blocked: todo.blocked?.reason ? { reason: todo.blocked.reason } : null }
              : array
                ? { [field]: arrayIndex === undefined ? [] : array.filter((_, index) => index !== arrayIndex) }
                : { [field]: null };
          await runHistoryMutation(`Update todo /${path}`, (options) => client.ori.todo.update({ path, patch }, options));
          await reloadAfterMutation();
          set({ error: null, status: arrayIndex === undefined ? `Cleared ${field}` : `Removed ${field} value` });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      setTodoStatus: async (path, status) => {
        const label = statusLabel(status);
        set({ status: `Setting /${path} to ${label}` });
        const shown = showPrediction({ kind: "status", paths: [path], status });
        try {
          await runHistoryMutation(`Update todo /${path}`, (options) => client.ori.todo.update(
            { path, patch: { status } },
            options,
          ));
          shown.release();
          await reloadAfterMutation();
          set({ error: null, status: `Set /${path} to ${label}` });
          return true;
        } catch (error) {
          shown.revert();
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      listOpenCodeAgents: async () => {
        const servers = get().config?.opencodeServers ?? [];
        const groups = await Promise.all(
          servers.map(async (serverId) => {
            try {
              const result = await client.ori.opencode.agents(
                { serverId },
                requestOptions,
              );
              return result.agents.map((agent) => ({ serverId, agent }));
            } catch {
              return [];
            }
          }),
        );
        return groups.flat();
      },

      startTodoAgent: async ({ path, serverId, agent }) => {
        set({ status: `Starting ${agent} on /${path} (${serverId})` });
        try {
          const result = await runHistoryMutation(`Start agent on /${path}`, (options) => client.ori.todo.startAgent(
            { path, serverId, agent },
            options,
          ));
          await reloadAfterMutation();
          set({
            error: null,
            status: `Started ${agent} on /${path}: ${result.sessionId}`,
          });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      messageAgent: async ({ path, text, target }) => {
        set({ status: `Sending message about /${path}` });
        try {
          const result = await runHistoryMutation(`Message agent on /${path}`, (options) => client.ori.opencode.messageAgent(
            { path, text, target },
            options,
          ));
          if (result.assigned) await reloadAfterMutation();
          set({ error: null, status: `Sent message about /${path} to session ${result.sessionId}` });
          return { uri: result.uri, sessionId: result.sessionId, assigned: result.assigned };
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      markReplyRead: async (link) => {
        const session = link.session;
        if (session?.state !== "replied") return false;
        try {
          if (!session.serverId || session.reply?.at === undefined) throw new Error("This session's server did not say when it replied, so the reply cannot be marked read here. Open the session instead.");
          await client.ori.opencode.sessions.view({ serverId: session.serverId, sessionId: link.target.sessionId, idle: session.reply.at }, requestOptions);
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
        // Nothing is written: the live read that follows is what settles it.
        const showRead = () => showPrediction({ kind: "mark-read", link }).release();
        showRead();
        set({ error: null, status: "Marked reply read" });
        // A live read that left before the reply was marked read still says replied, so its answer is corrected before asking again.
        const stale = liveRefreshPromise;
        trackBackground((async () => {
          await stale?.catch(() => undefined);
          showRead();
          await get().refreshLiveItems().catch(() => undefined);
        })());
        return true;
      },

      assignTodo: async (path, uri) => {
        set({ status: `Assigning agent to /${path}` });
        try {
          await runHistoryMutation(`Assign todo /${path}`, (options) => client.ori.todo.assign(
            { path, assignee: uri },
            options,
          ));
          await reloadAfterMutation();
          set({ error: null, status: `Assigned agent to /${path}` });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      clearTodoAssignee: async (path) => {
        set({ status: `Clearing assignee for /${path}` });
        try {
          await runHistoryMutation(`Update todo /${path}`, (options) => client.ori.todo.update(
            { path, patch: { assignee: null } },
            options,
          ));
          await reloadAfterMutation();
          set({
            error: null,
            status: `Cleared assignee for /${path}`,
          });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      setTodoDescription: async (path, description) => {
        const value = description?.trim() ?? "";
        set({ status: `Updating description for /${path}` });
        try {
          await runHistoryMutation(`Update todo /${path}`, (options) => client.ori.todo.update(
            { path, patch: { description: value || null } },
            options,
          ));
          await reloadAfterMutation();
          set({ error: null, status: `Updated description for /${path}` });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      setTodoNext: async (path, next) => {
        try {
          await runHistoryMutation(`Update todo /${path}`, (options) => client.ori.todo.update({ path, patch: { next } }, options));
          await reloadAfterMutation();
          set({ error: null, status: `${next ? "Updated" : "Cleared"} next action for /${path}` });
          return true;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return false;
        }
      },

      setTodoLinks: async (path, links) => {
        const values = links.map((link) => link.trim()).filter(Boolean);
        try {
          await runHistoryMutation(`Update todo /${path}`, (options) => client.ori.todo.update({ path, patch: { links: values } }, options));
          await reloadAfterMutation();
          set({ error: null, status: `Updated links for /${path}` });
          return true;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return false;
        }
      },

      setTodoUrl: async (path, url) => {
        const value = url?.trim() || null;
        try {
          await runHistoryMutation(`Update todo /${path}`, (options) => client.ori.todo.update({ path, patch: { url: value } }, options));
          await reloadAfterMutation();
          set({ error: null, status: `${value ? "Updated" : "Cleared"} URL for /${path}` });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      setTodoReview: async (path, ask) => {
        const value = ask?.trim() || null;
        const current = get().itemsByPath[path]?.frontmatter.review;
        const url = current && typeof current === "object" && !Array.isArray(current) && typeof Reflect.get(current, "url") === "string" ? String(Reflect.get(current, "url")) : undefined;
        try {
          await runHistoryMutation(`Update todo /${path}`, (options) => client.ori.todo.update({ path, patch: { review: value ? { ask: value, ...(url ? { url } : {}) } : null } }, options));
          await reloadAfterMutation();
          set({ error: null, status: `${value ? "Updated" : "Cleared"} review ask for /${path}` });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      setTodoSchedule: async (path, schedule) => {
        const nextSchedule = schedule
          ? {
              ...(schedule.from?.trim()
                ? { from: schedule.from.trim() }
                : {}),
              ...(schedule.by?.trim()
                ? { by: schedule.by.trim() }
                : {}),
              ...(schedule.repeat?.trim()
                ? { repeat: schedule.repeat.trim() }
                : {}),
              ...(schedule.description?.trim()
                ? { description: schedule.description.trim() }
                : {}),
            }
          : null;
        const hasSchedule = Boolean(
          nextSchedule && Object.keys(nextSchedule).length > 0,
        );
        set({ status: `Updating schedule for /${path}` });
        try {
          await runHistoryMutation(`Update todo /${path}`, (options) => client.ori.todo.update(
            {
              path,
              patch: { schedule: hasSchedule ? nextSchedule : null },
            },
            options,
          ));
          await reloadAfterMutation();
          set({
            error: null,
            status: `${hasSchedule ? "Set" : "Cleared"} schedule for /${path}`,
          });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      setTodoReminder: async (path, reminder) => {
        set({ status: `${reminder ? "Setting" : "Clearing"} reminder for /${path}` });
        try {
          const patch = { reminder };
          await runHistoryMutation(`Update todo /${path}`, (options) => client.ori.todo.update({ path, patch }, options));
          await reloadAfterMutation();
          set({
            error: null,
            status: `${reminder ? "Set" : "Cleared"} reminder for /${path}`,
          });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      blockTodoTime: async (path, { start, end }) => {
        set({ status: `Blocking time for /${path}` });
        try {
          await runHistoryMutation(`Block time for /${path}`, (options) => client.ori.todo.blockTime(
            { path, start, end, ...actingClock() },
            options,
          ));
          await reloadAfterMutation();
          set({ error: null, status: `Added /${path} to the calendar` });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      linkTodoEvent: async (path, event) => {
        set({ status: `Linking event to /${path}` });
        try {
          await runHistoryMutation(`Link event to /${path}`, (options) => client.ori.todo.linkEvent(
            { path, event, ...actingClock() },
            options,
          ));
          await reloadAfterMutation();
          set({ error: null, status: `Linked calendar event to /${path}` });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      scheduleTodoLater: async (path) => {
        set({ status: `Scheduling /${path} later` });
        try {
          const result = await runHistoryMutation(`Schedule todo /${path} later`, (options) => client.ori.todo.scheduleLater(
            { path, ...actingClock() },
            options,
          ));
          await reloadAfterMutation();
          set({
            error: null,
            status: `Scheduled /${path} ${scheduleLabel(result.todo.schedule)}`,
          });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      scheduleTodos: async (paths, action) => {
        const uniquePaths = [...new Set(paths)];
        if (!uniquePaths.length) return null;
        set({ status: `Scheduling ${uniquePaths.length} todos ${action}` });
        const shown = showPrediction({ kind: "schedule", paths: uniquePaths, action, today: todayLocalDate() });
        try {
          const result = await runHistoryMutation(`Schedule todos ${action}`, (options) =>
            client.ori.todo.scheduleMany({ paths: uniquePaths, action, ...actingClock() }, options),
          );
          shown.release();
          await reloadAfterMutation(undefined, uniquePaths);
          const failures = result.failures.map((failure) => `${failure.path}: ${failure.error}`);
          const labels = new Set(result.results.map(({ todo }) => scheduleLabel(todo.schedule)));
          const where = result.results.length === 1 ? `/${result.results[0]!.todo.path}` : `${result.results.length} todos`;
          const message = `Scheduled ${where}${labels.size === 1 ? ` ${[...labels][0]}` : ""}${failures.length ? `; ${failures.join("; ")}` : ""}`;
          set({ error: failures.length ? message : null, status: message });
          return result;
        } catch (error) {
          shown.revert();
          const message = formatError(error);
          set({ error: message, status: message });
          return null;
        }
      },

      updateTodos: async (paths, patch) => {
        const uniquePaths = [...new Set(paths)];
        if (!uniquePaths.length) return false;
        const target = uniquePaths.length === 1 ? `/${uniquePaths[0]}` : `${uniquePaths.length} todos`;
        set({ status: `Updating ${target}` });
        try {
          const result = await runHistoryMutation(`Update ${target}`, (options) =>
            client.ori.todo.updateMany({ paths: uniquePaths, patch, ...actingClock() }, options),
          );
          await reloadAfterMutation();
          const failures = result.failures.map((failure) => `${failure.path}: ${failure.error}`);
          const message = failures.length ? `Updated ${result.results.length} of ${uniquePaths.length}; ${failures.join("; ")}` : `Updated ${target}`;
          set({ error: failures.length ? message : null, status: message });
          return failures.length === 0;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      setTodoBlocked: async (path, reason, by) => {
        const trimmed = reason.trim();
        set({ status: `Blocking /${path}` });
        try {
          const todo = await get().getTodo(path);
          const blocker = by === undefined ? todo?.blocked?.by ?? null : by;
          const blocked = trimmed || blocker
            ? {
                ...(trimmed ? { reason: trimmed } : {}),
                ...(blocker ? { by: blocker } : {}),
              }
            : null;
          await runHistoryMutation(`Update todo /${path}`, (options) => client.ori.todo.update(
            { path, patch: { blocked } },
            options,
          ));
          await reloadAfterMutation();
          set({
            error: null,
            status: blocked ? `Blocked /${path}` : `Unblocked /${path}`,
          });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      clearTodoBlocked: async (path) => {
        set({ status: `Unblocking /${path}` });
        try {
          await runHistoryMutation(`Update todo /${path}`, (options) => client.ori.todo.update(
            {
              path,
              patch: { blocked: null },
            },
            options,
          ));
          await reloadAfterMutation();
          set({ error: null, status: `Unblocked /${path}` });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      setTodoBlockedBy: async (path, by) => {
        set({ status: `${by ? "Setting blocker for" : "Clearing blocker for"} /${path}` });
        try {
          const todo = await get().getTodo(path);
          const reason = todo?.blocked?.reason ?? null;
          const blocked = reason || by
            ? {
                ...(reason ? { reason } : {}),
                ...(by ? { by } : {}),
              }
            : null;
          await runHistoryMutation(`Update todo /${path}`, (options) => client.ori.todo.update(
            { path, patch: { blocked } },
            options,
          ));
          await reloadAfterMutation();
          set({
            error: null,
            status: by ? `Set blocker for /${path}` : `Cleared blocker for /${path}`,
          });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      loadComments: async (path, limit) => {
        // Only the opened page shows comments, so other pages are not kept current.
        set((state) => ({ commentsByPath: Object.fromEntries(Object.entries(state.commentsByPath).filter(([key]) => key === path)) }));
        try {
          return await fetchComments(path, limit ?? get().commentsByPath[path]?.limit ?? COMMENTS_SHOWN);
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      addComment: async (input) => {
        const body = input.body.trim();
        const summary = input.summary?.trim() ?? "";
        if (!body && !summary) {
          const message = "A comment needs a summary or a body";
          set({ error: message, status: message });
          return null;
        }
        try {
          const comment = await runHistoryMutation(`Add comment to /${input.path}`, (options) => client.ori.comments.add({
            path: input.path,
            body,
            ...(summary ? { summary } : {}),
            ...(input.tag ? { tag: input.tag } : {}),
            ...(input.about ? { about: input.about } : {}),
          }, options));
          await Promise.all([
            fetchComments(input.path, showingAll(get().commentsByPath[input.path]) ? get().commentsByPath[input.path]!.total + 1 : get().commentsByPath[input.path]?.limit ?? COMMENTS_SHOWN),
            reloadAfterMutation(),
          ]);
          set({ error: null, status: `Added comment to /${input.path}` });
          return comment;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      updateComment: async (input) => {
        try {
          const comment = await runHistoryMutation(`Edit comment /${input.path}`, (options) => client.ori.comments.update(input, options));
          set((state) => ({ commentByPath: state.commentByPath[comment.path] ? { ...state.commentByPath, [comment.path]: comment } : state.commentByPath }));
          if (get().commentsByPath[comment.directoryPath]) await fetchComments(comment.directoryPath, get().commentsByPath[comment.directoryPath]!.limit);
          set({ error: null, status: `Edited comment /${input.path}` });
          return comment;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      reloadComments,

      readDirectory: async (path) => {
        try {
          return get().directoriesByPath[path] ?? await readListing(path);
        } catch {
          return null;
        }
      },

      loadComment: async (path) => {
        set((state) => ({ commentByPath: Object.fromEntries(Object.entries(state.commentByPath).filter(([key]) => key === path)) }));
        try {
          return await fetchComment(path);
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      toggleComments: (path) => {
        const key = commentsFoldKey(path);
        set((state) => {
          const open = !commentsOpen(state.expandedRows, path);
          return {
            expandedRows: open ? { ...state.expandedRows, [key]: disclosurePlacement(key)!.path } : omitKey(state.expandedRows, key),
            collapsedHeadings: omitKey(state.collapsedHeadings, key),
            status: `${open ? "Unfolded" : "Folded"} comments`,
          };
        });
      },

      toggleTodo: async (path) => {
        const item = get().itemsByPath[path];
        if (!item || item.type !== "todo") {
          set({ status: `Item is not a todo: /${path}` });
          return;
        }
        const status =
          typeof item.frontmatter.status === "string"
            ? item.frontmatter.status.toLowerCase()
            : "ready";
        const completed = !["done", "closed", "completed"].includes(status);
        const shown = showPrediction({ kind: "complete", paths: [path], completed, beat: completionBeatMs > 0 });
        set({ status: `${completed ? "Completing" : "Reopening"} /${path}` });
        try {
          const result = await runHistoryMutation(`${completed ? "Complete" : "Reopen"} todo /${path}`, (options) => client.ori.todo.complete(
            { path, completed, ...actingClock() },
            options,
          ));
          if (completed && completionBeatMs > 0) await new Promise((resolve) => setTimeout(resolve, completionBeatMs));
          mergeItems([result.item]);
          shown.release();
          await reloadAfterMutation(undefined, [path]);
          set({
            error: null,
            status: result.advanced
              ? advancedFeedback(result.item)
              : `${completed ? "Completed" : "Reopened"} /${path}`,
          });
        } catch (error) {
          shown.revert();
          set({ error: formatError(error), status: formatError(error) });
        }
      },

      setTodosCompleted: async (paths, completed) => {
        const uniquePaths = [...new Set(paths)];
        if (uniquePaths.length === 0) return false;
        set({
          status: `${completed ? "Completing" : "Reopening"} ${uniquePaths.length} todos`,
        });
        const shown = showPrediction({ kind: "complete", paths: uniquePaths, completed });
        try {
          const result = await runHistoryMutation(`${completed ? "Complete" : "Reopen"} todos`, (options) => client.ori.todo.completeMany(
            { paths: uniquePaths, completed, ...actingClock() },
            options,
          ));
          mergeItems(result.results.map((entry) => entry.item));
          shown.release();
          await reloadAfterMutation(undefined, result.results.map((entry) => entry.item.path));
          const advanced = result.results.filter((entry) => entry.advanced).length;
          set({
            error: null,
            status: `${completed ? "Completed" : "Reopened"} ${result.results.length} todos${advanced ? `; advanced ${advanced} repeating` : ""}`,
          });
          return true;
        } catch (error) {
          shown.revert();
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      removeEntries: async (paths, command = "Remove", targets) => {
        const uniquePaths = [...new Set(paths)];
        if (uniquePaths.length === 0) return null;
        return removing(uniquePaths, uniquePaths, `Deleting ${uniquePaths.length} entries`, () => runHistoryMutation(command, (options) =>
          client.ori.remove({ paths: uniquePaths, command, targets }, options),
        ), (result, movedCount) => result.failures.length === 0
          ? `Deleted ${uniquePaths.length} ${uniquePaths.length === 1 ? "entry" : "entries"}`
          : `Deleted ${movedCount} of ${uniquePaths.length} entries; ${result.failures.map((failure) => `${failure.path.split("/").at(-1)} could not be deleted`).join(", ")}`);
      },

      removeRows: async (rows, targets, command = "Remove") => {
        if (rows.length === 0) return null;
        const deleted = rows.flatMap((row) => row.delete ? [row.delete] : []);
        const unmatched = rows.flatMap((row) => row.unmatch ? [row.unmatch.path] : []);
        return removing([...new Set([...deleted, ...unmatched])], unmatched, command === "Cut" ? "Cutting" : "Removing", () => runHistoryMutation(command, (options) =>
          client.ori.view.remove({ rows, command, targets, ...actingClock() }, options),
        ), (result) => unmatched.length > 0 && command === "Cut" ? `${result.message}; Paste places a link` : command === "Cut" ? `Cut ${result.results.length} ${result.results.length === 1 ? "entry" : "entries"}` : result.message);
      },

      viewMove: async (rows, parentPath, placement = {}) => {
        const moved = rows.flatMap((row) => row.move ? [row.move] : []);
        set({ status: "Moving" });
        try {
          const result = await runHistoryMutation("Move", (options) => client.ori.view.move({ rows, parentPath, ...placement, ...actingClock() }, options));
          for (const path of new Set([parentPath, ...moved.map(parentItemPath)])) await reloadAfterMutation({ path, entryPaths: [] });
          await reloadVisibleQueries();
          set({ error: null, status: result.message });
          return true;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return false;
        }
      },

      cutRows: async (rows, targets) => {
        const result = await get().removeRows(rows, targets, "Cut");
        if (!result) return null;
        const trashPathByPath = new Map<string, string>(result.results.map((entry) => [entry.path, entry.trashPath]));
        const entries = rows.flatMap((row): OriClipboardEntry[] => {
          if (row.unmatch) return [{ kind: "entry", path: row.unmatch.path, targetPath: row.unmatch.path, paste: "link" }];
          const record = result.records?.find((candidate) => candidate.originalPath === row.delete);
          const trashPath = row.delete ? trashPathByPath.get(row.delete) : undefined;
          return record && trashPath ? [{ kind: "cut-entry", path: record.originalPath, trashPath, recordId: record.id, groupId: record.groupId }] : [];
        });
        if (entries.length) get().setClipboard({ entries });
        return result;
      },

      createItem: async (input) => {
        set({ status: `Creating ${input.type}` });
        const view = input.type === "todo" ? viewContext(get(), input.parentPath, input.relativeTo) : undefined;
        try {
          const item = input.type === "todo"
            ? await client.ori.get({ path: (await runHistoryMutation("Create todo", (options) => client.ori.todo.create({
                title: input.title,
                parentPath: input.parentPath,
                status: input.status,
                description: input.body,
                ...(input.reminder ? { reminder: input.reminder } : {}),
                relativeTo: input.relativeTo,
                position: input.position ?? "end",
                ...(view ? { view } : {}),
                ...actingClock(),
              }, options))).path }, requestOptions)
            : input.type === "query"
              ? await runHistoryMutation("Create query", (options) => client.ori.query.create({
                  parentPath: input.parentPath,
                  title: input.title,
                  relativeTo: input.relativeTo,
                  position: input.position ?? "end",
                }, options))
              : input.type === "folder"
                ? await runHistoryMutation("Create folder", (options) => client.ori.directory.create({
                    parentPath: input.parentPath,
                    title: input.title,
                    relativeTo: input.relativeTo,
                    position: input.position ?? "end",
                  }, options))
                : input.type === "symlink"
                  ? await runHistoryMutation("Create symlink", (options) => client.ori.symlink.create({
                      parentPath: input.parentPath,
                      name: input.title,
                      targetPath: input.targetPath!,
                      relativeTo: input.relativeTo,
                      position: input.position ?? "end",
                    }, options))
                  : await runHistoryMutation("Create file", (options) => client.ori.file.create({
                      parentPath: input.parentPath,
                       ...(input.name !== undefined || input.type === "file"
                         ? { name: input.name ?? input.title }
                         : { title: input.title }),
                       body: input.body,
                       relativeTo: input.relativeTo,
                       position: input.position ?? "end",
                      }, options));
          mergeItems([item]);
          const [gone] = await Promise.all([anchorGoneNote(input), reloadAfterCreate(input.parentPath, [item.path], { relativeTo: input.relativeTo, position: input.position ?? "end" }, input.onCreated)]);
          const actual = item.path.split("/").at(-1)!;
          const requested = input.type === "folder" || input.type === "file" || input.type === "md" ? input.name ?? input.title : null;
          const taken = actual.replace(/-\d+(?=\.[^.]*$|$)/, "");
          set({
            error: null,
            status: requested !== null && actual !== requested && actual !== `${requested}.md` && taken !== actual
              ? `Created ${actual}, because ${taken} exists${gone}`
              : `Created /${item.path}${gone}`,
          });
          return item;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      addFile: async ({ parentPath, file }) => {
        set({ status: `Adding ${file.name}` });
        try {
          // The generated client drops a body with no own keys, as a File has, unless it comes in as an option.
          const item = await runHistoryMutation(`Add ${file.name}`, (options) => {
            const upload = { ...options, body: file };
            return client.ori.fs.add({ parentPath, name: file.name, body: {} }, upload);
          });
          mergeItems([item]);
          await reloadAfterCreate(parentPath, [item.path], { relativeTo: undefined, position: "end" });
          set({ error: null, status: `Added /${item.path}` });
          return item;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      createDatabase: async ({ parentPath, name }) => {
        set({ status: `Creating ${name}` });
        try {
          const item = await runHistoryMutation(`Create ${name}`, (options) => client.ori.database.create({ parentPath, name }, options));
          mergeItems([item]);
          await reloadAfterCreate(parentPath, [item.path], { relativeTo: undefined, position: "end" });
          set({ error: null, status: `Created /${item.path}` });
          return item;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      renameItem: async (path, title, field = "title") => {
        set({ status: `Renaming /${path}` });
        const shown = showPrediction({ kind: "rename", path, title, field });
        try {
          const result = await runHistoryMutation(`Rename /${path}`, (options) =>
            client.ori.rename({ path, title, field }, options),
          );
          if (result.oldPath !== result.item.path) {
            for (const cachedPath of Object.keys(get().queriesByPath)) {
              if (isPathInSubtree(cachedPath, result.oldPath)) core().forget("query", cachedPath);
            }
            get().remapClientPaths(result.oldPath, result.item.path);
            set((state) => ({
              config: state.config
                ? {
                    ...state.config,
                    defaultParent: remapPathPrefix(
                      state.config.defaultParent,
                      result.oldPath,
                      result.item.path,
                    ),
                    todoParent: remapPathPrefix(
                      state.config.todoParent,
                      result.oldPath,
                      result.item.path,
                    ),
                    viewParent: remapPathPrefix(
                      state.config.viewParent,
                      result.oldPath,
                      result.item.path,
                    ),
                    notesParent: remapPathPrefix(
                      state.config.notesParent,
                      result.oldPath,
                      result.item.path,
                    ),
                  }
                : state.config,
              currentPath: remapPathPrefix(
                state.currentPath,
                result.oldPath,
                result.item.path,
              ),
              routeLevels: remapNavigationLocation(
                currentLocation(state),
                result.oldPath,
                result.item.path,
              ).routeLevels,
              history: state.history.map((location) =>
                remapNavigationLocation(
                  location,
                  result.oldPath,
                  result.item.path,
                ),
              ),
              future: state.future.map((location) =>
                remapNavigationLocation(
                  location,
                  result.oldPath,
                  result.item.path,
                ),
              ),
              zoomStack: remapZoomStack(
                state.zoomStack,
                result.oldPath,
                result.item.path,
              ),
              itemsByPath: omitPathSubtree(
                state.itemsByPath,
                result.oldPath,
              ),
              contentByPath: omitPathSubtree(
                state.contentByPath,
                result.oldPath,
              ),
              directoriesByPath: omitPathSubtree(
                state.directoriesByPath,
                result.oldPath,
              ),
              queriesByPath: omitQueriesForPath(
                state.queriesByPath,
                result.oldPath,
              ),
              queryRefreshingByPath: omitPathSubtree(
                state.queryRefreshingByPath,
                result.oldPath,
              ),
              expandedRows: state.expandedRows,
              revealedFileRows: state.revealedFileRows,
              collapsedHeadings: state.collapsedHeadings,
              revealedCollections: state.revealedCollections,
              searchResults: state.searchResults.filter(
                (searchPath) => !isPathInSubtree(searchPath, result.oldPath),
              ),
            }));
          }
          mergeItems([result.item]);
          shown.release();
          await reloadAfterMutation(
            undefined,
            [result.item.path],
            result.oldPath === result.item.path ? undefined : { [result.oldPath]: result.item.path },
          );
          set((state) => ({
            itemsByPath: {
              ...(result.oldPath === result.item.path
                ? state.itemsByPath
                : omitKey(state.itemsByPath, result.oldPath)),
              [result.item.path]: result.item,
            },
            error: null,
            status: `Renamed /${result.item.path}`,
          }));
          return result.item;
        } catch (error) {
          shown.revert();
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      moveItem: async (input) => {
        set({ status: `Moving /${input.path}` });
        const sourcePath = parentItemPath(input.path);
        const shown = showPrediction({ kind: "move", paths: [input.path], parentPath: input.parentPath, relativeTo: input.relativeTo, position: input.position });
        try {
          const result = await runHistoryMutation(`Move /${input.path}`, (options) => client.ori.move({ ...input, position: input.position ?? "end" }, options))
            .then((result) => {
              shown.release();
              return result;
            }, (error: unknown) => {
              shown.revert();
              throw error;
            });
          get().remapClientPaths(result.oldPath, result.item.path);
          await reloadAfterMutation({
            path: input.parentPath,
            entryPaths: [result.item.path],
          });
          set((state) => ({
            itemsByPath: {
              ...omitKey(state.itemsByPath, result.oldPath),
              [result.item.path]: result.item,
            },
            error: null,
            status: `Moved /${result.item.path}`,
          }));
          return result.item;
        } catch (error) {
          await Promise.all(
            [sourcePath, input.parentPath].map((path) =>
              loadDirectory(path).catch(() => undefined),
            ),
          );
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      moveItems: async (input) => {
        set({ status: `Moving ${input.paths.length} items` });
        const shown = showPrediction({ kind: "move", paths: input.paths, parentPath: input.parentPath, relativeTo: input.relativeTo, position: input.position });
        try {
          const result = await runHistoryMutation("Move entries", (options) => client.ori.moveMany({ ...input, position: input.position ?? "end" }, options))
            .then((result) => {
              shown.release();
              return result;
            }, (error: unknown) => {
              shown.revert();
              throw error;
            });
          for (const moved of result.results) get().remapClientPaths(moved.oldPath, moved.item.path);
          await reloadAfterMutation({
            path: input.parentPath,
            entryPaths: result.results.map((entry) => entry.item.path),
          });
          set((state) => ({
            itemsByPath: {
              ...omitKeys(
                state.itemsByPath,
                result.results.map((entry) => entry.oldPath),
              ),
              ...Object.fromEntries(
                result.results.map((entry) => [entry.item.path, entry.item]),
              ),
            },
            error: null,
            status: `Moved ${result.results.length} items`,
          }));
          return result.results;
        } catch (error) {
          await Promise.all(
            [...new Set([...input.paths.map(parentItemPath), input.parentPath])].map((path) =>
              loadDirectory(path).catch(() => undefined),
            ),
          );
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      moveAndReplaceWithSymlink: (input) => get().moveAndLeaveLinks(input),

      moveAndLeaveLinks: async (input) => {
        set({ status: `Moving ${input.paths.length} entries and leaving links` });
        try {
          const result = await runHistoryMutation("Move and leave links", (options) =>
            client.ori.moveAndLeaveLinks({ ...input, position: "end" }, options),
          );
          for (const moved of result.results) get().remapClientPaths(moved.oldPath, moved.item.path);
          const sourceParents = [...new Set(input.paths.map(parentItemPath))]
            .filter((path) => path !== input.parentPath);
          await Promise.all([
            reloadAfterMutation({
              path: input.parentPath,
              entryPaths: result.results.map((entry) => entry.item.path),
            }),
            ...sourceParents.map((path) => loadDirectory(path)),
          ]);
          set({ error: null, status: `Moved ${result.results.length} entries and left links` });
          return result.results;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return null;
        }
      },

      moveAndLink: async (input) => {
        const moves = input.items.flatMap((item) => item.kind === "move" ? [item.path] : []);
        set({ status: `Moving ${moves.length} and linking ${input.items.length - moves.length} entries` });
        try {
          const result = await runHistoryMutation("Move and link", (options) =>
            client.ori.moveAndLink({ ...input, position: "end" }, options),
          );
          for (const moved of result.moved) get().remapClientPaths(moved.oldPath, moved.item.path);
          await reloadAfterMutation({
            path: input.parentPath,
            entryPaths: [...result.moved.map((entry) => entry.item.path), ...result.linked.map((item) => item.path)],
          });
          await reloadVisibleQueries();
          set((state) => ({
            itemsByPath: {
              ...omitKeys(state.itemsByPath, result.moved.map((entry) => entry.oldPath)),
              ...Object.fromEntries(result.moved.map((entry) => [entry.item.path, entry.item])),
            },
            error: null,
            status: `Moved ${result.moved.length} and linked ${result.linked.length} entries`,
          }));
          return result;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return null;
        }
      },

      reorderEntries: async (input) => {
        set({ status: `Reordering ${input.paths.length} entries` });
        const shown = showPrediction({ kind: "reorder", hostKind: input.hostKind, hostPath: input.hostPath, paths: input.paths, relativeTo: input.relativeTo, position: input.position });
        try {
          if (input.paths.length === 1) {
            await runHistoryMutation("Reorder entry", (options) => client.ori.reorder(
              {
                hostKind: input.hostKind,
                hostPath: input.hostPath,
                path: input.paths[0]!,
                relativeTo: input.relativeTo,
                position: input.position,
              },
              options,
            ));
          } else {
            await runHistoryMutation("Reorder entries", (options) => client.ori.reorderMany(
              {
                hostKind: input.hostKind,
                hostPath: input.hostPath,
                paths: input.paths,
                relativeTo: input.relativeTo,
                position: input.position,
              },
              options,
            ));
          }
          shown.release();
          await reloadAfterMutation(
            input.hostKind === "listing"
              ? { path: input.hostPath, entryPaths: input.paths }
              : undefined,
          );
          set({
            error: null,
            status: `Reordered ${input.paths.length} ${input.paths.length === 1 ? "entry" : "entries"}`,
          });
          return true;
        } catch (error) {
          shown.revert();
          if (input.hostKind === "listing") {
            await loadDirectory(input.hostPath).catch(() => undefined);
          }
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      createDirectoryTextEntry: async (input) => {
        try {
          const result = await runHistoryMutation("Create text item", (options) => client.ori.file.createMany(
            {
              parentPath: input.directoryPath,
              texts: [input.text],
              relativeTo: input.relativeTo,
              position: input.position ?? "end",
            },
            options,
          ));
          const createdPath = result.items[0]?.path ?? null;
          const gone = createdPath ? (await Promise.all([anchorGoneNote(input), reloadAfterCreate(input.directoryPath, [createdPath], { relativeTo: input.relativeTo, position: input.position ?? "end" }, input.onCreated)]))[0] : "";
          set({ error: null, status: `Created directory text entry${gone}` });
          return createdPath;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      createSymlink: async (input) => {
        try {
          const result = await runHistoryMutation("Create symlink", (options) => client.ori.symlink.create(
            {
              parentPath: input.directoryPath,
              targetPath: input.targetPath,
              name: input.targetPath.split("/").at(-1) || undefined,
              relativeTo: input.relativeTo,
              position: input.position ?? "end",
            },
            options,
          ));
          await whenListed(input.directoryPath, result.path, input.onCreated, async () => {
            await loadDirectory(input.directoryPath);
            await reloadVisibleQueries();
          });
          set({ error: null, status: `Inserted /${input.targetPath}` });
          return result.path;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      createSymlinks: async (input) => {
        try {
          const result = await runHistoryMutation("Create symlinks", (options) => client.ori.paste({
            parentPath: input.directoryPath,
            items: input.targetPaths.map((path) => ({ kind: "entry" as const, path, paste: "link" as const })),
            relativeTo: input.relativeTo,
            position: input.position ?? "end",
          }, options));
          const paths = result.items.map((item) => item.path);
          await loadDirectory(input.directoryPath);
          await reloadVisibleQueries();
          set({
            error: null,
            status: paths.length === 1 ? `Placed /${input.targetPaths[0]}` : `Placed ${paths.length} symlinks`,
          });
          return paths;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      pasteEntries: async (input) => {
        const cutItems = input.items.filter((pasteItem) => pasteItem.kind === "cut-entry");
        if (cutItems.length) {
          if (cutItems.length !== input.items.length) {
            set({ error: "Cut entries cannot be combined with other clipboard items in one paste", status: "Cut entries cannot be combined with other clipboard items in one paste" });
            return null;
          }
          const entries = cutItems.flatMap((entry) => entry.recordId ? [{ id: entry.recordId }] : []);
          if (entries.length !== cutItems.length) {
            const message = "Cut entry has no trash identity; cut it again";
            set({ error: message, status: message });
            return null;
          }
          const result = await get().pasteCutEntries({
            entries,
            placement: {
              parentPath: input.directoryPath,
              ...(input.relativeTo === undefined ? {} : input.position === "above"
                ? { beforePath: input.relativeTo }
                : { afterPath: input.relativeTo }),
            },
          });
          return result?.results.map((entry) => entry.path) ?? null;
        }
        const pasteItems = input.items.filter((pasteItem) => pasteItem.kind !== "cut-entry");
        const state = get();
        const host = state.itemsByPath[input.directoryPath];
        const hostIsDirectory =
          host?.entryKind === "directory" ||
          Boolean(state.directoriesByPath[input.directoryPath]);
        if (
          hostIsDirectory &&
          pasteItems.some((pasteItem) => pasteItem.kind === "entry" || pasteItem.kind === "heading-link")
        ) {
          set({ status: `Pasting ${pasteItems.length} entries` });
          try {
            const result = await runHistoryMutation("Paste entries", (options) => client.ori.paste(
              {
                parentPath: input.directoryPath,
                items: pasteItems.map((pasteItem) => pasteItem.kind === "entry"
                  ? { ...pasteItem, paste: pasteItem.paste ?? "copy" }
                  : pasteItem),
                relativeTo: input.relativeTo,
                position: input.position ?? "end",
              },
              options,
            ));
            const entryPaths = result.items.map((item) => item.path);
            await loadDirectory(input.directoryPath);
            await reloadVisibleQueries();
            const numbered = pasteItems.flatMap((pasteItem, index) => {
              const actual = entryPaths[index]?.split("/").at(-1);
              const requested = pasteItem.kind === "entry" && pasteItem.paste === "copy" ? pasteItem.path.split("/").at(-1) : undefined;
              return actual && requested && actual !== requested && actual.replace(/-\d+(?=\.[^.]*$|$)/, "") === requested
                ? [`${actual}, because ${requested} exists`]
                : [];
            });
            set({
              error: null,
              status:
                numbered.length > 0
                  ? `Pasted ${numbered.join("; ")}`
                  : entryPaths.length === 1
                    ? "Pasted entry"
                    : `Pasted ${entryPaths.length} entries`,
            });
            return entryPaths;
          } catch (error) {
            await loadDirectory(input.directoryPath).catch(() => undefined);
            set({ error: formatError(error), status: formatError(error) });
            return null;
          }
        }
        const entryPaths: string[] = [];
        try {
          const result = await runHistoryMutation("Paste text items", (options) => client.ori.file.createMany(
            {
              parentPath: input.directoryPath,
              texts: pasteItems.map((pasteItem) =>
                pasteItem.kind === "text" ? pasteItem.text : "",
              ),
              relativeTo: input.relativeTo,
              position: input.position ?? "end",
            },
            options,
          ));
          entryPaths.push(...result.items.map((item) => item.path));
          await whenListed(input.directoryPath, entryPaths.at(-1)!, input.onCreated, async () => {
            await loadDirectory(input.directoryPath);
            await reloadVisibleQueries();
          });
          set({ error: null, status: `Pasted ${entryPaths.length} entries` });
          return entryPaths;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      updateDirectoryTextEntry: async (path, body, expectedHash) => {
        try {
          const current = expectedHash ? null : await readFreshContent(path);
          const expected = expectedHash ?? current?.contentHash;
          if (!expected) {
            const message = `Cannot verify the current version of /${path}`;
            set({ error: message, status: message });
            return false;
          }
          const result = await writeText(path, body, expected, "text-item");
          if (!result.ok) return false;
          set({ error: null, status: "Updated directory text entry" });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      decide: async (path, change) => {
        try {
          const item = await runHistoryMutation(`Answer /${path}`, (options) => client.ori.decisions.update({ path, change }, options));
          mergeItems([item]);
          await reloadAfterMutation(undefined, [path]);
          set({ error: null });
          return item;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return null;
        }
      },

      updateFileContent: async (path, body, expectedHash) => {
        const current = expectedHash ? null : await readFreshContent(path).catch(() => null);
        const expected = expectedHash ?? current?.contentHash;
        if (!expected) {
          const message = `Cannot verify the current version of /${path}`;
          set({ error: message, status: message });
          return false;
        }
        return (await writeText(path, body, expected, "file")).ok;
      },

      createQuery: async (title, expression) => {
        const config = get().config;
        if (!config) return;
        set({ status: `Creating query ${title}` });
        try {
          const item = await runHistoryMutation("Create query", (options) => client.ori.query.create(
            {
              parentPath: config.viewParent,
              title,
              fields: { query: expression },
              position: "end",
            },
            options,
          ));
          mergeItems([item]);
          await get().open(item.path);
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
        }
      },

      updateListingField: async (path, field, value) => {
        set({ status: `Updating ${field}` });
        try {
          const item = await runHistoryMutation(field === "query" ? `Update saved query /${path}` : `Update ${field} /${path}`, (options) => client.ori.listing.update(
            { path, field, value },
            options,
          ));
          mergeItems([item]);
          await (hasQuerySource(item) ? loadQuery(path) : loadDirectory(path));
          set({ error: null, status: `Updated ${field}` });
          return true;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return false;
        }
      },

      setFieldOrder: async (path, names) => {
        try {
          await runHistoryMutation(`Reorder fields of /${path}`, (options) => client.ori.fieldOrder.set({ path, names }, options));
          await reloadAfterMutation();
          set({ error: null });
          return true;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return false;
        }
      },

      removeQuery: async (path) => {
        set({ status: `Removing query from /${path}` });
        try {
          const item = await runHistoryMutation("Remove query", (options) =>
            client.ori.query.remove({ path }, options),
          );
          mergeItems([item]);
          set((state) => ({ queriesByPath: omitKey(state.queriesByPath, path) }));
          await loadDirectory(path);
          set({ error: null, status: `Removed query from /${path}` });
          return true;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return false;
        }
      },

      clearQueryManualOrder: async (path) => {
        set({ status: `Clearing manual order for /${path}` });
        try {
          const item = await runHistoryMutation("Clear query order", (options) =>
            client.ori.query.clearOrder({ path }, options),
          );
          mergeItems([item]);
          await loadQuery(path);
          set({ error: null, status: `Cleared manual order for /${path}` });
          return true;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return false;
        }
      },

      shiftTextItems: async (entries, direction) => {
        const uniqueEntries = [...new Map(entries.map((entry) => [entry.path, entry])).values()];
        if (!uniqueEntries.length) return null;
        try {
          const result = await runHistoryMutation(`Shift text items ${direction}`, (options) =>
            client.ori.file.shiftMany({ entries: uniqueEntries, direction }, options),
          );
          const parentPaths = [...new Set(uniqueEntries.map((entry) => parentItemPath(entry.path)))];
          await Promise.all([
            reloadAfterMutation(undefined, uniqueEntries.map((entry) => entry.path)),
            ...parentPaths.filter((path) => path !== get().currentPath).map((path) => loadDirectory(path)),
          ]);
          const failures = result.failures.map((failure) => `${failure.path}: ${failure.error}`);
          const message = `Shifted ${result.changedCount} text items; skipped ${result.skippedCount}${failures.length ? `; ${failures.join("; ")}` : ""}`;
          set({ error: failures.length ? message : null, status: message });
          return result;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return null;
        }
      },

      dropOnGroup: async (input) => {
        set({ status: `Moving ${input.paths.length} ${input.paths.length === 1 ? "entry" : "entries"} to ${input.group.key}` });
        try {
          await runHistoryMutation("Drop on group", (options) => client.ori.view.drop({ ...input, ...actingClock() }, options));
          await reloadAfterMutation();
          set({ error: null, status: `Moved to ${input.group.key}` });
          return true;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return false;
        }
      },

      convertTextItemsToTodos: async (entries) => {
        const uniqueEntries = [...new Map(entries.map((entry) => [entry.path, entry])).values()];
        if (!uniqueEntries.length) return null;
        const first = uniqueEntries[0]!.path;
        const view = viewContext(get(), parentItemPath(first), first);
        try {
          const result = await runHistoryMutation("Convert text items to todos", (options) =>
            client.ori.file.convertToTodos({ entries: uniqueEntries, ...(view ? { view } : {}), ...actingClock() }, options),
          );
          const parentPaths = [...new Set(uniqueEntries.map((entry) => parentItemPath(entry.path)))];
          const replaces = Object.fromEntries(result.converted.map((entry) => [entry.path, entry.todoPath]));
          const replacing = result.failures.length === 0 && result.converted.length > 0;
          await Promise.all([
            replacing
              ? reloadAfterMutation(undefined, result.converted.map((entry) => entry.todoPath), replaces)
              : reloadAfterMutation(),
            ...parentPaths.filter((path) => path !== get().currentPath).map((path) => loadDirectory(path)),
          ]);
          const failures = result.failures.map((failure) => `${failure.path}: ${failure.error}${failure.createdPath ? ` (created /${failure.createdPath})` : ""}`);
          const message = `Converted ${result.converted.length} text items to todos; skipped ${result.skippedPaths.length}${failures.length ? `; ${failures.join("; ")}` : ""}`;
          set({ error: failures.length ? message : null, status: message });
          return result;
        } catch (error) {
          const message = formatError(error);
          set({ error: message, status: message });
          return null;
        }
      },

      saveVisibility: async (patch) => {
        const config = get().config;
        const expected: SettingsPatch = config
          ? {
              ...(patch.hidden === undefined ? {} : { hidden: config.hidden }),
              ...(patch.filter === undefined ? {} : { filter: config.filter }),
            }
          : {};
        await get().saveSettings(patch, expected);
      },

      readFacets: async (scope) => {
        const state = get();
        const queryPath =
          scope === "view" && queryAt(state.itemsByPath[state.currentPath])
            ? state.currentPath
            : undefined;
        return (await client.ori.facets({ queryPath, ...actingClock() }, requestOptions)).fields;
      },

      saveViewAsQuery: async (title) => {
        const state = get();
        const host = state.queriesByPath[state.currentPath];
        const directoryPath = state.zoomStack.at(-1)?.directoryPath ?? state.currentPath;
        const expression = [
          host?.expression ?? (directoryPath ? `directory:${directoryPath}` : ""),
          ...withoutDefaultFilter(queryTokens(state.config?.filter ?? "")),
        ]
          .filter(Boolean)
          .join(" ");
        await get().createQuery(title, expression);
      },

      search: async (query) => {
        const sequence = ++searchSequence;
        const normalized = query.trim();
        if (!normalized) {
          set({ searchResults: [], searchLoading: false });
          return;
        }
        set({ searchLoading: true });
        try {
          const response = await client.ori.search(
            { query: normalized, limit: 20 },
            requestOptions,
          );
          if (sequence !== searchSequence) return;
          mergeItems(response.items);
          set({
            searchResults: response.items.map((item) => item.path),
            searchLoading: false,
          });
        } catch (error) {
          if (sequence !== searchSequence) return;
          set({
            searchLoading: false,
            error: formatError(error),
            status: formatError(error),
          });
        }
      },

      searchOpenCodeSessions: async (query) => {
        try {
          const result = await client.ori.opencode.sessions.search(
            { query, limit: 50 },
            requestOptions,
          );
          return result.sessions;
        } catch (error) {
          set({ error: formatError(error), status: formatError(error) });
          return [];
        }
      },

      refreshIndex: async () => {
        if (indexRefreshPromise) return indexRefreshPromise;
        indexRefreshPromise = (async () => {
          set({ indexRefreshing: true });
          try {
            const previousGeneration = get().indexGeneration;
            const result = await client.ori.index.refresh(requestOptions);
            set({
              indexGeneration: result.generation,
              indexRefreshing: false,
              indexStatus: result,
            });
            if (result.generation !== previousGeneration) {
              await reloadVisibleQueries();
            }
          } catch (error) {
            set({
              indexRefreshing: false,
              error: formatError(error),
              status: formatError(error),
            });
          }
        })().finally(() => {
          indexRefreshPromise = null;
        });
        return indexRefreshPromise;
      },

      refreshIndexStatus: async () => {
        try {
          const result = await (indexStatusRead ??= client.ori.index.status(requestOptions).finally(() => {
            indexStatusRead = null;
          }));
          const previousGeneration = get().indexGeneration;
          set({ indexStatus: result });
          if (result.generation > previousGeneration) {
            set({ indexGeneration: result.generation });
            await reloadVisibleQueries();
          }
        } catch {
          // A failed status read must not erase a known indexing failure.
        }
      },

      toggleIndexDetails: () =>
        set((state) => ({ indexDetailsExpanded: !state.indexDetailsExpanded })),

      prefetchView: (path) => {
        const item = get().itemsByPath[path];
        const read = item ? viewReadKey(item) : null;
        if ((read === "query" || read === "directory") && !cachedContainer(path)) loadView(path).catch(() => undefined);
      },

      loadItems: async (paths) => {
        const results = await Promise.allSettled(paths.map(readItem));
        mergeItems(results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []));
        return paths.filter((_, index) => results[index]!.status === "rejected");
      },

      refreshLiveItems: async () => {
        if (liveRefreshPromise) return liveRefreshPromise;
        const state = get();
        const paths = shownItemPaths(state).filter((path) => {
          const item = state.itemsByPath[path];
          return item !== undefined && hasLiveSession(item);
        });
        if (paths.length === 0) return;
        liveRefreshPromise = (async () => {
          mergeItems((await client.ori.live({ paths }, requestOptions)).items);
        })().finally(() => {
          liveRefreshPromise = null;
        });
        return liveRefreshPromise;
      },

      reportInteractions: async (kind, summaries) => {
        await client.ori.telemetry.interactions({ client: kind, summaries }, requestOptions);
      },

      reportCommandUsage: async (kind, summaries) => {
        await client.ori.telemetry.commands({ client: kind, summaries }, requestOptions);
      },

      reportRunningClient: async (running) => {
        const result = await client.ori.clients.report({ ...running, path: get().currentPath }, requestOptions);
        return result.commands;
      },

      pollChanges: async () => {
        if (changePollPromise) return changePollPromise;
        changePollPromise = (async () => {
          try {
            const result = await client.ori.changes.poll(
              changeRevision === null ? undefined : { after: changeRevision },
              requestOptions,
            );
            if (!result.changed) {
              changeRevision = result.revision;
              set({ connectionError: null });
              return;
            }
            trackBackground(get().refreshIndexStatus());
            core().changed();
            await Promise.all([reloadAfterMutation(), refreshConfig()]);
            changeRevision = result.revision;
            set({ connectionError: null });
          } catch (error) {
            // Background synchronization is best-effort. Keep the old cursor so
            // the next poll retries both the notification and the view reload.
            const message = formatError(error);
            if (isConnectionFailure(message)) set({ connectionError: message });
          }
        })().finally(() => {
          changePollPromise = null;
        });
        return changePollPromise;
      },

      refresh: async () => {
        set({ loading: true, error: null, status: "Refreshing index" });
        try {
          const index = await client.ori.index.refresh(requestOptions);
          set({ indexGeneration: index.generation, indexStatus: index });
          core().changed();
          await reloadAfterMutation();
          set({
            loading: false,
            status: `Refreshed ${index.itemCount} items`,
          });
        } catch (error) {
          set({
            loading: false,
            error: formatError(error),
            status: formatError(error),
          });
        }
      },

      reloadCurrentView: async () => {
        set({ loading: true, error: null, status: "Refreshing view" });
        try {
          await get().refreshIndex();
          core().changed();
          await reloadAfterMutation();
          set({ loading: false, status: "Refreshed view" });
        } catch (error) {
          set({
            loading: false,
            error: formatError(error),
            status: formatError(error),
          });
        }
      },

      reloadSettings: async () => {
        set({
          loading: true,
          error: null,
          status: "Reloading workspace settings",
        });
        try {
          const config = await client.ori.config.get(requestOptions);
          set({ config });
          await get().refreshIndex();
          core().changed();
          await reloadAfterMutation();
          set({ loading: false, status: "Reloaded workspace settings" });
        } catch (error) {
          set({
            loading: false,
            error: formatError(error),
            status: formatError(error),
          });
        }
      },

      reloadVisibility: async () => {
        set({ loading: true, error: null, status: "Applying visibility" });
        try {
          const config = await client.ori.config.get(requestOptions);
          set({ config });
          await reloadAfterMutation();
          set({ loading: false, status: "Applied visibility" });
        } catch (error) {
          set({
            loading: false,
            error: formatError(error),
            status: formatError(error),
          });
        }
      },

      selectRow: (selectedRowKey) => {
        // Moving the cursor collapses the selection to the cursor row.
        set({
          selectedRowKey,
          selectionHost: null,
          selectionRowKeys: [],
          selectionPickAnchor: null,
          pendingRemovalKey: null,
        });
        if (deferredDisclosure) applySharedDisclosure(deferredDisclosure);
      },
      placeCursor: (selectedRowKey) => set({ selectedRowKey, pendingRemovalKey: null }),
      confirmRemoval: (key, prompt) => {
        if (get().pendingRemovalKey === key) return true;
        set({ pendingRemovalKey: key, status: prompt });
        return false;
      },
      clearRemovalConfirmation: () => {
        if (get().pendingRemovalKey !== null) set({ pendingRemovalKey: null });
      },
      setStatus: (status) => set({ status }),
    };
  });

  unsubscribeDisclosure = store.subscribe((state, previous) => {
    if (applyingDisclosure) return;
    const patch = disclosurePatch(
      {
        expandedRows: previous.expandedRows,
        collapsedHeadings: previous.collapsedHeadings,
        collapsedMetadata: previous.collapsedMetadata,
      },
      {
        expandedRows: state.expandedRows,
        collapsedHeadings: state.collapsedHeadings,
        collapsedMetadata: state.collapsedMetadata,
      },
    );
    if (!patch.entries?.length && !patch.metadata?.length) return;
    if (deferredDisclosure) {
      const expandedRows = { ...deferredDisclosure.expandedRows };
      const collapsedHeadings = { ...deferredDisclosure.collapsedHeadings };
      for (const entry of patch.entries ?? []) {
        const key = disclosureRowKey(entry);
        if (entry.expanded !== undefined) {
          if (state.expandedRows[key] !== undefined) expandedRows[key] = state.expandedRows[key]!;
          else delete expandedRows[key];
        }
        if (entry.folded !== undefined) {
          if (state.collapsedHeadings[key]) collapsedHeadings[key] = true;
          else delete collapsedHeadings[key];
        }
      }
      const collapsedMetadata = { ...deferredDisclosure.collapsedMetadata };
      for (const { path, expanded } of patch.metadata ?? []) {
        if (expanded) delete collapsedMetadata[path];
        else collapsedMetadata[path] = true;
      }
      deferredDisclosure = { ...deferredDisclosure, expandedRows, collapsedHeadings, collapsedMetadata };
    }
    disclosureWrites = disclosureWrites
      .then(() => client.ori.viewState.update(patch, requestOptions).then(() => undefined))
      .catch(() => undefined);
  });

  // A view opened over items already held asks for their missing live details at once too.
  store.subscribe((state, previous) => {
    if (state.currentPath !== previous.currentPath && hasUndetailedSessions(state)) void store.getState().refreshLiveItems().catch(() => undefined);
  });

  // A section view whose heading stops being one falls back to its enclosing scope in place, adding no history (NAV-08).
  store.subscribe((state, previous) => {
    if (state.zoomStack === previous.zoomStack && state.directoriesByPath === previous.directoriesByPath) return;
    const scope = state.zoomStack.at(-1);
    const entries = scope ? state.directoriesByPath[scope.directoryPath]?.entries : undefined;
    if (!scope || !entries) return;
    const entry = entries.find((candidate) => candidate.path === scope.entryPath);
    if (entry?.rawText != null && parseDirectoryText(entry.rawText).kind === "heading") return;
    store.setState({
      zoomStack: entry ? [] : enclosingZoomStack(state.zoomStack, entries),
      selectedRowKey: entry ? `directory:${scope.directoryPath}:entry:${scope.entryPath}` : null,
      status: entry ? `${scope.text} is no longer a heading` : `${scope.text} is no longer available`,
    });
  });

  return store;
}

const OriStoreContext = createContext<OriStore | null>(null);

export function OriStoreProvider({
  store,
  children,
}: {
  store: OriStore;
  children: ReactNode;
}) {
  return createElement(OriStoreContext.Provider, { value: store }, children);
}

export function useOriStore<T>(selector: (state: OriStoreState) => T): T {
  const store = useOriStoreApi();
  return useStore(store, selector);
}

export function useOriStoreApi(): OriStore {
  const store = useContext(OriStoreContext);
  if (!store) throw new Error("OriStoreProvider is missing");
  return store;
}

/** The schedule's date as the clients display it (SCH-08), for feedback that names it. */
function scheduleLabel(schedule: Parameters<typeof scheduleState>[0]): string {
  const { label } = scheduleState(schedule, todayLocalDate());
  return label === "Today" || label === "Tomorrow" ? `for ${label.toLowerCase()}` : label.startsWith("by ") || label.startsWith("from ") ? label : `for ${label}`;
}

/** A repeating todo's completion names its next date and reminder (SCH-09). */
function advancedFeedback(item: OriItem): string {
  const reminder = todoReminderAtFromItem(item);
  return `Advanced /${item.path} ${scheduleLabel(todoSchedule(item))}${reminder ? `, reminder ${reminderLabel(reminder)}` : ""}`;
}

function currentLocation(
  state: Pick<OriStoreState, "currentPath" | "zoomStack" | "routeLevels" | "selectedRowKey">,
): NavigationLocation {
  return {
    path: state.currentPath,
    zoomStack: [...state.zoomStack],
    routeLevels: [...state.routeLevels],
    focusKey: state.selectedRowKey,
  };
}

function sameLocation(
  left: NavigationLocation,
  right: NavigationLocation,
): boolean {
  return (
    left.path === right.path &&
    sameRoute(left.routeLevels, right.routeLevels) &&
    left.zoomStack.length === right.zoomStack.length &&
    left.zoomStack.every((scope, index) => {
      const other = right.zoomStack[index];
      return (
        other !== undefined &&
        scope.directoryPath === other.directoryPath &&
        scope.entryPath === other.entryPath &&
        scope.level === other.level &&
        scope.text === other.text
      );
    })
  );
}

function sameRoute(left: RouteLevel[], right: RouteLevel[]): boolean {
  return left.length === right.length && left.every((level, index) => {
    const other = right[index];
    return other?.label === level.label && other.path === level.path &&
      other.crossedSymlink === level.crossedSymlink;
  });
}

function routeLevelsForPath(path: string): RouteLevel[] {
  if (isCommentPath(path)) return [...routeLevelsForPath(commentDirectoryPath(path)), { label: "comment", path, crossedSymlink: false }];
  const parts = path.split("/").filter(Boolean);
  return parts.map((label, index) => ({
    label,
    path: parts.slice(0, index + 1).join("/"),
    crossedSymlink: false,
  }));
}

/** A route that reached `symlinkPath` continues at its target, keeping the alias as the last label. */
function throughSymlink(routeLevels: RouteLevel[], symlinkPath: string, targetPath: string): RouteLevel[] {
  const levels = routeLevels.at(-1)?.path === symlinkPath ? routeLevels : routeLevelsForPath(symlinkPath);
  return levels.map((level, index) => index === levels.length - 1 ? { ...level, path: targetPath, crossedSymlink: true } : level);
}

function routeForOpen(
  state: Pick<OriStoreState, "currentPath" | "routeLevels">,
  path: string,
  symlinkPath?: string,
): RouteLevel[] {
  if (symlinkPath) {
    const placement = symlinkPath.split("/").filter(Boolean);
    const current = state.currentPath.split("/").filter(Boolean);
    const levels = [...state.routeLevels];
    let index = 0;
    while (index < current.length && placement[index] === current[index]) index++;
    if (index === current.length) {
      for (; index < placement.length - 1; index++) {
        levels.push({ label: placement[index]!, path: placement.slice(0, index + 1).join("/"), crossedSymlink: false });
      }
    } else {
      return routeLevelsForPath(symlinkPath).map((level, i, all) => ({
        ...level,
        crossedSymlink: i === all.length - 1,
        path: i === all.length - 1 ? path : level.path,
      }));
    }
    levels.push({ label: placement.at(-1)!, path, crossedSymlink: true });
    return levels;
  }
  // A comment's location is its directory's route followed by the comment (COM-07).
  if (isCommentPath(path)) {
    const directoryPath = commentDirectoryPath(path);
    if (directoryPath === state.currentPath) return [...state.routeLevels, { label: "comment", path, crossedSymlink: false }];
    return routeLevelsForPath(path);
  }
  const prefix = state.currentPath ? `${state.currentPath}/` : "";
  if (path.startsWith(prefix)) {
    const suffix = path.slice(prefix.length).split("/").filter(Boolean);
    return [...state.routeLevels, ...suffix.map((label, index) => ({
      label,
      path: `${state.currentPath ? `${state.currentPath}/` : ""}${suffix.slice(0, index + 1).join("/")}`,
      crossedSymlink: false,
    }))];
  }
  return routeLevelsForPath(path);
}

function remapPathPrefix(path: string, oldPath: string, newPath: string): string {
  if (path === oldPath) return newPath;
  const prefix = `${oldPath}/`;
  return path.startsWith(prefix)
    ? `${newPath}${path.slice(oldPath.length)}`
    : path;
}

/** Whether a shown row names a session the service has no live details for yet. */
function hasUndetailedSessions(state: OriStoreState): boolean {
  return shownItemPaths(state).some((path) => {
    const item = state.itemsByPath[path];
    return item !== undefined && awaitsLiveSession(item);
  });
}

/** The opened item and the entries, results and link targets its listings show, expanded rows included. */
function shownItemPaths(state: OriStoreState): string[] {
  const hosts = [state.currentPath, ...expandedRowsInView(state).map(([, path]) => path)];
  const shown = new Set(hosts);
  for (const host of hosts) {
    const rows: Array<DirectoryEntry | OriItem> = [
      ...(state.directoriesByPath[host]?.entries ?? []),
      ...(state.queriesByPath[host]?.children ?? []),
      ...(state.queriesByPath[host]?.items ?? []),
    ];
    for (const row of rows) {
      shown.add(row.path);
      if ("target" in row && row.target) shown.add(row.target.path);
    }
  }
  return [...shown];
}

/**
 * Expanded rows the current view shows: those it hosts and those hosted by an
 * expansion it shows. Expansions on other views reload when they are opened,
 * so a save never pays for views that are not on screen.
 */
function expandedRowsInView(state: OriStoreState): Array<[string, string]> {
  const hosts = new Set([state.currentPath]);
  const pending = Object.entries(state.expandedRows);
  const shown: Array<[string, string]> = [];
  for (let grew = true; grew;) {
    grew = false;
    for (const [index, [key, stored]] of [...pending.entries()].reverse()) {
      const host = disclosurePlacement(key)?.hostPath;
      if (host !== undefined && !hosts.has(host)) continue;
      pending.splice(index, 1);
      const path = expansionContentPath(state, key, stored);
      if (path === null) continue;
      shown.push([key, path]);
      hosts.add(path);
      grew = true;
    }
  }
  return shown;
}

/**
 * The path whose contents an expansion shows, decided by its placement rather
 * than trusting the stored path: shared disclosure stores placement paths, and
 * a symlink placement shows its target. Null when there is nothing to load: the
 * placement no longer exists (ST-08) or the symlink's target is unavailable
 * (LNK-03).
 */
function expansionContentPath(
  state: Pick<OriStoreState, "directoriesByPath" | "queriesByPath" | "itemsByPath">,
  key: string,
  stored: string,
): string | null {
  const placement = disclosurePlacement(key);
  if (placement?.hostKind === "directory") {
    const entry = state.directoriesByPath[placement.hostPath]?.entries.find(
      (candidate) => candidate.path === placement.path,
    );
    if (entry) return entry.entryKind === "symlink" ? entry.target?.path ?? null : entry.path;
    if (state.directoriesByPath[placement.hostPath]) return null;
  } else if (placement?.hostKind === "query") {
    const query = state.queriesByPath[placement.hostPath];
    if (query && !query.items.some((item) => item.path === placement.path)) return null;
  }
  const item = state.itemsByPath[stored];
  return item?.entryKind === "symlink" ? item.targetPath : stored;
}

function expandedRowsWithHostListing(
  expandedRows: Record<string, string>,
  hostPath: string,
  directory: OriDirectory,
): Record<string, string> {
  return Object.fromEntries(Object.entries(expandedRows).map(([key, path]) => {
    const placement = disclosurePlacement(key);
    if (placement?.hostKind !== "directory" || placement.hostPath !== hostPath) return [key, path];
    const entry = directory.entries.find((candidate) => candidate.path === placement.path);
    return [key, entry?.target?.path ?? path];
  }));
}

function remapClientRowKey(key: string, oldPath: string, newPath: string): string {
  if (!oldPath) return key;
  const escaped = oldPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matcher = new RegExp(`(^|:)${escaped}(?=$|/|:)`, "g");
  return key.replace(matcher, (_match, separator: string) => `${separator}${newPath}`);
}

function isConnectionFailure(message: string): boolean {
  return /fetch failed|failed to fetch|network|connect(?:ion)? (?:failed|lost|refused)|unreachable|timed out/i.test(message);
}

function isPathInSubtree(path: string, rootPath: string): boolean {
  return path === rootPath || path.startsWith(`${rootPath}/`);
}

function isPathInAnySubtree(path: string, rootPaths: string[]): boolean {
  return rootPaths.some((rootPath) => isPathInSubtree(path, rootPath));
}

function remapNavigationLocation(
  location: NavigationLocation,
  oldPath: string,
  newPath: string,
): NavigationLocation {
  return {
    path: remapPathPrefix(location.path, oldPath, newPath),
    focusKey: location.focusKey ? remapClientRowKey(location.focusKey, oldPath, newPath) : null,
    zoomStack: remapZoomStack(location.zoomStack, oldPath, newPath),
    routeLevels: location.routeLevels.map((level) => ({
      ...level,
      label:
        !level.crossedSymlink && level.path === oldPath
          ? newPath.split("/").at(-1) ?? level.label
          : level.label,
      path: remapPathPrefix(level.path, oldPath, newPath),
    })),
  };
}

function remapZoomStack(
  zoomStack: DirectoryZoom[],
  oldPath: string,
  newPath: string,
): DirectoryZoom[] {
  return zoomStack.map((scope) => ({
    ...scope,
    directoryPath: remapPathPrefix(scope.directoryPath, oldPath, newPath),
    entryPath: remapPathPrefix(scope.entryPath, oldPath, newPath),
  }));
}

function enclosingZoomStack(
  zoomStack: DirectoryZoom[],
  entries: OriDirectory["entries"],
): DirectoryZoom[] {
  const scope = zoomStack.at(-1);
  const rest = zoomStack.slice(0, -1);
  if (!scope) return rest;
  const headingIndex = entries.findIndex((entry) => entry.path === scope.entryPath);
  for (let index = headingIndex - 1; index >= 0; index--) {
    const entry = entries[index]!;
    if (entry.rawText === null) continue;
    const parsed = parseDirectoryText(entry.rawText);
    if (parsed.kind !== "heading" || parsed.level >= scope.level) continue;
    const outer = rest.at(-1);
    if (outer?.directoryPath === scope.directoryPath && outer.entryPath === entry.path) return rest;
    return [
      ...rest,
      { directoryPath: scope.directoryPath, entryPath: entry.path, level: parsed.level, text: parsed.text },
    ];
  }
  return rest;
}

function omitPathSubtree<T>(
  record: Record<string, T>,
  rootPath: string,
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).filter(([path]) => !isPathInSubtree(path, rootPath)),
  );
}

function omitPathSubtrees<T>(
  record: Record<string, T>,
  rootPaths: string[],
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).filter(
      ([path]) => !isPathInAnySubtree(path, rootPaths),
    ),
  );
}

function omitQueriesForPath(
  record: Record<string, OriQuery>,
  rootPath: string,
): Record<string, OriQuery> {
  return Object.fromEntries(
    Object.entries(record).filter(
      ([path, query]) =>
        !isPathInSubtree(path, rootPath) &&
        !isPathInSubtree(query.query.path, rootPath) &&
        !query.items.some((item) => isPathInSubtree(item.path, rootPath)) &&
        !query.hiddenPaths.some((itemPath) =>
          isPathInSubtree(itemPath, rootPath),
        ),
    ),
  );
}

function omitQueriesForPaths(
  record: Record<string, OriQuery>,
  rootPaths: string[],
): Record<string, OriQuery> {
  return Object.fromEntries(
    Object.entries(record).filter(
      ([path, query]) =>
        !isPathInAnySubtree(path, rootPaths) &&
        !rootPaths.some((rootPath) =>
          isPathInSubtree(query.query.path, rootPath),
        ),
    ).map(([path, query]) => [path, {
      ...query,
      items: query.items.filter((item) => !isPathInAnySubtree(item.path, rootPaths)),
      children: query.children.filter((item) => !isPathInAnySubtree(item.path, rootPaths)),
      hiddenPaths: query.hiddenPaths.filter((path) => !isPathInAnySubtree(path, rootPaths)),
      filteredPaths: query.filteredPaths.filter((path) => !isPathInAnySubtree(path, rootPaths)),
    }]),
  );
}

function omitRowsForPathSubtrees(
  record: Record<string, string>,
  rootPaths: string[],
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(record).filter(
      ([, itemPath]) => !isPathInAnySubtree(itemPath, rootPaths),
    ),
  );
}

function omitRevealedFileRowsForPaths(
  record: Record<string, boolean>,
  expandedRows: Record<string, string>,
  rootPaths: string[],
): Record<string, boolean> {
  return Object.fromEntries(
    Object.entries(record).filter(([rowKey]) => {
      const path = expandedRows[rowKey];
      return path === undefined || !isPathInAnySubtree(path, rootPaths);
    }),
  );
}

function omitDirectoryRowsForPaths(
  record: Record<string, boolean>,
  rootPaths: string[],
): Record<string, boolean> {
  return Object.fromEntries(
    Object.entries(record).filter(
      ([key]) =>
        !rootPaths.some((rootPath) => {
          const prefix = `directory:${rootPath}`;
          return key.startsWith(`${prefix}:`) || key.startsWith(`${prefix}/`);
        }),
    ),
  );
}

function formatError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null) {
    // The SDK throws the response body, which routes shape as `{ error }`.
    const detail = Reflect.get(error, "error");
    if (typeof detail === "string") return detail;
  }
  return String(error);
}

function uncollapseMovedEntries(
  collapsedHeadings: Record<string, boolean>,
  directory: OriDirectory,
  directoryPath: string,
  entryPaths: string[],
): Record<string, boolean> {
  const moved = new Set(entryPaths);
  const headingStack: Array<{ key: string; path: string; level: number }> = [];
  const reveal = new Set<string>();
  for (const entry of directory.entries) {
    const presentation =
      entry.rawText !== null ? parseDirectoryText(entry.rawText) : null;
    if (presentation?.kind === "heading") {
      while (
        headingStack.length > 0 &&
        headingStack.at(-1)!.level >= presentation.level
      ) {
        headingStack.pop();
      }
    }
    for (const heading of headingStack) {
      if (collapsedHeadings[heading.key] && moved.has(entry.path) !== moved.has(heading.path)) reveal.add(heading.key);
    }
    if (presentation?.kind === "heading") {
      headingStack.push({
        key: `directory:${directoryPath}:entry:${entry.path}`,
        path: entry.path,
        level: presentation.level,
      });
    }
  }
  return reveal.size > 0
    ? omitKeys(collapsedHeadings, [...reveal])
    : collapsedHeadings;
}

function showingAll(page: OriCommentPage | undefined): boolean {
  return page !== undefined && page.limit > COMMENTS_SHOWN && page.limit >= page.total;
}

function omitKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _, ...remaining } = record;
  return remaining;
}

function omitKeys<T>(record: Record<string, T>, keys: string[]): Record<string, T> {
  const omitted = new Set(keys);
  return Object.fromEntries(
    Object.entries(record).filter(([key]) => !omitted.has(key)),
  );
}

type DirectoryEntry = OriDirectory["entries"][number];

function withoutEntries(directory: OriDirectory, paths: string[]): OriDirectory {
  const removed = new Set(paths);
  return {
    ...directory,
    entries: directory.entries.filter((entry) => !removed.has(entry.path)),
  };
}

/** Adds entries the listing lacks at the placement and refreshes the ones it already holds. */
function withEntriesInserted(
  directory: OriDirectory,
  entries: DirectoryEntry[],
  relativeTo: string | undefined,
  position: "top" | "above" | "below" | "end",
): OriDirectory {
  const fresh = new Map(entries.map((entry) => [entry.path, entry]));
  const present = new Set(directory.entries.map((entry) => entry.path));
  const added = entries.filter((entry) => !present.has(entry.path));
  return withEntriesMoved(
    { ...directory, entries: [...directory.entries.map((entry) => fresh.get(entry.path) ?? entry), ...added] },
    added.map((entry) => entry.path),
    relativeTo,
    position,
  );
}

/** Puts each entry in the slot of the entry whose path it replaces, keyed by old path. */
function withEntriesReplaced(
  directory: OriDirectory,
  entries: DirectoryEntry[],
  replaces: Record<string, string>,
): OriDirectory {
  const fresh = new Map(entries.map((entry) => [entry.path, entry]));
  return {
    ...directory,
    entries: directory.entries.flatMap((entry) => {
      const replacement = fresh.get(replaces[entry.path] ?? "");
      return replacement ? [replacement] : replaces[entry.path] === undefined ? [entry] : [];
    }),
  };
}

function withEntriesMoved(
  directory: OriDirectory,
  paths: string[],
  relativeTo: string | undefined,
  position: "top" | "above" | "below" | "end",
): OriDirectory {
  const moving = new Set(paths);
  const moved = directory.entries.filter((entry) => moving.has(entry.path));
  const remaining = directory.entries.filter((entry) => !moving.has(entry.path));
  const anchor = relativeTo === undefined
    ? -1
    : remaining.findIndex((entry) => entry.path === relativeTo);
  const index = position === "top"
    ? 0
    : position === "end" || anchor === -1
    ? remaining.length
    : position === "above"
      ? anchor
      : anchor + 1;
  remaining.splice(index, 0, ...moved);
  return { ...directory, entries: remaining };
}
