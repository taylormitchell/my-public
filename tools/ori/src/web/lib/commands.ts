import { commandHelp, commandKeys, commandName, isCommandId, isKeySequence, type CommandId } from "../../client/commands";
import { isDirectoryItem } from "../../client/types";
import { store } from "./api";
import { isMac } from "./desktop";
import { activeBackend, hasBackendChoice } from "./backend";
import { navigateWith, useLocation } from "./location";
import { type ActionId } from "../../client/actions";
import { slashOptions } from "../../client/drafts";
import { sheetActions } from "./actions";
import type { Row } from "../../client/rows";
import { submenu, type SheetAction } from "./sheet";
import { groupingLabel } from "../../client/view";
import { groupingChoices, layoutChoices } from "./view-commands";
import { LAYER_COUNTS } from "../../client/disclosure";

export const WEB_SHORTCUTS = {
  search: { label: commandName("command.open"), key: "k", shift: false, gesture: "Tap Search", scope: "also while editing text" },
  undo: { label: commandName("history.undo"), key: "z", shift: false, gesture: "Use Undo in the header menu", scope: "outside text fields where applicable" },
  redo: { label: commandName("history.redo"), key: "z", shift: true, gesture: "Use Redo in the header menu", scope: "outside text fields where applicable" },
} as const;

/** Keys that only mean something inside an editor; every other key comes from the command table. */
const EDITOR_SHORTCUTS = [
  { keys: "Up on the first line, Down on the last line", label: "Edit the neighbouring row, keeping the horizontal position; folders and other non-text rows get the cursor" },
  { keys: "Shift+Down / Shift+Up", label: "Select text, then past its end or start select the whole row" },
  { keys: "Cmd/Ctrl+A", label: "Select the text, then the whole row, then every row in the list" },
  { keys: "Escape", label: "Save and select the row" },
  { keys: "Backspace on an empty text item", label: "Delete the text item and edit the row above" },
  { keys: "Enter at the start of text", label: "Insert a new row above" },
  { keys: "Enter on an empty todo", label: "Turn it into a text line; Enter again on an empty line adds a blank text item" },
  { keys: "Down / Up, Enter", label: "Choose from the slash menu; Escape closes it" },
  { keys: "@ or [[ (or Cmd/Ctrl+Shift+K)", label: "Link to an item: type to filter, Down / Up and Enter or Tab to choose, Escape keeps the typed text" },
] as const;

/** The outline's keys for help: the command table's, then the editor's own. */
export function rowShortcuts(): Array<{ scope: "row" | "edit"; keys: string; label: string }> {
  return [
    ...commandHelp("web").map(({ keys, label }) => ({ scope: "row" as const, keys: keys.map(keyHint).join(", "), label })),
    ...EDITOR_SHORTCUTS.map((entry) => ({ scope: "edit" as const, ...entry })),
  ];
}

/** A chord as the platform writes it: ⇧⌘Z on a Mac, Ctrl+Shift+Z elsewhere. */
export function shortcutHint({ key, shift }: { key: string; shift: boolean }): string {
  return keyHint(`mod+${shift ? "shift+" : ""}${key}`);
}


const MAC_KEYS: Record<string, string> = { enter: "↵", backspace: "⌫", delete: "⌦", tab: "⇥", mod: "⌘", ctrl: "⌃", alt: "⌥", shift: "⇧" };
const OTHER_KEYS: Record<string, string> = { enter: "Enter", backspace: "Backspace", delete: "Del", tab: "Tab", mod: "Ctrl", ctrl: "Ctrl", alt: "Alt", shift: "Shift" };
const SHARED_KEYS: Record<string, string> = { up: "↑", down: "↓", left: "←", right: "→", space: "Space", escape: "Esc", home: "Home", end: "End", menu: "Menu" };

/** One key from the command table, as the platform writes it. */
function keyHint(key: string): string {
  if (key.length === 1 || isKeySequence(key)) return key;
  const names = isMac() ? MAC_KEYS : OTHER_KEYS;
  const parts = key.split("+").map((part) => SHARED_KEYS[part] ?? names[part] ?? part.toUpperCase());
  if (isMac()) return parts.join("");
  return parts.join("+");
}

/** The key hint for a row action that is a command. */
export function actionKeys(id: string | undefined): string | undefined {
  const key = id && isCommandId(id) && commandKeys(id, "web")[0];
  return key ? keyHint(key) : undefined;
}

/** A control's tooltip for a command: its name, and its key when it has one. */
export function commandTitle(id: CommandId, opposite = false): string {
  const key = actionKeys(id);
  return key ? `${commandName(id, opposite)} (${key})` : commandName(id, opposite);
}

/** Whether a key press is one of a modifier command's keys, such as Cmd+E or Ctrl+E for `mod+e`. */
export function pressesCommand(event: KeyboardEvent, id: CommandId): boolean {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return false;
  const pressed = `${event.shiftKey ? "shift+" : ""}${event.key.toLowerCase()}`;
  return commandKeys(id, "web").some((key) => key === `mod+${pressed}` || (event.ctrlKey && !event.metaKey && key === `ctrl+${pressed}`));
}

/** Every command for the current view, as listed by search and help; creating places below `rows`, the row the palette opened on. */
export function globalCommands(rows: Row[] = []): SheetAction[] {
  if (useLocation.getState().view === "trash") return [...sheetActions(HISTORY, []), ...appCommands()];
  return [
    ...sheetActions(PLACES, []),
    ...layoutCommands(),
    ...viewCommands(),
    ...sheetActions(["item.quick-note"], []),
    ...appCommands(),
    ...sheetActions(["view.refresh", "index.refresh"], []),
    ...sheetActions(HISTORY, []),
    ...sheetActions(QUERY_PAGE, []),
    ...sheetActions(slashOptions("").map((option) => option.id), rows),
  ];
}

/** View as, wherever the opened item lists entries, and Group by where the layout groups. */
export function layoutCommands(): SheetAction[] {
  const state = store.getState();
  const current = state.itemsByPath[state.currentPath];
  if (!current || current.type === "error" || !isDirectoryItem(current)) return [];
  // A choice submenu names the choice in effect, as a hint beside it.
  const named = (action: SheetAction, component: string) => ({ ...action, component, hint: action.children?.find((child) => child.checked)?.label });
  return [
    ...submenu("View as", layoutChoices(), "cards").map((action) => named(action, "layout")),
    ...(groupingLabel(state, state.currentPath) === null ? [] : submenu("Group by", groupingChoices(), "group").map((action) => named(action, "grouping"))),
  ];
}

/** The opened query's own definition commands. */
export const QUERY_PAGE: ActionId[] = ["query.expression", "query.edit", "view.sort.add", "view.group.add", "query.order.clear"];

const LAYER_STEPS: ActionId[] = ["view.expand-layer", "view.collapse-layer", ...LAYER_COUNTS.map((count) => `view.expand-to-layers.${count}` as const)];

/** What the current view shows: filter, hidden items, and, where the opened item lists entries, expansion. */
export function viewCommands(): SheetAction[] {
  const state = store.getState();
  const current = state.itemsByPath[state.currentPath];
  const layers = current !== undefined && current.type !== "error" && isDirectoryItem(current);
  return [
    ...sheetActions(["view.filter", "view.filter-clear", "view.hidden-toggle"], []),
    ...(layers ? [...sheetActions(["view.expand-all", "view.collapse-all"], []), ...submenu("Expand by layer", sheetActions(LAYER_STEPS, []))] : []),
    ...sheetActions(["view.filter-save"], []),
  ];
}

/** Undo and Redo, which menus list when they would do something. */
export const HISTORY: ActionId[] = ["history.undo", "history.redo"];

/** The places Go to opens. */
const PLACES: ActionId[] = ["nav.root", "nav.todos", "nav.views", "nav.notes"];

export function appCommands(): SheetAction[] {
  return [
    ...sheetActions(["workspace.migrate"], []),
    ...sheetActions(["settings.hidden"], []),
    // Which server the web client talks to is the web's own setting, so only its menu names it.
    ...sheetActions(["settings.workspace"], []).map((action) => hasBackendChoice ? { ...action, hint: activeBackend.name } : action),
    ...sheetActions(["trash.open", "help.open"], []),
  ];
}

export async function createAndOpenQuery(title: string, expression: string): Promise<void> {
  await navigateWith(() => store.getState().createQuery(title, expression));
}

export async function saveCurrentViewAsQuery(title: string): Promise<void> {
  await navigateWith(() => store.getState().saveViewAsQuery(title));
}

