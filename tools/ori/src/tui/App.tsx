import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { type CommandId, commandSearchText } from "../client/commands";
import { saveLink, type Creation } from "../client/actions";
import { selectionEvent } from "../client/selection";
import type { LinkEdit } from "../client/fields";
import { createInteractionRecorder } from "../client/interaction-timing";
import { runClientCommands } from "../client/running-client";
import { startCommandUsage, type CommandSurface } from "../client/command-usage";
import {
  decodePasteBytes,
  stripAnsiSequences,
  type InputRenderable,
  type KeyEvent,
} from "@opentui/core";
import { stringifyKeySequence } from "@opentui/keymap";
import { useBindings, useKeymap } from "@opentui/keymap/react";
import {
  useKeyboard,
  usePaste,
  useRenderer,
  useTerminalDimensions,
} from "@opentui/react";
import {
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type SetStateAction,
} from "react";
import { useShallow } from "zustand/react/shallow";
import { LocationLine, fitRoute } from "./components/chrome/LocationLine";
import { StatusBar } from "./components/chrome/StatusBar";
import { MigrationsOverlay } from "./components/overlays/MigrationsOverlay";
import {
  CommandBar,
  type CommandOption,
} from "./components/overlays/CommandBar";
import { SlashCommandMenu } from "./components/overlays/SlashCommandMenu";
import { HelpOverlay, maxHelpOffset } from "./components/overlays/HelpOverlay";
import {
  ScheduleOverlay,
  type ScheduleValues,
} from "./components/overlays/ScheduleOverlay";
import { ReminderOverlay } from "./components/overlays/ReminderOverlay";
import { CalendarOverlay } from "./components/overlays/CalendarOverlay";
import { initialCalendarValues, type CalendarField, type CalendarValues } from "./lib/calendar";
import { isFlatLayout } from "../shared/layout";
import { remoteLinkName } from "../shared/remote-file";
import { blockTimeRange } from "../shared/calendar-event";
import { aboutChoices } from "../client/comments";
import type { LayerCount } from "../client/disclosure";
import { COMMENT_FORM_FIELDS, COMMENT_TAGS, CommentFormOverlay, type CommentFormField, type CommentFormValues } from "./components/overlays/CommentFormOverlay";
import { TrashOverlay } from "./components/overlays/TrashOverlay";
import {
  TodoBlockOverlay,
  type TodoBlockField,
  type TodoBlockValues,
} from "./components/overlays/TodoBlockOverlay";
import { FacetPickerOverlay } from "./components/overlays/FacetPickerOverlay";
import {
  addCustomPredicate,
  createFacetPickerState,
  cycleFacetRow,
  facetPickerRows,
  selectableFacetRows,
  type FacetPickerState,
} from "./lib/facet-picker";
import {
  ACTION_KEY_BINDINGS,
  actionKeyHint,
  actionLabel,
  expandToLayersActionId,
  actionIdForKey,
  availableActions,
  isHiddenAction,
  dispatchAction,
  KEY_SEQUENCE_TIMEOUT_MS,
  type ActionContext,
} from "./lib/actions";
import {
  buildRows,
  decorateRowsWithRails,
  detailFieldRowKey,
  openedItemRowKey,
  titleRowKey,
  fileLineRowKey,
} from "./lib/build-rows";
import type { IconTheme } from "./lib/icons";
import {
  multilineTextItems,
  splitTextAtCaret,
} from "../client/text-item-text";
import {
  enterTextItem,
  NAME_REQUIRED,
  renameContinuation,
  slashOptions,
  type Draft,
  type DraftPolicy,
  type DraftStep,
  type InsertionPoint,
  type RenameTarget,
} from "../client/drafts";
import * as composer from "../client/compose";
import { defaultDraftType, draftRule, renameTarget, type MovePlanRow } from "../client/view";
import {
  directoryTextItemDraftValue,
} from "./lib/directory-text-item-text";
import {
  buildRowNavigation,
  listSearchTargetKey,
  rowSearchText,
} from "./lib/list-navigation";
import {
  selectionRowsFor,
} from "./lib/selection";
import {
  captureInlineItemLinkInsertionPoint,
  insertInlineItemLink,
  type InlineItemLinkInsertionPoint,
} from "./lib/inline-item-link-editor";
import {
  OriStoreProvider,
  type OriBlankTextItemReplacementChoice,
  type OriBlankTextItemReplacementInput,
  type OriHydrateTarget,
  type OriStore,
  type OriStoreState,
  placedItem,
  useOriStore,
  useOriStoreApi,
} from "../client/store";
import { COLORS } from "./lib/theme";
import { actionTargetRows, type SelectionRow } from "../client/interaction";
import { replaceFileLines } from "./lib/file-lines";
import { fuzzyCommandOptions } from "./lib/command-options";
import { writeTerminalClipboard } from "./lib/clipboard";
import { parseReminderInput } from "./lib/reminder";
import { holdKeys } from "./lib/startup-keys";
import { isDefaultFilter, isQueryPredicate } from "../shared/filter";
import {
  agentMessageTarget,
  itemSessionTitle,
  displayTitle,
  isDirectoryItem,
  isTitledItem,
  hasLiveSession,
  parentItemPath,
  type CreatableItemType,
  type OriItem,
  type OriOpenCodeSessionSummary,
} from "../client/types";
import {
  isSelectableRow,
  physicalEntryPath,
  showsContentLines,
  type DraftRow,
  type PendingRow,
  type ItemRow,
  type OpenedItemRow,
  type OpenCodeSessionTarget,
  type OriRow,
} from "./lib/types";
import { ItemPage } from "./pages/ItemPage";
import {
  normalizeScheduleDate,
  statusLabel,
  TODO_SCHEDULE_FIELDS,
  TODO_STATUS_VALUES,
  type TodoSchedule,
  type TodoScheduleField,
} from "../shared/todo";

type Overlay =
  | { kind: "command"; query: string; selectedIndex: number }
  | { kind: "jump"; query: string; selectedIndex: number }
  | { kind: "slash-command"; query: string; selectedIndex: number }
  | { kind: "facet-picker"; picker: FacetPickerState }
  | {
      kind: "todo-status";
      paths: string[];
      currentStatus: string;
      query: string;
      selectedIndex: number;
    }
  | {
      kind: "todo-session-start";
      path: string;
      query: string;
      selectedIndex: number;
      choices: Array<{ serverId: string; agent: string }>;
      loading: boolean;
    }
  | {
      kind: "todo-schedule";
      paths: string[];
      values: ScheduleValues;
      activeField: TodoScheduleField;
      editing: boolean;
    }
  | {
      kind: "todo-reminder";
      path: string;
      value: string;
      editing: boolean;
    }
  | {
      kind: "todo-calendar";
      path: string;
      mode: "block" | "link";
      values: CalendarValues;
      activeField: CalendarField;
      error: string;
      saving: boolean;
    }
  | {
      kind: "todo-block";
      path: string;
      values: TodoBlockValues;
      activeField: TodoBlockField;
      editing: boolean;
      dirty: boolean;
      blockerId: string | null;
    }
  | {
      kind: "todo-input";
      mode: "comment-title" | "comment-body" | "description" | "next" | "links" | "link" | "url" | "review" | "agent-message";
      path: string;
      query: string;
      selectedIndex: number;
      /** The link being added or renamed, for the `link` mode. */
      link?: LinkEdit;
    }
  | {
      kind: "comment-form";
      path: string;
      values: CommentFormValues;
      aboutChoices: Array<{ name: string; label: string }>;
      activeField: CommentFormField;
      error: string;
      saving: boolean;
    }
  | {
      kind: "trash";
      selectedIndex: number;
      previewId: string | null;
      preview: NonNullable<Awaited<ReturnType<OriStoreState["previewTrash"]>>> | null;
      confirmingDelete: boolean;
      confirmationIndex: 0 | 1;
    }
  | {
      kind: "opencode-session-picker";
      target: OpenCodeSessionTarget;
      query: string;
      sessions: OriOpenCodeSessionSummary[];
      searching: boolean;
      selectedIndex: number;
    }
  | {
      kind: "item-picker";
      query: string;
      selectedIndex: number;
       mode: "directory";
       directoryPath: string;
      relativeTo?: string;
      position: "top" | "above" | "below" | "end";
    }
  | {
      kind: "item-picker";
      query: string;
      selectedIndex: number;
      mode: "symlink";
      parentPath: string;
      replaceEntryPath?: string;
      relativeRowKey?: string;
      relativeTo?: string;
      position: "top" | "above" | "below" | "end";
      depth: number;
    }
  | {
      kind: "item-picker";
      query: string;
      selectedIndex: number;
      mode: "blank-replacement-symlink";
      path: string;
      baseVersion: string;
      directoryPath: string;
    }
  | {
      kind: "item-picker";
      query: string;
      selectedIndex: number;
      mode: "move";
      paths: string[];
      rows?: MovePlanRow[];
    }
  | {
      kind: "item-picker";
      query: string;
      selectedIndex: number;
      mode: "move-and-leave-links";
      paths: string[];
    }
  | {
      kind: "item-picker";
      query: string;
      selectedIndex: number;
      mode: "symlink-in";
      paths: string[];
    }
  | {
      kind: "item-picker";
      query: string;
      selectedIndex: number;
      mode: "inline-link";
    }
  | {
      kind: "item-picker";
      query: string;
      selectedIndex: number;
      mode: "todo-blocker";
      path: string;
      values: TodoBlockValues;
      blockerId: string | null;
    }
  | { kind: "help"; offset: number }
  | { kind: "inline-links"; paths: string[]; selectedIndex: number }
  | { kind: "chooser"; title: string; choices: Array<{ label: string; run(): unknown }>; selectedIndex: number }
  | {
      kind: "search";
      query: string;
      originRowKey: string | null;
    }
  | null;

type ChoiceOverlay = Extract<
  Overlay,
  {
    kind:
      | "command"
      | "jump"
      | "todo-status"
      | "todo-session-start"
      | "todo-input"
      | "item-picker"
      | "opencode-session-picker"
      | "inline-links"
      | "chooser";
  }
>;

export type DraftState =
  | {
      kind: "detail-field";
      key: string;
      value: string;
      itemPath: string;
      field: "query" | "sort" | "group";
      replacedRowKey: string;
      depth: number;
    }
  | {
      kind: "new";
      key: string;
      value: string;
      depth: number;
      draft: Draft;
      relativeRowKey?: string;
    }
  | {
      kind: "directory-text-item";
      key: string;
      value: string;
      directoryPath: string;
      relativeRowKey?: string;
      editEntryPath: string;
      baseValue: string;
      baseHash: string;
      depth: number;
    }
  | {
      kind: "rename";
      key: string;
      value: string;
      baseValue: string;
      path: string;
      itemType: CreatableItemType;
      field: "title" | "name";
      replacedRowKey: string;
      depth: number;
      target: RenameTarget;
    }
  | {
      kind: "file-line";
      key: string;
      value: string;
      filePath: string;
      contentHash: string;
      baseValue: string;
      lineIndex: number;
      edit: boolean;
      replacedRowKey: string;
      keyScope: string;
      lineNumberWidth: number;
      depth: number;
    };

/** Long enough to swallow a fast typist's keystrokes, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 15;
const CHANGE_POLL_MS = 500;
const RUNNING_CLIENT_REPORT_MS = 2_000;

export type DraftType = "text" | "todo" | "folder" | "file" | "md";

/** An empty line survives only an explicit Escape on a text draft in the TUI (editing.md TUI profile, EDT-06). */
const draftPolicy = (state: { layout: Parameters<typeof isFlatLayout>[0] }): DraftPolicy => ({ flat: isFlatLayout(state.layout) });

/** What compose tracks of an editor of an existing row: the row it is in place of, and the text it started from. */
const editOf = (draft: DraftState | null): Omit<composer.Edit, "page"> | null =>
  draft?.kind === "directory-text-item"
    ? { key: draft.relativeRowKey ?? directoryEntryRowKey(draft.directoryPath, draft.editEntryPath), path: draft.editEntryPath, text: draft.baseValue, textItem: true }
    : draft?.kind === "rename"
      ? { key: draft.replacedRowKey, path: draft.path, text: draft.baseValue, textItem: false }
      : null;

const newDraftState = (draft: Draft, relativeRowKey?: string): DraftState => ({ kind: "new", key: draft.id, value: draft.text, depth: draft.depth, draft, relativeRowKey });

/** A text draft or text item editor, where text keys such as `/` and `@` compose. */
const isTextDraft = (draft: DraftState | null) =>
  draft?.kind === "directory-text-item" || (draft?.kind === "new" && draft.draft.type === "text");
const DRAFT_TYPES: DraftType[] = [
  "text",
  "todo",
  "folder",
  "file",
  "md",
];

export function App({
  store,
  target,
  iconTheme = "unicode",
  basePath,
  clipboardScope = "",
  onReady,
  onShutdownBarrier,
}: {
  store: OriStore;
  target?: OriHydrateTarget;
  iconTheme?: IconTheme;
  basePath?: string;
  clipboardScope?: string;
  onReady?(): void;
  onShutdownBarrier(wait: () => Promise<void>): void;
}) {
  return (
    <OriStoreProvider store={store}>
      <OriSurface
        target={target}
        iconTheme={iconTheme}
        basePath={basePath}
        clipboardScope={clipboardScope}
        onReady={onReady}
        onShutdownBarrier={onShutdownBarrier}
      />
    </OriStoreProvider>
  );
}

function OriSurface({
  target,
  iconTheme,
  basePath,
  clipboardScope,
  onReady,
  onShutdownBarrier,
}: {
  target?: OriHydrateTarget;
  iconTheme: IconTheme;
  basePath?: string;
  clipboardScope: string;
  onReady?(): void;
  onShutdownBarrier(wait: () => Promise<void>): void;
}) {
  const renderer = useRenderer();
  const terminal = useTerminalDimensions();
  const keymap = useKeymap();
  const store = useOriStoreApi();
  const interactions = useMemo(
    () => createInteractionRecorder((summaries) => store.getState().reportInteractions("tui", summaries)),
    [store],
  );
  useEffect(() => {
    const onFrame = () => interactions.frame();
    renderer.on("frame", onFrame);
    return () => {
      renderer.off("frame", onFrame);
      interactions.stop();
    };
  }, [renderer, interactions]);
  useEffect(() => startCommandUsage((summaries) => store.getState().reportCommandUsage("tui", summaries)), [store]);
  const rowState = useOriStore(
    useShallow((current) => ({
      collapsedHeadings: current.collapsedHeadings,
      contentByPath: current.contentByPath,
      currentPath: current.currentPath,
      directoriesByPath: current.directoriesByPath,
      expandedRows: current.expandedRows,
      expansionErrors: current.expansionErrors,
      expandedMetadataFields: current.expandedMetadataFields,
      revealedFileRows: current.revealedFileRows,
      indexStatus: current.indexStatus,
      indexDetailsExpanded: current.indexDetailsExpanded,
      itemsByPath: current.itemsByPath,
      layout: current.layout,
      collapsedMetadata: current.collapsedMetadata,
      queriesByPath: current.queriesByPath,
      queryRefreshingByPath: current.queryRefreshingByPath,
      queryErrorsByPath: current.queryErrorsByPath,
      revealedCollections: current.revealedCollections,
      showHidden: current.showHidden,
      zoomStack: current.zoomStack,
      pendingRemovals: current.pendingRemovals,
      groupings: current.groupings,
      commentsByPath: current.commentsByPath,
      commentByPath: current.commentByPath,
      routeLevels: current.routeLevels,
      config: current.config,
    })),
  );
  const openedKind = useOriStore((current) => {
    const item = current.itemsByPath[current.currentPath];
    if (!item || item.type === "error") return null;
    if (item.type === "comment") return "comment";
    return isDirectoryItem(item) ? "directory" : null;
  });
  // The opened page's Comments section, or the opened comment (COM-04, COM-07).
  useEffect(() => {
    if (openedKind === "comment") void store.getState().loadComment(rowState.currentPath);
    else if (openedKind === "directory" && rowState.zoomStack.length === 0) void store.getState().loadComments(rowState.currentPath);
  }, [openedKind, rowState.currentPath, rowState.zoomStack.length]);
  const viewState = useOriStore(
    useShallow((current) => ({
      error: current.error,
      migrations: current.migrations,
      migrationPrompt: current.migrationPrompt,
      migrationRunning: current.migrationRunning,
      runMigrations: current.runMigrations,
      hydrated: current.hydrated,
      historyNotice: current.historyNotice,
      undoSteps: current.undoSteps,
      redoSteps: current.redoSteps,
      trash: current.trash,
      loading: current.loading,
      routeLevels: current.routeLevels,
      searchLoading: current.searchLoading,
      filter:
        current.config && !isDefaultFilter(current.config.filter)
          ? current.config.filter
          : "",
      selectedRowKey: current.selectedRowKey,
      selectionHost: current.selectionHost,
      selectionRowKeys: current.selectionRowKeys,
      status: current.status,
    })),
  );
  const [overlay, setOverlayState] = useState<Overlay>(null);
  const overlayRef = useRef<Overlay>(null);
  const setOverlay = (next: SetStateAction<Overlay>) => {
    const value =
      typeof next === "function" ? next(overlayRef.current) : next;
    overlayRef.current = value;
    setOverlayState(value);
  };
  const [draft, setDraftState] = useState<DraftState | null>(null);
  const draftRef = useRef<DraftState | null>(null);
  const editSaves = useRef(new Set<Promise<void>>());
  const settleCreation = useRef<(id: string, path: string) => void>(() => {});
  const creating = useMemo((): composer.Creating => ({
    state: store.getState,
    created: (id, path) => settleCreation.current(id, path),
    failed: (error) => store.getState().setStatus(error),
  }), [store]);
  // ori-view places the page's drafts among its rows (`compose.rs`); a compose event builds them again.
  const composed = useSyncExternalStore(composer.subscribeCompose, composer.composeFrame);
  const [pendingPathSelection, setPendingPathSelection] = useState<string | null>(null);
  const baseRows = useMemo(
    () => buildRows(rowState, terminal.width),
    [rowState, terminal.width, composed],
  );
  const rows = useMemo(
    () => decorateRowsWithRails(withDraftRow(baseRows, draft)),
    [baseRows, draft],
  );
  const navigation = useMemo(() => buildRowNavigation(rows), [rows]);
  const contentPaths = rows.flatMap((row) => row.kind === "item" && showsContentLines(row) ? [row.item.path] : []).join("\n");
  useEffect(() => {
    if (contentPaths) for (const path of contentPaths.split("\n")) void store.getState().retryExpansion(path);
  }, [contentPaths, rowState.directoriesByPath]);
  const selectPathInRows = (
    candidateRows: OriRow[],
    path: string,
  ): boolean => {
    const rowPath = (row: OriRow): string | null =>
      row.kind === "opened-item" ? row.item.path || null : physicalEntryPath(row);
    const cursor = candidateRows.find((row) => rowPath(row) === path);
    if (!cursor) return false;
    store.getState().placeCursor(cursor.key);
    return true;
  };
  const selectPathNow = (target: string) => {
    const current = store.getState();
    const liveRows = decorateRowsWithRails(
      withDraftRow(buildRows(current, terminal.width), draftRef.current),
    );
    if (overlayRef.current?.kind === "trash" || !selectPathInRows(liveRows, target)) {
      setPendingPathSelection(target);
    }
  };
  const rowsRef = useRef<OriRow[]>(rows);
  const navigationRef = useRef(navigation);
  const previousRowsRef = useRef<OriRow[]>(rows);
  const lastListSearch = useRef("");
  const listSearchQueryRef = useRef("");
  const draftFocusedKey = useRef<string | null>(null);
  // Keys that arrive while a draft commits, or before its input has focus, wait
  // for it and then run against the settled draft, instead of being typed into
  // a draft that is closing or lost before the input exists.
  const draftKeys = useRef<ReturnType<typeof holdKeys> | null>(null);
  const draftCommitInFlight = useMemo(() => {
    let inFlight = false;
    return {
      get current() {
        return inFlight;
      },
      set current(value: boolean) {
        inFlight = value;
        if (!value) queueMicrotask(() => draftKeys.current?.flush());
      },
    };
  }, []);
  useEffect(() => {
    const gate = holdKeys(renderer, () => {
      const active = draftRef.current;
      return (
        draftCommitInFlight.current ||
        (active !== null && overlayRef.current === null && draftFocusedKey.current !== active.key)
      );
    });
    draftKeys.current = gate;
    return () => {
      draftKeys.current = null;
      gate.dispose();
    };
  }, [renderer, draftCommitInFlight]);
  const shuttingDown = useRef(false);
  const activeTasks = useRef(new Set<Promise<void>>());
  const runActionRef = useRef<(id: CommandId) => void>(() => {});
  const scheduleCommitInFlight = useRef(false);

  const trackTask = (task: Promise<unknown>): Promise<void> => {
    let tracked: Promise<void>;
    tracked = task
      .then(() => undefined, (error: unknown) => {
        store.getState().setStatus(
          error instanceof Error ? error.message : String(error),
        );
      })
      .finally(() => activeTasks.current.delete(tracked));
    activeTasks.current.add(tracked);
    return tracked;
  };
  const runTracked = (run: () => unknown): void => {
    if (shuttingDown.current) return;
    void trackTask(Promise.resolve().then(run));
  };
  const waitForActiveTasks = useCallback(async () => {
    shuttingDown.current = true;
    while (activeTasks.current.size > 0) {
      await Promise.all([...activeTasks.current]);
    }
  }, []);

  useEffect(() => {
    onShutdownBarrier(waitForActiveTasks);
    return () => {
      shuttingDown.current = true;
    };
  }, [onShutdownBarrier, waitForActiveTasks]);
  const scheduleEditorValuesRef = useRef<ScheduleValues | null>(null);
  const scheduleEditorActiveFieldRef = useRef<TodoScheduleField>("from");
  const reminderCommitInFlight = useRef(false);
  const calendarCommitInFlight = useRef(false);
  const reminderEditorValueRef = useRef<string | null>(null);
  const blockCommitInFlight = useRef(false);
  const blockEditorValuesRef = useRef<TodoBlockValues | null>(null);
  const blockEditorActiveFieldRef = useRef<TodoBlockField>("reason");
  const openCodeSearchSequence = useRef(0);
  const draftInputRef = useRef<InputRenderable>(null);
  const draftCaretOffsetRef = useRef<number | null>(null);
  const inlineLinkInsertionPointRef = useRef<InlineItemLinkInsertionPoint | null>(
    null,
  );
  // Key handlers read the draft text from here, not from state: several
  // keystrokes can arrive in a single read of stdin, and React has not
  // re-rendered between them, so the state a handler closes over can be a
  // keystroke behind what the user has typed. setDraft and setDraftValue keep
  // this in lockstep so it is always the live value.
  const draftValueRef = useRef("");
  const setDraft = (next: DraftState | null, caretOffset?: number) => {
    const [left, opened] = [editOf(draftRef.current), editOf(next)];
    if (left && left.key !== opened?.key) composer.cancelEdit(left.key);
    if (opened && opened.key !== left?.key) composer.startEdit({ page: store.getState().currentPath, ...opened });
    draftRef.current = next;
    draftValueRef.current = next?.value ?? "";
    draftCaretOffsetRef.current =
      next && caretOffset !== undefined ? caretOffset : null;
    setDraftState(next);
  };
  useEffect(() => {
    // Removing the last live input pauses OpenTUI and cancels its queued frame.
    // Request the settled draft frame after that commit's cleanup finishes.
    queueMicrotask(() => renderer.requestRender());
  }, [draft?.key, renderer]);
  rowsRef.current = rows;
  navigationRef.current = navigation;

  useEffect(() => {
    if (!draft || overlay) return;
    const input = draftInputRef.current;
    input?.focus();
    if (input && draftCaretOffsetRef.current !== null) {
      input.cursorOffset = draftCaretOffsetRef.current;
      draftCaretOffsetRef.current = null;
    }
    draftFocusedKey.current = draft.key;
    draftKeys.current?.flush();
  }, [draft?.key, overlay]);

  useEffect(() => {
    if (!store.getState().hydrated) {
      runTracked(() => store.getState().hydrate(target));
    }
  }, [target, store]);

  useEffect(() => {
    if (!viewState.hydrated) return;
    const poll = () => {
      if (shuttingDown.current || draftRef.current || draftCommitInFlight.current) return;
      runTracked(() => store.getState().pollChanges());
    };
    const timer = setInterval(poll, CHANGE_POLL_MS);
    return () => clearInterval(timer);
  }, [viewState.hydrated, store]);

  // Tells agents which view this TUI shows and carries out what they ask of it (NAV-16), never under an open editor (NAV-12).
  const lastKeyAt = useRef(Date.now());
  useEffect(() => {
    if (!viewState.hydrated) return;
    const id = randomUUID();
    const device = `TUI on ${hostname()}`;
    const report = async () => {
      if (shuttingDown.current || draftRef.current || draftCommitInFlight.current) return;
      const send = () => store.getState().reportRunningClient({ id, kind: "tui", device, inView: true, inUse: Date.now() - lastKeyAt.current < RUNNING_CLIENT_REPORT_MS }).catch(() => []);
      const commands = await send();
      if (!commands.length || draftRef.current) return;
      await runClientCommands(commands, { open: ({ path }) => store.getState().open(path) });
      await send();
    };
    const timer = setInterval(() => runTracked(report), RUNNING_CLIENT_REPORT_MS);
    return () => clearInterval(timer);
  }, [viewState.hydrated, store]);

  useEffect(() => {
    if (!viewState.hydrated) return;
    runTracked(() => store.getState().refreshIndexStatus());
    const timer = setInterval(() => {
      if (!shuttingDown.current) runTracked(() => store.getState().refreshIndexStatus());
    }, 5_000);
    return () => clearInterval(timer);
  }, [viewState.hydrated, store]);

  const liveLinkCount = useMemo(
    () =>
      Object.values(rowState.itemsByPath).filter(hasLiveSession).length,
    [rowState.itemsByPath],
  );
  useEffect(() => {
    if (!viewState.hydrated || liveLinkCount === 0) return;
    const timer = setInterval(() => {
      if (!shuttingDown.current) runTracked(() => store.getState().refreshLiveItems());
    }, 5_000);
    return () => clearInterval(timer);
  }, [liveLinkCount, viewState.hydrated, store]);

  useEffect(() => {
    if (overlay?.kind === "trash") return;
    const previousRows = previousRowsRef.current;
    if (pendingPathSelection) {
      if (selectPathInRows(rows, pendingPathSelection)) {
        setPendingPathSelection(null);
        previousRowsRef.current = rows;
        return;
      }
    }
    const current = store.getState();
    const currentItem = current.itemsByPath[current.currentPath];
    const locationKey = currentItem ? openedItemRowKey(currentItem.path) : null;
    const locationWasInitiallySelected =
      current.selectedRowKey === locationKey &&
      !previousRows.some((row) => row.key !== locationKey && isSelectableRow(row)) &&
      rows.some((row) => row.key !== locationKey && isSelectableRow(row));
    if (locationWasInitiallySelected) {
      current.selectRow(initialSelectionRow(rows, current.zoomStack.length > 0)?.key ?? null);
      previousRowsRef.current = rows;
      return;
    }
    const focused = rows.find(
      (row) => row.key === current.selectedRowKey,
    );
    if (current.selectedRowKey && focused) {
      previousRowsRef.current = rows;
      return;
    }
    const replacement = current.selectedRowKey
      ? selectionFallbackKey(
          previousRows,
          rows,
          current.selectedRowKey,
          current.zoomStack.length > 0,
        )
      : null;
     const first = initialSelectionRow(rows, current.zoomStack.length > 0);
    current.placeCursor(replacement ?? first?.key ?? null);
    previousRowsRef.current = rows;
  }, [overlay?.kind, pendingPathSelection, rows, store]);

  useEffect(() => {
    if (viewState.hydrated) onReady?.();
  }, [viewState.hydrated]);

  // Coalesce keys from one input burst without spending the interaction budget
  // waiting to search. Clearing immediately invalidates older results.
  const searchDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSearch = (query: string) => {
    if (searchDebounce.current) clearTimeout(searchDebounce.current);
    searchDebounce.current = null;
    if (!query) {
      runTracked(() => store.getState().search(""));
      return;
    }
    searchDebounce.current = setTimeout(() => {
      searchDebounce.current = null;
      runTracked(() => store.getState().search(query));
    }, SEARCH_DEBOUNCE_MS);
  };
  useEffect(
    () => () => {
      if (searchDebounce.current) clearTimeout(searchDebounce.current);
    },
    [],
  );

  const editDirectoryTextItem = async (
    input: Parameters<ActionContext["editDirectoryTextItem"]>[0],
  ): Promise<void> => {
    const content = await store.getState().readTextVersion(input.entryPath);
    if (!content || content.body === null || content.truncated || !content.contentHash) {
      store.getState().setStatus(`Cannot verify /${input.entryPath} before editing`);
      return;
    }
    const key = `draft:directory-edit:${input.directoryPath}:${input.entryPath}`;
    const value = content.body.replace(/\r\n?/g, "\n").replace(/\n$/, "");
    setDraft({
      kind: "directory-text-item",
      key,
      value,
      directoryPath: input.directoryPath,
      relativeRowKey: input.rowKey,
      editEntryPath: input.entryPath,
      baseValue: value,
      baseHash: content.contentHash,
      depth: input.depth,
    });
    store.getState().selectRow(key);
    store.getState().setStatus("Editing directory text entry");
  };

  const searchList = (
    navigation: ReturnType<typeof buildRowNavigation>,
    origin: string | null,
    query: string,
    direction: -1 | 1,
  ) => {
    const current = store.getState();
    return listSearchTargetKey(navigation, origin, query, direction, (row) =>
      row.kind === "opened-item"
        ? fitRoute(basePath ?? "", current.routeLevels, current.zoomStack, Math.max(1, terminal.width - 2))
        : rowSearchText(row, iconTheme),
    );
  };

  const makeContext = (): ActionContext => {
    const current = store.getState();
    const currentRows = decorateRowsWithRails(
      withDraftRow(buildRows(current, terminal.width), draftRef.current),
    );
    const currentNavigation = buildRowNavigation(currentRows);
    const effectiveSelectedRowKey =
      current.selectedRowKey ??
      initialSelectionRow(currentRows, current.zoomStack.length > 0)?.key ??
      null;
    const focusedIndex = effectiveSelectedRowKey === null
      ? undefined
      : currentNavigation.selectableIndexByKey.get(effectiveSelectedRowKey);
    const focusedRow = focusedIndex === undefined
      ? null
      : currentNavigation.selectableRows[focusedIndex] ?? null;
    const selectionRows = [
      ...selectionRowsFor(currentNavigation.selectableRows, current),
      ...(overlayRef.current?.kind === "trash"
        ? selectionRowsForTrash(current.trash)
        : []),
    ];
    const selected = current.selectedRows(selectionRows);
    const selectedRows = actionTargetRows(currentNavigation.selectableRows, selected, focusedRow);
    const selectionActive = selected.some((row) => currentNavigation.selectableIndexByKey.has(row.key));
    return {
      store,
      state: current,
      rows: currentRows,
      navigation: currentNavigation,
      focusedRow,
      selectedRows,
      selectionRows,
      selectionActive,
      clipboardScope,
      renderer,
      viewportHeight: Math.max(1, terminal.height - 2),
      editingDirectoryTextItem: isTextDraft(draft),
      editingInline: draft !== null,
      runAction: (id) => dispatchCurrentAction(id, "tui.command-bar"),
      openCommandBar: (query = "") => {
        setOverlay({ kind: "command", query, selectedIndex: 0 });
      },
      openFacetPicker: (mode) => {
        const config = current.config;
        if (!config) return;
        const query =
          mode === "query" ? current.queriesByPath[current.currentPath] : null;
        if (mode === "query" ? !query : !current.workspaceSettingsPath) return;
        current.setStatus("Loading facets");
        runTracked(() => current
          .readFacets(mode === "hidden" ? "all" : "view")
          .then((facets) => {
            setOverlay({
              kind: "facet-picker",
              picker: query
                ? createFacetPickerState(mode, facets, query.expression, query.query.path)
                : createFacetPickerState(mode, facets, config[mode === "query" ? "filter" : mode]),
            });
            store.getState().setStatus(
              mode === "hidden"
                ? "Configure hidden items"
                : mode === "filter"
                  ? "Configure filter"
                  : "Edit query",
            );
          })
          .catch((error: unknown) => {
            store
              .getState()
              .setStatus(error instanceof Error ? error.message : String(error));
          }));
      },
      openJumpBar: () => {
        requestSearch("");
        setOverlay({ kind: "jump", query: "", selectedIndex: 0 });
      },
      openTrash: async () => {
        current.setStatus("Loading Trash");
        const trash = await current.loadTrash();
        if (!trash) return;
        current.clearRowSelection();
        setOverlay({
          kind: "trash",
          selectedIndex: 0,
          previewId: null,
          preview: null,
          confirmingDelete: false,
          confirmationIndex: 0,
        });
        const first = trash.entries[0];
        current.selectRow(first ? `trash:${first.id}` : null);
        current.setStatus(`Trash · ${trash.entries.length} entries`);
      },
      openListSearch: () => {
        listSearchQueryRef.current = "";
        setOverlay({
          kind: "search",
          query: "",
          originRowKey: current.selectedRowKey,
        });
      },
      repeatListSearch: (direction) => {
        const query = lastListSearch.current;
        if (!query) {
          current.setStatus("No previous list search");
          return;
        }
        const key = searchList(
          currentNavigation,
          current.selectedRowKey,
          query,
          direction,
        );
        if (key) {
          current.selectRow(key);
          current.setStatus(`/${query}`);
        } else {
          current.setStatus(`Pattern not found: ${query}`);
        }
      },
      openHelp: () => setOverlay({ kind: "help", offset: 0 }),
      openInlineLinkChooser: (paths) =>
        setOverlay({ kind: "inline-links", paths, selectedIndex: 0 }),
      openChooser: (title, choices) =>
        setOverlay({ kind: "chooser", title, choices, selectedIndex: 0 }),
      openInlineItemPicker: () => {
        requestSearch("");
        setOverlay({
          kind: "item-picker",
          mode: "inline-link",
          query: "",
          selectedIndex: 0,
        });
        current.setStatus("Pick an item to link");
      },
      openStatusPicker: (paths, currentStatus) => {
        setOverlay({
          kind: "todo-status",
          paths,
          currentStatus,
          query: "",
          selectedIndex: Math.max(
            0,
            TODO_STATUS_VALUES.findIndex(
              (status) => status === currentStatus.toLowerCase(),
            ),
          ),
        });
        current.setStatus(`Set status for ${todosLabel(paths)}`);
      },
      openScheduleEditor: (input) => {
        const values = scheduleValues(input.schedule);
        scheduleEditorValuesRef.current = values;
        scheduleEditorActiveFieldRef.current = "from";
        setOverlay({
          kind: "todo-schedule",
          paths: input.paths,
          values,
          activeField: "from",
          editing: false,
        });
        current.setStatus(`Editing schedule for ${todosLabel(input.paths)}`);
      },
      openCalendarEditor: (path, mode) => {
        setOverlay({ kind: "todo-calendar", path, mode, values: initialCalendarValues(), activeField: mode === "link" ? "event" : "date", error: "", saving: false });
      },
      openReminderEditor: (input) => {
        const value = input.reminder?.at ?? "";
        reminderEditorValueRef.current = value;
        setOverlay({
          kind: "todo-reminder",
          path: input.path,
          value,
          editing: false,
        });
        current.setStatus(`Editing reminder for /${input.path}`);
      },
      openTodoBlockEditor: ({ path, reason, blockerId, blockerLabel }) => {
        const values = { reason, by: blockerLabel === "(not set)" ? "" : blockerLabel };
        blockEditorValuesRef.current = values;
        blockEditorActiveFieldRef.current = "reason";
        setOverlay({
          kind: "todo-block",
          path,
          values,
          activeField: "reason",
          editing: false,
          dirty: false,
          blockerId,
        });
        current.setStatus(`Editing blocker for /${path}`);
      },
      openDescriptionInput: (path, description) => {
        setOverlay({
          kind: "todo-input",
          mode: "description",
          path,
          query: description,
          selectedIndex: 0,
        });
        current.setStatus(`Edit description for /${path}`);
      },
      openNextInput: (path, value) => {
        setOverlay({ kind: "todo-input", mode: "next", path, query: value, selectedIndex: 0 });
        current.setStatus(`Edit next action for /${path}`);
      },
      openAgentMessageInput: (path) => {
        setOverlay({ kind: "todo-input", mode: "agent-message", path, query: "", selectedIndex: 0 });
        current.setStatus(`Message the agent of /${path}`);
      },
      openLinksInput: (path, value) => {
        setOverlay({ kind: "todo-input", mode: "links", path, query: value, selectedIndex: 0 });
        current.setStatus(`Edit links for /${path}`);
      },
      openLinkInput: (edit) => {
        setOverlay({ kind: "todo-input", mode: "link", path: edit.item.path, query: edit.value, selectedIndex: 0, link: edit });
        current.setStatus(`${edit.replace ? "Edit" : "Add"} link for /${edit.item.path}`);
      },
      openUrlInput: (path, url) => {
        setOverlay({ kind: "todo-input", mode: "url", path, query: url, selectedIndex: 0 });
        current.setStatus(`Edit URL for /${path}`);
      },
      openReviewInput: (path, ask) => {
        setOverlay({ kind: "todo-input", mode: "review", path, query: ask, selectedIndex: 0 });
        current.setStatus(`Edit review ask for /${path}`);
      },
      openMovePicker: (paths, rows) => {
        requestSearch("");
        setOverlay({
          kind: "item-picker",
          mode: "move",
          query: "",
          selectedIndex: 0,
          paths,
          rows,
        });
        current.setStatus(
          paths.length === 1
            ? `Move /${paths[0]}`
            : `Move ${paths.length} items`,
        );
      },
      openMoveAndLeaveLinksPicker: (paths) => {
        requestSearch("");
        setOverlay({
          kind: "item-picker",
          mode: "move-and-leave-links",
          query: "",
          selectedIndex: 0,
          paths,
        });
        current.setStatus(
          paths.length === 1
            ? `Move /${paths[0]} and replace with symlink`
            : `Move ${paths.length} items and replace with symlinks`,
        );
      },
      openSymlinkInPicker: (paths) => {
        requestSearch("");
        setOverlay({
          kind: "item-picker",
          mode: "symlink-in",
          query: "",
          selectedIndex: 0,
          paths,
        });
        current.setStatus("Choose a directory to add links in");
      },
      openCommentForm: ({ path, about }) => {
        const form: Extract<Overlay, { kind: "comment-form" }> = {
          kind: "comment-form",
          path,
          values: { summary: "", body: "", tag: "", about: about ?? "" },
          aboutChoices: [],
          activeField: "summary",
          error: "",
          saving: false,
        };
        setOverlay(form);
        current.setStatus(`Add comment to /${path}`);
        void current.readDirectory(path).then((listing) => {
          const choices = aboutChoices(listing, about);
          setOverlay((open) => open?.kind === "comment-form" && open.path === path ? { ...open, aboutChoices: choices } : open);
        });
      },
      openCommentInput: (path, field, value) => {
        setOverlay({ kind: "todo-input", mode: field === "title" ? "comment-title" : "comment-body", path, query: value, selectedIndex: 0 });
        current.setStatus(`Edit comment ${field}`);
      },
      retryCreation: (id) => composer.retryCreation(id, creating),
      startDraft: ({ relativeRowKey, ...point }, type, text = "") => {
        const draft = openDraft(point, type ?? defaultDraftType(store.getState(), point.placement.directoryPath, text), text);
        setDraft(newDraftState(draft, relativeRowKey), text.length);
        current.selectRow(draft.id);
        current.setStatus(draft.type === "text" ? "New text item" : `New ${draft.type}`);
      },
      startRename: (row) => {
        const placementPath =
          row.kind === "item" &&
          row.symlink &&
            row.item.type !== "todo"
            ? row.entryPath
            : undefined;
        const path = placementPath ?? row.item.path;
        const editsName = Boolean(placementPath) ||
          row.item.type !== "todo";
        const key = `draft:rename:${path}`;
        const value = placementPath
          ? placementPath.split("/").at(-1) ?? placementPath
          : editsName
            ? remoteLinkName(row.item.name, row.item.link?.uri)
            : renameValue(row.item);
        setDraft({
          kind: "rename",
          key,
          value,
          baseValue: value,
          path,
          itemType: placementPath ? "symlink" : creatableType(row.item.type),
          field: editsName ? "name" : "title",
          replacedRowKey: row.key,
          depth: row.depth,
          target: { path, type: row.item.type, ...(row.kind === "item" ? renameTarget(store.getState(), row.key) : { point: null }) },
        });
        current.selectRow(key);
        current.setStatus(`Rename /${row.item.path}`);
      },
      editDirectoryTextItem,
      editDetailField: (row) => {
        const key = `draft:detail:${row.itemPath}:${row.field}`;
        setDraft({
          kind: "detail-field",
          key,
          value: row.value,
          itemPath: row.itemPath,
          field: row.field,
          replacedRowKey: row.key,
          depth: row.depth,
        });
        current.selectRow(key);
        current.setStatus(`Editing ${row.field}`);
      },
      startFileLine: (input) => {
        const key = `draft:file-line:${input.filePath}:${input.lineIndex}:${Date.now()}`;
        setDraft({
          kind: "file-line",
          key,
          value: input.value,
          baseValue: input.value,
          filePath: input.filePath,
          contentHash: input.contentHash,
          lineIndex: input.lineIndex,
          edit: input.edit,
          replacedRowKey: input.rowKey,
          keyScope: input.keyScope,
          lineNumberWidth: input.lineNumberWidth,
          depth: input.depth,
        });
        current.selectRow(key);
        current.setStatus(input.edit ? "Editing file line" : "New file line");
      },
      openItemPicker: (input) => {
        requestSearch("");
        setOverlay({
          kind: "item-picker",
          mode: "directory",
          query: "",
          selectedIndex: 0,
          ...input,
        });
        current.setStatus("Pick an item to insert");
      },
      openTodoSessionStarter: (path) => {
        setOverlay({
          kind: "todo-session-start",
          path,
          query: "",
          selectedIndex: 0,
          choices: [],
          loading: true,
        });
        current.setStatus(`Choose an agent for /${path}`);
        runTracked(() => requestOpenCodeAgents(path));
      },
      openOpenCodeSessionPicker: (target) => {
        setOverlay({
          kind: "opencode-session-picker",
          target,
          query: "",
          sessions: [],
          searching: true,
          selectedIndex: 0,
        });
        current.setStatus(
          target.kind === "todo"
            ? `Choose a session for /${target.todoPath}`
            : target.kind === "blank-replacement"
              ? "Choose an OpenCode session for blank text item replacement"
            : "Search OpenCode sessions",
        );
        runTracked(() => requestOpenCodeSessions("", target));
      },
      selectPath: (path) => selectPathNow(path),
      quit: () => renderer.destroy(),
    };
  };

  /** Opens a creation draft in ori-view's compose, which places it among the page's rows. */
  const openDraft = (point: InsertionPoint, type: Draft["type"], text = "", extra: { replacesTextItem?: Draft["replacesTextItem"] } = {}): Draft =>
    composer.startDraft(store.getState().currentPath, { ...point.placement, depth: point.depth, type, text }, draftPolicy(store.getState()), creating, extra).draft;

  /** Brings compose's open draft up to the input's text, which other routes than typing can change. */
  const syncDraftText = () => {
    if (composer.composeState().open?.draft.text !== draftValueRef.current) composer.typeDraft(draftValueRef.current);
  };

  /** Shows a creation draft an event changed, with the input's text and caret following it. */
  const showNewDraft = (next: Draft, relativeRowKey: string | undefined, caret: number) => {
    setDraft(newDraftState(next, relativeRowKey), caret);
    if (draftInputRef.current) {
      draftInputRef.current.value = next.text;
      draftInputRef.current.cursorOffset = caret;
    }
  };

  const changeDraftTypeValue = (type: DraftType, value: string) => {
    if (draft?.kind !== "new") return;
    const text = type === "text" ? value : value.replace(/^#{1,6}\s+/, "");
    const retyped = composer.retypeDraft(type, text);
    if (retyped) showNewDraft(retyped, draft.relativeRowKey, text.length);
    store.getState().setStatus(`Draft changed to ${draftTypeLabel(type)}`);
  };

  const changeDraftType = (type: DraftType) =>
    changeDraftTypeValue(type, draftValueRef.current);

  const changeDraftHeading = (value = draftValueRef.current) => {
    const heading = draftRule<string>({ event: "turn-into", text: value, heading: true });
    if (draft?.kind === "new") {
      const retyped = composer.retypeDraft("text", heading);
      if (retyped) showNewDraft(retyped, draft.relativeRowKey, heading.length);
      store.getState().setStatus("Draft changed to heading");
      return;
    }
    if (draft?.kind !== "directory-text-item") return;
    setDraft({
      ...draft,
      value: heading,
    });
    if (draftInputRef.current) {
      draftInputRef.current.value = heading;
      draftInputRef.current.cursorOffset = heading.length;
    }
    store.getState().setStatus("Text item changed to heading");
  };

  const changeExistingTextItemText = (value: string) => {
    if (draft?.kind !== "directory-text-item") return;
    setDraft({
      ...draft,
      value,
    });
    if (draftInputRef.current) {
      draftInputRef.current.value = value;
      draftInputRef.current.cursorOffset = value.length;
    }
    store.getState().setStatus("Text item remains text");
  };

  const changeExistingTextItemType = (
    type: Extract<
      OriBlankTextItemReplacementChoice["type"],
      "todo" | "query" | "folder" | "file" | "md"
    >,
  ) => {
    const current = draftRef.current;
    if (current?.kind !== "directory-text-item") return;
    const rowKey = current.relativeRowKey ?? directoryEntryRowKey(current.directoryPath, current.editEntryPath);
    showNewDraft(openDraft({ placement: { directoryPath: current.directoryPath, relativeTo: current.editEntryPath, position: "above" }, depth: current.depth }, type, "", { replacesTextItem: { path: current.editEntryPath, expectedHash: current.baseHash, rowKey } }), rowKey, 0);
    store.getState().setStatus(
      `Replacing blank text item with ${blankReplacementLabel(type)}; enter a ${
        type === "folder" || type === "file" || type === "md" ? "name" : "title"
      }`,
    );
  };

  /** Opens the editor of a row again with the text whose save failed, unless another editor is open (the row shows the error). */
  const reopenEditor = (draft: DraftState, value: string) => {
    if (draftRef.current) return;
    setDraft({ ...draft, value }, value.length);
    store.getState().selectRow(draft.key);
  };

  /** Saves what a text item's editor left with, for the row that already shows it saving (ORI-217). */
  const saveEdit = (draft: Extract<DraftState, { kind: "directory-text-item" }>, text: string, expectedHash: string): Promise<void> => {
    const key = editOf(draft)!.key;
    const saving = (async () => {
      const saved = await store.getState().saveText({ path: draft.editEntryPath, body: text, expectedHash, kind: "text-item" });
      if (saved.ok) {
        composer.editSaved(store.getState().currentPath, key);
        return;
      }
      composer.editFailed(key, saved.message);
      reopenEditor(draft, text);
    })();
    editSaves.current.add(saving);
    void saving.finally(() => editSaves.current.delete(saving));
    return saving;
  };

  /** After a save that found newer stored text, the editor offers the conflict choices (EDT-08). */
  const conflictOptions = (): CommandOption[] => {
    const current = draftRef.current;
    const outcome = store.getState().lastSaveOutcome;
    if (current?.kind !== "directory-text-item" || outcome?.ok !== false || outcome.kind !== "conflict" || outcome.path !== current.editEntryPath) return [];
    const mine = draftValueRef.current;
    const stored = async () => {
      const latest = await store.getState().readTextVersion(current.editEntryPath);
      return latest?.contentHash ? { hash: latest.contentHash, text: (latest.body ?? "").replace(/\r\n?/g, "\n").replace(/\n$/, "") } : null;
    };
    return [
      { key: "conflict:reload", label: "Reload", description: "Discard my draft and show the stored text", run: async () => {
        const latest = await stored();
        if (!latest) return;
        const reloaded = { ...current, value: latest.text, baseValue: latest.text, baseHash: latest.hash };
        setDraft(reloaded, latest.text.length);
        composer.startEdit({ page: store.getState().currentPath, ...editOf(reloaded)! });
        store.getState().setStatus("Reloaded the stored text");
      } },
      { key: "conflict:replace", label: "Replace with mine", description: "Save my draft over the newer stored text", run: async () => {
        const latest = await stored();
        if (!latest) return;
        const key = editOf(current)!.key;
        composer.commitEdit(key, mine);
        setDraft(null);
        store.getState().selectRow(directoryEntryRowKey(current.directoryPath, current.editEntryPath));
        await saveEdit(current, mine, latest.hash);
      } },
      { key: "conflict:copy", label: "Copy my text", description: "Copy my draft to the clipboard", run: () => {
        writeTerminalClipboard(mine, undefined, clipboardScope);
        store.getState().setStatus("Copied my text");
      } },
    ];
  };

  const discardDraft = () => {
    const current = draftRef.current;
    if (!current) return;
    const rowKey = current.kind === "directory-text-item"
      ? directoryEntryRowKey(current.directoryPath, current.editEntryPath)
      : current.kind === "new"
        ? current.relativeRowKey ?? null
        : current.kind === "file-line"
          ? fileLineRowKey(current.keyScope, current.lineIndex)
          : current.kind === "rename"
            ? current.replacedRowKey
            : detailFieldRowKey(current.itemPath, current.field);
    if (current.kind === "new") composer.dropDraft();
    setDraft(null);
    store.getState().selectRow(rowKey);
    store.getState().setStatus(
      current.kind === "new" && current.draft.replacesTextItem
        ? "Replacement discarded; original text item kept"
        : "Draft discarded",
    );
  };

  /** Drops a failed creation's pending row; a replacement leaves its blank text item (EDT-09, NEW-05). */
  const discardCreation = (failed: PendingRow) => {
    void trackTask(composer.discardCreation(failed.key, creating));
    if (store.getState().selectedRowKey === failed.key) store.getState().selectRow(failed.replaces ? directoryEntryRowKey(failed.directoryPath, failed.replaces) : null);
    store.getState().setStatus(failed.replaces ? "Replacement discarded; original text item kept" : "Creation discarded");
  };

  const overlayOptions =
    overlay?.kind === "command"
      ? buildCommandOptions(
          overlay.query,
          makeContext(),
          [...buildDraftTypeOptions(draft, changeDraftType, discardDraft), ...conflictOptions(), ...failedCreationOptions(rows, store.getState().selectedRowKey, discardCreation)],
        )
      : overlay?.kind === "jump"
        ? buildJumpOptions(makeContext())
      : overlay?.kind === "todo-status"
        ? buildStatusOptions(overlay, store)
      : overlay?.kind === "todo-session-start"
        ? buildTodoSessionStartOptions(overlay, store)
      : overlay?.kind === "todo-input"
        ? buildTodoInputOptions(overlay, store, (target) => {
          setOverlay({ kind: "opencode-session-picker", target, query: "", sessions: [], searching: true, selectedIndex: 0 });
          runTracked(() => requestOpenCodeSessions("", target));
        })
      : overlay?.kind === "item-picker"
          ? buildItemPickerOptions(
              overlay,
              store,
               (item) => {
                 const current = draftRef.current;
                 if (overlay.mode !== "symlink" || current?.kind !== "new") return;
                 composer.retypeDraft("symlink", item.path);
                 composer.chooseDraft({ type: "symlink", targetPath: item.path }, item.path);
                 const step = composer.exitDraft(draftPolicy(store.getState()), creating);
                 if (step) runDraftStep(current, step);
                },
               async (replacement: OriBlankTextItemReplacementInput) => {
                 const item = await store
                   .getState()
                   .replaceBlankTextItem(replacement);
                 if (!item) return;
                 setDraft(null);
                 selectPathNow(item.path);
               },
               (item) => {
                const input = draftInputRef.current;
                const point = inlineLinkInsertionPointRef.current;
                 if (!input || !point || !isTextDraft(draft)) return;
                setDraftValue(insertInlineItemLink(input, item.path, point));
                inlineLinkInsertionPointRef.current = null;
                store.getState().setStatus(`Inserted link to /${item.path}`);
              },
               async (parentPath) => {
                if (
                  overlay.mode !== "move" &&
                  overlay.mode !== "move-and-leave-links"
                ) return false;
                if (overlay.mode === "move-and-leave-links") {
                  return await store.getState().moveAndLeaveLinks({
                    paths: overlay.paths,
                    parentPath,
                  }) !== null;
                }
                if (overlay.rows) return await store.getState().viewMove(overlay.rows, parentPath, { position: "end" });
                 return await store.getState().moveItems({
                  paths: overlay.paths,
                  parentPath,
                  position: "end",
                 }) !== null;
               },
               (item) => {
                 if (overlay.mode !== "todo-blocker") return;
                 const values = {
                   ...overlay.values,
                   by: item.path,
                 };
                 blockEditorValuesRef.current = values;
                 blockEditorActiveFieldRef.current = "by";
                 setOverlay({
                   kind: "todo-block",
                   path: overlay.path,
                  values,
                  activeField: "by",
                  editing: false,
                  dirty: true,
                  blockerId:
                     typeof item.frontmatter.id === "string"
                       ? item.frontmatter.id
                       : null,
                 });
                 store.getState().setStatus(`Selected blocker /${item.path}`);
               },
             )
           : overlay?.kind === "opencode-session-picker"
             ? buildOpenCodeSessionOptions(overlay, store, (path) =>
                 {
                   if (overlay.target.kind === "blank-replacement") setDraft(null);
                   selectPathNow(path);
                 },
                 async (replacement) => {
                   const item = await store
                     .getState()
                     .replaceBlankTextItem(replacement);
                   if (item) {
                     setDraft(null);
                     selectPathNow(item.path);
                   }
                 },
               )
            : overlay?.kind === "inline-links"
              ? overlay.paths.map((path, index) => ({
                key: `inline-link:${index}:${path}`,
                label: path,
                description: `Open /${path}`,
                run: async () => store.getState().open(path),
              }))
              : overlay?.kind === "chooser"
                ? overlay.choices.map((choice, index) => ({
                    key: `choice:${index}`,
                    label: choice.label,
                    description: overlay.title,
                    run: async () => { await choice.run(); },
                  }))
                : [];
  const startSlashSymlink = () => {
    const anchor = composer.composeState().open?.draft.anchor;
    if (draft?.kind !== "new" || !anchor || "pending" in anchor) return;
    requestSearch("");
    setOverlay({
      kind: "item-picker",
      mode: "symlink",
      query: "",
      selectedIndex: 0,
      parentPath: anchor.directoryPath,
      relativeRowKey: draft.relativeRowKey,
      relativeTo: anchor.relativeTo,
      position: anchor.position,
      depth: draft.depth,
    });
    store.getState().setStatus("Pick an item to symlink");
  };
  const startBlankReplacementSymlinkPicker = () => {
    const current = draftRef.current;
    if (current?.kind !== "directory-text-item") return;
    requestSearch("");
    setOverlay({
      kind: "item-picker",
      mode: "blank-replacement-symlink",
      query: "",
      selectedIndex: 0,
      path: current.editEntryPath,
      baseVersion: current.baseHash,
      directoryPath: current.directoryPath,
    });
    store.getState().setStatus("Choose an item for the blank text item's symlink");
  };
  const startBlankReplacementSessionPicker = () => {
    const current = draftRef.current;
    if (current?.kind !== "directory-text-item") return;
    const target: OpenCodeSessionTarget = {
      kind: "blank-replacement",
      path: current.editEntryPath,
      baseVersion: current.baseHash,
      directoryPath: current.directoryPath,
    };
    setOverlay({
      kind: "opencode-session-picker",
      target,
      query: "",
      sessions: [],
      searching: true,
      selectedIndex: 0,
    });
    store.getState().setStatus(
      "Choose an OpenCode session for blank text item replacement",
    );
    runTracked(() => requestOpenCodeSessions("", target));
  };

  const slashOptions =
    overlay?.kind === "slash-command"
      ? buildSlashCommandOptions(
          overlay.query,
          draft,
          (type, value) => changeDraftTypeValue(type, value),
          changeExistingTextItemText,
           changeDraftHeading,
           startSlashSymlink,
           changeExistingTextItemType,
           startBlankReplacementSymlinkPicker,
           startBlankReplacementSessionPicker,
           (id) => {
             setDraft(null);
             runAction(id, "tui.slash");
           },
         )
      : [];

  const runSlashCommand = (selectedIndex: number) => {
    const option = slashOptions[selectedIndex];
    if (!option) return;
    setOverlay(null);
    runTracked(() => option.run());
  };

  const dispatchCurrentAction = async (id: CommandId, surface?: CommandSurface): Promise<void> => {
    if (
      draftRef.current &&
      (id === "history.undo" || id === "history.redo")
    ) {
      await commitDraft(false);
      if (draftRef.current) return;
    }
    // Undo and Redo act on the history once the creations before them have their entries (EDT-09) and the edits their saves.
    if (id === "history.undo" || id === "history.redo") {
      if (!await composer.pendingCreations()) return;
      await Promise.all(editSaves.current);
    }
    await dispatchAction(id, makeContext(), surface);
  };
  // An action starts inside its key's event, so the next key sees what it did.
  const runAction = (id: CommandId, surface?: CommandSurface) => {
    interactions.label(id);
    if (shuttingDown.current) return;
    void trackTask((async () => dispatchCurrentAction(id, surface))());
  };
  runActionRef.current = runAction;

  useBindings(() => ({
    enabled: () => draftRef.current === null && overlayRef.current === null && !store.getState().migrationPrompt,
    bindings: ACTION_KEY_BINDINGS.map(({ key, actionId }) => ({
      key,
      cmd: () => runAction(actionId),
    })),
  }));

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const disposeIntercept = keymap.intercept("key", ({ event }) => {
      const pending = stringifyKeySequence(keymap.getPendingSequence(), {
        preferDisplay: true,
      });
      if (!pending) return;

      const matchesEvent = keymap.createKeyMatcher({
        name: event.name,
        ctrl: event.ctrl,
        shift: event.shift,
        meta: event.meta,
        super: event.super,
        hyper: event.hyper,
      });
      if (keymap.getActiveKeys().some(({ stroke }) => matchesEvent(stroke))) {
        return;
      }

      const fallback = ACTION_KEY_BINDINGS.find(
        ({ key }) => key === pending,
      );
      keymap.clearPendingSequence();
      if (fallback) runActionRef.current(fallback.actionId);
    });
    const dispose = keymap.on("pendingSequence", (sequence) => {
      if (timeout) clearTimeout(timeout);
      timeout = undefined;
      if (sequence.length === 0) return;
      const pending = stringifyKeySequence(sequence, { preferDisplay: true });
      store.getState().setStatus(`${pending}…`);
      // Let exact-prefix disambiguation resolve first, then clear pure prefixes.
      timeout = setTimeout(
        () => keymap.clearPendingSequence(),
        KEY_SEQUENCE_TIMEOUT_MS + 50,
      );
    });
    return () => {
      if (timeout) clearTimeout(timeout);
      dispose();
      disposeIntercept();
    };
  }, [keymap, store]);

  useEffect(() => () => {
  }, []);

  // The <input> owns the caret; this only mirrors its text back into the draft
  // so the row model re-renders. Feeding the value back as the input's `value`
  // is a no-op whenever the two already agree, which leaves the caret alone.
  const setDraftValue = (value: string) => {
    draftValueRef.current = value;
    setDraftState((current) => (current ? { ...current, value } : current));
  };

  const handleEmptyDraftBackspace = () => {
    if (!draft || draftValueRef.current !== "") return;
    if (draft.kind === "new") syncDraftText();
    const step = draft.kind === "new" ? composer.backspaceDraft(creating) : null;
    if (draft.kind === "new" && step?.kind === "edit") {
      showNewDraft(step.draft, draft.relativeRowKey, step.caret);
      return;
    }
    const restores = draft.kind === "new" && step?.kind === "close" && step.restore ? draft.draft.replacesTextItem : undefined;
    if (draft.kind === "new" && restores) {
      discardDraft();
      const location = { directoryPath: parentItemPath(restores.path), entryPath: restores.path };
      runTracked(() => editDirectoryTextItem({ ...location, value: "", rowKey: restores.rowKey ?? directoryEntryRowKey(location.directoryPath, location.entryPath), depth: draft.depth }));
      return;
    }
    const aboveKey = rowAbove(rowsRef.current, draft.key);
    const aboveRow = rowsRef.current.find((row) => row.key === aboveKey);
    // Deleting the line continues editing the row above at its end (BLK-05).
    const continueAbove = async () => {
      store.getState().selectRow(aboveKey);
      if (aboveRow?.kind === "text-item") {
        await editDirectoryTextItem({
          directoryPath: aboveRow.directoryPath,
          entryPath: aboveRow.entryPath,
          value: directoryTextItemDraftValue(aboveRow),
          rowKey: aboveRow.key,
          depth: aboveRow.depth,
        });
      } else if (aboveRow?.kind === "item" && isTitledItem(aboveRow.item)) {
        runAction("item.edit");
      }
    };
    const trash = draft.kind === "directory-text-item" ? draft.editEntryPath : step?.kind === "close" ? step.trash : undefined;
    if (trash !== undefined) {
      const originalDraft = draft;
      const entryPath = trash;
      draftCommitInFlight.current = true;
      setDraft(null);
      runTracked(async () => {
        try {
          const removed = await store.getState().removeEntries([entryPath]);
          draftCommitInFlight.current = false;
          if (!removed?.results.some((result) => result.path === entryPath)) {
            setDraft(originalDraft);
            store.getState().selectRow(originalDraft.key);
            return;
          }
          await continueAbove();
        } catch {
          draftCommitInFlight.current = false;
          setDraft(originalDraft);
          store.getState().selectRow(originalDraft.key);
        } finally {
          draftCommitInFlight.current = false;
        }
      });
      return;
    }
    setDraft(null);
    if (draft.kind === "new") {
      store.getState().setStatus("Draft removed");
      runTracked(continueAbove);
      return;
    }
    store.getState().selectRow(aboveKey);
    store.getState().setStatus("Draft cancelled");
  };

  const handleDraftInput = (value: string) => {
    const typed = draft?.kind === "new" ? composer.typeDraft(value) : null;
    if (draft?.kind === "new" && typed?.retyped) {
      showNewDraft(typed.draft, draft.relativeRowKey, typed.caret);
      store.getState().setStatus(`Draft changed to ${draftTypeLabel(typed.draft.type)}`);
      return;
    }
    setDraftValue(value);
  };

  usePaste((event) => {
    // Multi-line paste into an empty text or todo draft creates one text item per line (BLK-13).
    if (
      overlay ||
      draftCommitInFlight.current ||
      draft?.kind !== "new" ||
      draft.draft.replacesTextItem ||
      (draft.draft.type !== "text" && draft.draft.type !== "todo") ||
      draftValueRef.current !== ""
    ) {
      return;
    }
    const text = stripAnsiSequences(decodePasteBytes(event.bytes));
    if (!multilineTextItems(text)) return;
    event.preventDefault();
    store.getState().setStatus("Pasting text items");
    composer.pasteDraft(text);
    const step = composer.exitDraft(draftPolicy(store.getState()), creating);
    if (step) runDraftStep(draft, step);
  });

  const setCommandQuery = (query: string) => {
    setOverlay((current) =>
      current?.kind === "command"
        ? { ...current, query, selectedIndex: 0 }
        : current,
    );
  };

  const setFacetPicker = (update: (picker: FacetPickerState) => FacetPickerState) => {
    setOverlay((current) =>
      current?.kind === "facet-picker"
        ? { kind: "facet-picker", picker: update(current.picker) }
        : current,
    );
  };

  const facetRows = useMemo(
    () =>
      overlay?.kind === "facet-picker" && !overlay.picker.adding
        ? facetPickerRows(overlay.picker)
        : [],
    [overlay],
  );

  const saveFacetPicker = () => {
    const current = overlayRef.current;
    if (current?.kind !== "facet-picker") return;
    const { mode, predicates, queryPath } = current.picker;
    setOverlay(null);
    const expression = predicates.join(" ");
    if (mode === "query") {
      if (queryPath !== null)
        runTracked(() => store.getState().updateListingField(queryPath, "query", expression));
      return;
    }
    runTracked(() => store.getState().saveVisibility({ [mode]: expression }));
  };

  const setJumpQuery = (query: string) => {
    setOverlay((current) =>
      current?.kind === "jump"
        ? { ...current, query, selectedIndex: 0 }
        : current,
    );
    requestSearch(query.trim());
  };

  const setSlashQuery = (query: string) => {
    setOverlay((current) =>
      current?.kind === "slash-command"
        ? { ...current, query, selectedIndex: 0 }
        : current,
    );
  };

  const setPickerQuery = (query: string) => {
    setOverlay((current) =>
      current?.kind === "item-picker"
        ? { ...current, query, selectedIndex: 0 }
        : current,
    );
    requestSearch(query.trim());
  };

  const setOpenCodeSessionQuery = (query: string) => {
    const current = overlay;
    if (current?.kind !== "opencode-session-picker") return;
    setOverlay({
      ...current,
      query,
      sessions: [],
      searching: true,
      selectedIndex: 0,
    });
    runTracked(() => requestOpenCodeSessions(query, current.target));
  };

  async function requestOpenCodeSessions(
    query: string,
    target: OpenCodeSessionTarget,
  ): Promise<void> {
    const sequence = ++openCodeSearchSequence.current;
    const sessions = await store.getState().searchOpenCodeSessions(query.trim());
    if (sequence !== openCodeSearchSequence.current) return;
    setOverlay((current) =>
      current?.kind === "opencode-session-picker" &&
      current.target === target &&
      current.query === query
        ? { ...current, sessions, searching: false, selectedIndex: 0 }
        : current,
    );
  }

  const setTodoInputQuery = (query: string) => {
    setOverlay((current) =>
      current?.kind === "todo-input"
        ? { ...current, query, selectedIndex: 0 }
        : current,
    );
  };

  const setTodoStatusQuery = (query: string) => {
    setOverlay((current) =>
      current?.kind === "todo-status"
        ? { ...current, query, selectedIndex: 0 }
        : current,
    );
  };

  const setTodoSessionStartQuery = (query: string) => {
    setOverlay((current) =>
      current?.kind === "todo-session-start"
        ? { ...current, query, selectedIndex: 0 }
        : current,
    );
  };

  async function requestOpenCodeAgents(path: string): Promise<void> {
    const choices = await store.getState().listOpenCodeAgents();
    setOverlay((current) =>
      current?.kind === "todo-session-start" && current.path === path
        ? { ...current, choices, loading: false }
        : current,
    );
  }

  const setScheduleEditorValue = (value: string) => {
    const values = scheduleEditorValuesRef.current;
    if (!values) return;
    const field = scheduleEditorActiveFieldRef.current;
    const next = { ...values, [field]: value };
    scheduleEditorValuesRef.current = next;
    setOverlay((current) =>
      current?.kind === "todo-schedule"
        ? { ...current, values: next }
        : current,
    );
  };

  const selectScheduleEditorField = (field: TodoScheduleField) => {
    scheduleEditorActiveFieldRef.current = field;
    setOverlay((current) =>
      current?.kind === "todo-schedule"
        ? { ...current, activeField: field }
        : current,
    );
  };

  const saveScheduleEditor = async () => {
    const currentOverlay = overlayRef.current;
    if (
      scheduleCommitInFlight.current ||
      currentOverlay?.kind !== "todo-schedule" ||
      !currentOverlay.editing
    ) {
      return;
    }
    const values = scheduleEditorValuesRef.current;
    if (!values) return;
    scheduleCommitInFlight.current = true;
    try {
      const from = values.from.trim();
      const by = values.by.trim();
      const repeat = values.repeat.trim();
      const description = values.description.trim();
      const schedule =
        from || by || repeat || description
          ? {
              ...(from ? { from } : {}),
              ...(by ? { by } : {}),
              ...(repeat ? { repeat } : {}),
              ...(description ? { description } : {}),
            }
          : null;
      const [path, ...others] = currentOverlay.paths;
      const updated = others.length
        ? await store.getState().updateTodos(currentOverlay.paths, { schedule })
        : await store.getState().setTodoSchedule(path!, schedule);
      if (updated) {
        setOverlay((current) =>
          current?.kind === "todo-schedule"
            ? { ...current, editing: false }
            : current,
        );
      }
    } finally {
      scheduleCommitInFlight.current = false;
    }
  };

  const setBlockEditorValue = (value: string) => {
    const values = blockEditorValuesRef.current;
    if (!values || blockEditorActiveFieldRef.current !== "reason") return;
    const next = { ...values, reason: value };
    blockEditorValuesRef.current = next;
    setOverlay((current) =>
      current?.kind === "todo-block"
        ? { ...current, values: next, dirty: true }
        : current,
    );
  };

  const selectBlockEditorField = (field: TodoBlockField) => {
    blockEditorActiveFieldRef.current = field;
    setOverlay((current) =>
      current?.kind === "todo-block"
        ? { ...current, activeField: field, editing: false }
        : current,
    );
  };

  const openBlockerPicker = () => {
    const current = overlayRef.current;
    if (current?.kind !== "todo-block") return;
    requestSearch("");
    setOverlay({
      kind: "item-picker",
      mode: "todo-blocker",
      path: current.path,
      values: current.values,
      blockerId: current.blockerId,
      query: "",
      selectedIndex: 0,
    });
    store.getState().setStatus("Choose the todo blocking this todo");
  };

  const saveBlockEditor = async () => {
    const currentOverlay = overlayRef.current;
    if (
      blockCommitInFlight.current ||
      currentOverlay?.kind !== "todo-block" ||
      !currentOverlay.dirty
    ) {
      return;
    }
    const values = blockEditorValuesRef.current;
    if (!values) return;
    blockCommitInFlight.current = true;
    try {
      const updated = await store
        .getState()
        .setTodoBlocked(
          currentOverlay.path,
          values.reason,
          currentOverlay.blockerId,
        );
      if (updated) {
        blockEditorValuesRef.current = null;
        setOverlay((current) => current?.kind === "todo-block" ? null : current);
      }
    } finally {
      blockCommitInFlight.current = false;
    }
  };

  const saveCommentForm = async () => {
    const current = overlayRef.current;
    if (current?.kind !== "comment-form" || current.saving) return;
    if (!current.values.summary.trim() && !current.values.body.trim()) {
      setOverlay({ ...current, error: "Enter a summary or a body" });
      return;
    }
    const saving = { ...current, saving: true, error: "" };
    setOverlay(saving);
    const { summary, body, tag, about } = current.values;
    const comment = await store.getState().addComment({ path: current.path, summary, body, ...(tag ? { tag } : {}), ...(about ? { about } : {}) });
    if (overlayRef.current !== saving) return;
    if (comment) setOverlay(null);
    else setOverlay({ ...saving, saving: false, error: store.getState().error ?? "Could not add the comment" });
  };

  const saveCalendarEditor = async () => {
    const current = overlayRef.current;
    if (current?.kind !== "todo-calendar" || calendarCommitInFlight.current) return;
    const date = normalizeScheduleDate(current.values.date.trim());
    const range = date ? blockTimeRange(date, current.values.start, current.values.end) : { error: "Use a valid date and local times in HH:mm format" };
    const error = current.mode === "link"
      ? current.values.event.trim() ? "" : "Enter a Google Calendar event link or ID"
      : "error" in range ? range.error : "";
    if (error) {
      setOverlay({ ...current, error });
      return;
    }
    calendarCommitInFlight.current = true;
    const savingOverlay = { ...current, saving: true, error: "" };
    setOverlay(savingOverlay);
    try {
      const updated = current.mode === "link"
        ? await store.getState().linkTodoEvent(current.path, current.values.event.trim())
        : "start" in range ? await store.getState().blockTodoTime(current.path, range) : false;
      if (overlayRef.current !== savingOverlay) return;
      if (updated) setOverlay(null);
      else setOverlay({ ...savingOverlay, saving: false, error: store.getState().status });
    } finally {
      calendarCommitInFlight.current = false;
    }
  };

  const setReminderEditorValue = (value: string) => {
    reminderEditorValueRef.current = value;
    setOverlay((current) =>
      current?.kind === "todo-reminder" ? { ...current, value } : current,
    );
  };

  const saveReminderEditor = async () => {
    const current = overlayRef.current;
    if (
      reminderCommitInFlight.current ||
      current?.kind !== "todo-reminder" ||
      !current.editing
    ) {
      return;
    }
    const value = (reminderEditorValueRef.current ?? current.value).trim();
    const reminder = parseReminderInput(value);
    if (reminder === undefined) {
      store
        .getState()
        .setStatus("Invalid reminder; use local YYYY-MM-DD HH:mm or ISO with timezone");
      return;
    }
    reminderCommitInFlight.current = true;
    setOverlay({ ...current, value, editing: false });
    const settle = (patch: { value?: string; editing?: boolean }) =>
      setOverlay((live) =>
        live?.kind === "todo-reminder" && !live.editing ? { ...live, ...patch } : live,
      );
    try {
      const updated = await store.getState().setTodoReminder(current.path, reminder);
      if (updated) {
        const nextValue = reminder?.at ?? "";
        if (overlayRef.current?.kind === "todo-reminder" && !overlayRef.current.editing) {
          reminderEditorValueRef.current = nextValue;
        }
        settle({ value: nextValue });
      } else {
        settle({ editing: true });
      }
    } finally {
      reminderCommitInFlight.current = false;
    }
  };

  const setListSearchQuery = (query: string) => {
    const currentOverlay = overlayRef.current;
    if (currentOverlay?.kind !== "search") return;
    listSearchQueryRef.current = query;
    setOverlay((current) =>
      current?.kind === "search" ? { ...current, query } : current,
    );
    if (!query.trim()) {
      store
        .getState()
        .placeCursor(currentOverlay.originRowKey);
      return;
    }
    const key = searchList(
      navigationRef.current,
      currentOverlay.originRowKey,
      query,
      1,
    );
    store.getState().selectRow(key ?? currentOverlay.originRowKey);
  };

  const closeChoiceOverlay = (activeOverlay: ChoiceOverlay) => {
    setOverlay(null);
    store
      .getState()
      .setStatus(
        activeOverlay.kind === "command"
          ? "Command bar closed"
          : activeOverlay.kind === "jump"
            ? "Jump bar closed"
          : activeOverlay.kind === "item-picker"
            ? "Picker closed"
            : activeOverlay.kind === "opencode-session-picker"
              ? "Session picker closed"
            : activeOverlay.kind === "todo-status"
              ? "Status picker closed"
            : activeOverlay.kind === "todo-session-start"
              ? "Agent picker closed"
              : activeOverlay.kind === "todo-input"
                ? "Input closed"
                : "Inline link chooser closed",
      );
  };

  /** Runs what an event did to a creation draft: keep editing it, close it, or queue its entry's creation and continue at once (EDT-09). */
  const runDraftStep = (state: Extract<DraftState, { kind: "new" }>, step: DraftStep): void => {
    if (step.kind === "edit") {
      if (step.draft.type !== state.draft.type || step.draft.text !== draftValueRef.current) showNewDraft(step.draft, state.relativeRowKey, step.caret);
      if (step.message) store.getState().setStatus(step.message);
      return;
    }
    if (step.kind === "close") {
      setDraft(null);
      store.getState().selectRow(state.relativeRowKey ?? null);
      store.getState().setStatus("Draft cancelled");
      return;
    }
    const { next } = step;
    if (next) setDraft(newDraftState(next), step.caret);
    else setDraft(null);
    store.getState().selectRow(next?.id ?? step.id);
  };

  // A created entry takes the cursor from the row of the draft it was.
  settleCreation.current = (id, path) => {
    if (store.getState().selectedRowKey === id) selectPathNow(path);
  };

  const commitDraft = async (continueCreating: boolean) => {
    if (draftCommitInFlight.current) return;
    const activeDraft = draftRef.current;
    if (!activeDraft) return;
    if (activeDraft.kind === "new") {
      syncDraftText();
      const policy = draftPolicy(store.getState());
      const step = continueCreating
        ? composer.enterDraft(draftInputRef.current?.cursorOffset ?? draftValueRef.current.length, policy, creating)
        : composer.exitDraft(policy, creating);
      if (step) runDraftStep(activeDraft, step);
      return;
    }
    // The <input> holds the authoritative text. React state can lag it by a
    // keystroke when several arrive in one read, so commit from the ref.
    const currentDraft = { ...activeDraft, value: draftValueRef.current };
    const caret = draftInputRef.current?.cursorOffset ?? currentDraft.value.length;
    const split = continueCreating && currentDraft.kind === "file-line" ? splitTextAtCaret(currentDraft.value, caret) : null;
    const value =
      currentDraft.kind === "directory-text-item" || currentDraft.kind === "file-line"
        ? currentDraft.value
        : currentDraft.value.trim();
    if (!value && currentDraft.kind !== "directory-text-item" && currentDraft.kind !== "file-line") {
      if (currentDraft.kind === "rename") {
        store.getState().setStatus(NAME_REQUIRED);
        return;
      }
      setDraft(null);
      store.getState().setStatus("Draft cancelled");
      return;
    }

    draftCommitInFlight.current = true;

    try {
      if (currentDraft.kind === "rename") {
        const key = editOf(currentDraft)!.key;
        let item: { path: string } | null = { path: currentDraft.path };
        if (composer.commitEdit(key, currentDraft.value)) {
          setDraft(null);
          store.getState().selectRow(currentDraft.replacedRowKey);
          item = await store.getState().renameItem(currentDraft.path, currentDraft.value, currentDraft.field);
          if (!item) {
            composer.editFailed(key, store.getState().error ?? "Rename failed.");
            reopenEditor(currentDraft, currentDraft.value);
            return;
          }
          composer.editSaved(store.getState().currentPath, key);
        }
        if (draftRef.current && draftRef.current.key !== currentDraft.key) return;
        const continuation = continueCreating ? renameContinuation(currentDraft.target, item.path, caret === 0 && currentDraft.value !== "") : null;
        if (continuation && "next" in continuation) {
          const { point, type } = continuation.next;
          if (continuation.reveal) await store.getState().open(point.placement.directoryPath);
          const next = openDraft(point, type);
          setDraft(newDraftState(next, item.path === currentDraft.path ? currentDraft.replacedRowKey : undefined));
          store.getState().selectRow(next.id);
          return;
        }
        if (continuation) store.getState().setStatus(continuation.unavailable);
        setDraft(null);
        if (currentDraft.replacedRowKey.startsWith("title:")) {
          store.getState().selectRow(titleRowKey(item.path));
        } else {
          selectPathNow(item.path);
        }
        return;
      }

      if (currentDraft.kind === "detail-field") {
        const updated = await store
          .getState()
          .updateListingField(
            currentDraft.itemPath,
            currentDraft.field,
            currentDraft.value,
          );
        if (!updated) return;
        setDraft(null);
        store
          .getState()
          .selectRow(
            detailFieldRowKey(currentDraft.itemPath, currentDraft.field),
          );
        return;
      }

      if (currentDraft.kind === "file-line") {
        const content = store.getState().contentByPath[currentDraft.filePath];
        if (!content || content.body === null || content.truncated) {
          store.getState().setStatus("Cannot edit truncated file content");
          return;
        }
        const replacement = split
          ? [split.before, split.after]
          : [currentDraft.value];
        const nextBody = currentDraft.edit
          ? replaceFileLines(content.body, currentDraft.lineIndex, 1, replacement)
          : replaceFileLines(content.body, currentDraft.lineIndex, 0, replacement);
        if (nextBody === content.body) {
          if (currentDraft.edit) {
            const latest = await store
              .getState()
              .readTextVersion(currentDraft.filePath);
            if (!latest || latest.contentHash !== currentDraft.contentHash) {
              store.getState().setStatus(
                latest
                  ? "File changed outside Ori; edit was not applied."
                  : `Cannot verify the current version of /${currentDraft.filePath}`,
              );
              return;
            }
          }
          setDraft(null);
          store.getState().selectRow(
            fileLineRowKey(currentDraft.keyScope, currentDraft.lineIndex),
          );
          store.getState().setStatus("File line unchanged");
          return;
        }
        const updated = await store
          .getState()
          .updateFileContent(
            currentDraft.filePath,
            nextBody,
            currentDraft.contentHash,
          );
        if (!updated) return;
        setDraft(null);
        store.getState().selectRow(
          fileLineRowKey(
            currentDraft.keyScope,
            currentDraft.lineIndex + (split ? 1 : 0),
          ),
        );
        return;
      }

      if (currentDraft.kind === "directory-text-item") {
        const step = continueCreating
          ? enterTextItem({ path: currentDraft.editEntryPath, directoryPath: currentDraft.directoryPath, depth: currentDraft.depth }, currentDraft.value, caret)
          : { kind: "save" as const, text: currentDraft.value, next: null };
        if (step.kind === "edit") {
          setDraft({ ...currentDraft, value: step.text }, step.caret);
          if (draftInputRef.current) {
            draftInputRef.current.value = step.text;
            draftInputRef.current.cursorOffset = step.caret;
          }
          return;
        }
        if (composer.commitEdit(editOf(currentDraft)!.key, step.text)) {
          const { text } = step;
          runTracked(() => saveEdit(currentDraft, text, currentDraft.baseHash));
        } else {
          store.getState().setStatus("Directory text unchanged");
        }
        if (!step.next) {
          setDraft(null);
          store.getState().selectRow(directoryEntryRowKey(currentDraft.directoryPath, currentDraft.editEntryPath));
          return;
        }
        const next = openDraft(step.next.point, step.next.type, step.next.text);
        setDraft(newDraftState(next), step.next.caret);
        store.getState().selectRow(next.id);
      }
    } finally {
      draftCommitInFlight.current = false;
    }
  };

  const moveDirectoryDraft = async (direction: "indent" | "outdent") => {
    if (draftCommitInFlight.current || draftRef.current?.kind !== "new" || draftRef.current.draft.type !== "text") return;
    draftCommitInFlight.current = true;
    try {
      // A continuation moves once the line it follows has its entry.
      const anchor = () => composer.composeState().open?.draft.anchor;
      const waits = anchor();
      if (waits && "pending" in waits && !await composer.pendingCreations()) return;
      const draft = draftRef.current;
      const placement = anchor();
      if (draft?.kind !== "new" || !placement || "pending" in placement) return;
      const currentDraft = { key: draft.key, depth: draft.depth, directoryPath: placement.directoryPath, value: draftValueRef.current };
      const target = draftHierarchyMoveTarget(rowsRef.current, currentDraft, direction);
      if (!target) return;

      const entryPath = await store.getState().createDirectoryTextEntry({
        directoryPath: currentDraft.directoryPath,
        text: currentDraft.value,
        relativeTo: placement.relativeTo,
        position: placement.position,
      });
      if (!entryPath) return;

      const moved = await store.getState().moveItems({
        paths: [entryPath],
        parentPath: target.parentPath,
        relativeTo: target.relativeTo,
        position: target.position,
      });
      const movedItem = moved?.[0]?.item;
      if (movedItem) {
        const content = await store.getState().readTextVersion(movedItem.path);
        if (
          !content ||
          content.body === null ||
          content.truncated ||
          !content.contentHash
        ) {
          setDraft(null);
          store.getState().selectRow(
            directoryEntryRowKey(target.parentPath, movedItem.path),
          );
          store.getState().setStatus(
            `Moved /${movedItem.path}, but its current version could not be verified`,
          );
          return;
        }
        if (target.expandParent) {
          await store
            .getState()
            .toggleExpand(target.expandParent.key, target.expandParent.item.path);
        }
        const key = `draft:directory:${Date.now()}`;
        setDraft({
          kind: "directory-text-item",
          key,
          value: currentDraft.value,
          directoryPath: target.parentPath,
          relativeRowKey: directoryEntryRowKey(target.parentPath, movedItem.path),
          editEntryPath: movedItem.path,
          baseValue: currentDraft.value,
          baseHash: content.contentHash,
          depth: Math.max(
            0,
            currentDraft.depth + (direction === "indent" ? 1 : -1),
          ),
        });
        store.getState().selectRow(key);
      }
    } finally {
      draftCommitInFlight.current = false;
    }
  };

  useKeyboard((key) => {
    lastKeyAt.current = Date.now();
    interactions.input(key.name?.length === 1 && !key.ctrl && !key.meta ? "type" : `key ${key.ctrl ? "ctrl+" : ""}${key.meta ? "meta+" : ""}${key.name || "unknown"}`);
    renderer.requestRender();
    if (key.defaultPrevented) return;
    if (key.ctrl && key.name === "c") {
      // An active editor is committed first, and a failed commit cancels the quit (WSP-07).
      if (!draftRef.current) renderer.destroy();
      else void commitDraft(false).then(() => { if (!draftRef.current) renderer.destroy(); });
      return;
    }
    const draft = draftRef.current;
    const overlay = overlayRef.current;
    // A focused <input> renders the draft, and renderable key handlers run
    // after this global one. So only the keys ori overrides are handled here,
    // each calling preventDefault to keep the input from also consuming them;
    // everything else falls through to the input's own editing bindings.
    if (draft && !overlay) {
      if ((key.ctrl || key.super) && key.name === "k") {
        key.preventDefault();
        setOverlay({ kind: "command", query: "", selectedIndex: 0 });
        store.getState().setStatus("Editor commands");
        return;
      }
      if (
        key.sequence === "/" &&
        isTextDraft(draft) &&
        draftValueRef.current === ""
      ) {
        key.preventDefault();
        setOverlay({ kind: "slash-command", query: "", selectedIndex: 0 });
        store.getState().setStatus("Slash commands opened");
        return;
      }
      if (
        key.ctrl &&
        key.name === "p" &&
        isTextDraft(draft)
      ) {
        key.preventDefault();
        const input = draftInputRef.current;
        if (input)
          inlineLinkInsertionPointRef.current =
            captureInlineItemLinkInsertionPoint(input);
        runAction("directory.insert-inline-link");
        return;
      }
      if (
        key.name === "backspace" &&
        draftValueRef.current === ""
      ) {
        key.preventDefault();
        handleEmptyDraftBackspace();
        return;
      }
      if (
        key.sequence === "@" &&
        isTextDraft(draft)
      ) {
        const input = draftInputRef.current;
        if (!input) return;
        key.preventDefault();
        inlineLinkInsertionPointRef.current =
          captureInlineItemLinkInsertionPoint(input);
        runAction("directory.insert-inline-link");
        return;
      }
      if (key.name === "tab") {
        key.preventDefault();
        runTracked(() => moveDirectoryDraft(key.shift ? "outdent" : "indent"));
        return;
      }
      if (key.name === "escape") {
        key.preventDefault();
        runTracked(() => commitDraft(false));
        return;
      }
      if (key.name === "return") {
        key.preventDefault();
        const activeDraft = draftRef.current;
        runTracked(() => commitDraft(
          activeDraft?.kind !== "detail-field",
        ));
        return;
      }
      return;
    }
    if ((key.ctrl || key.super) && key.name === "k" && (overlay?.kind === "command" || overlay?.kind === "jump")) {
      key.preventDefault();
      if (overlay.kind === "jump") setOverlay({ kind: "command", query: "", selectedIndex: 0 });
      else closeChoiceOverlay(overlay);
      return;
    }
    if (overlay?.kind === "slash-command") {
      if (key.name === "escape") {
        key.preventDefault();
        setDraftValue(`/${overlay.query}`);
        setOverlay(null);
        store.getState().setStatus("Slash menu dismissed; text kept");
        return;
      }
      if (key.name === "down") {
        key.preventDefault();
        setOverlay((current) =>
          current?.kind === "slash-command"
            ? {
                ...current,
                selectedIndex: Math.max(
                  0,
                  Math.min(slashOptions.length - 1, current.selectedIndex + 1),
                ),
              }
            : current,
        );
        return;
      }
      if (key.name === "up") {
        key.preventDefault();
        setOverlay((current) =>
          current?.kind === "slash-command"
            ? { ...current, selectedIndex: Math.max(0, current.selectedIndex - 1) }
            : current,
        );
        return;
      }
      if (key.name === "return") {
        key.preventDefault();
        runSlashCommand(overlay.selectedIndex);
        return;
      }
      return;
    }
    if (overlay?.kind === "facet-picker") {
      // Keys can arrive faster than renders, so read the live picker state
      // rather than this render's closure.
      const live = overlayRef.current;
      if (live?.kind !== "facet-picker") return;
      const picker = live.picker;
      if (picker.adding) {
        if (key.name === "escape") {
          key.preventDefault();
          setFacetPicker((p) => ({ ...p, query: "", adding: false, selectedIndex: 0 }));
        } else if (key.name === "return") {
          key.preventDefault();
          const predicate = picker.query.trim();
          if (!isQueryPredicate(predicate)) {
            store.getState().setStatus("Enter one valid query predicate");
            return;
          }
          setFacetPicker((p) => ({
            ...addCustomPredicate(p, predicate),
            query: "",
            adding: false,
            selectedIndex: 0,
          }));
        }
        return;
      }
      const selectable = selectableFacetRows(facetPickerRows(picker));
      const row = selectable[picker.selectedIndex];
      if (key.name === "escape") {
        key.preventDefault();
        setOverlay(null);
        store.getState().setStatus(
          `${picker.mode === "hidden" ? "Hidden items" : picker.mode === "filter" ? "Filter" : "Query"} unchanged`,
        );
      } else if (key.name === "down") {
        key.preventDefault();
        setFacetPicker((p) => ({
          ...p,
          selectedIndex: Math.min(selectable.length - 1, p.selectedIndex + 1),
        }));
      } else if (key.name === "up") {
        key.preventDefault();
        setFacetPicker((p) => ({ ...p, selectedIndex: Math.max(0, p.selectedIndex - 1) }));
      } else if (key.name === "tab") {
        key.preventDefault();
        if (!row || row.kind === "add") {
          setFacetPicker((p) => ({ ...p, query: "", adding: true, selectedIndex: 0 }));
        } else {
          setFacetPicker((p) => cycleFacetRow(p, row));
        }
      } else if (key.name === "return") {
        key.preventDefault();
        saveFacetPicker();
      }
      return;
    }
    if (overlayRef.current?.kind === "todo-schedule") {
      const currentOverlay = overlayRef.current;
      if (key.ctrl && key.name === "o") {
        key.preventDefault();
        const values = scheduleEditorValuesRef.current ?? currentOverlay.values;
        const date = values[currentOverlay.activeField === "by" ? "by" : "from"];
        const next = { ...values, from: date, by: date };
        scheduleEditorValuesRef.current = next;
        setOverlay({ ...currentOverlay, values: next, editing: true });
        return;
      }
      if (key.name === "escape") {
        key.preventDefault();
        scheduleEditorValuesRef.current = null;
        setOverlay(null);
        store.getState().setStatus("Schedule edit cancelled");
        return;
      }
      if (key.sequence === "i" && !currentOverlay.editing) {
        key.preventDefault();
        setOverlay({ ...currentOverlay, editing: true });
        store
          .getState()
          .setStatus(`Editing schedule ${currentOverlay.activeField}`);
        return;
      }
      if (key.ctrl && key.name === "x") {
        key.preventDefault();
        const cleared = { from: "", by: "", repeat: "", description: "" };
        scheduleEditorValuesRef.current = cleared;
        scheduleEditorActiveFieldRef.current = "from";
        setOverlay({ ...currentOverlay, values: cleared, activeField: "from", editing: true });
        store.getState().setStatus("Schedule fields cleared; enter to save");
        return;
      }
      if (
        key.name === "tab" ||
        key.name === "down" ||
        key.name === "up" ||
        (!currentOverlay.editing &&
          (key.sequence === "j" || key.sequence === "k"))
      ) {
        key.preventDefault();
        const currentIndex = TODO_SCHEDULE_FIELDS.indexOf(currentOverlay.activeField);
        const direction =
          key.name === "up" || key.sequence === "k" || key.shift ? -1 : 1;
        const nextIndex =
          (currentIndex + direction + TODO_SCHEDULE_FIELDS.length) %
          TODO_SCHEDULE_FIELDS.length;
        selectScheduleEditorField(TODO_SCHEDULE_FIELDS[nextIndex]!);
        return;
      }
      if (key.name === "return") {
        key.preventDefault();
        if (currentOverlay.editing) runTracked(saveScheduleEditor);
        return;
      }
      return;
    }
    if (overlayRef.current?.kind === "comment-form") {
      const current = overlayRef.current;
      if (key.name === "escape") {
        key.preventDefault();
        setOverlay(null);
        store.getState().setStatus("Comment discarded");
        return;
      }
      if (current.saving) {
        key.preventDefault();
        return;
      }
      if (key.name === "tab" || key.name === "down" || key.name === "up") {
        key.preventDefault();
        const direction = key.shift || key.name === "up" ? -1 : 1;
        const activeField = COMMENT_FORM_FIELDS[(COMMENT_FORM_FIELDS.indexOf(current.activeField) + direction + COMMENT_FORM_FIELDS.length) % COMMENT_FORM_FIELDS.length]!;
        setOverlay({ ...current, activeField });
        return;
      }
      if ((current.activeField === "tag" || current.activeField === "about") && (key.name === "left" || key.name === "right" || key.name === "space" || key.sequence === "h" || key.sequence === "l")) {
        key.preventDefault();
        const step = key.name === "left" || key.sequence === "h" ? -1 : 1;
        const choices: string[] = current.activeField === "tag" ? [...COMMENT_TAGS] : ["", ...current.aboutChoices.map((choice) => choice.name)];
        const index = Math.max(0, choices.indexOf(current.values[current.activeField]));
        const next = choices[(index + step + choices.length) % choices.length]!;
        setOverlay({ ...current, values: { ...current.values, [current.activeField]: next }, error: "" });
        return;
      }
      if (key.name === "return") {
        key.preventDefault();
        runTracked(saveCommentForm);
      }
      return;
    }
    if (overlayRef.current?.kind === "todo-calendar") {
      const current = overlayRef.current;
      if (key.name === "escape") {
        key.preventDefault();
        setOverlay(null);
        return;
      }
      if (current.saving) {
        key.preventDefault();
        return;
      }
      if (key.name === "tab" || key.name === "down" || key.name === "up") {
        key.preventDefault();
        const fields: CalendarField[] = current.mode === "link" ? ["event"] : ["date", "start", "end"];
        const direction = key.shift || key.name === "up" ? -1 : 1;
        const activeField = fields[(fields.indexOf(current.activeField) + direction + fields.length) % fields.length]!;
        setOverlay({ ...current, activeField });
        return;
      }
      if (key.name === "return") {
        key.preventDefault();
        runTracked(saveCalendarEditor);
      }
      return;
    }
    if (overlayRef.current?.kind === "todo-reminder") {
      const overlay = overlayRef.current;
      if (key.name === "escape") {
        key.preventDefault();
        reminderEditorValueRef.current = null;
        setOverlay(null);
        store.getState().setStatus("Reminder edit cancelled");
        return;
      }
      if (key.sequence === "i" && !overlay.editing) {
        key.preventDefault();
        setOverlay({ ...overlay, editing: true });
        store.getState().setStatus("Editing reminder");
        return;
      }
      if (key.ctrl && key.name === "x") {
        key.preventDefault();
        reminderEditorValueRef.current = "";
        setOverlay({ ...overlay, value: "", editing: true });
        store.getState().setStatus("Reminder cleared; enter to save");
        return;
      }
      if (key.name === "return") {
        key.preventDefault();
        if (overlay.editing) runTracked(saveReminderEditor);
        return;
      }
      return;
    }
    if (overlayRef.current?.kind === "todo-block") {
      const currentOverlay = overlayRef.current;
      if (currentOverlay?.kind !== "todo-block") return;
      if (key.name === "escape") {
        key.preventDefault();
        blockEditorValuesRef.current = null;
        setOverlay(null);
        store.getState().setStatus("Blocker edit cancelled");
        return;
      }
      if (key.sequence === "i" && !currentOverlay.editing) {
        key.preventDefault();
        if (currentOverlay.activeField === "by") {
          openBlockerPicker();
        } else {
          setOverlay({ ...currentOverlay, editing: true });
          store.getState().setStatus("Editing blocked reason");
        }
        return;
      }
      if (key.ctrl && key.name === "x") {
        key.preventDefault();
        const values = blockEditorValuesRef.current ?? currentOverlay.values;
        const next = currentOverlay.activeField === "reason"
          ? { ...values, reason: "" }
          : { ...values, by: "" };
        blockEditorValuesRef.current = next;
        setOverlay({
          ...currentOverlay,
          values: next,
          dirty: true,
          ...(currentOverlay.activeField === "by" ? { blockerId: null } : {}),
          editing: true,
        });
        store.getState().setStatus("Blocker field cleared; enter to save");
        return;
      }
      if (
        !currentOverlay.editing &&
        (key.name === "tab" ||
          key.name === "down" ||
          key.name === "up" ||
          key.sequence === "j" ||
          key.sequence === "k")
      ) {
        key.preventDefault();
        selectBlockEditorField(
          currentOverlay.activeField === "reason" ? "by" : "reason",
        );
        return;
      }
      if (key.name === "return") {
        key.preventDefault();
        if (
          currentOverlay.activeField === "by" &&
          !currentOverlay.editing &&
          !currentOverlay.dirty
        ) {
          openBlockerPicker();
        } else if (currentOverlay.dirty) {
          runTracked(saveBlockEditor);
        }
        return;
      }
      return;
    }
    if (store.getState().migrationPrompt) {
      key.preventDefault();
      if (key.name === "escape") store.getState().dismissMigrations();
      if (key.sequence === "r" || key.name === "return") runTracked(() => store.getState().runMigrations());
      return;
    }
    if (overlay?.kind === "help") {
      if (key.name === "escape" || key.sequence === "?") {
        setOverlay(null);
        store.getState().setStatus("Help closed");
      } else if (key.name === "down" || key.name === "up" || key.sequence === "j" || key.sequence === "k") {
        const step = key.name === "up" || key.sequence === "k" ? -1 : 1;
        const limit = maxHelpOffset(terminal.height);
        setOverlay((current) => current?.kind === "help" ? { ...current, offset: Math.max(0, Math.min(limit, current.offset + step)) } : current);
      }
      return;
    }
    if (overlayRef.current?.kind === "trash") {
      const currentOverlay = overlayRef.current;
      const state = store.getState();
      const trash = state.trash;
      const rows = selectionRowsForTrash(trash);
      const focused = trash?.entries[currentOverlay.selectedIndex];
      const selectedIds = state.selectedRows(rows).map((row) => row.key.slice("trash:".length));
      const targetIds = selectedIds.length
        ? selectedIds
        : focused
          ? [focused.id]
          : [];

      if (currentOverlay.confirmingDelete) {
        if (key.name === "escape") {
          key.preventDefault();
          setOverlay({ ...currentOverlay, confirmingDelete: false, confirmationIndex: 0 });
          state.setStatus("Permanent deletion cancelled");
        } else if (key.name === "up" || key.name === "down" || key.sequence === "j" || key.sequence === "k") {
          key.preventDefault();
          setOverlay({
            ...currentOverlay,
            confirmationIndex: currentOverlay.confirmationIndex === 0 ? 1 : 0,
          });
        } else if (key.name === "return") {
          key.preventDefault();
          if (currentOverlay.confirmationIndex === 0) {
            setOverlay({ ...currentOverlay, confirmingDelete: false, confirmationIndex: 0 });
            state.setStatus("Permanent deletion cancelled");
          } else if (targetIds.length) {
            runTracked(async () => {
              const result = await store.getState().deleteTrashPermanently(targetIds);
              if (result) {
                const failedIds = result.failures.flatMap((failure) =>
                  failure.id ? [failure.id] : [],
                );
                if (selectedIds.length) {
                  const remainingRows = selectionRowsForTrash(store.getState().trash)
                    .filter((row) => failedIds.includes(row.key.slice("trash:".length)));
                  store.getState().setRowSelection(
                    { kind: "trash", path: "" },
                    remainingRows.map((row) => row.key),
                    remainingRows[0]?.key,
                  );
                }
                setOverlay((active) => active?.kind === "trash"
                  ? {
                      ...active,
                      selectedIndex: Math.min(active.selectedIndex, Math.max(0, (store.getState().trash?.entries.length ?? 1) - 1)),
                      confirmingDelete: false,
                      confirmationIndex: 0,
                    }
                  : active);
              }
            });
          }
        }
        return;
      }

      if (currentOverlay.previewId && key.name === "escape") {
        key.preventDefault();
        setOverlay({ ...currentOverlay, previewId: null, preview: null });
        store.getState().setStatus("Trash preview closed");
        return;
      }
      if (key.name === "escape" || key.sequence === "q") {
        key.preventDefault();
        store.getState().clearRowSelection();
        store.getState().selectRow(null);
        setOverlay(null);
        store.getState().setStatus("Trash closed");
        return;
      }
      if (key.name === "down" || key.sequence === "j" || key.name === "up" || key.sequence === "k") {
        key.preventDefault();
        const direction = key.name === "up" || key.sequence === "k" ? -1 : 1;
        const selectedIndex = Math.max(
          0,
          Math.min((trash?.entries.length ?? 0) - 1, currentOverlay.selectedIndex + direction),
        );
        const entry = trash?.entries[selectedIndex];
        setOverlay({ ...currentOverlay, selectedIndex });
        if (entry) store.getState().selectRow(`trash:${entry.id}`);
        return;
      }
      if (key.sequence === "J" || key.sequence === "K") {
        key.preventDefault();
        const direction = key.sequence === "K" ? -1 : 1;
        const selectedIndex = Math.max(
          0,
          Math.min((trash?.entries.length ?? 0) - 1, currentOverlay.selectedIndex + direction),
        );
        const from = rows[currentOverlay.selectedIndex];
        const row = rows[selectedIndex];
        if (from && row && !selectionEvent(store, [], { kind: "extend-to", id: row.key }, { cursor: from.key, extra: rows }).error) {
          store.getState().placeCursor(row.key);
          setOverlay({ ...currentOverlay, selectedIndex });
        }
        return;
      }
      if (key.name === "space") {
        key.preventDefault();
        const row = rows[currentOverlay.selectedIndex];
        if (row) selectionEvent(store, [], { kind: "toggle", id: row.key }, { extra: rows });
        return;
      }
      if (key.name === "return") {
        key.preventDefault();
        if (selectedIds.length > 1) {
          store.getState().setStatus("Preview needs one Trash entry");
          return;
        }
        const previewEntry = selectedIds.length === 1
          ? trash?.entries.find((entry) => entry.id === selectedIds[0])
          : focused;
        if (!previewEntry) return;
        runTracked(async () => {
          const preview = await store.getState().previewTrash(previewEntry.id);
          if (!preview) return;
          setOverlay((active) => active?.kind === "trash"
            ? { ...active, previewId: previewEntry.id, preview }
            : active);
          store.getState().setStatus(`Preview /${previewEntry.originalPath}`);
        });
        return;
      }
      if (key.sequence === "r") {
        key.preventDefault();
        if (!targetIds.length) {
          store.getState().setStatus("Select a Trash entry to restore");
          return;
        }
        runTracked(async () => {
          const result = await store.getState().restoreTrash(targetIds);
          if (!result) return;
          if (selectedIds.length) {
            const restoredIds = new Set(result.results.map((entry) => entry.id));
            const remainingRows = selectionRowsForTrash(store.getState().trash)
              .filter((row) => selectedIds.includes(row.key.slice("trash:".length)) &&
                !restoredIds.has(row.key.slice("trash:".length)));
            store.getState().setRowSelection(
              { kind: "trash", path: "" },
              remainingRows.map((row) => row.key),
              remainingRows[0]?.key,
            );
          }
          setOverlay((active) => active?.kind === "trash"
            ? {
                ...active,
                selectedIndex: Math.min(active.selectedIndex, Math.max(0, (store.getState().trash?.entries.length ?? 1) - 1)),
                previewId: null,
                preview: null,
              }
            : active);
        });
        return;
      }
      if (key.sequence === "d") {
        key.preventDefault();
        if (!targetIds.length) {
          store.getState().setStatus("Select a Trash entry to delete");
          return;
        }
        setOverlay({ ...currentOverlay, confirmingDelete: true, confirmationIndex: 0 });
        store.getState().setStatus("Choose Cancel or Delete permanently");
        return;
      }
      if (key.sequence === "v") {
        key.preventDefault();
        if (selectedIds.length > 1) {
          store.getState().setStatus("Reveal original folder needs one Trash entry");
          return;
        }
        const revealEntry = selectedIds.length === 1
          ? trash?.entries.find((entry) => entry.id === selectedIds[0])
          : focused;
        if (!revealEntry) return;
        const parentPath = parentItemPath(revealEntry.originalPath);
        runTracked(async () => {
          await store.getState().open(parentPath);
          if (store.getState().currentPath !== parentPath) return;
          setOverlay(null);
          store.getState().selectRow(directoryEntryRowKey(parentPath, revealEntry.originalPath));
          store.getState().setStatus(`Opened original folder for /${revealEntry.originalPath}`);
        });
      }
      return;
    }
    if (overlayRef.current?.kind === "search") {
      const currentOverlay = overlayRef.current;
      if (key.name === "escape") {
        key.preventDefault();
        store
          .getState()
          .placeCursor(currentOverlay.originRowKey);
        store.getState().setStatus("Search cancelled");
        setOverlay(null);
      } else if (key.name === "return") {
        key.preventDefault();
        const query = listSearchQueryRef.current.trim();
        if (query) {
          lastListSearch.current = query;
          const match = searchList(
            navigationRef.current,
            currentOverlay.originRowKey,
            query,
            1,
          );
          if (match) {
            store.getState().selectRow(match);
            store.getState().setStatus(`/${query}`);
          } else {
            store
              .getState()
              .placeCursor(currentOverlay.originRowKey);
            store.getState().setStatus(`Pattern not found: ${query}`);
          }
        }
        setOverlay(null);
      }
      return;
    }

    if (
      overlay?.kind === "command" ||
      overlay?.kind === "jump" ||
      overlay?.kind === "todo-status" ||
      overlay?.kind === "todo-session-start" ||
      overlay?.kind === "todo-input" ||
      overlay?.kind === "item-picker" ||
      overlay?.kind === "opencode-session-picker" ||
      overlay?.kind === "inline-links" ||
      overlay?.kind === "chooser"
    ) {
      handleCommandKey({
        key,
        overlay,
        options: overlayOptions,
        runTask: runTracked,
        close: () => closeChoiceOverlay(overlay),
        setSelectedIndex: (selectedIndex) =>
          setOverlay((current) =>
            current?.kind === "command" ||
            current?.kind === "jump" ||
            current?.kind === "todo-status" ||
            current?.kind === "todo-session-start" ||
            current?.kind === "todo-input" ||
            current?.kind === "item-picker" ||
            current?.kind === "opencode-session-picker" ||
             current?.kind === "inline-links" ||
             current?.kind === "chooser"
              ? { ...current, selectedIndex }
              : current,
          ),
      });
      return;
    }

    if (key.name === "escape" && viewState.selectionHost) {
      runAction("selection.clear");
      return;
    }
    const actionId = actionIdForKey(key);
    if (actionId) {
      key.preventDefault();
      runAction(actionId);
    }
  });

  const currentItem = rowState.itemsByPath[rowState.currentPath];
  const openedRowKey = currentItem?.path
    ? openedItemRowKey(currentItem.path)
    : null;
  const openedDraft =
    draft?.kind === "rename" && draft.replacedRowKey === openedRowKey
      ? draft
      : null;
  const itemRows = useMemo(
    () =>
      rows.filter(
        (row) =>
          row.kind !== "opened-item" &&
          row.key !== openedDraft?.key,
      ),
    [rows, openedDraft?.key],
  );
  const trashSelectionRows = useMemo(
    () => selectionRowsForTrash(viewState.trash),
    [viewState.trash],
  );
  const selectionRows = useMemo(
    () => [
      ...selectionRowsFor(navigation.selectableRows, rowState),
      ...(overlay?.kind === "trash" ? trashSelectionRows : []),
    ],
    [navigation, rowState.zoomStack, overlay?.kind, trashSelectionRows],
  );
  useEffect(() => {
    store.getState().reconcileRowSelection(selectionRows);
  }, [selectionRows, store]);
  const selectedRowKeys = useMemo(
    () => new Set(store.getState().selectedRows(selectionRows).map((row) => row.key)),
    [
      selectionRows,
      store,
      viewState.selectionHost,
      viewState.selectionRowKeys,
    ],
  );
  const handleRowSelect = useCallback(
    (rowKey: string) => {
      const row = navigationRef.current.rowByKey.get(rowKey);
      store.getState().selectRow(rowKey);
      if (row?.kind === "title" && row.hasMetadata) {
        store.getState().toggleMetadata(row.item.path);
      }
    },
    [store],
  );
  const handleRowMenu = useCallback(
    (rowKey: string) => {
      if (!navigationRef.current.selectableIndexByKey.has(rowKey)) return;
      if (!store.getState().selectionRowKeys.includes(rowKey)) store.getState().selectRow(rowKey);
      setOverlay({ kind: "command", query: "", selectedIndex: 0 });
    },
    [store],
  );
  const slashAnchor =
    overlay?.kind === "slash-command" && draft
      ? slashCommandAnchor(itemRows, draft.key, terminal.height, draft.depth)
      : null;
  const redoStep = viewState.redoSteps.at(-1);
  const undoStep = viewState.undoSteps.at(-1);
  const historyHint = redoStep
    ? `Ctrl+R Redo ${redoStep.label}`
    : undoStep
      ? `u Undo ${undoStep.label}`
      : null;
  const selectedTrashIds = store.getState()
    .selectedRows(trashSelectionRows)
    .map((row) => row.key.slice("trash:".length));
  return (
    <box
      style={{
        width: "100%",
        height: "100%",
        flexDirection: "column",
        backgroundColor: COLORS.background,
      }}
    >
      <LocationLine
        selected={
          Boolean(
            (openedRowKey && (selectedRowKeys.has(openedRowKey) || viewState.selectedRowKey === openedRowKey)) ||
              (openedDraft?.key && selectedRowKeys.has(openedDraft.key)),
          )
        }
        focused={
          viewState.selectedRowKey === openedRowKey ||
          viewState.selectedRowKey === openedDraft?.key
        }
        editValue={openedDraft?.value}
        onEditInput={setDraftValue}
        inputRef={draftInputRef}
        onSelect={
          !overlay && !draft && openedRowKey
            ? () => store.getState().selectRow(openedRowKey)
            : undefined
        }
        basePath={basePath}
        routeLevels={viewState.routeLevels}
        zoomScopes={rowState.zoomStack}
        width={terminal.width}
      />
      <ItemPage
        rows={itemRows}
        focusedRowKey={viewState.selectedRowKey}
        selectedRowKeys={selectedRowKeys}
         height={Math.max(1, terminal.height - 2)}
        loading={viewState.loading}
        error={viewState.error}
        iconTheme={iconTheme}
        onDraftInput={handleDraftInput}
        draftInputRef={draftInputRef}
        draftFocused={!overlay}
        onRowSelect={
          !overlay && !draft
            ? handleRowSelect
            : undefined
        }
        onRowMenu={!overlay && !draft ? handleRowMenu : undefined}
      />
      <StatusBar
        status={`${viewState.migrations?.pending.length ? "[migrations pending] " : ""}${viewState.status}`}
        selectionCount={selectedRowKeys.size}
        filter={viewState.filter}
        historyNotice={viewState.historyNotice}
        historyHint={historyHint}
        searchQuery={overlay?.kind === "search" ? overlay.query : undefined}
        onSearchInput={setListSearchQuery}
      />
      {overlay?.kind === "trash" ? (
        <TrashOverlay
          entries={viewState.trash?.entries ?? []}
          unavailable={viewState.trash?.unavailable ?? []}
          selectedIndex={overlay.selectedIndex}
          selectedIds={selectedTrashIds}
          preview={overlay.previewId && overlay.preview
            ? { id: overlay.previewId, content: overlay.preview }
            : null}
          confirmingDelete={overlay.confirmingDelete}
          confirmationIndex={overlay.confirmationIndex}
          width={terminal.width}
          height={terminal.height}
        />
      ) : null}
      {overlay?.kind === "todo-schedule" ? (
        <ScheduleOverlay
          target={todosLabel(overlay.paths)}
          values={overlay.values}
          activeField={overlay.activeField}
          editing={overlay.editing}
          width={terminal.width}
          height={terminal.height}
          onInput={setScheduleEditorValue}
          onFieldSelect={selectScheduleEditorField}
        />
      ) : null}
      {overlay?.kind === "todo-block" ? (
        <TodoBlockOverlay
          path={overlay.path}
          values={overlay.values}
          activeField={overlay.activeField}
          editing={overlay.editing}
          width={terminal.width}
          height={terminal.height}
          onInput={setBlockEditorValue}
          onFieldSelect={(field) => {
            if (field === "by") {
              selectBlockEditorField(field);
              return;
            }
            selectBlockEditorField(field);
          }}
        />
      ) : null}
      {overlay?.kind === "facet-picker" ? (
        <FacetPickerOverlay
          mode={overlay.picker.mode}
          query={overlay.picker.query}
          adding={overlay.picker.adding}
          rows={facetRows}
          selectedIndex={Math.min(
            overlay.picker.selectedIndex,
            Math.max(0, selectableFacetRows(facetRows).length - 1),
          )}
          width={terminal.width}
          height={terminal.height}
          onQueryInput={(query) =>
            setFacetPicker((p) => ({ ...p, query, selectedIndex: 0 }))
          }
          onSelectIndex={(selectedIndex) =>
            setFacetPicker((p) => ({ ...p, selectedIndex }))
          }
        />
      ) : null}
      {overlay?.kind === "comment-form" ? <CommentFormOverlay
        path={overlay.path}
        values={overlay.values}
        aboutChoices={overlay.aboutChoices}
        activeField={overlay.activeField}
        error={overlay.error}
        saving={overlay.saving}
        width={terminal.width}
        height={terminal.height}
        onInput={(value) => setOverlay((current) => current?.kind === "comment-form" && !current.saving && (current.activeField === "summary" || current.activeField === "body") ? { ...current, values: { ...current.values, [current.activeField]: value }, error: "" } : current)}
        onFieldSelect={(activeField) => setOverlay((current) => current?.kind === "comment-form" && !current.saving ? { ...current, activeField } : current)}
      /> : null}
      {overlay?.kind === "todo-calendar" ? <CalendarOverlay
        path={overlay.path}
        mode={overlay.mode}
        values={overlay.values}
        activeField={overlay.activeField}
        error={overlay.error}
        saving={overlay.saving}
        width={terminal.width}
        height={terminal.height}
        onInput={(value) => setOverlay((current) => current?.kind === "todo-calendar" && !current.saving ? { ...current, values: { ...current.values, [current.activeField]: value }, error: "" } : current)}
        onFieldSelect={(activeField) => setOverlay((current) => current?.kind === "todo-calendar" && !current.saving ? { ...current, activeField } : current)}
      /> : null}
      {overlay?.kind === "todo-reminder" ? (
        <ReminderOverlay
          path={overlay.path}
          value={overlay.value}
          editing={overlay.editing}
          width={terminal.width}
          height={terminal.height}
          onInput={setReminderEditorValue}
          onFieldSelect={() => {
            if (!overlay.editing) {
              setOverlay({ ...overlay, editing: true });
              store.getState().setStatus("Editing reminder");
            }
          }}
        />
      ) : null}
      {overlay?.kind === "command" ||
      overlay?.kind === "jump" ||
      overlay?.kind === "todo-status" ||
      overlay?.kind === "todo-session-start" ||
      overlay?.kind === "todo-input" ||
      overlay?.kind === "item-picker" ||
      overlay?.kind === "opencode-session-picker" ||
      overlay?.kind === "inline-links" ||
      overlay?.kind === "chooser" ? (
        <CommandBar
          key={overlay.kind}
          query={
            overlay.kind === "inline-links"
              ? "Inline item links"
              : overlay.kind === "chooser"
                ? overlay.title
              : overlay.query
          }
          options={overlayOptions}
          selectedIndex={Math.min(
            overlay.selectedIndex,
            Math.max(0, overlayOptions.length - 1),
          )}
          searching={
            overlay.kind === "opencode-session-picker"
              ? overlay.searching
              : overlay.kind === "todo-session-start"
                ? overlay.loading
              : overlay.kind === "jump" || overlay.kind === "item-picker"
                ? viewState.searchLoading
                : false
          }
          prompt={
            overlay.kind === "opencode-session-picker"
              ? "OpenCode › "
              : overlay.kind === "command"
                ? "Command › "
                : overlay.kind === "jump"
                  ? "Jump › "
                  : overlay.kind === "todo-status"
                    ? "Status › "
                    : overlay.kind === "todo-session-start"
                      ? "Agent › "
                    : undefined
          }
          itemPicker={overlay.kind === "item-picker"}
          chooser={overlay.kind === "inline-links" || overlay.kind === "chooser"}
          hint={
            overlay.kind === "item-picker" &&
            (overlay.mode === "move" ||
              overlay.mode === "move-and-leave-links" ||
              overlay.mode === "symlink-in" ||
              overlay.mode === "todo-blocker")
              ? overlay.mode === "move"
                ? "directories + todos · enter move · esc close"
                : overlay.mode === "move-and-leave-links"
                  ? "directories + todos · enter move and leave links · esc close"
                  : overlay.mode === "symlink-in"
                    ? "directories + todos · enter add links · esc close"
                    : "todos · enter choose blocker · esc close"
                : overlay.kind === "item-picker" &&
                    overlay.mode === "blank-replacement-symlink"
                  ? "items · enter replace blank text item · esc cancel"
                : overlay.kind === "jump"
                  ? "files + directories + todos + queries · enter open · esc close"
                  : overlay.kind === "todo-status"
                    ? "type to filter statuses · enter set · esc close"
                  : overlay.kind === "todo-session-start"
                    ? "agents on configured servers · enter start session · esc close"
                    : overlay.kind === "opencode-session-picker"
                      ? overlay.target.kind === "todo"
                        ? "recent sessions · type to search · enter assign agent · esc close"
                        : overlay.target.kind === "message"
                          ? "recent sessions · type to search · enter send the message · esc close"
                        : overlay.target.kind === "blank-replacement"
                          ? "recent sessions · type to search · enter replace blank text item · esc close"
                          : "recent sessions · type to search · enter link · esc close"
                      : overlay.kind === "todo-input" && overlay.mode === "comment-body"
                        ? "alt+enter line break · enter save · esc close"
                        : undefined
          }
          width={terminal.width}
          height={terminal.height}
          onQueryInput={
            overlay.kind === "command"
              ? setCommandQuery
              : overlay.kind === "jump"
                ? setJumpQuery
                : overlay.kind === "todo-status"
                  ? setTodoStatusQuery
                : overlay.kind === "todo-session-start"
                  ? setTodoSessionStartQuery
              : overlay.kind === "todo-input"
                        ? setTodoInputQuery
                    : overlay.kind === "item-picker"
                      ? setPickerQuery
                      : overlay.kind === "opencode-session-picker"
                        ? setOpenCodeSessionQuery
                        : () => {}
          }
          loadingMessage={
            overlay.kind === "opencode-session-picker"
              ? "Searching OpenCode sessions…"
              : overlay.kind === "todo-session-start"
                ? "Listing agents on configured servers…"
              : undefined
          }
          emptyMessage={
            overlay.kind === "opencode-session-picker"
              ? "No matching OpenCode sessions"
              : overlay.kind === "todo-session-start"
                ? "No agents answered on configured OpenCode servers"
              : overlay.kind === "jump"
                ? "No matching items"
              : undefined
          }
          onOptionClick={(selectedIndex) =>
            runCommandOption({
              options: overlayOptions,
              selectedIndex,
              runTask: runTracked,
              close: () => closeChoiceOverlay(overlay),
            })
          }
         />
       ) : null}
      {overlay?.kind === "slash-command" && slashAnchor ? (
        <SlashCommandMenu
          query={overlay.query}
          options={slashOptions}
          selectedIndex={Math.min(
            overlay.selectedIndex,
            Math.max(0, slashOptions.length - 1),
          )}
          anchorTop={slashAnchor.top}
          anchorLeft={slashAnchor.left}
          width={terminal.width}
          height={terminal.height}
          onQueryInput={setSlashQuery}
          onOptionClick={runSlashCommand}
        />
      ) : null}
      {viewState.migrationPrompt ? <MigrationsOverlay state={viewState} width={terminal.width} /> : null}
      {overlay?.kind === "help" ? (
        <HelpOverlay width={terminal.width} height={terminal.height} offset={overlay.offset} />
      ) : null}
    </box>
  );
}

function initialSelectionRow(rows: OriRow[], zoomed: boolean): OriRow | undefined {
  const contentSelection = rows.find(
    (row) => isContentsSelectionRow(row) && isRestorableRow(row, zoomed),
  );
  if (contentSelection) return contentSelection;
  return (
    rows.find(
      (row) =>
        (row.kind === "title" || row.kind === "todo-metadata" || row.kind === "detail-field") &&
        isRestorableRow(row, zoomed),
    ) ?? rows.find((row) => isRestorableRow(row, zoomed))
  );
}

function selectionRowsForTrash(
  trash: OriStoreState["trash"],
): SelectionRow[] {
  return (trash?.entries ?? []).map((entry) => ({
    key: `trash:${entry.id}`,
    host: { kind: "trash", path: "" },
    placementPath: entry.originalPath,
    contentPath: entry.originalPath,
  }));
}

function isContentsSelectionRow(row: OriRow): boolean {
  return (
    row.kind === "item" ||
    row.kind === "text-item" ||
    row.kind === "file-line" ||
    row.kind === "file-lines-more"
  );
}

/** Places the open editor's row: a creation draft's editor in place of the row ori-view placed it as, any other editor in place of the row it edits. */
function withDraftRow(rows: OriRow[], draft: DraftState | null): OriRow[] {
  if (!draft) return rows;
  const row = draftRow(draft);
  if (draft.kind === "new") return rows.map((candidate) => candidate.key === draft.key ? { ...row, railScopes: candidate.railScopes } : candidate);
  const replace = (index: number, replacement: DraftRow) =>
    index === -1 ? [...rows, row] : [...rows.slice(0, index), replacement, ...rows.slice(index + 1)];
  if (draft.kind === "rename" || draft.kind === "detail-field") {
    const index = rows.findIndex((candidate) => candidate.key === draft.replacedRowKey);
    const source = rows[index];
    if (draft.kind === "detail-field" && !source) return [row, ...rows];
    if (draft.kind === "detail-field" && (source?.kind === "title" || source?.kind === "item")) {
      return [...rows.slice(0, index + 1), { ...row, railScopes: source.railScopes }, ...rows.slice(index + 1)];
    }
    return replace(index, {
      ...row,
      railScopes: source?.railScopes,
      identityRow: source?.kind === "title" || source?.kind === "item" ? source : undefined,
    });
  }
  if (draft.kind === "file-line") {
    if (draft.edit) return replace(rows.findIndex((candidate) => candidate.key === draft.replacedRowKey), row);
    const index = rows.findIndex(
      (candidate) =>
        candidate.kind === "file-line" &&
        candidate.filePath === draft.filePath &&
        candidate.lineIndex >= draft.lineIndex,
    );
    return index === -1
      ? [...rows, row]
      : [...rows.slice(0, index), row, ...rows.slice(index)];
  }
  const index = rows.findIndex(
    (candidate) =>
      candidate.key === draft.relativeRowKey ||
      (directoryRowLocation(candidate)?.directoryPath === draft.directoryPath &&
        directoryRowLocation(candidate)?.entryPath === draft.editEntryPath),
  );
  return replace(index, row);
}

/** The open editor's row. */
function draftRow(draft: DraftState): DraftRow {
  return {
    kind: "draft",
    key: draft.key,
    mode:
      draft.kind === "directory-text-item" || draft.kind === "new"
        ? "create"
        : draft.kind === "detail-field"
          ? "rename"
          : draft.kind,
    itemType:
      draft.kind === "new"
        ? draft.draft.type === "session-link" ? "symlink" : draft.draft.type
        : draft.kind === "rename"
          ? draft.itemType
          : "text",
    value: draft.value,
    fieldLabel: draft.kind === "detail-field" ? `${draft.field}:` : undefined,
    lineIndex: draft.kind === "file-line" ? draft.lineIndex : undefined,
    lineNumberWidth:
      draft.kind === "file-line" ? draft.lineNumberWidth : undefined,
    depth: draft.depth,
  };
}

function directoryRowLocation(
  row: OriRow,
): { directoryPath: string; entryPath: string } | null {
  if (row.kind === "item" && row.directoryPath !== null) {
    return { directoryPath: row.directoryPath, entryPath: row.entryPath };
  }
  if (row.kind === "text-item") {
    return { directoryPath: row.directoryPath, entryPath: row.entryPath };
  }
  return null;
}

function draftHierarchyMoveTarget(
  rows: OriRow[],
  draft: { key: string; depth: number; directoryPath: string },
  direction: "indent" | "outdent",
): {
  parentPath: string;
  relativeTo?: string;
  position: "below" | "end";
  expandParent?: ItemRow;
} | null {
  if (direction === "outdent") {
    if (draft.directoryPath === "") return null;
    return {
      parentPath: parentItemPath(draft.directoryPath),
      relativeTo: draft.directoryPath,
      position: "below",
    };
  }

  const draftIndex = rows.findIndex((row) => row.key === draft.key);
  if (draftIndex === -1) return null;
  for (let index = draftIndex - 1; index >= 0; index -= 1) {
    const row = rows[index]!;
    if (!isSelectableRow(row) || row.depth !== draft.depth) continue;
    const location = directoryRowLocation(row);
    if (location?.directoryPath !== draft.directoryPath) continue;
    return row.kind === "item"
      ? {
          parentPath: row.item.path,
          position: "end",
          expandParent: row.expanded ? undefined : row,
        }
      : null;
  }
  return null;
}

function slashCommandAnchor(
  rows: OriRow[],
  rowKey: string,
  terminalHeight: number,
  depth: number,
): { top: number; left: number } | null {
  const rowIndex = rows.findIndex((row) => row.key === rowKey);
  if (rowIndex === -1) return null;
  const viewportHeight = Math.max(1, terminalHeight - 2);
  const maxStart = Math.max(0, rows.length - viewportHeight);
  const selectedIndex = Math.max(0, rowIndex);
  const start = Math.max(
    0,
    Math.min(maxStart, selectedIndex - Math.floor(viewportHeight / 3)),
  );
  return {
    top: 1 + selectedIndex - start,
    left: 1 + depth * 2,
  };
}

function directoryEntryRowKey(directoryPath: string, entryPath: string): string {
  return `directory:${directoryPath}:entry:${entryPath}`;
}

function isRestorableRow(row: OriRow, zoomed: boolean): boolean {
  return isSelectableRow(row) && !(zoomed && row.kind === "opened-item");
}

function rowAbove(rows: OriRow[], rowKey: string): string | null {
  const index = rows.findIndex((row) => row.key === rowKey);
  if (index === -1) return null;
  return (
    rows
      .slice(0, index)
      .reverse()
      .find((row) => isSelectableRow(row))?.key ?? null
  );
}

function selectionFallbackKey(
  previousRows: OriRow[],
  currentRows: OriRow[],
  selectedRowKey: string,
  zoomed: boolean,
): string | null {
  const selectedIndex = previousRows.findIndex(
    (row) => row.key === selectedRowKey,
  );
  if (selectedIndex === -1) return null;
  const currentKeys = new Set(
    currentRows
      .filter((row) => isRestorableRow(row, zoomed))
      .map((row) => row.key),
  );
  const next = previousRows
    .slice(selectedIndex + 1)
    .find((row) => currentKeys.has(row.key));
  if (next) return next.key;
  return (
    previousRows
      .slice(0, selectedIndex)
      .reverse()
      .find((row) => currentKeys.has(row.key))?.key ?? null
  );
}

function creatableType(type: string): CreatableItemType {
  if (
    type === "todo" ||
    type === "md" ||
    type === "folder" ||
    type === "symlink"
  ) {
    return type;
  }
  return "file";
}

function renameValue(item: OriItem): string {
  if (item.title) return item.title;
  if (item.entryKind === "directory") return item.name;
  const extension = item.name.lastIndexOf(".");
  return extension > 0 ? item.name.slice(0, extension) : item.name;
}

/** Where a rename's continuation goes beside its row (NEW-04); the opened item's has none, so its parent is revealed. */
function failedCreationOptions(rows: OriRow[], selectedRowKey: string | null, discard: (row: PendingRow) => void): CommandOption[] {
  const failed = rows.find((row): row is PendingRow => row.kind === "pending" && row.key === selectedRowKey && row.state === "failed");
  return failed ? [{
    key: "creation:discard",
    label: failed.replaces ? "Discard replacement" : "Discard creation",
    description: "Drop this failed creation without saving it",
    run: () => discard(failed),
  }] : [];
}

function buildDraftTypeOptions(
  draft: DraftState | null,
  changeType: (type: DraftType) => void,
  discard: () => void,
): CommandOption[] {
  if (!draft) return [];
  const discardOption: CommandOption = {
    key: "editor:discard",
    label: draft.kind === "new" && draft.draft.replacesTextItem
      ? "Discard replacement"
      : "Discard changes",
    description: "Leave this editor without saving",
    run: discard,
  };
  if (draft.kind !== "new") {
    return [discardOption];
  }
  const current = draft.draft.type;
  return [discardOption, ...DRAFT_TYPES
    .filter((type) => type !== current)
    .map((type) => ({
      key: `draft-type:${type}`,
      label: `Change draft to ${draftTypeLabel(type)}`,
      description: "Change this uncommitted draft without touching the filesystem",
      run: () => changeType(type),
    }))];
}

function buildSlashCommandOptions(
  query: string,
  draft: DraftState | null,
  changeType: (type: "text" | "todo" | "folder" | "file" | "md", value: string) => void,
  changeText: (value: string) => void,
  changeHeading: (value: string) => void,
  startSymlink: () => void,
  changeExistingType: (
    type: Extract<
      OriBlankTextItemReplacementChoice["type"],
      "todo" | "query" | "folder" | "file" | "md"
    >,
  ) => void,
  startExistingSymlink: () => void,
  startExistingSessionLink: () => void,
  leaveDraftFor: (id: CommandId) => void,
): CommandOption[] {
  if (!isTextDraft(draft)) {
    return [];
  }
  const existing = draft?.kind === "directory-text-item";
  // What each option does to the open text item stays here; the list and labels are the registry's.
  const choose = (creates: Creation): (() => void) => {
    switch (creates) {
      case "text":
        return existing ? () => changeText("") : () => changeType("text", "");
      case "heading":
        return () => changeHeading("");
      case "symlink":
        return existing ? startExistingSymlink : startSymlink;
      case "session-link":
        return existing ? startExistingSessionLink : () => leaveDraftFor("opencode.link-session");
      case "query":
        return existing ? () => changeExistingType("query") : () => leaveDraftFor("query.create");
      default:
        return existing ? () => changeExistingType(creates) : () => changeType(creates, "");
    }
  };
  return slashOptions(query.trim()).map((option) => ({
    key: `slash:${option.creates}`,
    label: option.label,
    description: option.hint,
    searchText: `${option.label} ${option.aliases}`.toLowerCase(),
    run: choose(option.creates),
  }));
}

function draftTypeLabel(type: string): string {
  if (type === "md") return "Markdown";
  return type;
}

function blankReplacementLabel(type: OriBlankTextItemReplacementChoice["type"]): string {
  if (type === "md") return "Markdown";
  if (type === "session-link") return "Link to session";
  return type;
}

function buildCommandOptions(
  query: string,
  context: ActionContext,
  draftOptions: CommandOption[] = [],
): CommandOption[] {
  const normalized = query.trim().toLowerCase();
  const inputOption = context.editingInline ? null : buildInputOption(query, context);
  const historyOptions: CommandOption[] = context.editingInline
    ? [
        {
          key: "action:history.undo",
          label: `Undo ${context.state.undoSteps.at(-1)?.label ?? ""}`.trim(),
          description: "Commit this editor, then undo",
          searchText: "undo history",
          run: () => context.runAction("history.undo"),
        },
        {
          key: "action:history.redo",
          label: `Redo ${context.state.redoSteps.at(-1)?.label ?? ""}`.trim(),
          description: "Commit this editor, then redo",
          searchText: "redo history",
          run: () => context.runAction("history.redo"),
        },
      ]
    : [];
  const actionOptions = availableActions(context)
    .filter(
      (action) =>
        !isHiddenAction(action, context) &&
        action.id !== "history.undo" &&
        action.id !== "history.redo" &&
        ((!context.editingInline && draftOptions.length === 0) ||
          action.id === "directory.insert-inline-link"),
    )
    .map((action) => ({
      key: `action:${action.id}`,
      label: actionLabel(action, context),
      description: actionKeyHint(action),
      searchText: commandSearchText(action.id, actionLabel(action, context)),
      keepOpen: action.keepsCommandBarOpen,
      run: () => context.runAction(action.id),
    }));

  return [
    ...(draftOptions.length === 0 && !context.editingInline && inputOption ? [inputOption] : []),
    ...fuzzyCommandOptions(draftOptions, normalized),
    ...fuzzyCommandOptions(historyOptions, normalized),
    ...fuzzyCommandOptions(actionOptions, normalized),
  ];
}

function buildJumpOptions(context: ActionContext): CommandOption[] {
  return context.state.searchResults
    .map((path) => context.state.itemsByPath[path])
    .filter(Boolean)
    .map((item) => ({
      key: `jump:${item.path}`,
      label: displayTitle(item) || ".",
      description: parentItemPath(item.path) || undefined,
      searchText: `${displayTitle(item)} ${item.path}`,
      run: async () => context.store.getState().open(item.path),
    }));
}

function buildItemPickerOptions(
  overlay: Extract<Overlay, { kind: "item-picker" }>,
  store: OriStore,
  startSymlink: (item: OriItem) => Promise<unknown> | void,
  replaceBlankWithSymlink: (input: OriBlankTextItemReplacementInput) => Promise<void>,
  insertLink: (item: OriItem) => void,
  moveItems: (parentPath: string) => Promise<boolean>,
  selectBlocker: (item: OriItem) => void,
): CommandOption[] {
  const state = store.getState();
  const destinationPaths =
    overlay.mode === "move" ||
    overlay.mode === "move-and-leave-links" ||
    overlay.mode === "symlink-in"
      ? overlay.paths
      : null;
  const rootName = state.config?.workspaceRoot.split("/").filter(Boolean).at(-1) ?? "workspace";
  const linksToRoot =
    (overlay.mode === "directory" || overlay.mode === "symlink" || overlay.mode === "blank-replacement-symlink") &&
    state.itemsByPath[""] !== undefined &&
    rootName.toLowerCase().includes(overlay.query.trim().toLowerCase());
  const candidates = [
    ...(linksToRoot ? [state.itemsByPath[""]!] : []),
    ...(destinationPaths !== null && !overlay.query.trim()
      ? Object.values(state.itemsByPath)
      : state.searchResults
        .map((path) => state.itemsByPath[path])
        .filter((item): item is OriItem => Boolean(item))),
  ];
  return [...new Map(candidates.map((item) => [item.path, item])).values()]
    .filter((item) =>
      Boolean(
        item &&
          (overlay.mode !== "todo-blocker" || item.type === "todo") &&
          (overlay.mode !== "todo-blocker" || item.path !== overlay.path) &&
          (overlay.mode !== "inline-link" || item.path !== "") &&
          (overlay.mode !== "directory" || item.path !== overlay.directoryPath) &&
          (destinationPaths === null ||
            (item.entryKind === "directory" &&
              !destinationPaths.some(
                (path) => item.path === path || item.path.startsWith(`${path}/`),
              ))),
      ),
    )
    .map((item) => ({
      key: `insert:${item.path}`,
      label: item.path === "" ? rootName : displayTitle(item),
      description: `${item.path || "."} · ${item.type}`,
      closeWhenDone: overlay.mode === "move" || overlay.mode === "move-and-leave-links",
      run: async () => {
        if (overlay.mode === "symlink") {
          await startSymlink(item);
          return;
        }
        if (overlay.mode === "blank-replacement-symlink") {
          await replaceBlankWithSymlink({
            path: overlay.path,
            baseVersion: overlay.baseVersion,
            directoryPath: overlay.directoryPath,
            type: "symlink",
            targetPath: item.path,
          });
          return;
        }
        if (overlay.mode === "inline-link") {
          insertLink(item);
          return;
        }
        if (overlay.mode === "move" || overlay.mode === "move-and-leave-links") return moveItems(item.path);
        if (overlay.mode === "symlink-in") {
          const entryPaths = await store.getState().createSymlinks({
            directoryPath: item.path,
            targetPaths: overlay.paths,
            position: "top",
          });
          const selected = entryPaths?.at(-1);
          if (selected) {
            store
              .getState()
              .selectRow(directoryEntryRowKey(item.path, selected));
          }
          return;
        }
        if (overlay.mode === "todo-blocker") {
          selectBlocker(item);
          return;
        }
        const entryPath = await store.getState().createSymlink({
          directoryPath: overlay.directoryPath,
          targetPath: item.path,
          relativeTo: overlay.relativeTo,
          position: overlay.position,
        });
        if (entryPath) {
          store
            .getState()
            .selectRow(directoryEntryRowKey(overlay.directoryPath, entryPath));
        }
      },
    }));
}

function buildOpenCodeSessionOptions(
  overlay: Extract<Overlay, { kind: "opencode-session-picker" }>,
  store: OriStore,
  selectCreated: (path: string) => void,
  replaceBlankWithSession: (input: OriBlankTextItemReplacementInput) => Promise<void>,
): CommandOption[] {
  return overlay.sessions.map((session) => ({
    key: `${session.serverId}:${session.sessionId}`,
    label: session.title,
    description: `${sessionStateGlyph(session.state)} ${session.activity} · ${session.serverId} · ${session.directory}`,
    run: async () => {
      const target = overlay.target;
      if (target.kind === "todo") {
        await store.getState().assignTodo(target.todoPath, session.uri);
        return;
      }
      if (target.kind === "message") {
        const sent = await store.getState().messageAgent({ path: target.path, text: target.text, target: { kind: "session", serverId: session.serverId, sessionId: session.sessionId } });
        if (sent) store.getState().setStatus(`Sent to ${session.title}${sent.assigned ? " and assigned" : ""}`);
        return;
      }
      if (target.kind === "blank-replacement") {
        await replaceBlankWithSession({
          path: target.path,
          baseVersion: target.baseVersion,
          directoryPath: target.directoryPath,
          type: "session-link",
          title: session.title,
          sessionUri: session.uri,
        });
        return;
      }
      const item = await store.getState().createItem({
        parentPath: target.parentPath,
        title: `${session.sessionId}.uri`,
        name: `${session.sessionId}.uri`,
        type: "file",
        body: `${session.uri}\n`,
        relativeTo: target.relativeTo,
        position: target.position,
      });
      if (item) selectCreated(item.path);
    },
  }));
}

function sessionStateGlyph(
  state: OriOpenCodeSessionSummary["state"],
): string {
  if (state === "working") return "●";
  if (state === "watching") return "◎";
  if (state === "blocked") return "!";
  if (state === "permission") return "!";
  if (state === "question") return "?";
  if (state === "replied") return "↩";
  if (state === "failed") return "×";
  if (state === "idle") return "○";
  return "?";
}

function buildTodoSessionStartOptions(
  overlay: Extract<Overlay, { kind: "todo-session-start" }>,
  store: OriStore,
): CommandOption[] {
  const options = overlay.choices.map(({ serverId, agent }) => ({
    key: `agent:${serverId}:${agent}`,
    label: agent,
    description: `start ${agent} on ${serverId} for /${overlay.path}`,
    searchText: `${agent} ${serverId}`,
    run: async () => {
      await store.getState().startTodoAgent({ path: overlay.path, serverId, agent });
    },
  }));
  return fuzzyCommandOptions(options, overlay.query.trim().toLowerCase());
}

/** The todos a form edits: one by its path, several by their count. */
function todosLabel(paths: string[]): string {
  return paths.length === 1 ? `/${paths[0]}` : `${paths.length} todos`;
}

function buildStatusOptions(
  overlay: Extract<Overlay, { kind: "todo-status" }>,
  store: OriStore,
): CommandOption[] {
  const currentStatus = overlay.currentStatus.toLowerCase();
  const options = TODO_STATUS_VALUES.map((status) => ({
    key: `status:${status}`,
    label: `${status === currentStatus ? "✓ " : ""}${statusLabel(status)}`,
    description:
      status === currentStatus
        ? "current status"
        : `set ${todosLabel(overlay.paths)} to ${statusLabel(status)}`,
    searchText: `${status} ${statusLabel(status)}`,
    run: async () => {
      const [path, ...others] = overlay.paths;
      if (others.length) await store.getState().updateTodos(overlay.paths, { status });
      else await store.getState().setTodoStatus(path!, status);
    },
  }));
  return fuzzyCommandOptions(options, overlay.query.trim().toLowerCase());
}

function buildTodoInputOptions(
  overlay: Extract<Overlay, { kind: "todo-input" }>,
  store: OriStore,
  chooseSession: (target: OpenCodeSessionTarget) => void,
): CommandOption[] {
  const rawValue = overlay.query;
  const value = rawValue.trim();
  if (overlay.mode === "comment-title") {
    return [{
      key: "comment-title:set",
      label: "Set title",
      description: value || "use the body's first line",
      run: async () => {
        await store.getState().updateComment({ path: overlay.path, summary: value || null });
      },
    }];
  }
  if (overlay.mode === "comment-body") {
    return [{
      key: "comment-body:set",
      label: "Set body",
      description: value.replace(/\s+/g, " ") || "empty body",
      run: async () => {
        await store.getState().updateComment({ path: overlay.path, body: rawValue });
      },
    }];
  }
  if (overlay.mode === "url") {
    return [{
      key: "todo-url:set",
      label: value ? "Set URL" : "Clear URL",
      description: value || "clear URL",
      run: async () => {
        await store.getState().setTodoUrl(overlay.path, value);
      },
    }];
  }
  if (overlay.mode === "review") {
    return [{
      key: "todo-review:set",
      label: value ? "Set review ask" : "Clear review ask",
      description: value || "clear review ask",
      run: async () => {
        await store.getState().setTodoReview(overlay.path, value);
      },
    }];
  }
  if (overlay.mode === "description") {
    return [
      {
        key: "todo-description:set",
        label: "Set description",
        description: value || "clear description",
        run: async () => {
          await store.getState().setTodoDescription(overlay.path, value);
        },
      },
    ];
  }
  if (overlay.mode === "agent-message") {
    const item = placedItem(store.getState(), overlay.path);
    const target = item ? agentMessageTarget(item, store.getState().config?.opencodeServers ?? []) : null;
    if (!target) return [{ key: "agent-message:none", label: "No agent servers are configured", run: () => {} }];
    const label = target.kind === "new" ? "a new session" : (item && itemSessionTitle(item)) ?? "the assigned session";
    const send: CommandOption = {
      key: "agent-message:send",
      label: `Send to ${label}`,
      description: value || "no message, just the handoff",
      run: async () => {
        const sent = await store.getState().messageAgent({ path: overlay.path, text: value, target });
        if (sent) store.getState().setStatus(`Sent to ${label}${sent.assigned ? " and assigned" : ""}`);
      },
    };
    if (!value) return target.kind === "new" ? [send] : [];
    return [send, {
      key: "agent-message:choose",
      label: "Send to another session…",
      description: "Choose a new or recent session for this message",
      run: () => chooseSession({ kind: "message", path: overlay.path, text: value }),
    }];
  }
  if (overlay.mode === "next") {
    return [{
      key: "todo-next:set",
      label: value ? "Set next action" : "Clear next action",
      description: value || "clear next action",
      run: async () => {
        await store.getState().setTodoNext(overlay.path, value || null);
      },
    }];
  }
  if (overlay.mode === "link" && overlay.link) {
    const edit = overlay.link;
    return [{
      key: "todo-link:set",
      label: edit.replace ? "Set link" : "Add link",
      description: value || "nothing to add",
      run: async () => {
        const saved = await saveLink(store, edit, value);
        if (saved) store.getState().selectRow(`${edit.field}:value:${saved.index}:line:0`);
      },
    }];
  }
  if (overlay.mode === "links") {
    const links = rawValue.split(/\r?\n/).map((link) => link.trim()).filter(Boolean);
    return [{
      key: "todo-links:set",
      label: links.length ? `Set ${links.length} links` : "Clear links",
      description: links.join(" · ") || "clear links",
      run: async () => {
        await store.getState().setTodoLinks(overlay.path, links);
      },
    }];
  }
  return [];
}

function scheduleValues(schedule: TodoSchedule | null): ScheduleValues {
  return {
    from: schedule?.from ?? "",
    by: schedule?.by ?? "",
    repeat: schedule?.repeat ?? "",
    description: schedule?.description ?? "",
  };
}

function buildInputOption(
  query: string,
  context: ActionContext,
): CommandOption | null {
  const savedQuery = /^create query\s+([^|]+)\|\s*(.+)$/i.exec(query);
  if (savedQuery)
    return {
      key: "input:create-query",
      label: `Create query “${savedQuery[1]!.trim()}”`,
      description: savedQuery[2]!.trim(),
      run: () =>
        context.store
          .getState()
          .createQuery(savedQuery[1]!.trim(), savedQuery[2]!.trim()),
    };
  const queryExpression = /^query\s+(.+)$/i.exec(query);
  if (queryExpression)
    return {
      key: "input:create-query",
      label: "Create untitled query",
      description: queryExpression[1]!.trim(),
      run: () =>
        context.store
          .getState()
          .createQuery("Untitled query", queryExpression[1]!.trim()),
    };
  const layers = /^expand\s+([1-9])$/i.exec(query);
  if (layers)
    return {
      key: "input:expand-layers",
      label: `Show ${layers[1]} layers`,
      description: `z${layers[1]}`,
      run: () =>
        dispatchAction(expandToLayersActionId(Number(layers[1]) as LayerCount), context),
    };
  const save = /^save query\s+(.+)$/i.exec(query);
  if (save)
    return {
      key: "input:save-query",
      label: `Save query “${save[1]!.trim()}”`,
      description: context.state.config?.filter || undefined,
      run: () => context.store.getState().saveViewAsQuery(save[1]!.trim()),
    };
  return null;
}

/**
 * The overlay query is a focused <input>, so this only claims the keys that
 * drive the option list. Each one calls preventDefault so the input does not
 * also act on it; the rest reach the input and arrive back via onQueryInput.
 */
function handleCommandKey(input: {
  key: KeyEvent;
  overlay: ChoiceOverlay;
  options: CommandOption[];
  runTask(run: () => unknown): void;
  close(): void;
  setSelectedIndex(index: number): void;
}): void {
  const { key, overlay, options } = input;
  if (key.name === "escape") {
    key.preventDefault();
    input.close();
    return;
  }
  if (
    key.name === "down" ||
    ((overlay.kind === "inline-links" ||
      overlay.kind === "chooser" ||
      overlay.kind === "todo-status" ||
      overlay.kind === "todo-session-start") &&
      key.sequence === "j")
  ) {
    key.preventDefault();
    input.setSelectedIndex(
      Math.max(0, Math.min(options.length - 1, overlay.selectedIndex + 1)),
    );
    return;
  }
  if (
    key.name === "up" ||
    ((overlay.kind === "inline-links" ||
      overlay.kind === "chooser" ||
      overlay.kind === "todo-status" ||
      overlay.kind === "todo-session-start") &&
      key.sequence === "k")
  ) {
    key.preventDefault();
    input.setSelectedIndex(Math.max(0, overlay.selectedIndex - 1));
    return;
  }
  if (key.name === "return") {
    key.preventDefault();
    runCommandOption({
      options,
      selectedIndex: overlay.selectedIndex,
      runTask: input.runTask,
      close: input.close,
    });
  }
}

function runCommandOption(input: {
  options: CommandOption[];
  selectedIndex: number;
  runTask(run: () => unknown): void;
  close(): void;
}): void {
  const option = input.options[input.selectedIndex];
  if (!option) return;
  if (option.closeWhenDone) {
    input.runTask(async () => {
      if (await option.run() !== false) input.close();
    });
    return;
  }
  if (!option.keepOpen) input.close();
  input.runTask(() => option.run());
}
