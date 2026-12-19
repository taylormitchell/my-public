import { ARROW_LETTERS, commandsByKey, isKeySequence, type CommandId } from "../../../client/commands";
import { actionTargetRows, type SelectionRow } from "../../../client/interaction";
import { selectionEvent } from "../../../client/selection";
import { displayTitle } from "../../../client/types";
import { isFlatLayout, isGridLayout } from "../../../shared/layout";
import { store } from "../../lib/api";
import { isDesktop } from "../../lib/desktop";
import { isSwitchingEditors, useCompose } from "../../lib/compose";
import { commitEditorsBeforeLeave } from "../../lib/editor-recovery";
import { fieldAction, fieldRowByKey } from "../../lib/field-rows";
import { isActionId, isItemCommand, type ActionId, type ClientUi } from "../../../client/actions";
import { rowActionAvailable, runRowAction as runRow } from "../../lib/actions";
import { pageRow, openRowActions } from "../../lib/row-actions";
import { registerRowCursor } from "../../lib/row-cursor";
import { contentEditKey, isCommentSectionRow, selectionRowsOf, type CommentSectionRow, type TextItemRow, type FilteredRow, type GhostRow, type ItemRow, type Row } from "../../../client/rows";
import { useSheet } from "../../lib/sheet";
import { LAYER_COUNTS } from "../../../client/disclosure";
import { isFieldRow, type FieldBlockRow } from "../../../client/fields";
import { caretFromPoint } from "./InlineText";

type CursorRow = TextItemRow | ItemRow;
/** A row the cursor stops on that only moves and activates: Show N filtered, Add an item, and the Comments section's heading, Add a comment, and Show N older. */
type ButtonRow = FilteredRow | GhostRow | CommentSectionRow;
type StopRow = CursorRow | ButtonRow | FieldBlockRow;
type Stop = StopRow | HTMLElement;
type FieldHandler = (field: HTMLElement, stops: Stop[], event: KeyboardEvent) => boolean | void;
export type RowKeySource = {
  /** Every row on screen, drafts included. */
  rows(): Row[];
  /** Asks the list to mount the row with this key, if it is still a placeholder. */
  mount(key: string): void;
};

const EDITOR = "textarea.text-item-field, input.rename-field";
const CHORD_MS = 800;
const STRUCTURE = { up: "item.reorder-up", down: "item.reorder-down", indent: "item.indent", outdent: "item.outdent" } as const satisfies Record<string, ActionId>;
type StructureKey = keyof typeof STRUCTURE;
const runRowAction = (id: ActionId, rows: Row[], own?: Partial<ClientUi>) => runRow(id, rows, own, { surface: "web.keys" });

const VIEW_COMMANDS = [
  "view.expand-layer", "view.collapse-layer", "view.expand-all", "view.collapse-all", ...LAYER_COUNTS.map((count) => `view.expand-to-layers.${count}` as const),
  "view.layout-toggle", "view.hidden-toggle", "view.filter",
] as const;

const WEB_KEYS = commandsByKey("web");
const CHORD_STARTS = new Set([...WEB_KEYS.keys()].filter(isKeySequence).map((key) => key[0]!));
const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);
const NAMED_KEYS: Record<string, string> = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Home: "home", End: "end", Tab: "tab", " ": "space",
  Backspace: "backspace", Delete: "delete", Enter: "enter", Escape: "escape", F2: "f2", F10: "f10", ContextMenu: "menu",
};
const MIRRORED = [
  "box-sizing", "width", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width", "border-style",
  "font-family", "font-size", "font-weight", "font-style", "letter-spacing", "line-height",
  "text-transform", "word-spacing", "text-indent", "tab-size", "overflow-wrap",
];

function commandOf(event: KeyboardEvent, sequence: string | null): CommandId | undefined {
  const strokes = sequence && WEB_KEYS.has(sequence) ? [sequence] : keyStrokes(event);
  return strokes.map((stroke) => WEB_KEYS.get(stroke)).find((candidate) => candidate !== undefined);
}

function physicalKey(event: KeyboardEvent): string {
  return event.altKey && event.code.startsWith("Key") ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
}

/** The arrow a key press stands for, its letter twin included except with Cmd or Ctrl. */
function arrowOf(event: KeyboardEvent): keyof typeof ARROW_LETTERS | undefined {
  const named = NAMED_KEYS[event.key];
  if (named === "up" || named === "down" || named === "left" || named === "right") return named;
  if (event.metaKey || event.ctrlKey) return undefined;
  const letter = physicalKey(event);
  return (Object.keys(ARROW_LETTERS) as Array<keyof typeof ARROW_LETTERS>).find((arrow) => ARROW_LETTERS[arrow] === letter);
}

/** A key press in the command table's notation. Option letters read the physical key, since a Mac types a symbol. */
function keyStrokes(event: KeyboardEvent): string[] {
  const mod = event.metaKey || event.ctrlKey;
  const named = NAMED_KEYS[event.key];
  const physical = physicalKey(event);
  const shift = event.shiftKey && (named !== undefined || mod || event.altKey) ? "shift+" : "";
  const key = `${shift}${named ?? physical}`;
  if (event.altKey && !mod) return [`alt+${key}`];
  if (event.ctrlKey && !event.metaKey) return [`ctrl+${key}`, `mod+${key}`];
  if (mod) return [`mod+${key}`];
  return [named === undefined ? event.key : key];
}

function stopKey(stop: Stop): string {
  return stop instanceof HTMLElement ? stop.dataset.rowKey! : stop.key;
}

function isCursorRow(row: Row): row is CursorRow {
  return row.kind === "text-item" || row.kind === "item";
}

function isButtonRow(row: Row): row is ButtonRow {
  return row.kind === "filtered" || row.kind === "ghost" || row.kind === "comments-heading" || row.kind === "comment-add" || row.kind === "comments-older";
}

function isStopRow(row: Row): row is StopRow {
  return isCursorRow(row) || isButtonRow(row) || isFieldRow(row);
}

function isTitle(field: HTMLElement): boolean {
  return field.dataset.title !== undefined;
}

function isEditable(row: CursorRow): boolean {
  return row.kind === "text-item" || row.item.type === "todo" || row.content === "markdown" || row.content === "text";
}

/** Enter edits the page's own text: a text item or a Markdown or text file shown as content. Anything else opens. */
function editsOnEnter(row: CursorRow): boolean {
  return row.kind === "text-item" || row.content === "markdown" || row.content === "text";
}

function editLength(row: CursorRow): number {
  if (row.kind === "item" && row.content) return 0;
  return row.kind === "text-item" ? row.rawText.length : displayTitle(row.item).length;
}

function startEditing(row: CursorRow, caret: number): void {
  useCompose.getState().edit(row.kind === "item" && row.content ? contentEditKey(row.key) : row.key, caret);
}

/** Where `offset` sits in a text field, measured by laying out the same text in a hidden copy of it. */
export function caretPoint(field: HTMLTextAreaElement | HTMLInputElement, offset: number): { x: number; y: number } {
  const style = getComputedStyle(field);
  const mirror = document.createElement("div");
  mirror.style.cssText = "position:absolute;visibility:hidden;top:0;left:0;overflow:hidden;";
  for (const property of MIRRORED) mirror.style.setProperty(property, style.getPropertyValue(property));
  mirror.style.whiteSpace = field instanceof HTMLTextAreaElement ? "pre-wrap" : "pre";
  mirror.textContent = field.value.slice(0, offset);
  const marker = document.createElement("span");
  marker.textContent = "​";
  mirror.append(marker);
  document.body.append(mirror);
  const box = field.getBoundingClientRect();
  const point = {
    x: box.left + parseFloat(style.borderLeftWidth) + marker.offsetLeft - field.scrollLeft,
    y: box.top + parseFloat(style.borderTopWidth) + marker.offsetTop - field.scrollTop,
  };
  mirror.remove();
  return point;
}

/** The rendered text line of a row nearest to the editor being left. */
function textLine(row: HTMLElement | null, last: boolean): DOMRect | undefined {
  const spans = row?.querySelectorAll<HTMLElement>("[data-raw-start]");
  const rects = spans?.[last ? spans.length - 1 : 0]?.getClientRects();
  return rects?.[last ? rects.length - 1 : 0];
}

/** Drives a list from the keyboard: one roving tab stop, a row cursor, and editor-to-editor arrows. */
export function attachRowKeys(container: HTMLElement, source: RowKeySource): () => void {
  let cursor: { key: string; index: number; element: HTMLElement } | null = null;
  let waiting: { key: string; until: number } | null = null;
  let arriving: { until: number } | null = null;
  let restoring: { known: Set<string>; key?: string; until: number } | null = null;
  let editingField: string | null = null;

  const cursorRows = () => source.rows().filter(isCursorRow);
  const stopRows = () => source.rows().filter(isStopRow);
  const rowElements = () => Array.from(container.querySelectorAll<HTMLElement>("[data-row-key]"));
  const rowElement = (key: string) => container.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`);
  const hasEditor = (element: HTMLElement) => element.querySelector("input:not([type=checkbox]), textarea") !== null;
  const fine = isDesktop;
  const fieldElements = () => fine() ? Array.from(container.querySelectorAll<HTMLElement>(".page-header [data-row-key][data-field]")).filter((element) => !element.closest("[hidden]")) : [];
  const inGrid = () => isGridLayout(store.getState().layout);
  const unfocused = () => {
    const active = document.activeElement;
    if (isSwitchingEditors()) return false;
    return !active || active === document.body || active.classList.contains("keyboard-proxy");
  };

  let tabStop: string | undefined;
  let knownKeys: string[] = [];

  /** Makes the cursor's row the one tab stop. Only the rows in `touched`, the previous stop, and the new stop are visited, so a tap does not scan the whole list. */
  const sync = (touched: Iterable<HTMLElement> = []) => {
    const rows = stopRows();
    const fields = fieldElements().map((element) => element.dataset.rowKey!);
    const keys = new Set([...fields, ...rows.map((row) => row.key)]);
    if (!cursor || cursor.element.isConnected) knownKeys = rows.map((row) => row.key);
    const stop = cursor && keys.has(cursor.key) ? cursor.key : rows[0]?.key ?? fields.at(-1);
    const visit = (element: HTMLElement | null) => {
      const key = element?.dataset.rowKey;
      if (!element || key === undefined || !keys.has(key) || hasEditor(element)) return;
      const tabIndex = key === stop ? 0 : -1;
      if (element.tabIndex !== tabIndex) element.tabIndex = tabIndex;
      for (const inner of element.querySelectorAll<HTMLElement>("button, a[href], [tabindex]")) if (inner.tabIndex !== -1) inner.tabIndex = -1;
    };
    for (const element of touched) visit(element);
    for (const key of new Set([tabStop, stop])) if (key !== undefined) visit(rowElement(key));
    tabStop = stop;
  };

  /** The rows a batch of mutations added to or changed inside. */
  const touchedRows = (mutations: MutationRecord[]) => {
    const touched = new Set<HTMLElement>();
    for (const mutation of mutations) {
      const target = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
      const row = target?.closest<HTMLElement>("[data-row-key]");
      if (row) touched.add(row);
      for (const node of mutation.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.dataset.rowKey !== undefined) touched.add(node);
        for (const inner of node.querySelectorAll<HTMLElement>("[data-row-key]")) touched.add(inner);
      }
    }
    return touched;
  };

  const focusRow = (key: string, scroll = true): boolean => {
    const element = rowElement(key);
    if (element && !hasEditor(element)) {
      element.tabIndex = 0;
      element.focus({ preventScroll: !scroll });
      waiting = null;
      return true;
    }
    waiting = { key, until: waiting?.key === key ? waiting.until : Date.now() + 2000 };
    source.mount(key);
    return false;
  };

  const tryArrive = () => {
    if (!arriving) return;
    if (Date.now() > arriving.until || !fine() || useCompose.getState().editing) {
      arriving = null;
      return;
    }
    if (useSheet.getState().sheet) return;
    if (!unfocused()) {
      arriving = null;
      return;
    }
    const rows = stopRows();
    const remembered = window.history.state?.focus;
    const row = rows.find((candidate) => candidate.key === remembered) ?? rows[0];
    if (row && focusRow(row.key, false)) arriving = null;
  };

  const tryRestored = () => {
    if (!restoring) return;
    if (Date.now() > restoring.until || !fine()) {
      restoring = null;
      return;
    }
    const added = cursorRows().find((row) => (restoring!.key ? row.key === restoring!.key : !restoring!.known.has(row.key)) && rowElement(row.key));
    if (!added || useSheet.getState().sheet || useCompose.getState().editing) return;
    restoring = null;
    if (store.getState().selectionRowKeys.length) store.getState().clearRowSelection();
    focusRow(added.key);
  };

  const returnFromFieldEditor = () => {
    const element = editingField === null ? null : rowElement(editingField);
    if (editingField === null || (element && hasEditor(element))) return;
    const key = editingField;
    editingField = null;
    if (element && unfocused() && !useSheet.getState().sheet) focusRow(key);
  };

  const inEditor = (mutation: MutationRecord) => {
    const target = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
    const row = target?.closest<HTMLElement>("[data-row-key]");
    return row !== null && row !== undefined && hasEditor(row);
  };
  const observer = new MutationObserver((mutations) => {
    // Typing changes only the editing row, which sync skips; scanning every row for each keystroke is the cost.
    if (!mutations.every(inEditor)) sync(touchedRows(mutations));
    returnFromFieldEditor();
    tryArrive();
    tryRestored();
    if (cursor && !cursor.element.isConnected && fine()) restoreCursor();
    if (!waiting) return;
    if (Date.now() > waiting.until) waiting = null;
    else focusRow(waiting.key);
  });
  observer.observe(container, { childList: true, subtree: true });
  sync(rowElements());

  const track = (target: EventTarget | null) => {
    const element = target instanceof Element ? target.closest<HTMLElement>("[data-row-key]") : null;
    const key = element?.dataset.rowKey;
    const index = key === undefined ? -1 : stopRows().findIndex((row) => row.key === key);
    const field = element?.dataset.field !== undefined && fine();
    if (!element || key === undefined || (index < 0 && !field)) return;
    cursor = { key, index, element };
    if (field && target instanceof Element && target.matches("input, textarea")) editingField = key;
    sync();
  };

  const onFocusIn = (event: FocusEvent) => track(event.target);

  const focusCursor = (key?: string) => {
    if (key !== undefined) {
      focusRow(key);
      return;
    }
    const current = cursor;
    if (current && fieldElements().some((element) => element.dataset.rowKey === current.key)) {
      focusRow(current.key);
      return;
    }
    const rows = stopRows();
    const present = new Set(rows.map((candidate) => candidate.key));
    const at = cursor ? knownKeys.indexOf(cursor.key) : -1;
    const survivor = at < 0 ? undefined : knownKeys.slice(at + 1).find((key) => present.has(key)) ?? knownKeys.slice(0, at).findLast((key) => present.has(key));
    const row = (cursor && (rows.find((candidate) => candidate.key === cursor!.key) ?? rows.find((candidate) => candidate.key === survivor) ?? rows[Math.min(cursor.index, rows.length - 1)])) ?? rows[0];
    if (row) focusRow(row.key);
  };

  const restoreCursor = () => {
    if (!cursor || useSheet.getState().sheet || useCompose.getState().editing || !unfocused()) return;
    focusCursor();
  };

  const unsubscribeCompose = useCompose.subscribe((state, previous) => {
    const key = previous.editing?.key.replace(/^content:/, "");
    if (!key || state.editing || !fine()) return;
    const rows = source.rows();
    const index = rows.findIndex((row) => row.key === key);
    const row = rows[index];
    if (!row) return;
    const target = isCursorRow(row) ? row : rows.slice(0, index).findLast(isCursorRow);
    if (!target) return;
    setTimeout(() => {
      if (!useCompose.getState().editing && !useSheet.getState().sheet && unfocused()) focusRow(target.key);
    }, 0);
  });

  const arrive = () => {
    if (container.contains(document.activeElement)) track(document.activeElement);
    else cursor = null;
    arriving = { until: Date.now() + 3000 };
    tryArrive();
  };

  const unregisterCursor = registerRowCursor(focusCursor, arrive, (key) => {
    restoring = { known: new Set(cursorRows().map((row) => row.key)), ...(key === undefined ? {} : { key }), until: Date.now() + 3000 };
    if (key !== undefined) tryRestored();
  }, { rows: () => source.rows(), cursorKey: () => cursor?.key ?? null });
  arrive();

  const unsubscribeSheet = useSheet.subscribe((state, previous) => {
    if (previous.sheet && !state.sheet && fine()) setTimeout(() => { tryArrive(); restoreCursor(); }, 0);
  });

  const selectionRows = (): SelectionRow[] => {
    const section = store.getState().zoomStack.at(-1);
    return selectionRowsOf(source.rows(), section);
  };

  /** The selected rows when `row` is one of them, else just `row`. */
  const targetsOf = (row: CursorRow): Row[] => {
    const state = store.getState();
    if (!state.selectionRowKeys.includes(row.key)) return [row];
    return actionTargetRows(source.rows(), state.selectedRows(selectionRows()), row);
  };

  const move = (to: Stop | undefined) => {
    if (store.getState().selectionRowKeys.length) store.getState().clearRowSelection();
    if (to) focusRow(stopKey(to));
  };

  /** The cursor moves to the page's first or last row, and the page scrolls all the way, title or footer included. */
  const jumpToEdge = (to: Stop | undefined) => {
    move(to);
    window.scrollTo({ top: to === (fieldElements()[0] ?? stopRows()[0]) ? 0 : document.documentElement.scrollHeight });
  };

  /** The row `direction` lines down or up from `row`: from a cell of a grid, the nearest cell of the next line by position; from a row or a whole-line heading, the next one in directory order. */
  const lineNeighbor = (row: StopRow, direction: 1 | -1): StopRow | undefined => {
    const rows = stopRows();
    const element = rowElement(row.key);
    if (!inGrid() || !element?.closest(".grid-cell")) return rows[rows.findIndex((candidate) => candidate.key === row.key) + direction];
    const from = element.getBoundingClientRect();
    const middle = from.left + from.width / 2;
    const placed = rows.flatMap((candidate) => {
      const rect = rowElement(candidate.key)?.getBoundingClientRect();
      if (!rect || (direction > 0 ? rect.top < from.bottom - 1 : rect.bottom > from.top + 1)) return [];
      return [{ row: candidate, top: rect.top, distance: Math.abs(rect.left + rect.width / 2 - middle) }];
    });
    const line = direction > 0 ? Math.min(...placed.map((cell) => cell.top)) : Math.max(...placed.map((cell) => cell.top));
    return placed.filter((cell) => cell.top === line).sort((a, b) => a.distance - b.distance)[0]?.row;
  };

  /** Above the first row are the opened item's fields, the bottom-most first. */
  const above = (row: StopRow): Stop | undefined => lineNeighbor(row, -1) ?? fieldElements().at(-1);

  /** The next row a selection can reach; the filtered row takes none. */
  const selectableNeighbor = (row: CursorRow, direction: 1 | -1): CursorRow | undefined => {
    let next = lineNeighbor(row, direction);
    while (next && !isCursorRow(next)) next = lineNeighbor(next, direction);
    return next;
  };

  const extendSelection = (row: CursorRow, next: CursorRow | undefined) => {
    if (!next) return;
    const answer = selectionEvent(store, source.rows(), { kind: "extend-to", id: next.key }, { cursor: row.key });
    if (answer.focus) focusRow(answer.focus);
  };

  /** Runs a disclosure command on the cursor row; false when it does not apply there. */
  const disclose = (id: "item.expand" | "item.collapse" | "item.toggle-contents", row: CursorRow): boolean => {
    if (!rowActionAvailable(id, [row])) return false;
    void runRowAction(id, [row]);
    return true;
  };

  /** Remove or Delete on the cursor row or selection; the cursor moves past what goes. */
  const remove = (row: CursorRow, id: "item.remove" | "item.delete") => {
    const targets = targetsOf(row);
    if (!rowActionAvailable(id, targets)) {
      void runRowAction(id, targets);
      return;
    }
    // The cursor stays in the removed rows' host: the page's entries or its Comments section.
    const comments = targets.every(isCommentSectionRow);
    const rows = cursorRows().filter((candidate) => isCommentSectionRow(candidate) === comments);
    const keys = new Set(targets.map((target) => target.key));
    const indexes = targets.map((target) => rows.findIndex((candidate) => candidate.key === target.key)).filter((index) => index >= 0);
    const last = rows[Math.max(...indexes)];
    let after = Math.max(...indexes) + 1;
    while (last && after < rows.length && (keys.has(rows[after]!.key) || rows[after]!.depth > last.depth)) after++;
    const next = rows[after] ?? rows[Math.min(...indexes) - 1];
    const { selectionHost } = store.getState();
    if (store.getState().selectionRowKeys.length) store.getState().clearRowSelection();
    if (next) focusRow(next.key);
    void runRowAction(id, targets).then(() => {
      // What could not be removed stays selected (ASY-08).
      const stayed = targets.filter((target) => cursorRows().some((candidate) => candidate.key === target.key));
      if (selectionHost && stayed.length) store.getState().setRowSelection(selectionHost, stayed.map((target) => target.key), stayed[0]!.key);
    });
  };

  const commandFor = (kind: StructureKey, targets: Row[]): boolean => rowActionAvailable(STRUCTURE[kind], targets);

  /** Runs an Arrange command, or says why it cannot; while editing, the editor commits first and resumes on the moved row. */
  const runStructure = async (kind: StructureKey, targets: Row[], editCaret: number | null) => {
    if (!commandFor(kind, targets)) return void runRowAction(STRUCTURE[kind], targets);
    if (editCaret !== null && !await commitEditorsBeforeLeave()) return;
    const rows = source.rows();
    const fresh = targets.flatMap((target) => rows.find((candidate) => candidate.key === target.key) ?? []);
    const first = fresh[0];
    if (!first || fresh.length !== targets.length) return;
    let key = first.key;
    await runRowAction(STRUCTURE[kind], fresh, { showMoved: (moved) => { key = moved[first.key]?.key ?? key; } });
    if (editCaret === null) {
      focusRow(key);
      return;
    }
    useCompose.getState().edit(key, editCaret);
  };

  const structureKind = (event: KeyboardEvent): StructureKey | null => {
    const mod = event.metaKey || event.ctrlKey;
    if (event.key === "Tab" && !mod && !event.altKey) return event.shiftKey ? "outdent" : "indent";
    const arrow = arrowOf(event);
    const sideways = inGrid() && (arrow === "left" || arrow === "right");
    if ((arrow !== "up" && arrow !== "down" && !sideways) || !event.shiftKey || event.altKey === mod) return null;
    return arrow === "up" || arrow === "left" ? "up" : "down";
  };

  const claim = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };

  let chord: { key: string; time: number } | null = null;

  type KeyHandler = (row: CursorRow, rows: StopRow[], event: KeyboardEvent) => boolean | void;

  /** A command run on the opened item, from its identity line or one of its fields. */
  const runOpenedItemCommand = (id: ActionId) => {
    const item = store.getState().itemsByPath[store.getState().currentPath];
    if (item) void runRowAction(id, [pageRow(item)]);
  };

  const isOpen = (row: CursorRow) => row.kind === "item" ? row.expanded : !row.collapsed;

  const expandOrDescend = (row: CursorRow, rows: StopRow[]) => {
    if (disclose("item.expand", row)) return;
    const next = rows[rows.indexOf(row) + 1];
    const heading = row.kind === "text-item" && row.headingLevel !== null;
    if (next && isOpen(row) && !isFlatLayout(store.getState().layout) && (heading || next.depth > row.depth)) move(next);
  };

  const collapseOrAscend = (row: CursorRow, rows: StopRow[]) => {
    if (!disclose("item.collapse", row)) move(rows.slice(0, rows.indexOf(row)).findLast((candidate) => candidate.depth < row.depth));
  };

  const pageStep = (row: StopRow, rows: StopRow[], direction: 1 | -1) => {
    const step = Math.max(1, Math.round(window.innerHeight / 2 / (rowElement(row.key)?.offsetHeight || 30)));
    move(rows[Math.min(rows.length - 1, Math.max(0, rows.indexOf(row) + direction * step))]);
  };

  /** Collapse subtree on a row inside an expanded item collapses that item, after moving the cursor to it. */
  const collapseSubtree = (row: CursorRow, rows: StopRow[]) => {
    const target = rowActionAvailable("item.collapse-subtree", [row]) ? row : rows.slice(0, rows.indexOf(row)).findLast((candidate): candidate is ItemRow => candidate.kind === "item" && candidate.expanded && candidate.depth < row.depth);
    if (target && target !== row) move(target);
    void runRowAction("item.collapse-subtree", [target ?? row]);
  };

  const moveStructure = (kind: "up" | "down"): KeyHandler => (row) => {
    void runStructure(kind, targetsOf(row), null);
  };

  const movement: Partial<Record<CommandId, (row: StopRow, rows: StopRow[]) => void>> = {
    "selection.next": (row) => move(lineNeighbor(row, 1)),
    "selection.previous": (row) => move(above(row)),
    "selection.first": (_, rows) => jumpToEdge(fieldElements()[0] ?? rows[0]),
    // The page's entries and its Comments section are separate hosts: End reaches the last row of the cursor's own, so a second End from the entries reaches the page's last row.
    "selection.last": (row, rows) => jumpToEdge(isCommentSectionRow(row) ? rows.at(-1) : rows.findLast((candidate) => !isCommentSectionRow(candidate)) ?? rows.at(-1)),
    "selection.half-page-down": (row, rows) => pageStep(row, rows, 1),
    "selection.half-page-up": (row, rows) => pageStep(row, rows, -1),
  };

  /** What a key does on the cursor row. A handler that returns false leaves the key to the browser. */
  const keyHandlers: Partial<Record<CommandId, KeyHandler>> = {
    ...movement,
    "selection.extend-next": (row) => extendSelection(row, selectableNeighbor(row, 1)),
    "selection.extend-previous": (row) => extendSelection(row, selectableNeighbor(row, -1)),
    "selection.all": (row) => void runRowAction("selection.all", [row]),
    "item.expand": expandOrDescend,
    "item.collapse": collapseOrAscend,
    "item.toggle-contents": (row) => disclose("item.toggle-contents", row),
    "item.expand-subtree": (row) => void runRowAction("item.expand-subtree", [row]),
    "item.collapse-subtree": collapseSubtree,
    ...Object.fromEntries(VIEW_COMMANDS.map((id) => [id, () => void runRowAction(id, [])])),
    "view.zoom-in": (row) => void runRowAction("view.zoom-in", [row]),
    "nav.parent": () => void runRowAction("nav.parent", []),
    "nav.back": (_, __, event) => {
      if (event.repeat) return false;
      void runRowAction("nav.back", []);
    },
    "nav.forward": () => void runRowAction("nav.forward", []),
    "nav.reveal": (row) => void runRowAction("nav.reveal", [row]),
    "help.open": () => void runRowAction("help.open", []),
    "command.open": (_, __, event) => {
      if (event.metaKey || event.ctrlKey) return false;
      void runRowAction("command.open", []);
    },
    "history.undo": (_, __, event) => {
      if (event.metaKey || event.ctrlKey) return false;
      void runRowAction("history.undo", []);
    },
    "item.create": () => void runRowAction("item.create", []),
    "item.insert-below": (row) => void runRowAction("item.insert-below", [row]),
    "item.insert-above": (row) => void runRowAction("item.insert-above", [row]),
    "item.edit": (row) => void runRowAction("item.edit", [row]),
    "item.reorder-up": moveStructure("up"),
    "item.reorder-down": moveStructure("down"),
    "item.remove": (row, _, event) => {
      if (event.repeat) return false;
      remove(row, "item.remove");
    },
    "item.delete": (row, _, event) => {
      if (event.repeat) return false;
      remove(row, "item.delete");
    },
    "directory.open-inline-link": (row) => void runRowAction("directory.open-inline-link", [row]),
    ...Object.fromEntries((["item.complete", "todo.status", "todo.schedule.today", "todo.schedule.tomorrow", "todo.schedule.this-weekend", "todo.schedule.next-week",
      "todo.schedule.later", "todo.schedule.set", "todo.schedule.clear", "todo.reminder.set", "todo.calendar.block", "todo.calendar.link", "todo.copy-url", "todo.copy-agent-title",
      "item.copy", "item.copy-rendered", "item.copy-links", "item.cut", "item.paste", "item.paste-above", "item.paste-symlink-below", "item.paste-symlink-above",
      "text.shift-right", "text.shift-left", "item.move-to", "item.symlink-in",
      "item.message-assignee", "agent.open", "todo.assign", "todo.clear-assignee", "link.mark-read"] as const)
      .map((id) => [id, (row: CursorRow) => void runRowAction(id, targetsOf(row))])),
  };

  const rowKey = (event: KeyboardEvent, own: boolean, row: CursorRow) => {
    const key = event.key;
    if (MODIFIER_KEYS.has(key)) return;
    const mod = event.metaKey || event.ctrlKey;
    const plain = !mod && !event.altKey && !event.shiftKey;
    const typed = !mod && !event.altKey;
    const rows = stopRows();
    const index = rows.findIndex((candidate) => candidate.key === row.key);
    const structure = structureKind(event);
    const sequence = typed && chord && event.timeStamp - chord.time < CHORD_MS ? chord.key + key : null;
    chord = null;

    if (key === "ContextMenu" || (key === "F10" && event.shiftKey)) {
      claim(event);
      openRowActions(row, source.rows());
    } else if ((key === "ArrowDown" || key === "ArrowUp") && event.shiftKey && !mod && !event.altKey) {
      claim(event);
      extendSelection(row, selectableNeighbor(row, key === "ArrowDown" ? 1 : -1));
    } else if (inGrid() && (key === "ArrowLeft" || key === "ArrowRight") && event.shiftKey && !mod && !event.altKey) {
      claim(event);
      const next = rows[index + (key === "ArrowRight" ? 1 : -1)];
      extendSelection(row, next && !isCursorRow(next) ? undefined : next);
    } else if ((key === "ArrowDown" || key === "ArrowUp") && plain) {
      claim(event);
      move(key === "ArrowDown" ? lineNeighbor(row, 1) : above(row));
    } else if (inGrid() && plain && (key === "ArrowLeft" || key === "ArrowRight")) {
      claim(event);
      move(rows[index + (key === "ArrowRight" ? 1 : -1)]);
    } else if (!own) {
      return;
    } else if (structure) {
      // Tab leaves the list where it cannot indent or outdent.
      const targets = targetsOf(row);
      if (structure === "up" || structure === "down" || commandFor(structure, targets)) {
        claim(event);
        void runStructure(structure, targets, null);
      }
    } else if (inGrid() && plain && (key === "h" || key === "l")) {
      claim(event);
      move(rows[index + (key === "l" ? 1 : -1)]);
    } else if (key === "Enter" && !event.shiftKey && !event.repeat) {
      claim(event);
      if (mod) {
        void runRowAction("item.complete", targetsOf(row));
      } else if (event.altKey) {
        void runRowAction("item.open", [row]);
      } else if (!editsOnEnter(row)) {
        void runRowAction("item.open-physical", [row]);
      } else {
        startEditing(row, editLength(row));
      }
    } else {
      const id = commandOf(event, sequence);
      const handler = id && keyHandlers[id];
      if (handler) {
        if (handler(row, rows, event) !== false) claim(event);
      } else if (typed && CHORD_STARTS.has(key)) {
        claim(event);
        chord = { key, time: event.timeStamp };
      }
    }
  };

  /** The key of the field row that discloses `stop`: a link's Links row. */
  const parentKey = (stop: Stop): string | undefined => stop instanceof HTMLElement ? stop.dataset.fieldParent : stop.kind === "field-value" && stop.name === "links" ? stop.field : undefined;
  const fieldOwner = (field: HTMLElement, stops: Stop[]) => stops.find((candidate) => stopKey(candidate) === field.dataset.fieldParent);
  const allStops = (): Stop[] => [...fieldElements(), ...stopRows()];
  const toggleOf = (field: HTMLElement) => fieldAction(field, "toggle");
  const isDrawerField = (field: HTMLElement) => field.closest(".page-header") !== null;

  const fieldRow = (field: HTMLElement) => fieldRowByKey(field.dataset.rowKey!, source.rows());

  /** Puts the cursor on the stop that takes a cleared field's place: the next one that is not nested in it, else the one before. */
  const leaveField = (target: FieldBlockRow) => {
    const stops = allStops();
    const index = stops.findIndex((stop) => stopKey(stop) === target.key);
    move(stops.slice(index + 1).find((candidate) => parentKey(candidate) !== target.key) ?? stops[index - 1] ?? stopRows()[0]);
  };

  /** Space on a field flips what it discloses; on one of its nested rows, it flips the field that holds them. */
  const toggleField = (field: HTMLElement, stops: Stop[]) => {
    const owner = fieldOwner(field, stops);
    if (owner) move(owner);
    const holder = owner instanceof HTMLElement || owner === undefined ? owner ?? field : rowElement(owner.key);
    (isTitle(field) ? drawerSeam() : holder && toggleOf(holder))?.click();
  };

  const drawerSeam = () => container.querySelector<HTMLElement>(".page-header > .drawer-seam");

  const closeDrawer = () => {
    const toggle = drawerSeam();
    if (toggle?.getAttribute("aria-expanded") !== "true") return;
    move(stopRows()[0]);
    toggle.click();
  };

  const fieldPageStep = (field: HTMLElement, stops: Stop[], direction: 1 | -1) => {
    const step = Math.max(1, Math.round(window.innerHeight / 2 / (field.offsetHeight || 30)));
    const index = stops.findIndex((stop) => stopKey(stop) === field.dataset.rowKey);
    move(stops[Math.min(stops.length - 1, Math.max(0, index + direction * step))]);
  };

  /** Left on an inline field that is not open collapses the todo holding the block, with the cursor on it (DIS-12). */
  const collapseHolder = (field: HTMLElement) => {
    const rows = source.rows();
    const index = rows.findIndex((row) => row.key === field.dataset.rowKey);
    const depth = rows[index]?.depth ?? 0;
    const holder = rows.slice(0, index).findLast((row): row is ItemRow => row.kind === "item" && row.expanded && row.depth < depth);
    if (!holder) return;
    move(holder);
    disclose("item.collapse", holder);
  };

  /** What a key does on the title or a field: the cursor rules of rows, with Delete clearing a field and Right, Left, and Space disclosing it. */
  const fieldHandlers: Partial<Record<CommandId, FieldHandler>> = {
    "selection.next": (field, stops) => move(stops[stops.findIndex((stop) => stopKey(stop) === field.dataset.rowKey) + 1]),
    "selection.previous": (field, stops) => move(stops[stops.findIndex((stop) => stopKey(stop) === field.dataset.rowKey) - 1]),
    "selection.first": (_, stops) => jumpToEdge(stops[0]),
    "selection.last": (field, stops) => jumpToEdge(stopRows().findLast((candidate) => !isCommentSectionRow(candidate)) ?? stops.at(-1)),
    "selection.half-page-down": (field, stops) => fieldPageStep(field, stops, 1),
    "selection.half-page-up": (field, stops) => fieldPageStep(field, stops, -1),
    "item.expand": (field, stops) => {
      if (isTitle(field)) {
        if (field.dataset.fieldOpen === "false") drawerSeam()?.click();
        else if (field.dataset.fieldOpen === "true") move(stops[1]);
        return;
      }
      const toggle = toggleOf(field);
      const open = toggle?.getAttribute("aria-expanded");
      if (open === "false") toggle?.click();
      else if (open === "true") move(stops.find((candidate) => parentKey(candidate) === field.dataset.rowKey));
    },
    "item.collapse": (field, stops) => {
      if (isTitle(field)) closeDrawer();
      else if (toggleOf(field)?.getAttribute("aria-expanded") === "true" || fieldOwner(field, stops)) toggleField(field, stops);
      else if (isDrawerField(field)) move(fieldElements()[0]);
      else collapseHolder(field);
    },
    "item.toggle-contents": (field, stops) => {
      if (isTitle(field) || toggleOf(field) || fieldOwner(field, stops)) toggleField(field, stops);
    },
  };

  const PAGE_COMMANDS = new Set<CommandId>(["nav.parent", "nav.back", "nav.forward", "help.open", "command.open", "history.undo", ...VIEW_COMMANDS]);

  /** What a key does on the title or a field. Cursor rules and disclosure are handled here; every other command runs on the row, so a field takes the field commands and says the item commands work on the title line (ORI-163). */
  const fieldKey = (event: KeyboardEvent, own: boolean, field: HTMLElement) => {
    const key = event.key;
    if (MODIFIER_KEYS.has(key)) return;
    const typed = !event.metaKey && !event.ctrlKey && !event.altKey;
    const sequence = typed && chord && event.timeStamp - chord.time < CHORD_MS ? chord.key + key : null;
    chord = null;
    const stops = allStops();
    const index = stops.findIndex((stop) => stopKey(stop) === field.dataset.rowKey);
    const row = isTitle(field) ? null : fieldRow(field);
    if (key === "ContextMenu" || (key === "F10" && event.shiftKey)) {
      if (!own || !row) return;
      claim(event);
      openRowActions(row, source.rows());
    } else if (typed && !event.shiftKey && (key === "ArrowDown" || key === "ArrowUp")) {
      claim(event);
      move(stops[index + (key === "ArrowDown" ? 1 : -1)]);
    } else if (!own) {
      return;
    } else if (typed && !event.shiftKey && key === "Enter") {
      claim(event);
      if (event.repeat) return;
      if (isTitle(field)) fieldHandlers["item.expand"]!(field, stops, event);
      else if (row) void runRowAction("item.open-physical", [row]);
    } else {
      const id = commandOf(event, sequence);
      const handler = id && fieldHandlers[id];
      if (handler) {
        if (handler(field, stops, event) !== false) claim(event);
      } else if (id && PAGE_COMMANDS.has(id)) {
        // These handlers never read the row.
        if (keyHandlers[id]!(undefined as never, [], event) !== false) claim(event);
      } else if (id && isActionId(id) && isItemCommand(id)) {
        if ((id === "item.remove" || id === "item.delete" || id === "item.cut") && event.repeat) return;
        claim(event);
        if (isTitle(field)) runOpenedItemCommand(id);
        else if (row) void runRowAction(id, [row], { leaveField });
      } else if (typed && CHORD_STARTS.has(key)) {
        claim(event);
        chord = { key, time: event.timeStamp };
      }
    }
  };

  const toggleFiltered = (row: ButtonRow) => {
    if (row.kind === "filtered") store.getState().toggleDisclosure(row.collectionPath);
    else if (row.kind === "comments-heading") store.getState().toggleComments(row.directoryPath);
    else rowElement(row.key)?.click();
  };

  /** What a key does on a button row: it moves like any row, and activates like a click. */
  const filteredHandlers: Partial<Record<CommandId, (row: ButtonRow, rows: StopRow[]) => void>> = {
    ...movement,
    "item.toggle-contents": toggleFiltered,
    "item.insert-below": (row) => { if (row.kind === "ghost") toggleFiltered(row); },
  };

  const filteredKey = (event: KeyboardEvent, row: ButtonRow) => {
    const key = event.key;
    if (MODIFIER_KEYS.has(key)) return;
    const typed = !event.metaKey && !event.ctrlKey && !event.altKey;
    const sequence = typed && chord && event.timeStamp - chord.time < CHORD_MS ? chord.key + key : null;
    chord = null;
    if (typed && !event.shiftKey && key === "Enter") {
      claim(event);
      if (!event.repeat) toggleFiltered(row);
      return;
    }
    const id = commandOf(event, sequence);
    const handler = id && filteredHandlers[id];
    if (handler) {
      claim(event);
      handler(row, stopRows());
    } else if (id && PAGE_COMMANDS.has(id)) {
      if (keyHandlers[id]!(undefined as never, [], event) !== false) claim(event);
    } else if (typed && CHORD_STARTS.has(key)) {
      claim(event);
      chord = { key, time: event.timeStamp };
    }
  };

  /** Leaves the editor with its whole row selected, so Shift+arrows carry on through rows. The row is selected from the frame the editor closes, while its save is in flight (ORI-217); a failed save opens the editor again and ends the selection. */
  const selectRowFromEditor = (row: CursorRow) => {
    const leaving = commitEditorsBeforeLeave();
    const closed = new Promise<boolean>((resolve) => {
      const stop = useCompose.subscribe((state) => {
        if (state.editing?.key === row.key) return;
        stop();
        resolve(true);
      });
      void leaving.then((ok) => { stop(); resolve(ok); });
    });
    void closed.then((ok) => {
      if (!ok) return;
      selectionEvent(store, source.rows(), { kind: "escape" }, { editing: row.key });
      focusRow(row.key);
    });
    void leaving.then((ok) => { if (!ok) selectionEvent(store, source.rows(), { kind: "clear" }); });
  };

  /** Shift+Up or Down past what the text can select pops out to selecting the text item. */
  const extendTextSelection = (event: KeyboardEvent, field: HTMLTextAreaElement | HTMLInputElement, row: CursorRow, direction: 1 | -1) => {
    const start = field.selectionStart ?? 0;
    const end = field.selectionEnd ?? 0;
    const backward = field.selectionDirection === "backward";
    const edge = direction > 0 ? field.value.length : 0;
    const moving = backward ? start : end;
    const whole = start === 0 && end === field.value.length;
    if (whole || moving === edge) {
      claim(event);
      selectRowFromEditor(row);
    } else if (caretPoint(field, moving).y === caretPoint(field, edge).y) {
      claim(event);
      const anchor = backward ? end : start;
      field.setSelectionRange(Math.min(anchor, edge), Math.max(anchor, edge), direction > 0 ? "forward" : "backward");
    }
  };

  const editorKey = (event: KeyboardEvent, field: HTMLTextAreaElement | HTMLInputElement, key: string) => {
    if (container.querySelector(".slash-menu, .link-picker")) return;
    const rows = source.rows();
    const index = rows.findIndex((row) => row.key === key);
    const row = rows[index];
    if (!row) return;
    const mod = event.metaKey || event.ctrlKey;
    const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";

    if (vertical && !mod && !event.altKey && !event.shiftKey) {
      if (field.selectionStart !== field.selectionEnd) return;
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const caret = field.selectionStart ?? 0;
      const here = caretPoint(field, caret);
      if (here.y !== caretPoint(field, direction < 0 ? 0 : field.value.length).y) return;
      const neighbor = direction < 0 ? rows.slice(0, index).findLast(isCursorRow) : rows.slice(index + 1).find(isCursorRow);
      if (!neighbor) return;
      claim(event);
      if (isEditable(neighbor)) {
        const line = textLine(rowElement(neighbor.key), direction < 0);
        const edge = direction < 0 ? editLength(neighbor) : 0;
        startEditing(neighbor, line ? caretFromPoint(here.x, line.top + line.height / 2, edge) : edge);
      } else {
        void commitEditorsBeforeLeave().then((ok) => { if (ok) focusRow(neighbor.key); });
      }
      return;
    }

    if (event.key === "Escape" && !mod && !event.altKey && !event.shiftKey && isCursorRow(row) && fine()) {
      claim(event);
      selectRowFromEditor(row);
      return;
    }

    if (vertical && event.shiftKey && !mod && !event.altKey) {
      if (isCursorRow(row)) extendTextSelection(event, field, row, event.key === "ArrowDown" ? 1 : -1);
      return;
    }

    if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "a" && isCursorRow(row) && field.selectionStart === 0 && field.selectionEnd === field.value.length) {
      claim(event);
      selectRowFromEditor(row);
      return;
    }

    const structure = structureKind(event);
    if (!structure || !isCursorRow(row)) return;
    claim(event);
    void runStructure(structure, [row], field.selectionStart ?? 0);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || !(event.target instanceof HTMLElement)) return;
    const target = event.target;
    waiting = null;
    const element = target.closest<HTMLElement>("[data-row-key]");
    const key = element?.dataset.rowKey;
    if (!element || key === undefined || !container.contains(element)) return;
    if (target.matches(EDITOR)) {
      editorKey(event, target as HTMLTextAreaElement | HTMLInputElement, key);
      return;
    }
    if (target.matches("input, textarea, select, [contenteditable=true]")) return;
    const row = stopRows().find((candidate) => candidate.key === key);
    if (row && isButtonRow(row)) filteredKey(event, row);
    else if (row && isCursorRow(row)) rowKey(event, target === element, row);
    else if (element.dataset.field !== undefined && fine()) fieldKey(event, target === element, element);
  };

  const onPointerDown = () => { waiting = null; arriving = null; };

  /** Acts on a mouse-made selection, which leaves focus on the page or a control rather than a row. */
  const selectionKey = (event: KeyboardEvent): boolean => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    const state = store.getState();
    if (!state.selectionRowKeys.length || useSheet.getState().sheet || useCompose.getState().editing) return false;
    if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], .sidebar')) return false;
    const mod = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
    const letter = event.key.toLowerCase();
    const clipboard = mod && (letter === "c" || letter === "x" || letter === "v");
    if (clipboard && letter !== "v" && !window.getSelection()?.isCollapsed) return false;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
    const delivered = clipboard || (mod && event.key === "Enter") || (plain && (event.key === "Delete" || event.key === "Backspace"));
    const atPage = !target || target === document.body;
    if (!delivered && !(atPage && structureKind(event))) return false;
    const row = cursorRows().find((candidate) => state.selectionRowKeys.includes(candidate.key));
    if (!row) return false;
    rowKey(event, true, row);
    return true;
  };

  const onBodyKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || selectionKey(event)) return;
    const id = commandOf(event, null);
    const atPage = !isSwitchingEditors() && !useSheet.getState().sheet && !useCompose.getState().editing && !(event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], .sidebar'));
    // Add works wherever the page itself has focus, such as after a click on empty space or a control.
    if (id === "item.create" && fine() && atPage) {
      claim(event);
      void runRowAction(id, []);
      return;
    }
    if ((id === "item.insert-below" || id === "item.insert-above") && fine() && unfocused() && !stopRows().length && !useSheet.getState().sheet && !useCompose.getState().editing) {
      claim(event);
      void runRowAction(id, []);
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    // Back and Forward work wherever the page itself has focus, such as after a click on empty space or a control.
    if ((id === "nav.back" || id === "nav.forward") && atPage) {
      if (keyHandlers[id]!(undefined as never, [], event) !== false) claim(event);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "j", "k", ...(inGrid() ? ["ArrowLeft", "ArrowRight", "h", "l"] : [])].includes(event.key) || !fine() || !unfocused() || useSheet.getState().sheet || useCompose.getState().editing) return;
    const rows = stopRows();
    const row: Stop | undefined = (cursor && (rows.find((candidate) => candidate.key === cursor!.key) ?? fieldElements().find((candidate) => candidate.dataset.rowKey === cursor!.key))) ?? rows[0] ?? fieldElements().at(-1);
    if (!row) return;
    claim(event);
    focusRow(stopKey(row));
  };

  container.addEventListener("keydown", onKeyDown);
  container.addEventListener("focusin", onFocusIn);
  container.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("keydown", onBodyKeyDown);
  return () => {
    window.removeEventListener("keydown", onBodyKeyDown);
    container.removeEventListener("keydown", onKeyDown);
    container.removeEventListener("focusin", onFocusIn);
    container.removeEventListener("pointerdown", onPointerDown, true);
    observer.disconnect();
    unsubscribeCompose();
    unsubscribeSheet();
    unregisterCursor();
  };
}
