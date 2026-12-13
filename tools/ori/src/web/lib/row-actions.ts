import { carriedPaths, creationInsertion, dropPlan, type DropTarget, flatDrag, flatDrop, itemExpandable, viewRows, type MenuEntry, type PhoneEntry } from "../../client/view";
import { displayTitle, parentItemPath, type DirectoryZoom, type OriItem } from "../../client/types";
import { captureTarget, type SelectionRow } from "../../client/interaction";
import { headingLinkTarget, heldLinkTargets, planDropInto, type DroppedRow } from "../../client/drop-into";
import { parseDirectoryText } from "../../shared/directory";
import { store } from "./api";
import { useCompose } from "./compose";
import type { DraftRow, DraftType, InsertionPoint, Placement } from "../../client/drafts";
import type { FlatDrag, FlatInto } from "./gestures";
import { keepKeyboardOpen } from "./keyboard";
import { isContainer, isEntryRow, isQueryResultRow, selectionRowFor, selectionRowsOf, type EntryRow, type ItemRow, type PlacedRow, type Row } from "../../client/rows";
import { groups, submenu, useSheet, type Menu, type SheetAction } from "./sheet";
import { appCommands, HISTORY, layoutCommands, QUERY_PAGE, viewCommands } from "./commands";
import { drawPhoneMenu } from "./phone-menu";
import { actionContext, sheetAction, sheetActions } from "./actions";
import { commandAnswers, type ActionContext, type ActionId } from "../../client/actions";
import type { IconName } from "../components/ui/Icon";
import { canCopyRowsAsLink, linkPasteItems } from "./clipboard";
import { addFileActions, newDatabaseActions } from "./add-file";
import { remoteLinkActions } from "./remote-link";
import { fieldRowTitle, isFieldRow, type FieldBlockRow } from "../../client/fields";

type Destination = Pick<DropTarget, "parentPath" | "relativeTo" | "position">;

/**
 * Moves an entry, or the selected run it belongs to, within or across
 * listings. Dropping into a collapsed folder expands it once the move lands,
 * so the moved rows stay in view.
 */
export async function moveEntry(row: EntryRow, destination: Destination, into: DropTarget["into"]): Promise<string | null> {
  const state = store.getState();
  const plan = dropPlan(state, row.key, destination);
  if (plan.kind === "refused") {
    state.setStatus(plan.reason);
    return null;
  }
  if (plan.kind === "view-move") {
    const { rows, parentPath, relativeTo, position } = plan;
    const moved = await state.viewMove(rows, parentPath, { relativeTo, position });
    if (moved && into && !into.expanded) {
      const message = store.getState().status;
      await state.toggleExpand(into.key, into.path);
      store.getState().setStatus(message);
    }
    return null;
  }
  if (plan.kind === "reorder") {
    const { kind: _, ...reorder } = plan;
    await state.reorderEntries(reorder);
    return row.entryPath;
  }
  if (plan.kind !== "move") return null;
  const { paths, parentPath, relativeTo, position } = plan;
  const movedPath = paths.length === 1
    ? (await state.moveItem({ path: paths[0]!, parentPath, relativeTo, position }))?.path
    : (await state.moveItems({ paths, parentPath, relativeTo, position }))?.find((entry) => entry.oldPath === row.entryPath)?.item.path;
  if (movedPath && into && !into.expanded) await state.toggleExpand(into.key, into.path);
  return movedPath ?? null;
}

/** The keys of the rows a drag of `row` carries: the selection it belongs to, or itself (PLC-06). */
export function draggedRowKeys(row: Row): string[] {
  const { selectionHost, selectionRowKeys } = store.getState();
  return selectionHost && selectionRowKeys.includes(row.key) ? selectionRowKeys : [row.key];
}

export function canLinkRow(row: Row): boolean {
  return canCopyRowsAsLink([row]);
}

/**
 * Places links to what a dragged row shows, or to every row of the selection
 * it belongs to in display order, at a drop target.
 */
export async function linkRowsAt(row: Row, destination: Destination, into: DropTarget["into"], visibleRows: Row[]): Promise<void> {
  const state = store.getState();
  const keys = draggedRowKeys(row);
  const rows = keys.length > 1 ? visibleRows.filter((candidate) => keys.includes(candidate.key)) : [row];
  const items = linkPasteItems(rows.filter(canLinkRow));
  if (!items.length) {
    state.setStatus("These rows cannot be linked");
    return;
  }
  const created = await state.pasteEntries({ directoryPath: destination.parentPath, items, relativeTo: destination.relativeTo, position: destination.position });
  if (created && into && !into.expanded) await state.toggleExpand(into.key, into.path);
}

function copyAsActions(rows: Row[]): SheetAction[] {
  return submenu("Copy as", sheetActions(["item.copy-rendered", "item.copy-links"], rows), "copy");
}

/** Paste and Paste as link at each place the rows allow: above, below, and inside a container (CLP-06). */
function pasteActions(rows: Row[], ids: ActionId[] = PASTES): SheetAction[] {
  return submenu("Paste", sheetActions(ids, rows), "paste");
}

const PASTES: ActionId[] = ["item.paste-above", "item.paste-symlink-above", "item.paste-below", "item.paste-symlink-below", "item.paste-inside", "item.paste-symlink-inside"];

/** Results of a query are places in its list, so inserting next to one adds to the query. */
function resultPasteSpots(row: ReorderRow): Array<{ directoryPath: string; relativeTo: string; position: "above" | "below" }> {
  const selection = selectionRowFor(row);
  const query = selection?.host.kind === "query" ? store.getState().queriesByPath[selection.host.path] : undefined;
  if (!selection || !query) return [];
  return [
    { directoryPath: selection.host.path, relativeTo: selection.contentPath, position: "above" },
    { directoryPath: selection.host.path, relativeTo: selection.contentPath, position: "below" },
  ];
}

export function canInsertDraft(row: ReorderRow): boolean {
  return isEntryRow(row) || resultPasteSpots(row).length > 0;
}

export function addInsideDraft(directoryPath: string, depth: number): void {
  keepKeyboardOpen();
  useCompose.getState().startDraft({ placement: { directoryPath, position: "end" }, depth });
}

/** Where Tab or Shift+Tab takes the active draft: into the container above it, or out beside its parent. */
export function draftShift(rows: Array<Row | DraftRow>, draftKey: string, direction: "indent" | "outdent"): { placement: Placement; depth: number } | null {
  const index = rows.findIndex((row) => row.key === draftKey);
  const draft = rows[index];
  if (!draft) return null;
  if (direction === "indent") {
    for (let i = index - 1; i >= 0; i--) {
      const row = rows[i]!;
      if (row.depth < draft.depth) return null;
      if (row.depth > draft.depth || (row.kind !== "item" && row.kind !== "text-item" && row.kind !== "draft")) continue;
      if (row.kind !== "item" || !isEntryRow(row) || !isContainer(row.item)) return null;
      if (!row.expanded) void store.getState().toggleExpand(row.key, row.item.path);
      return { placement: { directoryPath: row.item.path, position: "end" }, depth: draft.depth + 1 };
    }
    return null;
  }
  if (draft.depth === 0) return null;
  for (let i = index - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (row.depth >= draft.depth) continue;
    if (row.kind !== "item" || !isEntryRow(row)) return null;
    return { placement: { directoryPath: row.directoryPath, relativeTo: row.entryPath, position: "below" }, depth: draft.depth - 1 };
  }
  return null;
}

const DISPLAYS: ActionId[] = ["item.show-as-content", "item.show-as-file"];

/** The quick dates a header's Schedule submenu leads with. */
const TODO_DATES: ActionId[] = ["todo.schedule.today", "todo.schedule.tomorrow", "todo.schedule.later", "todo.schedule.this-weekend", "todo.schedule.next-week"];
/** The rest of a Schedule submenu: its schedule, then its reminder and calendar commands. */
const TODO_SCHEDULE_FORMS: ActionId[] = ["todo.reminder.set", "todo.calendar.block", "todo.calendar.link"];

/** A todo's URL commands, in the row and header menus. */
const TODO_LINKS: ActionId[] = ["todo.open-url", "todo.copy-url"];
/**
 * A todo's agent commands other than Message agent…, which every item's menus
 * hold. Its menus leave them to the Assignee field; command search lists them
 * and Copy agent title keeps its key (CMD-02, ORI-132).
 */
const TODO_AGENT: ActionId[] = ["todo.assign", "todo.start-agent", "todo.link-session", "todo.session-details", "todo.copy-agent-title", "todo.clear-assignee", "session.open", "session.open-opencode", "session.copy-link"];

export function openFieldActions(row: FieldBlockRow): void {
  useSheet.getState().open({ kind: "actions", ...fieldRowMenu(row) });
}

export function openRowActions(row: Row, rows: Row[]): void {
  const menu = rowMenu(row, rows);
  if (menu) useSheet.getState().open({ kind: "actions", ...menu });
}

/** The drag handle's click: selects its row, unless the row is already selected, and opens the menu (INT-05). */
export function selectAndOpenRowActions(row: Row, rows: Row[]): void {
  const state = store.getState();
  const selection = selectionRowFor(row, state.zoomStack.at(-1));
  if (!selection || state.selectionRowKeys.includes(row.key)) return openRowActions(row, rows);
  state.setRowSelection(selection.host, [selection.key], selection.key);
  const menu = singleRowMenu(row);
  if (menu) useSheet.getState().open({ kind: "actions", ...menu });
}

/** The menu of the selection when rows are selected, else of `row`; null for a row with no menu. A field row has its own, whatever is selected. */
export function rowMenu(row: Row, rows: Row[]): Menu | null {
  if (isFieldRow(row)) return fieldRowMenu(row);
  return currentSelectionMenu(rows) ?? singleRowMenu(row);
}

/** A field row's menu: the field's own commands with the keys that run them from the row (ORI-163). Item commands are not here; they work on the title line. */
export function fieldRowMenu(row: FieldBlockRow): Menu {
  return sharedMenu([row], { fallback: fieldRowTitle(row) }) ?? { title: fieldRowTitle(row), actions: [], rowKeys: true };
}

const SLOTS = {
  "link-item-above": (row: EntryRow) => openPlaceItemSheet(row, "above"),
  "link-item-below": (row: EntryRow) => openPlaceItemSheet(row, "below"),
  "link-session-above": (row: EntryRow) => insertDraft(row, "above", "session-link"),
  "link-session-below": (row: EntryRow) => insertDraft(row, "below", "session-link"),
} as const;

/**
 * The menu `ori-view` offers `rows` (one row, a field row, or the selection), each entry drawn with the handler that runs it. The commands, labels, hints,
 * their order and grouping, and the phone sheet are its; a submenu or a slot it names is the web's to draw.
 */
function sharedMenu(rows: Row[], options: { selection?: boolean; targets?: ReturnType<typeof captureTarget>[]; fallback: string }): Menu | null {
  const context = actionContext(rows);
  const answers = commandAnswers(context, { selection: options.selection });
  if (!answers.menu) return null;
  const row = rows.length === 1 && isEntryRow(rows[0]!) ? rows[0] : null;
  const capture = (actions: SheetAction[]) => options.targets ? captureActions(actions, options.targets) : actions;
  const draw = (entry: MenuEntry, parentHint?: string): SheetAction => drawEntry(entry, context, row, false, parentHint);
  const phone = answers.phone ? drawPhoneMenu(answers.phone, (entry) => capture([drawEntry(entry, context, row, true)])[0]!) : undefined;
  const unlisted = answers.unlisted ? sheetActions(answers.unlisted as ActionId[], rows) : [];
  return { title: answers.menu.title ?? options.fallback, actions: capture(answers.menu.entries.map((entry) => draw(entry))), unlisted: capture(unlisted), rowKeys: true, phone };
}

/** A command entry names only its id, so its label, hint, icon and current flag are the command's answer; a phone entry and a named row carry their own. */
function drawEntry(entry: MenuEntry | PhoneEntry, context: ActionContext, row: EntryRow | null, resolved: boolean, parentHint?: string): SheetAction {
  const command = entry.id ? sheetAction(entry.id as ActionId, context) : null;
  const inherited = resolved ? null : command;
  const slot = entry.slot ? SLOTS[entry.slot as keyof typeof SLOTS] : null;
  const reason = entry.reason;
  const hint = (entry.hint ?? inherited?.hint) || undefined;
  const draw = (child: MenuEntry | PhoneEntry): SheetAction => drawEntry(child, context, row, resolved, hint);
  return {
    ...command,
    label: entry.label ?? command?.label ?? "",
    hint: hint === parentHint ? undefined : hint,
    icon: (entry.icon ?? inherited?.icon ?? undefined) as IconName | undefined,
    current: ("current" in entry && entry.current) || inherited?.current || undefined,
    destructive: ("destructive" in entry && entry.destructive) || command?.destructive,
    divider: entry.divider,
    expand: entry.expand,
    children: entry.children?.map(draw),
    run: reason !== undefined ? () => store.getState().setStatus(reason) : slot ? () => { if (row) slot(row); } : command?.run ?? (() => {}),
  };
}

/** The selection menu for the rows now selected among `rows`, or null when nothing is selected. */
export function currentSelectionMenu(rows: Row[]): Menu | null {
  const state = store.getState();
  const selectionRows = selectionRowsOf(rows, state.zoomStack.at(-1));
  const chosen = state.selectedRows(selectionRows);
  const pickedRows = chosen.flatMap((target) => {
    const candidate = rows.find((entry) => entry.key === target.key);
    return candidate ? [candidate] : [];
  });
  return pickedRows.length > 0 ? selectionMenu(pickedRows, selectionRows) : null;
}

/** What a todo adds to its page's header menu: its agent, schedule, blocker, URL and session commands. */
type TypeCommands = {
  /** A todo's Message agent…, which leads its fields' group in place of its spot among the shared commands. */
  agent?: SheetAction[];
  /** A todo's Schedule submenu and Blocked…, in a group of their own. */
  fields?: SheetAction[];
  /** Beside Rename: a todo's Complete and Set status…. */
  extra?: SheetAction[];
  /** Under More, ahead of Add comment… and Reveal in folder. */
  links?: SheetAction[];
  /** Left out of the menu to keep it short; command search still lists them. */
  unlisted?: SheetAction[];
};

/** `row` stands for the opened item. */
function itemTypeCommands(item: OriItem, row: ItemRow): TypeCommands {
  if (item.type !== "todo") return {};
  const [schedule] = sheetActions(["todo.schedule.set"], [row]);
  const dates = groups(
    sheetActions(TODO_DATES, [row]),
    [...(schedule ? [{ ...schedule, hint: undefined }] : []), ...sheetActions(["todo.schedule.clear"], [row])],
    sheetActions(TODO_SCHEDULE_FORMS, [row]),
  );
  return {
    agent: sheetActions(["item.message-agent", "opencode.mark-read"], [row]),
    fields: [
      ...(dates.length ? [{ label: "Schedule", icon: "calendar" as const, hint: schedule?.hint, children: dates, run: () => {} }] : []),
      ...sheetActions(["todo.block", "todo.unblock"], [row]),
    ],
    extra: sheetActions(["item.complete", "todo.status"], [row]),
    links: sheetActions(TODO_LINKS, [row]),
    unlisted: sheetActions(TODO_AGENT, [row]),
  };
}

/** One row's menu: the commands every row has, in the same places whatever its type, with its type's commands added (ORI-90). */
function singleRowMenu(row: Row): Menu | null {
  if (row.kind !== "text-item" && row.kind !== "item") return null;
  const fallback = row.kind === "item" ? displayTitle(row.item) : parseDirectoryText(row.rawText).text || "Blank text item";
  return sharedMenu([row], { targets: rowTargets(row), fallback });
}

/** A row standing for the opened item, which its page's commands act on. */
export function pageRow(item: OriItem): ItemRow {
  return { kind: "item", key: `header:${item.path}`, directoryPath: parentItemPath(item.path), entryPath: item.path, item, symlink: false, expandable: itemExpandable(item), expanded: false, depth: 0 };
}

export function openHeaderActions(item: OriItem): void {
  useSheet.getState().open({ kind: "actions", ...headerMenu(item) });
}

/** The menu of the identity line, which stands for the opened item the way its row stands for it in its parent: its own commands, with the keys that run them from the line. */
export function identityLineMenu(item: OriItem): Menu {
  const menu = headerMenu(item);
  return { ...menu, actions: menu.own ?? menu.actions, rowKeys: true };
}

export function openIdentityLineActions(item: OriItem): void {
  useSheet.getState().open({ kind: "actions", ...identityLineMenu(item) });
}

export function headerMenu(item: OriItem): Menu {
  if (item.type === "comment") return commentHeaderMenu(item);
  const headerRow = pageRow(item);
  const paste = pasteActions([headerRow], ["item.paste-inside", "item.paste-symlink-inside"]);
  if (item.path === "") {
    const own = [...sheetActions(["item.add-inside"], [headerRow]), ...addFileActions(item), ...newDatabaseActions(item), ...paste, ...copyAsActions([headerRow]), ...sheetActions(["item.symlink-in", "item.move-and-leave-links"], [headerRow]), ...sheetActions(["view.markdown-display"], [])];
    return { title: displayTitle(item), actions: groups(own, layoutCommands(), viewCommands(), sheetActions(HISTORY, []), appCommands()), own, phone: "page-root" };
  }
  const typed = itemTypeCommands(item, headerRow);
  const itemActions = captureActions(groups(
    [...typed.agent ?? [], ...typed.fields ?? []],
    [...sheetActions(QUERY_PAGE, []), ...sheetActions(["item.edit"], [headerRow]), ...remoteLinkActions(item), ...typed.extra ?? []],
    [
      ...sheetActions(typed.agent ? ["item.add-inside", "item.copy", "item.cut"] : ["item.add-inside", "item.copy", "item.cut", "item.message-agent", "opencode.mark-read"], [headerRow]),
      ...addFileActions(item), ...newDatabaseActions(item),
      ...copyAsActions([headerRow]),
      ...paste,
      ...sheetActions(["item.add-field"], [headerRow]),
      ...sheetActions(["item.move-to", "item.symlink-in", "item.move-and-leave-links"], [headerRow]),
      ...sheetActions(DISPLAYS, [headerRow]),
      ...sheetActions(["view.markdown-display", "item.favourite", "query.add", "query.remove"], [headerRow]),
      ...typed.links ?? [],
      ...sheetActions(["comment.add"], [headerRow]),
      ...sheetActions(["nav.reveal"], [headerRow]),
    ],
  ), [captureTarget(item)]);
  const remove = sheetActions(["item.remove"], [headerRow]);
  return { title: displayTitle(item), actions: groups(itemActions, sheetActions(HISTORY, []), remove, viewSubmenus()), own: groups(itemActions, remove), unlisted: captureActions(typed.unlisted ?? [], [captureTarget(item)]), phone: `page-${commandAnswers(actionContext([headerRow])).phoneKind}` };
}

/** The opened comment's menu (COM-07): Copy link and Delete; deleting it leaves for its directory. */
function commentHeaderMenu(item: OriItem): Menu {
  const own = sheetActions(["comment.copy-link", "item.remove"], [pageRow(item)]);
  const actions = groups(
    own,
    sheetActions(["nav.parent"], []),
    sheetActions(HISTORY, []),
  );
  return { title: displayTitle(item), actions, own, phone: "page-comment" };
}


export function openSectionHeaderActions(scope: DirectoryZoom): void {
  const menu = sectionHeaderMenu(scope);
  if (menu) useSheet.getState().open({ kind: "actions", ...menu });
}

export function sectionHeaderMenu(scope: DirectoryZoom): Menu | null {
  const row = sectionHeadingRow(scope);
  if (!row) {
    store.getState().setStatus(`Section heading ${scope.entryPath} is no longer available`);
    return null;
  }
  const own = sheetActions(["item.edit-text", "item.add-to-section", "item.copy-links", "item.rename-file", "item.copy", "item.move-to", "item.symlink-in", "item.message-agent", "item.remove"], [row]);
  const actions = groups(
    own,
    sheetActions(["nav.parent"], []),
    sheetActions(HISTORY, []),
    viewSubmenus(),
  );
  return { title: scope.text, actions, own, phone: "page-section" };
}

export function openTrashHeaderActions(): void {
  useSheet.getState().open({ kind: "actions", title: "Trash", actions: groups(sheetActions(HISTORY, []), appCommands()) });
}

/** The View and Workspace submenus that end a header menu on an item. */
function viewSubmenus(): SheetAction[] {
  return [...layoutCommands(), ...submenu("View", viewCommands()), ...submenu("Workspace", appCommands())];
}

function sectionHeadingRow(scope: DirectoryZoom): Extract<Row, { kind: "text-item" }> | null {
  const entry = store.getState().directoriesByPath[scope.directoryPath]?.entries.find((candidate) => candidate.path === scope.entryPath);
  if (!entry?.rawText) return null;
  const presentation = parseDirectoryText(entry.rawText);
  if (presentation.kind !== "heading") return null;
  return {
    kind: "text-item",
    key: `directory:${scope.directoryPath}:entry:${entry.path}`,
    directoryPath: scope.directoryPath,
    entryPath: entry.path,
    rawText: entry.rawText,
    headingLevel: presentation.level,
    collapsed: false,
    depth: 0,
  };
}

function rowTargets(row: Extract<Row, { kind: "text-item" | "item" }>): ReturnType<typeof captureTarget>[] {
  const state = store.getState();
  const targets = new Map<string, ReturnType<typeof captureTarget>>();
  if (row.kind === "text-item") {
    const item = state.directoriesByPath[row.directoryPath]?.entries.find((entry) => entry.path === row.entryPath) ?? state.itemsByPath[row.entryPath];
    if (item) targets.set(item.path, captureTarget(item));
  } else {
    if (row.directoryPath !== null) {
      const placement = state.directoriesByPath[row.directoryPath]?.entries.find((entry) => entry.path === row.entryPath)
        ?? state.itemsByPath[row.entryPath];
      if (placement) targets.set(placement.path, captureTarget(placement));
    }
    targets.set(row.item.path, captureTarget(row.item));
  }
  return [...targets.values()];
}

function captureActions(actions: SheetAction[], targets: ReturnType<typeof captureTarget>[]): SheetAction[] {
  return actions.map((action) => action.revalidate === false ? action : ({
    ...action,
    children: action.children && captureActions(action.children, targets),
    run: async (origin) => {
      const state = store.getState();
      if (!targets.length) {
        state.setStatus("This row is no longer available");
        return;
      }
      if (!await state.revalidateTargets(targets)) return;
      await action.run(origin);
    },
  }));
}

function selectionMenu(rows: Row[], selectionRows: SelectionRow[]): Menu {
  const state = store.getState();
  const selected = state.selectedRows(selectionRows);
  const runTargets = rows.filter((row) => selected.some((target) => target.key === row.key));
  const targets = [...new Map(runTargets.flatMap((row) => row.kind === "item" || row.kind === "text-item" ? rowTargets(row) : []).map((target) => [target.path, target])).values()];
  return sharedMenu(runTargets, { selection: true, targets, fallback: `${selected.length} selected` }) ?? { title: `${selected.length} selected`, actions: [], rowKeys: true };
}

type ReorderRow = PlacedRow;

/**
 * Dragging a result, or an own entry of a query, moves it in the query's manual
 * order (QRY-05): within its group when the page is grouped, since a drop on
 * another group would have to change what sorted the row there.
 */
export function queryOrderDrag(row: Row): FlatDrag | null {
  if (row.kind !== "text-item" && row.kind !== "item") return null;
  const state = store.getState();
  const flat = flatDrag(state, row.key);
  if (!flat) return null;
  return {
    ...flat,
    drop: ({ above, below }) => {
      const plan = flatDrop(state, row.key, above, below);
      if (plan.kind === "refused") state.setStatus(plan.reason);
      else if (plan.kind === "group") void state.dropOnGroup(plan.drop);
      else if (plan.kind === "reorder") {
        const { kind: _, ...reorder } = plan;
        void state.reorderEntries(reorder);
      }
    },
    into: dropIntoContainer(row, flat.keys),
  };
}

type Carried = DroppedRow & { row: PlacedRow };

/**
 * Dropping a row of a page's one list into a container row (QRY-07): entries
 * of the page's directory move into it, as Move to… would, and query results
 * get a link in it, as Paste as link would, while staying where they are in
 * the query. A selected row carries its selection.
 */
function dropIntoContainer(row: PlacedRow, hostKeys: string[]): NonNullable<FlatDrag["into"]> {
  const held = new Map<string, ReadonlySet<string> | "loading">();
  const heldIn = (path: string, changed: () => void): ReadonlySet<string> | null => {
    const known = held.get(path);
    if (known && known !== "loading") return known;
    const loaded = store.getState().directoriesByPath[path];
    if (loaded) {
      const targets = heldLinkTargets(loaded.entries);
      held.set(path, targets);
      return targets;
    }
    if (!known) {
      held.set(path, "loading");
      void store.getState().readDirectory(path).then((directory) => {
        held.set(path, heldLinkTargets(directory?.entries ?? []));
        changed();
      });
    }
    return null;
  };
  let carried: { rows: Carried[]; scattered: boolean } | null = null;
  return (target, changed) => {
    carried ??= carriedIntoRows(row, hostKeys);
    const results = carried.rows.some((candidate) => candidate.kind === "result");
    const linkTargets = results ? heldIn(target.item.path, changed) : new Set<string>();
    if (!linkTargets) return null;
    const plan = planDropInto(carried.rows, { key: target.key, path: target.item.path, linkTargets });
    if (!plan) return null;
    const title = displayTitle(target.item);
    const label = !plan.link.length ? null : plan.move.length ? `Move ${plan.move.length}, link ${plan.link.length} into ${title}` : `Link into ${title}`;
    const { scattered, rows } = carried;
    return { label, drop: () => void dropInto(rows.filter((candidate) => plan.move.includes(candidate) || plan.link.includes(candidate)), plan.move, target, scattered) } satisfies FlatInto;
  };
}

/** The rows a drop into a container carries: the dragged row, or its selection in display order. */
function carriedIntoRows(row: PlacedRow, hostKeys: string[]): { rows: Carried[]; scattered: boolean } {
  const { selectionHost, selectionRowKeys } = store.getState();
  const selected = selectionHost !== null && selectionRowKeys.includes(row.key);
  const shown = new Map(viewRows(store.getState()).map((candidate) => [candidate.key, candidate]));
  const hostRows = hostKeys.flatMap((key) => shown.get(key) ?? []);
  const indexes = selected ? hostRows.flatMap((candidate, index) => selectionRowKeys.includes(candidate.key) ? [index] : []) : [];
  const rows = selected ? indexes.map((index) => hostRows[index]!) : [row];
  return {
    rows: rows.flatMap((candidate): Carried[] => {
      if (isEntryRow(candidate)) return [{ row: candidate, key: candidate.key, kind: "entry", path: candidate.entryPath, linkTarget: candidate.entryPath }];
      if (!isQueryResultRow(candidate) || !canLinkRow(candidate) || candidate.item.type === "comment") return [];
      const heading = candidate.item.link?.target?.kind === "ori-heading" ? candidate.item.link.target.entryPath : null;
      return [{ row: candidate, key: candidate.key, kind: "result", path: candidate.item.path, linkTarget: heading ? headingLinkTarget(heading) : candidate.item.path }];
    }),
    scattered: selected && indexes.length > 0 && indexes.at(-1)! - indexes[0]! + 1 !== indexes.length,
  };
}

/**
 * Moves the carried entries into `target` and links the carried results
 * there, in display order and as one undo step. A collapsed target expands,
 * so what landed stays in view.
 */
async function dropInto(rows: Carried[], moving: Carried[], target: ItemRow, scattered: boolean): Promise<void> {
  const state = store.getState();
  if (moving.length && scattered) {
    state.setStatus("A scattered selection moves with Move to… from the selection bar");
    return;
  }
  const parentPath = target.item.path;
  const planned = dropPlan(state, rows[0]!.row.key, { parentPath, position: "end" });
  if (planned.kind === "view-move") {
    const moved = await state.viewMove(planned.rows, parentPath, { position: "end" });
    if (moved && !target.expanded) {
      const message = store.getState().status;
      await state.toggleExpand(target.key, target.item.path);
      store.getState().setStatus(message);
    }
    return;
  }
  type Item = Parameters<typeof state.moveAndLink>[0]["items"][number];
  const items = rows.flatMap((candidate): Item[] => moving.includes(candidate)
    ? carriedPaths(state, [candidate.row.key]).map((path) => ({ kind: "move", path }))
    : linkPasteItems([candidate.row]).flatMap((item): Item[] => item.kind === "entry" ? [{ kind: "entry", path: item.path, ...(item.targetPath !== undefined ? { targetPath: item.targetPath } : {}), paste: "link" }] : item.kind === "heading-link" ? [item] : []));
  const moves = items.flatMap((item) => item.kind === "move" ? [item.path] : []);
  const links = items.filter((item): item is Exclude<Item, { kind: "move" }> => item.kind !== "move");
  if (!items.length) return;
  const landed = !links.length
    ? moves.length === 1
      ? await state.moveItem({ path: moves[0]!, parentPath, position: "end" })
      : await state.moveItems({ paths: moves, parentPath, position: "end" })
    : !moves.length
      ? await state.pasteEntries({ directoryPath: parentPath, items: links, position: "end" })
      : await state.moveAndLink({ parentPath, items });
  if (landed && !target.expanded) await state.toggleExpand(target.key, target.item.path);
}

/** Where a new line goes next to a row: its anchor and indent. */
export function draftInsertion(row: ReorderRow, position: "above" | "below"): InsertionPoint | null {
  const placement = isEntryRow(row)
    ? { directoryPath: row.directoryPath, relativeTo: row.entryPath, position }
    : resultPasteSpots(row).find((spot) => spot.position === position);
  return placement ? { placement, depth: row.depth } : null;
}

export function insertDraft(row: ReorderRow, position: "above" | "below", type?: DraftType): void {
  const point = draftInsertion(row, position);
  if (!point) return;
  keepKeyboardOpen();
  useCompose.getState().startDraft({ ...point, type });
}

/** The gutter's Add: a draft below the row, or above it with Alt; beside a todo row it is a todo draft (NEW-01, NEW-02). */
export function gutterDraft(row: ReorderRow, above: boolean): void {
  const insertion = creationInsertion(store.getState(), above ? "item.insert-above" : "item.insert-below", [row.key], true);
  if (!insertion) return;
  const { type, text, caret, rowKey: _, depth, ...placement } = insertion;
  keepKeyboardOpen();
  useCompose.getState().startDraft({ placement, depth, type, text, caret });
}

function openPlaceItemSheet(row: EntryRow, position: "above" | "below"): void {
  useSheet.getState().open({
    kind: "place-item",
    directoryPath: row.directoryPath,
    relativeTo: row.entryPath,
    position,
    title: row.kind === "item" ? displayTitle(row.item) : parseDirectoryText(row.rawText).text || "text item",
  });
}
