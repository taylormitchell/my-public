import { itemExpandable, viewRows, type MovePlanRow } from "../../client/view";
import { selectionEvent } from "../../client/selection";
import type { KeyEvent } from "@opentui/core";
import { spawnSync } from "node:child_process";
import type { OriStore, OriStoreState } from "../../client/store";
import { savedListingField } from "../../shared/directory";
import type { SelectionRow } from "../../client/interaction";
import { commandKeys, commandName, commandsByKey, isKeySequence, tuiKeyLabel, type CommandId } from "../../client/commands";
import { fileLineSelectionRows } from "./selection";
import {
  clipboardForPaste,
  sharedClipboard,
  writeTerminalClipboard,
  type OriClipboard,
} from "./clipboard";
import { clipboardPlainText } from "../../client/clipboard";
import {
  directoryTextItemDraftValue,
} from "./directory-text-item-text";
import { editSourceFile } from "./source-editor";
import { editWorkspaceSettings } from "./workspace-settings";
import type { FacetPickerMode } from "./facet-picker";
import { pageTargetKey, type RowNavigation } from "./list-navigation";
import { isCommentSectionRow } from "../../client/rows";
import type { FormSpec } from "../../client/plugins";
import { FIELD_LABELS, type FieldName, type LinkEdit } from "../../client/fields";
import { buildRows, fileLineRowKey } from "./build-rows";
import { dedentTextLine, indentTextLine } from "./text-indentation";
import {
  moveFileLines,
  nextFileLineIndex,
  removeFileLines,
  replaceFileLines,
} from "./file-lines";
import {
  displayTitle,
  parentItemPath,
  type CreatableItemType,
  type OriItem,
  type TodoReminder,
  todoBlocker,
} from "../../client/types";
import {
  isSelectableRow,
  type DetailFieldRow,
  type TodoMetadataRow,
  type ItemRow,
  type OpenedItemRow,
  type TitleRow,
  type CommentFieldRow,
  type OriRow,
  type TextItemRow,
  type SelectableRow,
} from "./types";
import {
  type TodoSchedule,
} from "../../shared/todo";
import {
  actionAvailable as sharedActionAvailable,
  actionLabel as sharedActionLabel,
  actionUnavailable as sharedActionUnavailable,
  opensElsewhere,
  runAction as runSharedAction,
  type ActionContext as SharedActionContext,
  type ActionForm,
  type ActionId as SharedActionId,
  type ActionTarget,
  type FieldTarget,
  type EditField,
  type Insertion,
  type Place,
  type TodoTextField,
} from "../../client/actions";
import { commandTarget, recordCommandUse, type CommandSurface } from "../../client/command-usage";
import { isFlatLayout } from "../../shared/layout";
import type { DraftType, InsertionPoint } from "../../client/drafts";
import { LAYER_COUNTS, type LayerCount } from "../../client/disclosure";

export interface ActionContext {
  store: OriStore;
  state: OriStoreState;
  rows: OriRow[];
  navigation: RowNavigation;
  focusedRow: SelectableRow | null;
  selectedRows: SelectableRow[];
  selectionRows: SelectionRow[];
  selectionActive: boolean;
  editingInline: boolean;
  clipboardScope: string;
  renderer: { suspend(): void; resume(): void };
  viewportHeight: number;
  editingDirectoryTextItem: boolean;
  openCommandBar(query?: string): void;
  openFacetPicker(mode: FacetPickerMode): void;
  openJumpBar(): void;
  openTrash(): Promise<void>;
  runAction(id: CommandId): Promise<void>;
  openListSearch(): void;
  repeatListSearch(direction: -1 | 1): void;
  openHelp(): void;
  openInlineLinkChooser(paths: string[]): void;
  /** Lists `choices` in the command bar as a chooser titled `title`; choosing one runs it. */
  openChooser(title: string, choices: Array<{ label: string; run(): unknown }>): void;
  openInlineItemPicker(): void;
  openStatusPicker(paths: string[], currentStatus: string): void;
  openScheduleEditor(input: {
    paths: string[];
    schedule: TodoSchedule | null;
  }): void;
  openReminderEditor(input: {
    path: string;
    reminder: TodoReminder | null;
  }): void;
  openCalendarEditor(path: string, mode: "block" | "link"): void;
  openTodoBlockEditor(input: {
    path: string;
    reason: string;
    blockerId: string | null;
    blockerLabel: string;
  }): void;
  openDescriptionInput(path: string, description: string): void;
  openNextInput(path: string, value: string): void;
  openLinksInput(path: string, value: string): void;
  openLinkInput(edit: LinkEdit): void;
  openUrlInput(path: string, url: string): void;
  openReviewInput(path: string, ask: string): void;
  openMovePicker(paths: string[], rows?: MovePlanRow[]): void;
  openMoveAndLeaveLinksPicker(paths: string[]): void;
  openSymlinkInPicker(paths: string[]): void;
  /** Opens the Add comment form for a directory, with About preset when the target was one of its entries (COM-06). */
  openCommentForm(target: { path: string; about?: string }): void;
  /** Edits an opened comment's title or body (COM-07). */
  openCommentInput(path: string, field: "title" | "body", value: string): void;
  startRename(row: ItemRow | OpenedItemRow | TitleRow): void;
  /** Starts a creation draft at the insertion point, as the type the view names unless `type` is given (NEW-04). */
  startDraft(point: InsertionPoint & { relativeRowKey?: string }, type?: DraftType, text?: string): void;
  /** Retries a failed creation's pending row (EDT-09). */
  retryCreation(id: string): Promise<void>;
  editDirectoryTextItem(input: {
    directoryPath: string;
    entryPath: string;
    value: string;
    rowKey: string;
    depth: number;
  }): Promise<void>;
  editDetailField(row: DetailFieldRow): void;
  startFileLine(input: {
    filePath: string;
    contentHash: string;
    lineIndex: number;
    value: string;
    edit: boolean;
    depth: number;
    keyScope: string;
    rowKey: string;
    lineNumberWidth: number;
  }): void;
  openItemPicker(input: {
    directoryPath: string;
    relativeTo?: string;
    position: "top" | "above" | "below" | "end";
  }): void;
  /** Asks the fields of a form one after another in the command bar (docs/PLUGINS.md). */
  openForm(spec: FormSpec): void;
  selectPath(path: string): void;
  selectPath(path: string): void;
  quit(): void;
}

export interface ActionDefinition {
  id: CommandId;
  /** The label when it names a target or a row-specific command; otherwise the command's name. */
  label?(context: ActionContext): string;
  /** Reachable only by key; keeps near-duplicates out of the command bar. */
  hidden?: boolean | ((context: ActionContext) => boolean);
  keepsCommandBarOpen?: boolean;
  selectionMode?: "global" | "range";
  unavailableReason?(context: ActionContext): string;
  isAvailable(context: ActionContext): boolean;
  run(context: ActionContext): void | Promise<void>;
}

export const KEY_SEQUENCE_TIMEOUT_MS = 500;

export function expandToLayersActionId(count: LayerCount): `view.expand-to-layers.${LayerCount}` {
  return `view.expand-to-layers.${count}`;
}

const TUI_KEYS = commandsByKey("tui");

/** The keymap reads a sequence stroke by stroke, and an uppercase letter arrives as shift+<letter>. */
function keymapSequence(key: string): string {
  return [...key].map((stroke) => /[A-Z]/.test(stroke) ? `shift+${stroke.toLowerCase()}` : stroke).join("");
}

export const ACTION_KEY_BINDINGS = [...TUI_KEYS]
  .filter(([key]) => isKeySequence(key))
  .map(([key, actionId]) => ({ key: keymapSequence(key), actionId }));

const always = () => true;
const showsDisclosure = (context: ActionContext) => !isFlatLayout(context.state.layout);

export const ACTIONS: ActionDefinition[] = [
  sharedAction("history.undo"),
  sharedAction("history.redo"),
  sharedAction("trash.open"),
  sharedAction("query.create", { keepsCommandBarOpen: true, placed: true }),
  sharedAction("settings.hidden"),
  sharedAction("settings.edit-workspace"),
  onFileLines(sharedAction("item.open-physical"), {
    label: (context) => {
      const row = context.focusedRow;
      if (row?.kind === "index-warning") return `${row.expanded ? "Hide" : "Show"} index error details`;
      if (row?.kind === "filtered") return commandName("item.show-filtered", row.revealed);
      if (row?.kind === "comments-heading") return row.collapsed ? "Unfold comments" : "Fold comments";
      if (row?.kind === "comment-add") return commandName("comment.add");
      if (row?.kind === "ghost") return row.label;
      if (row?.kind === "pending") return "Retry";
      if (row?.kind === "comments-older") return `Show ${row.count} older`;
      if (row?.kind === "comment-field") return row.field === "about" ? "Open about" : "Edit body";
      if (row?.kind === "title" && row.item.type === "comment") return "Edit title";
      if (row?.kind === "file-lines-more") return commandName("item.show-more-lines");
      if (row?.kind === "title") return commandName("item.drawer", row.metadataExpanded);
      if (row?.kind === "text-item") return commandName("item.edit-text");
      return null;
    },
    also: (context) => activatesInPlace(context.focusedRow),
    run: activateInPlace,
  }),
  // Where Open and Open at its location differ, the bar lists both; elsewhere Enter's command is the one Open.
  sharedAction("item.open", {
    hidden: (context) => {
      const row = context.focusedRow;
      return !row || activatesInPlace(row) || !opensElsewhere(actionTarget(context, row));
    },
  }),
  sharedAction("view.zoom-in", {
    // On an item it is Open, which the bar already lists.
    hidden: (context) => !isHeadingRow(context.focusedRow),
  }),
  sharedAction("directory.insert-inline-link", { keepsCommandBarOpen: true }),
  sharedAction("directory.open-inline-link"),
  onOwnRows(sharedAction("item.expand", { listed: true, hidden: (context) => firstChildRow(context) !== null }), {
    label: (context) => context.focusedRow?.kind === "file-lines-more" ? commandName("item.show-more-lines") : null,
    applies: (context) =>
      firstChildRow(context) !== null ||
      (context.focusedRow?.kind === "todo-metadata" && !context.focusedRow.expanded) ||
      context.focusedRow?.kind === "file-lines-more",
    run: async (context) => {
      const row = context.focusedRow;
      const child = firstChildRow(context);
      if (child) context.state.selectRow(child.key);
      else if (row?.kind === "todo-metadata") toggleTodoMetadataField(context, row);
      else if (row?.kind === "file-lines-more") context.state.revealFileRows(row.parentRowKey);
    },
  }),
  collapseAction(),
  onOwnRows(sharedAction("item.toggle-contents", { listed: true }), {
    label: (context) =>
      context.focusedRow?.kind === "ghost"
        ? context.focusedRow.label
        : context.focusedRow?.kind === "todo-metadata"
          ? `${context.focusedRow.expanded ? "Collapse" : "Expand"} ${context.focusedRow.field === "link" ? "links" : context.focusedRow.field}`
          : commandName("item.drawer", !context.state.collapsedMetadata[context.state.currentPath]),
    applies: (context) =>
      (context.focusedRow?.kind === "title" && context.focusedRow.hasMetadata) ||
      context.focusedRow?.kind === "todo-metadata" ||
      context.focusedRow?.kind === "detail-field" ||
      context.focusedRow?.kind === "ghost",
    run: async (context) => {
      const row = context.focusedRow;
      if (row?.kind === "ghost") {
        await activateInPlace(context);
        return;
      }
      if (row?.kind === "todo-metadata") {
        toggleTodoMetadataField(context, row);
        return;
      }
      context.state.toggleMetadata(row?.kind === "title" ? row.item.path : undefined);
      if (row?.kind === "detail-field") context.state.selectRow(`title:${row.itemPath}`);
    },
  }),
  sharedAction("view.expand-layer"),
  rescuingFocus(sharedAction("view.collapse-layer")),
  sharedAction("view.expand-all"),
  rescuingFocus(sharedAction("view.collapse-all")),
  ...LAYER_COUNTS.map((count) => rescuingFocus(sharedAction(expandToLayersActionId(count), { hidden: count !== 1 }))),
  sharedAction("item.expand-subtree", { listed: true }),
  collapseSubtreeAction(),
  selectionAction("selection.next", 1, false),
  selectionAction("selection.previous", -1, false),
  selectionAction("selection.extend-next", 1, true),
  selectionAction("selection.extend-previous", -1, true),
  keepsCursorInSelection(sharedAction("selection.all", { shown: true })),
  keepsCursorInSelection(sharedAction("selection.section", { listed: true })),
  sharedAction("selection.clear"),
  pageSelectionAction("selection.half-page-down", 1, 0.5),
  pageSelectionAction("selection.half-page-up", -1, 0.5),
  pageSelectionAction("selection.page-down", 1, 1),
  pageSelectionAction("selection.page-up", -1, 1),
  {
    id: "selection.first",
    selectionMode: "global",
    isAvailable: (context) => context.navigation.selectableRows.length > 0,
    run: (context) => selectBoundary(context, 0),
  },
  {
    id: "selection.last",
    selectionMode: "global",
    isAvailable: (context) => context.navigation.selectableRows.length > 0,
    run: (context) => selectBoundary(context, -1),
  },
  sharedAction("search.open"),
  sharedAction("nav.parent"),
  sharedAction("nav.reveal"),
  sharedAction("nav.reveal-target"),
  sharedAction("nav.back"),
  sharedAction("nav.forward"),
  sharedAction("view.refresh"),
  sharedAction("index.refresh"),
  sharedAction("nav.root"),
  sharedAction("nav.todos"),
  sharedAction("nav.views"),
  sharedAction("nav.notes"),
  sharedAction("workspace.migrate"),
  sharedAction("command.open"),
  {
    id: "row.menu",
    selectionMode: "global",
    hidden: true,
    isAvailable: always,
    run: (context) => context.openCommandBar(),
  },
  sharedAction("jump.open"),
  sharedAction("help.open"),
  sharedAction("app.quit"),
  sharedAction("item.quick-note"),
  sharedAction("item.create"),
  sharedAction("item.create-text", { placed: true }),
  sharedAction("item.create-heading", { placed: true }),
  sharedAction("item.create-file", { placed: true }),
  sharedAction("item.create-todo", { placed: true }),
  sharedAction("item.create-folder", { placed: true }),
  sharedAction("item.create-note", { placed: true }),
  onFileLines(sharedAction("item.insert-below", { placed: true }), { run: (context) => insertFileLine(context, "below") }),
  onFileLines(sharedAction("item.insert-above", { placed: true }), { run: (context) => insertFileLine(context, "above") }),
  sharedAction("item.add-field", { placed: true }),
  sharedAction("item.add-inside", { placed: true }),
  sharedAction("item.add-to-section", { placed: true }),
  sharedAction("item.convert-text-to-todo", { placed: true }),
  sharedAction("item.turn-into-heading", { placed: true }),
  sharedAction("item.copy", { shown: true }),
  sharedAction("item.copy-rendered", { shown: true }),
  sharedAction("item.copy-links", { shown: true }),
  sharedAction("todo.copy-url"),
  sharedAction("todo.open-url"),
  sharedAction("todo.copy-agent-title"),
  onFileLines(sharedAction("item.paste", { shown: true, hidden: true }), { run: (context) => pasteFileLines(context, "below") }),
  onFileLines(sharedAction("item.paste-below", { shown: true }), { run: (context) => pasteFileLines(context, "below") }),
  onFileLines(sharedAction("item.paste-above", { shown: true }), { run: (context) => pasteFileLines(context, "above") }),
  sharedAction("item.paste-inside", { shown: true }),
  sharedAction("item.paste-symlink-below", { shown: true }),
  sharedAction("item.paste-symlink-above", { shown: true }),
  sharedAction("item.paste-symlink-inside", { shown: true }),
  sharedAction("query.add", { placed: true }),
  sharedAction("query.remove", { placed: true }),
  sharedAction("view.sort.add"),
  sharedAction("view.group.add"),
  sharedAction("item.rename-file", { placed: true }),
  sharedAction("item.open-file", { placed: true }),
  onFileLines(sharedAction("item.edit", { placed: true }), {
    label: (context) => {
      const row = context.focusedRow;
      if (row?.kind === "file-line") return commandName("item.edit-text");
      return null;
    },
    also: (context) => editsInPlace(context.focusedRow),
    run: editInPlace,
  }),
  sharedAction("item.edit-source"),
  sharedAction("opencode.link-session", { keepsCommandBarOpen: true, placed: true }),
  sharedAction("directory.link-from", { keepsCommandBarOpen: true, placed: true }),
  sharedAction("link.open"),
  sharedAction("link.mark-read"),
  sharedAction("link.details"),
  sharedAction("todo.assign", { keepsCommandBarOpen: true }),
  sharedAction("item.message-assignee"),
  sharedAction("session.open"),
  sharedAction("todo.clear-assignee"),
  sharedAction("item.complete"),
  sharedAction("todo.status"),
  sharedAction("todo.description"),
  sharedAction("todo.next.set"),
  sharedAction("todo.links.set"),
  sharedAction("todo.url.set"),
  sharedAction("todo.review.set"),
  sharedAction("todo.schedule.set"),
  sharedAction("todo.schedule.clear"),
  sharedAction("todo.reminder.set"),
  sharedAction("todo.calendar.block"),
  sharedAction("todo.calendar.link"),
  sharedAction("todo.schedule.today"),
  sharedAction("todo.schedule.tomorrow"),
  sharedAction("todo.schedule.later"),
  sharedAction("todo.schedule.this-weekend"),
  sharedAction("todo.schedule.next-week"),
  sharedAction("todo.block"),
  sharedAction("todo.unblock"),
  sharedAction("comment.add"),
  sharedAction("comment.copy-link"),
  sharedAction("item.move-to", { placed: true }),
  sharedAction("item.symlink-in", { placed: true }),
  sharedAction("item.move-and-leave-links", { placed: true }),
  onFileLines(sharedAction("item.remove", { placed: true }), {
    label: (context) => removalLabel(selectedFileLines(context)),
    run: removeLines,
  }),
  onFileLines(sharedAction("item.delete", { placed: true }), {
    label: (context) => removalLabel(selectedFileLines(context)),
    run: removeLines,
  }),
  onFileLines(sharedAction("item.cut", { shown: true }), {
    label: (context) => {
      const lines = selectedFileLines(context);
      return lines ? `Cut ${lines.rows.length} ${lines.rows.length === 1 ? "line" : "lines"}` : null;
    },
    run: cutFileLines,
  }),
  structureAction("item.indent"),
  structureAction("item.outdent"),
  onFileLines(sharedAction("text.shift-right", { placed: true }), { run: (context) => shiftFileLines(context, "indent") }),
  onFileLines(sharedAction("text.shift-left", { placed: true }), { run: (context) => shiftFileLines(context, "outdent") }),
  onFileLines(structureAction("item.reorder-down", 1), { run: (context) => moveLines(context, 1) }),
  onFileLines(structureAction("item.reorder-up", -1), { run: (context) => moveLines(context, -1) }),
  sharedAction("view.hidden-toggle"),
  sharedAction("item.show-as-content", { placed: true }),
  sharedAction("item.show-as-file", { placed: true }),
  sharedAction("view.markdown-display"),
  sharedAction("view.layout-toggle"),
  sharedAction("view.filter"),
  sharedAction("query.expression"),
  sharedAction("query.edit"),
  sharedAction("query.order.clear"),
  sharedAction("view.filter-clear"),
  sharedAction("view.filter-save", { keepsCommandBarOpen: true }),
  sharedAction("directory.item-picker", { placed: true }),
];

const actionsById = new Map<string, ActionDefinition>(ACTIONS.map((action) => [action.id, action]));

/**
 * A command from the shared registry, on the selection or else the focused
 * row. `shown` gives it each row as what the row shows, as the clipboard
 * commands take them, rather than what it stands for; `placed` gives it only
 * rows placed in the list, so a drawer or comments-section row is no target;
 * `listed` gives it only the list's entry rows, which disclose, so the opened
 * item's own rows are no target either.
 */
function sharedAction(id: SharedActionId, options: Pick<ActionDefinition, "keepsCommandBarOpen" | "hidden"> & { shown?: boolean; placed?: boolean; listed?: boolean } = {}): ActionDefinition {
  const { shown, placed, listed, ...rest } = options;
  const target = shown ? shownTarget : placed ? placedTarget : listed ? listedTarget : actionTarget;
  return {
    id,
    ...rest,
    // A disclosure command acts on the focused row alone, so it waits until a selection ends.
    selectionMode: listed ? undefined : "global",
    label: (context) => sharedActionLabel(id, sharedContext(context, target)),
    unavailableReason: (context) => sharedActionUnavailable(id, sharedContext(context, target)),
    isAvailable: (context) => sharedActionAvailable(id, sharedContext(context, target)),
    run: (context) => runSharedAction(id, sharedContext(context, target)),
  };
}

/**
 * A shared command that, on the TUI's file lines or on the rows `also`
 * names, such as a clearable drawer field, edits the file or field there
 * (CLP-12, FIL-04, BLK-08). The web has neither row: it edits a file in its
 * document editor and a field in place.
 */
function onFileLines(shared: ActionDefinition, lines: {
  label?(context: ActionContext): string | null;
  also?(context: ActionContext): boolean;
  run(context: ActionContext): Promise<void>;
}): ActionDefinition {
  return onOwnRows(shared, { ...lines, applies: (context) => Boolean(selectedFileLines(context)) || Boolean(lines.also?.(context)) });
}

/** A shared command that, where `own.applies`, does what only the TUI does there: on a row only it lists, or moving its cursor. */
function onOwnRows(shared: ActionDefinition, own: {
  label?(context: ActionContext): string | null;
  applies(context: ActionContext): boolean;
  run(context: ActionContext): Promise<void>;
}): ActionDefinition {
  return {
    ...shared,
    label: (context) => (own.applies(context) && own.label?.(context)) || shared.label!(context),
    isAvailable: (context) => own.applies(context) || shared.isAvailable(context),
    run: (context) => own.applies(context) ? own.run(context) : shared.run(context),
  };
}

/**
 * Collapse, which on a drawer row closes the field or the drawer or steps to
 * the identity line (DIS-12), and on a row that cannot collapse moves the
 * cursor to the expanded item it sits in and collapses that item (DIS-05).
 */
function collapseAction(): ActionDefinition {
  const shared = sharedAction("item.collapse", {
    listed: true,
    // On a row that cannot collapse, the key goes to the parent, which is not this command.
    hidden: (context) => {
      const row = context.focusedRow;
      return row?.kind === "item" ? !row.expanded : !isHeadingRow(row) && row?.kind !== "todo-metadata" && row?.kind !== "detail-field" && row?.kind !== "title";
    },
  });
  return onOwnRows(shared, {
    applies: (context) => {
      const row = context.focusedRow;
      return (row?.kind === "todo-metadata" && (row.expanded || !context.state.collapsedMetadata[row.itemPath])) ||
        row?.kind === "detail-field" ||
        (row?.kind === "title" && row.hasMetadata && row.metadataExpanded) ||
        (!shared.isAvailable(context) && containingExpandedItem(context) !== null);
    },
    run: async (context) => {
      const row = context.focusedRow;
      if (row?.kind === "todo-metadata" && row.expanded) {
        toggleTodoMetadataField(context, row);
      } else if ((row?.kind === "todo-metadata" && !containingExpandedItem(context)) || row?.kind === "detail-field") {
        context.state.selectRow(`title:${row.itemPath}`);
      } else if (row?.kind === "title") {
        context.state.toggleMetadata(row.item.path);
      } else {
        const parent = containingExpandedItem(context);
        if (!parent) return;
        context.state.selectRow(parent.key);
        await shared.run({ ...context, focusedRow: parent, selectedRows: [parent] });
      }
    },
  });
}

/** Collapse subtree, which on a row inside an expanded item moves the cursor to that item and collapses it. */
function collapseSubtreeAction(): ActionDefinition {
  const shared = sharedAction("item.collapse-subtree", { listed: true });
  const parent = (context: ActionContext) => shared.isAvailable(context) ? null : containingExpandedItem(context);
  return {
    ...shared,
    isAvailable: (context) => shared.isAvailable(context) || parent(context) !== null,
    run: (context) => {
      const target = parent(context);
      if (!target) return shared.run(context);
      context.state.selectRow(target.key);
      return shared.run({ ...context, focusedRow: target });
    },
  };
}

/** A shared command that selects a run, after which the cursor moves to its end, as the cursor is the selection's active end (INT-03). */
function keepsCursorInSelection(shared: ActionDefinition): ActionDefinition {
  return {
    ...shared,
    run: async (context) => {
      await shared.run(context);
      const last = context.store.getState().selectionRowKeys.at(-1);
      if (last) context.state.placeCursor(last);
    },
  };
}

/** A shared command that collapses rows, after which the cursor moves to the outermost collapsed row that hid it (DIS-05). */
function rescuingFocus(shared: ActionDefinition): ActionDefinition {
  return {
    ...shared,
    run: async (context) => {
      const row = context.focusedRow;
      const outer = (row?.railScopes ?? []).flatMap((scope) => scope.id.startsWith("expansion:") ? [scope.id.slice("expansion:".length)] : []).filter((key) => key !== row?.key);
      await shared.run(context);
      const hidden = outer.find((key) => context.store.getState().expandedRows[key] === undefined);
      if (hidden) context.state.selectRow(hidden);
    },
  };
}

const sharedContexts = new WeakMap<ActionContext, Map<unknown, SharedActionContext>>();

/** The shared registry's context for the rows selected, once per row target, so a command list asks `ori-view` once. */
function sharedContext(context: ActionContext, rowTarget: (context: ActionContext, row: SelectableRow) => ActionTarget | null = actionTarget): SharedActionContext {
  let byTarget = sharedContexts.get(context);
  if (!byTarget) sharedContexts.set(context, byTarget = new Map());
  let shared = byTarget.get(rowTarget);
  if (!shared) byTarget.set(rowTarget, shared = makeSharedContext(context, rowTarget));
  return shared;
}

function makeSharedContext(context: ActionContext, rowTarget: (context: ActionContext, row: SelectableRow) => ActionTarget | null): SharedActionContext {
  const targets = context.selectedRows.map((row) => fieldTarget(context, row) ?? rowTarget(context, row));
  return {
    store: context.store,
    targets: targets.every((target) => target !== null) ? targets : [],
    ui: {
      platform: "tui",
      input: () => "keyboard",
      opensSessions: "terminal",
      // The filter and hidden items pickers save to the workspace settings file on this machine.
      shows: (kind) => kind !== "settings" && (kind !== "facets" || Boolean(context.state.workspaceSettingsPath)),
      open: (form) => openForm(context, form),
      copy: (text, label) => copyClipboardValue(context, label, text),
      openUrl: (url) => {
        let failed = false;
        const copyInstead = () => {
          if (failed) return;
          failed = true;
          copyClipboardValue(context, "URL", url);
          context.state.setStatus(`Could not open a browser here; copied ${url}`);
        };
        try {
          openExternalUrl(url, copyInstead);
          context.state.setStatus(`Opened ${url}`);
        } catch {
          copyInstead();
        }
      },
      runTerminal: (argv) => {
        context.renderer.suspend();
        try {
          const result = spawnSync(argv[0]!, argv.slice(1), { stdio: "inherit" });
          if (result.error) {
            context.state.setStatus(result.error.message);
            return false;
          }
        } finally {
          context.renderer.resume();
        }
        void context.store.getState().refreshLiveItems();
        return true;
      },
      reachesLocalServers: true,
      clipboard: () => context.store.getState().clipboard ?? sharedClipboard(context.clipboardScope),
      setClipboard: (clipboard) => setClipboard(context, clipboard),
      readClipboard: async () => clipboardForPaste(context.store.getState().clipboard, context.clipboardScope),
      showPlaced: (directoryPath, entryPath) => context.state.selectRow(directoryEntryRowKey({ directoryPath, entryPath })),
      showMoved: (moved) => {
        const cursor = (context.focusedRow && moved[context.focusedRow.key]) || Object.values(moved)[0];
        if (cursor) context.selectPath(cursor.path);
      },
      beforeHistory: async () => {
        focusRestoredRow(context);
        return true;
      },
      showRemoved: (paths) => {
        if (paths.length) context.state.selectRow(nextKeyAfterRemoval(context, paths));
        else context.state.placeCursor(context.state.selectedRowKey);
      },
      startDraft: (insertion) => startDraft(context, insertion),
      edit: (target, field) => editRow(context, target.key, field),
      go: (place, options) => goTo(context, place, options),
      canStep: (direction) => (direction === "back" ? context.state.history : context.state.future).length > 0,
      step: (direction) => direction === "back" ? context.state.goBack() : context.state.goForward(),
      quit: context.quit,
      // The settings file is edited in `$EDITOR` in the terminal, on this machine's workspace.
      editSettings: context.state.workspaceSettingsPath ? () => editSettings(context) : null,
      // Source editing suspends the terminal for `$EDITOR` on the workspace's local files.
      editSource: context.state.canEditSource ? (item) => openSourceEditor(context, item) : null,
      insertItemLink: context.editingDirectoryTextItem ? context.openInlineItemPicker : null,
      fileLines: () => fileLineSelectionRows(context.navigation.selectableRows),
      picksRows: false,
      opensToSide: false,
      openToSide: () => {},
      editField: (target) => {
        const row = context.rows.find((candidate) => candidate.key === target.key);
        if (row?.kind === "detail-field") context.editDetailField(row);
        else if (row?.kind === "todo-metadata") void editTodoMetadata(context, row);
      },
      fieldDisclosure: () => null,
      leaveField: (target) => leaveField(context, target),
      showField: (_, link) => {
        if (link) context.state.selectRow(`${link.field}:value:${link.index}:line:0`);
      },
      editLink: (edit) => context.openLinkInput(edit),
      startField: (item, name) => void openFieldEditor(context, item.path, name),
      choose: (title, choices) => context.openChooser(title, choices),
    },
  };
}

/**
 * Takes the TUI's view to a shared command's place through the store, which
 * keeps its history. Opening an item keeps the zoom, so Up returns to the
 * section it was opened from, except for a query's result or in place of a
 * removed item.
 */
async function goTo(context: ActionContext, place: Place, options?: { replace?: boolean }): Promise<void> {
  const state = context.store.getState();
  switch (place.kind) {
    case "item":
      await state.open(place.path, { symlinkPath: place.via, physical: place.physical, preserveZoom: !options?.replace && !place.physical, replace: options?.replace });
      if (place.focus) context.selectPath(place.focus);
      return;
    case "section":
      return state.openHeading(place);
    case "zoom":
      return place.scope.directoryPath === state.currentPath ? state.zoomIn(place.scope) : state.openHeading({ ...place.scope, route: "projection" });
    case "parent":
      return state.zoomStack.at(-1)?.directoryPath === state.currentPath ? state.zoomOut() : state.goParent();
    case "reveal":
      await state.open(parentItemPath(place.path));
      context.selectPath(place.path);
  }
}

async function editSettings(context: ActionContext): Promise<void> {
  const path = context.state.workspaceSettingsPath;
  const config = context.state.config;
  if (!path || !config) return;
  editWorkspaceSettings(path, {
    hidden: config.hidden,
    filter: config.filter,
    defaultParent: config.defaultParent,
    todoParent: config.todoParent,
    viewParent: config.viewParent,
  });
  await context.store.getState().reloadSettings();
}

/** The rows Enter acts on in place, which only the TUI lists, and a text item, whose text Enter edits. */
function activatesInPlace(row: SelectableRow | null): boolean {
  switch (row?.kind) {
    case "comments-heading":
    case "comment-add":
    case "ghost":
    case "comments-older":
    case "index-warning":
    case "filtered":
    case "file-lines-more":
    case "text-item":
    case "file-line":
      return true;
    case "title":
      return row.hasMetadata || row.item.type === "comment";
    case "comment-field":
      return row.field === "body" || Boolean(row.aboutPath);
    case "pending":
      return row.state === "failed";
    default:
      return false;
  }
}

/** Unfolds, shows, or edits what a row Enter acts on in place stands for. */
async function activateInPlace(context: ActionContext): Promise<void> {
  const row = context.focusedRow;
  if (!row) return;
  if (row.kind === "comments-heading") context.state.toggleComments(row.directoryPath);
  else if (row.kind === "comment-add") context.openCommentForm({ path: row.directoryPath });
  else if (row.kind === "ghost") context.startDraft({ placement: { directoryPath: row.directoryPath, position: "end" }, depth: row.depth });
  else if (row.kind === "pending") await context.retryCreation(row.key);
  else if (row.kind === "comments-older") await context.state.loadComments(row.directoryPath, Number.MAX_SAFE_INTEGER);
  else if (row.kind === "comment-field" || (row.kind === "title" && row.item.type === "comment")) editCommentRow(context, row);
  else if (row.kind === "index-warning") context.state.toggleIndexDetails();
  else if (row.kind === "filtered") context.state.toggleDisclosure(row.collectionPath);
  else if (row.kind === "file-lines-more") context.state.revealFileRows(row.parentRowKey);
  else if (row.kind === "title") context.state.toggleMetadata(row.item.path);
  else if (row.kind === "text-item") {
    await context.editDirectoryTextItem({
      directoryPath: row.directoryPath,
      entryPath: row.entryPath,
      value: directoryTextItemDraftValue(row),
      rowKey: row.key,
      depth: row.depth,
    });
  } else if (row.kind === "file-line") {
    context.startFileLine({
      filePath: row.filePath,
      contentHash: row.contentHash,
      lineIndex: row.lineIndex,
      value: row.text,
      edit: true,
      depth: row.depth,
      keyScope: row.keyScope,
      rowKey: row.key,
      lineNumberWidth: row.lineNumberWidth,
    });
  }
}

const FIELD_OF: Record<TodoMetadataRow["field"], FieldName> = {
  location: "location",
  status: "status",
  description: "description",
  next: "next",
  url: "url",
  links: "links",
  link: "links",
  schedule: "schedule",
  reminder: "reminder",
  calendar: "calendar",
  blocker: "blocked",
  "blocked-by": "blocked",
  review: "review",
  assignee: "assignee",
  upvotes: "upvotes",
};

/**
 * A drawer or inline field row as the field commands see it: the field of the
 * item it belongs to, not the item (ORI-163). A blocked reason and its blocker
 * are one Blocked field here as on the web.
 */
function fieldTarget(context: ActionContext, row: SelectableRow): FieldTarget | null {
  if (row.kind !== "todo-metadata" && row.kind !== "detail-field") return null;
  const item = context.state.itemsByPath[row.itemPath];
  if (!item) return null;
  if (row.kind === "detail-field") {
    const name = row.field === "query" ? "expression" : row.field;
    return { kind: "field", key: row.key, item, name, label: FIELD_LABELS[name], depth: row.depth, expanded: false, adding: false, away: Boolean(row.away) };
  }
  if (row.arrayIndex !== undefined) {
    const name = row.field === "calendar" ? "calendar" : "links";
    return { kind: "field-value", key: `${row.fieldKey}:value:${row.arrayIndex}:line:0`, item, name, field: row.fieldKey, index: row.arrayIndex, value: row.value, label: "", depth: row.depth };
  }
  const name = FIELD_OF[row.field];
  return { kind: "field", key: row.fieldKey, item, name, label: FIELD_LABELS[name], depth: row.depth, expanded: row.expanded, adding: false, away: Boolean(row.away) };
}

/** A row as the disclosure commands see it: only an entry row of the list. */
function listedTarget(context: ActionContext, row: SelectableRow): ActionTarget | null {
  return row.kind === "item" || row.kind === "text-item" ? actionTarget(context, row) : null;
}

/** A row as the organizing commands see it: only a row placed in the list, or the opened item's own row. */
function placedTarget(context: ActionContext, row: SelectableRow): ActionTarget | null {
  switch (row.kind) {
    case "item":
    case "text-item":
    case "opened-item":
    case "title":
      return actionTarget(context, row);
    default:
      return null;
  }
}

/**
 * A row as the clipboard commands see it: what it shows, so a file line or a
 * drawer field is its own text rather than the opened todo (CLP-04, CLP-12).
 */
function shownTarget(context: ActionContext, row: SelectableRow): ActionTarget {
  const line = (value: string | null): ActionTarget => ({ kind: "line", key: row.key, depth: row.depth, text: rowTitle(row), value });
  switch (row.kind) {
    case "item":
    case "text-item":
    case "opened-item":
    case "title":
      return actionTarget(context, row) ?? line(null);
    case "file-line":
      return line(row.text);
    case "todo-metadata":
    case "detail-field":
      return fieldTarget(context, row) ?? line(null);
    default:
      return line(null);
  }
}

/**
 * A row as the shared registry sees it. A drawer or inline field row
 * stands for its field; a comments section's
 * rows stand for its directory, and a comment's fields for the comment.
 */
function actionTarget(context: ActionContext, row: SelectableRow): ActionTarget | null {
  const opened = (item: OriItem | undefined): ActionTarget | null => item
    ? { kind: "item", key: row.key, directoryPath: parentItemPath(item.path), entryPath: item.path, item, symlink: false, expandable: itemExpandable(item), expanded: false, depth: row.depth, opened: true }
    : null;
  switch (row.kind) {
    case "item":
    case "text-item":
      return row;
    case "opened-item":
    case "title":
      return opened(row.item);
    case "todo-metadata":
    case "detail-field":
      return fieldTarget(context, row);
    case "comment-field":
      return opened(context.state.itemsByPath[row.commentPath]);
    case "comments-heading":
    case "comment-add":
    case "comments-older":
      return opened(context.state.itemsByPath[row.directoryPath]);
    default:
      return null;
  }
}

/**
 * Starts the TUI's draft for a shared creation command: a text item row, a
 * typed draft, or the picker a link starts from. Kept for Taylor: the TUI
 * asks for a new query's expression in its command bar and makes it there.
 */
function startDraft(context: ActionContext, { type, text, caret: _, rowKey, depth, ...placement }: Insertion): void {
  const { directoryPath, relativeTo, position } = placement;
  switch (type) {
    case "text":
      return context.startDraft({ placement, relativeRowKey: rowKey, depth }, type, text);
    case "query":
      return context.openCommandBar("Query ");
    case "symlink":
      return context.openItemPicker(placement);
    case "session-link":
      return context.openForm(linkFromForm(context, { parentPath: directoryPath, relativeTo, position: position === "end" || position === "top" ? position : "below" }));
    default:
      return context.startDraft({ placement, relativeRowKey: rowKey, depth }, type);
  }
}

/** Opens the TUI's inline editor on the row a shared command named. */
function editRow(context: ActionContext, key: string, field: EditField): void {
  const row = context.rows.find((candidate) => candidate.key === key);
  if (!row) return;
  if (field === "file-name") {
    const file = textItemFileRow(context, row);
    if (file) context.startRename(file);
  } else if (row.kind === "text-item") {
    void context.editDirectoryTextItem({
      directoryPath: row.directoryPath,
      entryPath: row.entryPath,
      value: directoryTextItemDraftValue(row),
      rowKey: row.key,
      depth: row.depth,
    });
  } else if (row.kind === "item" || row.kind === "opened-item" || row.kind === "title") {
    context.startRename(row);
  }
}

/** The rows Rename edits in place, which only the TUI lists: a comment's title and body, a drawer field, and a file line. */
function editsInPlace(row: SelectableRow | null): boolean {
  return (row?.kind === "title" && row.item.type === "comment") ||
    (row?.kind === "comment-field" && row.field === "body") ||
    row?.kind === "file-line";
}

async function editInPlace(context: ActionContext): Promise<void> {
  const row = context.focusedRow;
  if (row?.kind === "title" || row?.kind === "comment-field") editCommentRow(context, row);
  else if (row?.kind === "file-line") {
    context.startFileLine({
      filePath: row.filePath,
      contentHash: row.contentHash,
      lineIndex: row.lineIndex,
      value: row.text === " " ? "" : row.text,
      edit: true,
      depth: row.depth,
      keyScope: row.keyScope,
      rowKey: row.key,
      lineNumberWidth: row.lineNumberWidth,
    });
  }
}

/** On a file line, Insert above and below start a new line there (FIL-04). */
async function insertFileLine(context: ActionContext, position: "above" | "below"): Promise<void> {
  const selection = selectedFileLines(context)!;
  if (selection.rows.length !== 1) return;
  const row = selection.rows[0]!;
  context.startFileLine({
    filePath: row.filePath,
    contentHash: row.contentHash,
    lineIndex: row.lineIndex + (position === "below" ? 1 : 0),
    value: "",
    edit: false,
    depth: row.depth,
    keyScope: row.keyScope,
    rowKey: row.key,
    lineNumberWidth: row.lineNumberWidth,
  });
}

/** Once Undo or Redo has reloaded, puts the cursor on the first row it brought back (UND-10). */
function focusRestoredRow(context: ActionContext): void {
  const known = new Set(buildRows(context.store.getState()).map((row) => row.key));
  const stop = context.store.subscribe((state, previous) => {
    if (state.status === previous.status || /^(Undoing|Redoing) /.test(state.status)) return;
    stop();
    const added = buildRows(state).find((row) => isSelectableRow(row) && !known.has(row.key));
    if (added) state.selectRow(added.key);
  });
  setTimeout(stop, 3000);
}

/** Shows a shared command's form as the TUI's overlay for it. */
async function openForm(context: ActionContext, form: ActionForm): Promise<void> {
  switch (form.kind) {
    case "block-time":
    case "link-event":
      return context.openCalendarEditor(form.path, form.kind === "block-time" ? "block" : "link");
    case "url-chooser":
      return context.openChooser("Copy web URL", form.urls.map((url) => ({ label: url, run: () => copyClipboardValue(context, "URL", url) })));
    case "comment":
      return context.openCommentForm({ path: form.path, ...(form.about === undefined ? {} : { about: form.about }) });
    case "form":
      return context.openForm(form.form);
    case "link-details":
      return context.openChooser(form.title, form.rows.map((row) => ({
        label: `${row.label}: ${row.value}`,
        run: () => row.url ? openExternalUrl(row.url, () => copyClipboardValue(context, row.label, row.value)) : copyClipboardValue(context, row.label, row.value),
      })));
    case "settings":
      return;
    case "inline-links":
      return context.openInlineLinkChooser(form.paths);
    case "trash":
      return context.openTrash();
    case "help":
      context.openHelp();
      context.state.setStatus("Help opened");
      return;
    case "command-search":
      context.openCommandBar();
      context.state.setStatus("Command bar opened");
      return;
    case "item-search":
      context.openJumpBar();
      context.state.setStatus("Jump bar opened");
      return;
    case "find":
      return context.openListSearch();
    case "todo-text":
      return openTodoTextInput(context, form.path, form.field);
    case "move":
      if (form.operation === "move") return context.openMovePicker(form.paths, form.rows);
      if (form.operation === "link-into") return context.openSymlinkInPicker(form.targetPaths);
      return context.openMoveAndLeaveLinksPicker(form.paths);
    case "query":
      return editQueryField(context, form.path, form.field);
    case "facets":
      return context.openFacetPicker(form.target);
    case "save-query":
      return context.openCommandBar("Save query ");
  }
  const paths = "paths" in form ? form.paths : [form.path];
  const todo = paths.length === 1 ? await context.state.getTodo(paths[0]!) : null;
  if (paths.length === 1 && !todo) return;
  if (form.kind === "status") context.openStatusPicker(paths, todo?.status ?? "");
  else if (form.kind === "schedule") context.openScheduleEditor({ paths, schedule: todo?.schedule ?? null });
  else if (form.kind === "reminder") context.openReminderEditor({ path: form.path, reminder: todo!.reminder });
  else openBlockedForm(context, form.path, todo!);
}

async function openTodoTextInput(context: ActionContext, path: string, field: TodoTextField): Promise<void> {
  const todo = await context.state.getTodo(path);
  if (!todo) return;
  if (field === "description") context.openDescriptionInput(path, todo.description ?? "");
  else if (field === "next") context.openNextInput(path, todo.next ?? "");
  else if (field === "links") context.openLinksInput(path, todo.links.join("\n"));
  else if (field === "url") context.openUrlInput(path, todo.url ?? "");
  else context.openReviewInput(path, todo.review?.ask ?? "");
}

export async function dispatchAction(
  id: CommandId,
  context: ActionContext,
  surface: CommandSurface = "tui.keys",
): Promise<void> {
  const action = actionsById.get(id);
  if (!action) {
    context.state.setStatus(`Unknown action: ${id}`);
    return;
  }
  context.state.clearRemovalConfirmation();
  if (!isActionAvailable(action, context)) {
    context.state.setStatus(
      action.unavailableReason?.(context) ?? `${actionLabel(action, context)} unavailable here`,
    );
    return;
  }
  recordCommandUse({ command: id, surface, target: commandTarget(context.selectedRows.flatMap((row) => actionTarget(context, row) ?? [])) });
  try {
    await action.run(context);
  } catch (error) {
    context.state.setStatus(
      error instanceof Error ? error.message : String(error),
    );
  }
}

export function actionLabel(action: ActionDefinition, context: ActionContext): string {
  return action.label?.(context) ?? commandName(action.id);
}

export function actionKeyHint(action: ActionDefinition): string | undefined {
  return commandKeys(action.id, "tui").filter((key) => key !== "menu" && key !== "shift+f10").map(tuiKeyLabel).join(" / ") || undefined;
}

export function isHiddenAction(action: ActionDefinition, context: ActionContext): boolean {
  return typeof action.hidden === "function" ? action.hidden(context) : Boolean(action.hidden);
}

export function availableActions(context: ActionContext): ActionDefinition[] {
  return ACTIONS.filter((action) => isActionAvailable(action, context));
}

function isActionAvailable(
  action: ActionDefinition,
  context: ActionContext,
): boolean {
  if (context.selectionActive && !action.selectionMode) return false;
  if (action.selectionMode !== "global") {
    if (context.selectedRows.length === 0) return false;
    if (
      action.selectionMode !== "range" &&
      context.selectedRows.length !== 1
    ) {
      return false;
    }
  }
  return action.isAvailable(context);
}

/** The row `l` moves to on a row that is already open: an expanded item's first child, or the row after an unfolded heading. */
function firstChildRow(context: ActionContext): SelectableRow | null {
  const row = context.focusedRow;
  if (!showsDisclosure(context)) return null;
  const open = row?.kind === "item" ? row.expanded : isHeadingRow(row) && !row.collapsed;
  if (!row || !open) return null;
  const { selectableRows, selectableIndexByKey } = context.navigation;
  const next = selectableRows[(selectableIndexByKey.get(row.key) ?? -1) + 1];
  return next && (row.kind === "text-item" || next.depth > row.depth) ? next : null;
}

function containingExpandedItem(context: ActionContext): ItemRow | null {
  const scopes = context.focusedRow?.railScopes ?? [];
  for (const scope of [...scopes].reverse()) {
    if (!scope.id.startsWith("expansion:")) continue;
    const rowKey = scope.id.slice("expansion:".length);
    const row = context.rows.find(
      (candidate): candidate is ItemRow =>
        candidate.kind === "item" &&
        candidate.key === rowKey &&
        candidate.expanded,
    );
    if (row) return row;
  }
  return null;
}


const NAMED_KEYS = new Set(["up", "down", "left", "right", "home", "end", "tab", "space", "backspace", "delete", "f2", "f10", "menu"]);
const OPTION_GLYPHS: Record<string, string> = { "∆": "alt+j", "˚": "alt+k", "Ô": "alt+shift+j", "\uF8FF": "alt+shift+k", "π": "alt+p", "∏": "alt+shift+p" };

/** A key press in the command table's notation. */
function keyStroke(key: KeyEvent): string {
  const alt = key.meta || key.option;
  const glyph = OPTION_GLYPHS[key.sequence];
  if (glyph) return glyph;
  if (key.name === "return") return "enter";
  if (key.sequence === " ") return "space";
  if (NAMED_KEYS.has(key.name)) return `${alt ? "alt+" : ""}${key.shift ? "shift+" : ""}${key.name}`;
  if (key.ctrl) return `ctrl+${key.name}`;
  if (key.super) return `super+${key.name}`;
  if (alt) return `alt+${key.shift || key.name !== key.name.toLowerCase() ? "shift+" : ""}${key.name.toLowerCase()}`;
  if (key.sequence.length === 1) return key.sequence;
  return key.shift && key.name.length === 1 ? key.name.toUpperCase() : key.name;
}

export function actionIdForKey(key: KeyEvent): CommandId | null {
  if (key.name === "escape") return null;
  const stroke = keyStroke(key);
  const id = TUI_KEYS.get(stroke) ?? TUI_KEYS.get(stroke.replace(/^(ctrl|super)\+/, "mod+"));
  return id && actionsById.has(id) ? id : null;
}



function selectionAction(
  id: CommandId,
  direction: -1 | 1,
  extend: boolean,
): ActionDefinition {
  return {
    id,
    selectionMode: "global",
    isAvailable: (context) => context.navigation.selectableRows.length > 0,
    run: (context) => {
      const rows = context.navigation.selectableRows;
      const currentKey =
        context.state.selectedRowKey ?? context.focusedRow?.key ?? null;
      const currentIndex = currentKey === null
        ? 0
        : context.navigation.selectableIndexByKey.get(currentKey) ?? 0;
      const nextIndex = Math.max(
        0,
        Math.min(rows.length - 1, currentIndex + direction),
      );
      const next = rows[nextIndex];
      if (extend) {
        const answer = selectionEvent(context.store, viewRows(context.store.getState()), { kind: "extend-to", id: next?.key ?? "" }, { cursor: currentKey, extra: fileLineSelectionRows(context.navigation.selectableRows) });
        if (answer.error) return;
        if (answer.focus && next) context.state.placeCursor(next.key);
        else context.state.setStatus("This row cannot be selected");
      } else context.state.selectRow(next?.key ?? null);
      if (!extend) {
        context.state.setStatus(
          next ? `Selected ${rowTitle(next)}` : "No selectable rows",
        );
      }
    },
  };
}

function pageSelectionAction(
  id: CommandId,
  direction: -1 | 1,
  screenFraction: 0.5 | 1,
): ActionDefinition {
  return {
    id,
    selectionMode: "global",
    isAvailable: (context) => context.navigation.selectableRows.length > 0,
    run: (context) => {
      const distance = Math.max(
        1,
        Math.floor(context.viewportHeight * screenFraction),
      );
      const key = pageTargetKey(
        context.navigation,
        context.state.selectedRowKey ?? context.focusedRow?.key ?? null,
        direction,
        distance,
      );
      context.state.selectRow(key);
    },
  };
}


function selectBoundary(context: ActionContext, index: 0 | -1): void {
  const rows = context.navigation.selectableRows;
  // The Comments section is its own host: from it, the last row is the page's last; from the entries, the last entry's.
  const inComments = context.focusedRow !== null && isCommentSectionRow(context.focusedRow);
  const next =
    index === 0
      ? rows[0]
      : inComments ? rows.at(-1) : context.navigation.lastNonHiddenSelectableRow ?? rows.at(-1);
  context.state.selectRow(next?.key ?? null);
  context.state.setStatus(
    next ? `Selected ${rowTitle(next)}` : "No selectable rows",
  );
}

function selectedFileLines(context: ActionContext): {
  filePath: string;
  contentHash: string | null;
  rows: Extract<SelectableRow, { kind: "file-line" }>[];
} | null {
  if (context.selectedRows.length === 0) return null;
  const rows = context.selectedRows;
  if (!rows.every((row) => row.kind === "file-line")) return null;
  const filePath = rows[0]!.filePath;
  const contentHash = rows[0]!.contentHash;
  return {
    filePath,
    rows,
    contentHash:
      rows.every(
        (row) => row.filePath === filePath && row.contentHash === contentHash,
      )
        ? contentHash
        : null,
  };
}


/** Paste on file lines inserts the clipboard's text lines above the first or below the last (CLP-12). */
async function pasteFileLines(context: ActionContext, position: "above" | "below"): Promise<void> {
  const fileSelection = selectedFileLines(context)!;
  const clipboard = clipboardForPaste(context.store.getState().clipboard, context.clipboardScope);
  if (!clipboard || clipboard.entries.length === 0) {
    context.state.setStatus("Clipboard is empty");
    return;
  }
  const content = context.state.contentByPath[fileSelection.filePath];
  if (
    !content ||
    content.body === null ||
    content.truncated ||
    clipboard.entries.some((entry) => entry.kind !== "text")
  ) {
    context.state.setStatus("File paste requires complete text lines");
    return;
  }
  if (!fileSelection.contentHash) {
    context.state.setStatus(
      "Selected file lines are stale; reload the file before editing.",
    );
    return;
  }
  const boundary =
    position === "above"
      ? fileSelection.rows[0]!.lineIndex
      : fileSelection.rows.at(-1)!.lineIndex + 1;
  const updated = await context.state.updateFileContent(
    fileSelection.filePath,
    replaceFileLines(
      content.body,
      boundary,
      0,
      clipboard.entries.map((entry) =>
        entry.kind === "text" ? entry.text : "",
      ),
    ),
    fileSelection.contentHash,
  );
  if (updated) {
    context.state.selectRow(null);
    context.state.setStatus(
      `Pasted ${clipboard.entries.length} ${clipboard.entries.length === 1 ? "line" : "lines"}`,
    );
  }
}

/** Cut on file lines removes them from the file, copying the text (CLP-12). */
async function cutFileLines(context: ActionContext): Promise<void> {
  const selection = selectedFileLines(context);
  if (!selection) return;
  const content = context.state.contentByPath[selection.filePath];
  if (!selection.contentHash) {
    context.state.setStatus(
      "Selected file lines are stale; reload the file before editing.",
    );
    return;
  }
  if (!content || content.body === null || content.truncated) {
    context.state.setStatus("Cannot edit truncated file content");
    return;
  }
  const indexes = selection.rows.map((row) => row.lineIndex);
  const updated = await context.state.updateFileContent(
    selection.filePath,
    removeFileLines(content.body, indexes),
    selection.contentHash,
  );
  if (!updated) return;
  setClipboard(context, {
    entries: selection.rows.map((row) => ({ kind: "text", text: row.text })),
  });
  context.state.selectRow(
    fileLineRowKey(
      selection.rows[0]!.keyScope,
      nextFileLineIndex(content.body, indexes),
    ),
  );
  context.state.setStatus(
    `Cut ${indexes.length} ${indexes.length === 1 ? "line" : "lines"} from /${selection.filePath}`,
  );
}

/** Opens the folder's expression, sort, or group in the field editor its drawer row uses. */
function editQueryField(context: ActionContext, path: string, field: "query" | "sort" | "group"): void {
  const query = context.state.queriesByPath[path];
  if (field === "query" && !query) {
    const host = context.rows.find((row) => (row.kind === "title" || row.kind === "item") && row.item.path === path);
    if (host) context.editDetailField({ kind: "detail-field", key: host.key, itemPath: path, field: "query", value: "", optional: false, depth: host.kind === "item" ? host.depth + 1 : host.depth });
    return;
  }
  context.editDetailField({
    kind: "detail-field",
    key: `detail:${path}:${field}`,
    itemPath: path,
    field,
    value: field === "query" ? query!.expression : savedListingField(context.state.itemsByPath[path], field) ?? "",
    optional: field !== "query",
    depth: 0,
  });
}

function openBlockedForm(context: ActionContext, path: string, todo: { blocked?: { reason?: string | null; by?: string | null } | null }): void {
  const item = context.state.itemsByPath[path];
  const blocker = item ? todoBlocker(item, context.state.itemsByPath) : null;
  context.openTodoBlockEditor({
    path,
    reason: todo.blocked?.reason ?? "",
    blockerId: todo.blocked?.by ?? null,
    blockerLabel: blocker?.path ?? todo.blocked?.by ?? "(not set)",
  });
}

async function editTodoMetadata(context: ActionContext, row: TodoMetadataRow): Promise<void> {
  if (context.state.itemsByPath[row.itemPath]?.type === "todo") await openFieldEditor(context, row.itemPath, FIELD_OF[row.field]);
}

/** The TUI's editor for a field: its picker, form, or input. */
async function openFieldEditor(context: ActionContext, path: string, name: FieldName): Promise<void> {
  if (name === "assignee") return runSharedAction("todo.assign", sharedContext(context));
  if (name === "sort" || name === "group") return openForm(context, { kind: "query", path, field: name });
  const todo = await context.state.getTodo(path);
  if (!todo) return;
  switch (name) {
    case "status":
      return context.openStatusPicker([path], todo.status);
    case "upvotes":
      return context.state.setStatus("Upvotes are read-only");
    case "next":
      return context.openNextInput(path, todo.next ?? "");
    case "links":
      return context.openLinksInput(path, todo.links.join("\n"));
    case "url":
      return context.openUrlInput(path, todo.url ?? "");
    case "schedule":
      return context.openScheduleEditor({ paths: [path], schedule: todo.schedule });
    case "reminder":
      return context.openReminderEditor({ path, reminder: todo.reminder });
    case "review":
      return context.openReviewInput(path, todo.review?.ask ?? "");
    case "blocked":
      return openBlockedForm(context, path, todo);
    default:
      return context.openDescriptionInput(path, todo.description ?? "");
  }
}

/** Puts the cursor where a cleared field's row was: the next value of its list, else the next field, else the one before. */
function leaveField(context: ActionContext, target: FieldTarget): void {
  const rows = context.navigation.selectableRows;
  const own = rows.findIndex((row) => row.key === target.key);
  const row = rows[own];
  if (!row) return;
  const holder = `title:${target.item.path}`;
  const inField = (candidate: SelectableRow) => candidate.kind === "todo-metadata" && row.kind === "todo-metadata" && candidate.fieldKey === row.fieldKey;
  if (target.kind === "field-value" && row.kind === "todo-metadata") {
    const siblings = rows.filter((candidate): candidate is TodoMetadataRow => inField(candidate) && candidate.kind === "todo-metadata" && candidate.arrayIndex !== undefined && candidate.arrayIndex !== row.arrayIndex && !candidate.continuation);
    const after = siblings.some((candidate) => candidate.arrayIndex! > row.arrayIndex!);
    if (after) return context.state.selectRow(`${row.fieldKey}:value:${row.arrayIndex}:line:0`);
    if (siblings.length) return context.state.selectRow(siblings.at(-1)!.key);
  }
  const next = rows.slice(own + 1).find((candidate) => !inField(candidate) && candidate.kind !== "file-line");
  const previous = rows.slice(0, own).findLast((candidate) => !inField(candidate));
  context.state.selectRow((next ?? previous)?.key ?? holder);
}

function toggleTodoMetadataField(context: ActionContext, row: TodoMetadataRow): void {
  const expanded = row.expanded;
  context.state.toggleMetadataField(row.fieldKey);
  context.state.setStatus(`${expanded ? "Collapsed" : "Expanded"} ${row.field === "link" ? "links" : row.field}`);
}

function setClipboard(
  context: ActionContext,
  clipboard: OriClipboard,
): void {
  context.state.setClipboard(clipboard);
  writeTerminalClipboard(
    clipboardPlainText(clipboard),
    clipboard,
    context.clipboardScope,
  );
}

/** The file behind a text item row, as the item row it is everywhere but Document. */
function textItemFileRow(context: ActionContext, row: OriRow): ItemRow | null {
  if (row.kind !== "text-item") return null;
  const entry = context.state.directoriesByPath[row.directoryPath]?.entries.find((candidate) => candidate.path === row.entryPath);
  if (!entry) return null;
  return {
    kind: "item",
    key: row.key,
    directoryPath: row.directoryPath,
    entryPath: row.entryPath,
    item: entry,
    symlink: entry.entryKind === "symlink",
    depth: row.depth,
    expandable: itemExpandable(entry),
    expanded: false,
  };
}






/** Delete on file lines deletes them. */
async function removeLines(
  context: ActionContext,
): Promise<void> {
  const fileSelection = selectedFileLines(context);
  if (!fileSelection) return;
  const content = context.state.contentByPath[fileSelection.filePath];
  if (!fileSelection.contentHash) {
    context.state.setStatus("Selected file lines are stale; reload the file before editing.");
    return;
  }
  if (!content || content.body === null || content.truncated) {
    context.state.setStatus("Cannot edit truncated file content");
    return;
  }
  const lines = fileSelection.rows.map((row) => row.lineIndex);
  const updated = await context.state.updateFileContent(
    fileSelection.filePath,
    removeFileLines(content.body, lines),
    fileSelection.contentHash,
  );
  if (updated) {
    context.state.selectRow(
      fileLineRowKey(fileSelection.rows[0]!.keyScope, nextFileLineIndex(content.body, lines)),
    );
  }
}

function removalLabel(selection: ReturnType<typeof selectedFileLines>): string | null {
  return selection ? `Delete ${selection.rows.length} lines` : null;
}

/** Where the cursor goes once `removedPaths` are gone: the first row after the selection that survives, else before it. */
function nextKeyAfterRemoval(
  context: ActionContext,
  removedPaths: string[],
): string | null {
  const rows = context.rows.filter(isSelectableRow);
  const selected = new Set(context.selectedRows.map((row) => row.key));
  const removed = new Set(selected);
  for (const [index, row] of rows.entries()) {
    if (row.kind !== "item" || !selected.has(row.key)) continue;
    for (const descendant of rows.slice(index + 1)) {
      if (descendant.depth <= row.depth) break;
      removed.add(descendant.key);
    }
  }
  const comments = context.selectedRows.every(isCommentSectionRow);
  const survives = (row: SelectableRow) =>
    !removed.has(row.key) &&
    isCommentSectionRow(row) === comments &&
    !(
      row.kind === "item" &&
      removedPaths.some(
        (path) =>
          row.item.path === path || row.item.path.startsWith(`${path}/`),
      )
    );
  const indices = rows
    .map((row, index) => (selected.has(row.key) ? index : -1))
    .filter((index) => index >= 0);
  if (indices.length === 0) return context.state.selectedRowKey;
  const after = rows.slice(indices.at(-1)! + 1).find(survives);
  const before = rows.slice(0, indices[0]).reverse().find(survives);
  return after?.key ?? before?.key ?? null;
}

/** Shift text right or left on file lines edits the file (BLK-08). */
async function shiftFileLines(context: ActionContext, direction: "indent" | "outdent"): Promise<void> {
  const selection = selectedFileLines(context)!;
  const content = context.state.contentByPath[selection.filePath];
  if (!selection.contentHash) {
    context.state.setStatus("Selected file lines are stale; reload the file before editing.");
    return;
  }
  if (!content || content.body === null || content.truncated) {
    context.state.setStatus("Cannot edit truncated file content");
    return;
  }
  const transformLine = direction === "indent" ? indentTextLine : dedentTextLine;
  let nextBody = content.body;
  for (const row of [...selection.rows].sort((left, right) => right.lineIndex - left.lineIndex)) {
    nextBody = replaceFileLines(nextBody, row.lineIndex, 1, [transformLine(row.text)?.value ?? row.text]);
  }
  if (nextBody !== content.body && !await context.state.updateFileContent(selection.filePath, nextBody, selection.contentHash)) return;
  const count = selection.rows.filter((row) => transformLine(row.text) !== null).length;
  const skipped = selection.rows.length - count;
  context.state.setStatus(
    `${direction === "indent" ? "Shifted" : "Unshifted"} ${count} text ${count === 1 ? "line" : "lines"}` +
      (skipped ? `; skipped ${skipped}` : ""),
  );
}

/** Move up and Move down on file lines move the lines in the file (FIL-04). */
async function moveLines(context: ActionContext, direction: -1 | 1): Promise<void> {
  const fileSelection = selectedFileLines(context)!;
  const content = context.state.contentByPath[fileSelection.filePath];
  if (!fileSelection.contentHash) {
    context.state.setStatus(
      "Selected file lines are stale; reload the file before editing.",
    );
    return;
  }
  if (!content || content.body === null || content.truncated) {
    context.state.setStatus("Cannot edit truncated file content");
    return;
  }
  const moved = moveFileLines(
    content.body,
    fileSelection.rows.map((row) => row.lineIndex),
    direction,
  );
  if (!moved.moved) {
    context.state.setStatus(
      direction === -1
        ? "Lines are already at the top"
        : "Lines are already at the bottom",
    );
    return;
  }
  const updated = await context.state.updateFileContent(
    fileSelection.filePath,
    moved.body,
    fileSelection.contentHash,
  );
  if (!updated) return;
  // The moved lines stay selected and the cursor stays on its line, each now `direction` lines away.
  const shifted = (key: string): string => {
    const row = context.navigation.rowByKey.get(key);
    return row?.kind === "file-line" ? fileLineRowKey(row.keyScope, row.lineIndex + direction) : key;
  };
  const { selectionHost, selectionRowKeys, selectionPickAnchor, selectedRowKey } = context.state;
  if (selectionHost) context.state.setRowSelection(selectionHost, selectionRowKeys.map(shifted), selectionPickAnchor === null ? undefined : shifted(selectionPickAnchor));
  context.state.placeCursor(selectedRowKey === null ? null : shifted(selectedRowKey));
}

/** A shared Arrange command on the selected run; kept for Taylor: the TUI names how many selected rows a move takes. */
function structureAction(id: SharedActionId, direction?: -1 | 1): ActionDefinition {
  const shared = sharedAction(id, { placed: true });
  return {
    ...shared,
    selectionMode: "range",
    label: (context) => direction && context.selectedRows.length > 1 ? `Move ${context.selectedRows.length} selected ${direction === -1 ? "up" : "down"}` : shared.label!(context),
  };
}

function directoryEntryRowKey(directory: {
  directoryPath: string;
  entryPath: string;
}): string {
  return `directory:${directory.directoryPath}:entry:${directory.entryPath}`;
}

function isHeadingRow(row: OriRow | null | undefined): row is TextItemRow {
  return row?.kind === "text-item" && row.headingLevel !== null;
}




function copyClipboardValue(
  context: ActionContext,
  label: string,
  value: string,
): void {
  writeTerminalClipboard(value, undefined, context.clipboardScope);
  context.state.setStatus(`Copied ${label}`);
}

function openExternalUrl(value: string, onFailure: () => void): void {
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Unsupported external URL: ${url.protocol}`);
  }
  const command =
    process.platform === "darwin"
      ? { file: "open", args: [url.toString()] }
      : process.platform === "win32"
        ? { file: "cmd", args: ["/c", "start", "", url.toString()] }
        : { file: "xdg-open", args: [url.toString()] };
  const child = Bun.spawn([command.file, ...command.args], { stdio: ["ignore", "ignore", "ignore"] });
  void child.exited.then((code) => {
    if (code) onFailure();
  });
  child.unref();
}

async function openSourceEditor(
  context: ActionContext,
  item: OriItem,
): Promise<void> {
  const path = await context.state.resolveSource(item.path);
  if (!path) {
    context.state.setStatus("Selected item has no editable native source");
    return;
  }
  context.renderer.suspend();
  try {
    editSourceFile(path);
  } finally {
    context.renderer.resume();
  }
  await context.store.getState().reloadCurrentView();
  context.store.getState().setStatus(`Edited ${item.path}`);
}


/** On an opened comment: the title row and body lines edit the title or body, and About opens the child (COM-07). */
function editCommentRow(context: ActionContext, row: TitleRow | CommentFieldRow): void {
  const path = row.kind === "title" ? row.item.path : row.commentPath;
  const comment = context.state.commentByPath[path];
  if (!comment) return;
  if (row.kind === "comment-field" && row.field === "about") {
    if (row.aboutPath) void context.state.open(row.aboutPath);
    return;
  }
  if (row.kind === "comment-field" && row.field !== "body") return;
  if (row.kind === "title") context.openCommentInput(path, "title", comment.summary ?? comment.title ?? "");
  else context.openCommentInput(path, "body", comment.body);
}



function rowTitle(row: SelectableRow): string {
  if (row.kind === "item" || row.kind === "opened-item" || row.kind === "title")
    return displayTitle(row.item);
  if (row.kind === "filtered") return `${row.count} hidden items`;
  if (row.kind === "text-item") return directoryTextItemDraftValue(row);
  if (row.kind === "comments-heading") return "Comments";
  if (row.kind === "comment-add") return "Add a comment";
  if (row.kind === "ghost") return row.label;
  if (row.kind === "comments-older") return `${row.count} older comments`;
  if (row.kind === "comment-field") return `${row.label} ${row.text}`;
  if (row.kind === "detail-field") return `${row.field}: ${row.value}`;
  if (row.kind === "todo-metadata") return `${row.field}: ${row.value}`;
  if (row.kind === "draft") return row.value || `new ${row.itemType}`;
  if (row.kind === "pending") return row.text;
  if (row.kind === "file-lines-more") return `${row.count} more lines`;
  return row.text;
}




/** The form of Link from…: choose something a provider finds, and a link entry to it is placed. */
function linkFromForm(context: ActionContext, place: { parentPath: string; relativeTo?: string; position: "top" | "below" | "end" }): FormSpec {
  return {
    title: "Link from",
    submitLabel: "Link",
    fields: [{ name: "link", label: "Link", required: true, kind: "link" }],
    search: (provider, query) => context.store.getState().searchLinks(provider, query),
    submit: async ({ link }, { link: title }) => {
      const item = await context.store.getState().createItem({ ...place, title: title!, name: `${title}.uri`, type: "file", body: `${link}\n` });
      if (!item) throw new Error(context.store.getState().error ?? "Could not link");
      context.selectPath(item.path);
    },
  };
}

/** The commands plugins add that apply to the selection, listed beside the built-in ones in the command bar. */
export function pluginActions(context: ActionContext): Array<{ id: string; label: string; group: string | undefined; run(): Promise<void> }> {
  const commands = context.state.plugins?.commands ?? [];
  if (!commands.length || context.selectionActive && context.selectedRows.length === 0) return [];
  const shared = sharedContext(context);
  return commands
    .filter((command) => sharedActionAvailable(command.id, shared))
    .map((command) => ({ id: command.id, label: sharedActionLabel(command.id, shared), group: command.group, run: () => runSharedAction(command.id, shared) }));
}
