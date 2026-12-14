import { actionAvailable, commandAnswer, runAction, type ActionContext, type ActionForm, type ActionId, type ActionTarget, type ClientUi } from "../../client/actions";
import { captureTarget } from "../../client/interaction";
import type { CommandOrigin } from "../../client/command-usage";
import type { IconName } from "../components/ui/Icon";
import { store } from "./api";
import { readClipboard, writeClipboardText } from "./clipboard";
import { WEB_SHORTCUTS } from "./commands";
import { useCompose } from "./compose";
import { isDesktop } from "./desktop";
import { commitEditorsBeforeLeave } from "./editor-recovery";
import { isFieldRow } from "../../client/fields";
import { fieldAction, fieldPrimary, startField, titleRowKey } from "./field-rows";
import { openExternalUri, openSession, renameValue } from "./item";
import { canGoBack, goForward, goTo, goToPreviousEntry, openTrashView } from "./location";
import { commandAliases, commandName } from "../../client/commands";
import { commandsCatalogue } from "../../client/view";
import { keepKeyboardOpen } from "./keyboard";
import { focusRowCursor, watchRestoredRow } from "./row-cursor";
import { entryRowKey, renameEditKey, type Row } from "../../client/rows";
import { intendOpen, panesEnabled } from "./panes";
import { useSheet, type SheetAction } from "./sheet";
import { openSearch } from "../components/navigation/actions";
import { showSentToast } from "../components/ui/SentToast";

function writeClipboard(text: string, label: string): void {
  store.getState().setClipboard({ entries: [{ kind: "text", text }] });
  void navigator.clipboard.writeText(text).then(
    () => store.getState().setStatus(`Copied ${label}`),
    () => store.getState().setStatus(`Could not copy ${label}`),
  );
}

/** The menu of a tab or a location segment: Copy path, which copies the repo-relative path, `.` for the workspace root. */
export function openPathActions(path: string, title: string): void {
  useSheet.getState().open({ kind: "actions", title, actions: [{ label: "Copy path", run: () => writeClipboard(path || ".", "path") }] });
}

const AGENT_FIELDS = { "assign-agent": "assign", "start-agent": "start", "link-session": "link", "session-details": "assignee" } as const;

const ui: ClientUi = {
  platform: "web",
  input: () => isDesktop() ? "pointer" : "touch",
  opensSessions: "app",
  shows: (kind) => kind !== "todo-text" && kind !== "item-search" && kind !== "find",
  open: (form) => {
    const sheets = useSheet.getState();
    switch (form.kind) {
      case "todo-text":
      case "item-search":
      case "find":
        return;
      case "command-search":
        return openSearch();
      case "url-chooser":
        return sheets.open({ kind: "actions", title: "Choose URL to copy", actions: form.urls.map((url) => ({ label: url, run: () => writeClipboard(url, "URL") })) });
      case "assign-agent":
      case "start-agent":
      case "link-session":
      case "session-details":
        return sheets.open({ kind: "todo-field", path: form.path, field: AGENT_FIELDS[form.kind] });
      case "move":
        return openMoveSheet(form);
      case "inline-links":
        return sheets.open({ kind: "actions", title: commandName("directory.open-inline-link"), actions: form.paths.map((path) => ({ label: path, run: () => void goTo({ kind: "item", path }) })) });
      case "trash":
        return void openTrashView();
      default:
        return sheets.open(form);
    }
  },
  copy: writeClipboard,
  openUrl: openExternalUri,
  sessionOpener: (link) => () => openSession(link),
  reachesLocalServers: false,
  clipboard: () => store.getState().clipboard,
  setClipboard: (clipboard) => {
    store.getState().setClipboard(clipboard);
    writeClipboardText();
  },
  readClipboard,
  showPlaced: (directoryPath, entryPath) => watchRestoredRow(entryRowKey(directoryPath, entryPath)),
  beforeHistory: async (direction) => {
    if (!await commitEditorsBeforeLeave()) return false;
    watchRestoredRow();
    return true;
  },
  showMoved: (moved) => {
    const first = Object.values(moved)[0];
    if (first) watchRestoredRow(first.key);
  },
  showRemoved: () => {},
  startDraft: ({ type, text, caret, rowKey: _, depth, ...placement }) => {
    keepKeyboardOpen();
    useCompose.getState().startDraft({ placement, depth, type, text, caret });
  },
  edit: (target, field) => {
    const compose = useCompose.getState();
    if (field === "file-name") return compose.edit(renameEditKey(target.key), target.entryPath.length - target.entryPath.lastIndexOf("/") - 1);
    if (target.kind === "text-item") return compose.edit(target.key, target.rawText.length);
    // The opened item's name is the page title's editor.
    compose.edit(target.key.startsWith("header:") ? titleRowKey(target.item.path) : target.key, renameValue(target.item).length);
  },
  go: goTo,
  canStep: (direction) => direction === "forward" || canGoBack(),
  step: (direction) => direction === "back" ? goToPreviousEntry() : goForward(),
  quit: null,
  editSettings: null,
  editSource: null,
  insertItemLink: null,
  fileLines: null,
  picksRows: true,
  opensToSide: panesEnabled,
  openToSide: (open) => {
    intendOpen("side");
    open();
  },
  editField: (target) => {
    const element = rowElement(target.key);
    const control = element && fieldPrimary(element);
    if (control) control.click();
    else store.getState().setStatus(`${target.label} cannot be edited here`);
  },
  fieldDisclosure: (target) => {
    const owner = target.kind === "field" ? target.key : target.name === "links" ? target.field : null;
    const element = owner === null ? null : rowElement(owner);
    const toggle = element && fieldAction(element, "toggle");
    return toggle ? { open: toggle.getAttribute("aria-expanded") === "true", toggle: () => toggle.click() } : null;
  },
  leaveField: () => {},
  showField: (key) => focusRowCursor(key),
  editLink: (edit) => store.getState().setEditingLink({ field: edit.field, index: edit.index, replace: edit.replace, from: edit.from }),
  startField: (item, name, base) => startField(item, name, base),
  choose: (title, choices) => useSheet.getState().open({ kind: "actions", title, actions: choices.map(({ label, run }) => ({ label, run: () => void run() })) }),
};

function rowElement(key: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`);
}

/** Opens the folder chooser once what it moves or links is captured, so a change made meanwhile stops it. */
function openMoveSheet(form: Extract<ActionForm, { kind: "move" }>): void {
  const state = store.getState();
  const paths = [...new Set([...form.paths, ...form.targetPaths])];
  const captured = paths.flatMap((path) => {
    const item = state.itemsByPath[path];
    return item ? [captureTarget(item)] : [];
  });
  if (captured.length !== paths.length) {
    state.setStatus("One or more selected entries are no longer available");
    return;
  }
  state.captureTargets("move-chooser", captured);
  useSheet.getState().open(form);
}

/** Commands whose form takes typing, so a phone keeps its keyboard up through the tap. */
const OPENS_KEYBOARD: ActionId[] = ["item.message-agent", "item.move-to", "item.edit", "item.edit-text", "item.rename-file"];

/** The rows a command can act on: item, text item, and field rows. */
export function actionTargets(rows: Row[]): ActionTarget[] {
  return rows.filter((row): row is Extract<Row, { kind: "item" | "text-item" | "field" | "field-value" }> => row.kind === "item" || row.kind === "text-item" || isFieldRow(row));
}

export function actionContext(rows: Row[]): ActionContext {
  return { store, targets: actionTargets(rows), ui };
}

let destructive: Set<string> | undefined;
const isDestructive = (id: string) => (destructive ??= new Set(commandsCatalogue().filter((command) => command.destructive).map((command) => command.id))).has(id);

/** A command as a menu row, drawn from what `ori-view` answers for `context`'s targets and run on them. */
export function sheetAction(id: ActionId, context: ActionContext): SheetAction {
  const answer = commandAnswer(id, context);
  return {
    id,
    label: answer?.label ?? commandName(id),
    aliases: commandAliases(id),
    icon: answer?.icon as IconName | undefined,
    hint: answer?.hint,
    shortcut: id === "history.undo" ? WEB_SHORTCUTS.undo : id === "history.redo" ? WEB_SHORTCUTS.redo : undefined,
    current: answer?.current || undefined,
    destructive: (answer?.destructive ?? isDestructive(id)) || undefined,
    revalidate: false,
    run: (origin) => {
      if (OPENS_KEYBOARD.includes(id)) keepKeyboardOpen();
      return runAction(id, { ...context, origin });
    },
  };
}

/** The commands among `ids` that apply to `rows`, in that order, as menu rows. */
export function sheetActions(ids: ActionId[], rows: Row[]): SheetAction[] {
  const context = actionContext(rows);
  return ids.filter((id) => actionAvailable(id, context)).map((id) => sheetAction(id, context));
}

export function rowActionAvailable(id: ActionId, rows: Row[]): boolean {
  return actionAvailable(id, actionContext(rows));
}

/**
 * Runs a command on `rows`; `own` replaces what the client does after it, such
 * as where the cursor goes. A command counts as used only when `origin` names
 * the surface it came from.
 */
export function runRowAction(id: ActionId, rows: Row[], own: Partial<ClientUi> = {}, origin?: CommandOrigin): Promise<void> {
  return runAction(id, { ...actionContext(rows), ui: { ...ui, ...own }, origin });
}
