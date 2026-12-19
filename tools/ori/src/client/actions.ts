/**
 * What each command does, written once for both clients and every surface.
 * `commands.ts` owns a command's name and keys; `ori-view` owns its
 * availability, label, hint, and current flag, which this file reads from one
 * `View.commands` call per set of targets; this file owns its effect. A client builds the
 * context from its rows and supplies `ClientUi` for what only a platform can
 * do, such as showing a form. Surfaces list command IDs: they may order
 * them, never own them.
 */
import { COMMANDS, commandName, commandSlash, type CommandId } from "./commands";
import { commandTarget, recordCommandUse, type CommandOrigin } from "./command-usage";
import { captureTarget, type CapturedTarget, type SelectionRow } from "./interaction";
import { agentActionIds } from "./agent-actions";
import { applyEffects, linkDetailsRows, pluginCommandForm, type DetailRow, type FormSpec, type PluginCommand } from "./plugins";
import { createQuickNote } from "./quick-note";
import { ADD_LABELS, FIELD_LABELS, addableFields, canEditField, fieldBase, fieldText, fieldTitle, isFieldRow, linkRowKey, linksMoved, linksWith, movedFieldOrder, openedAway, placedFieldOrder, shownAway, stringFields, type FieldBlockRow, type FieldName, type FieldValueRow, type LinkEdit } from "./fields";
import type { OriStore } from "./store";
import type { OriClipboard, OriClipboardEntry } from "./clipboard";
import { commentLinkUri, commentTargetFor, isCommentPath } from "./comments";
import { assigneeDisplayLabel, displayTitle, isDirectoryItem, itemLink, itemLinkTitle, linkNamed, parentItemPath, todoEventsFromItem, todoStatus, type DirectoryZoom, type LinkWithDetails, type OriItem } from "./types";
import { inlineItemLinkPaths, parseDirectoryText, textItemEditorText } from "../shared/directory";
import { headingSectionPaths } from "../shared/heading-section";
import { displayKind, resolveDisplay, type ItemDisplay } from "../shared/item-display";
import { isFlatLayout } from "../shared/layout";
import { EXPAND_MAX_LAYERS, EXPAND_MAX_ROWS, LAYER_COUNTS, type LayerCount } from "./disclosure";
import { pageGroup } from "./view";
import { arrange, viewRows as placementRows, type Structure } from "./view";
import { entryRowKey, type PlacedRow } from "./rows";
import { selectionEvent, type SelectionEvent } from "./selection";
import { creationInsertion, draftRule, fieldBlock, itemState, rowCommands, type CommandAnswer, type CommandsClient, type CreationInsertion, type MovePlanRow, type RemovePlan, type RowCommands } from "./view";
import { commentDirectoryPath } from "../shared/storage-paths";
import { getStatusCategory, } from "../shared/todo";

/** A text item row, in the words both clients' rows share. */
export type TextTarget = {
  kind: "text-item";
  key: string;
  directoryPath: string;
  entryPath: string;
  rawText: string;
  headingLevel: number | null;
  collapsed: boolean;
  depth: number;
};

/**
 * An item row. `entryPath` is where the row is placed, and `item` what it
 * shows: a symlink's target for a symlink row. `directoryPath` is null for a
 * query's result, which is a reference rather than an entry.
 */
export type ItemTarget = {
  kind: "item";
  key: string;
  directoryPath: string | null;
  entryPath: string;
  item: OriItem;
  symlink: boolean;
  /** Whether the row reveals contents beneath it (DIS-02). */
  expandable: boolean;
  expanded: boolean;
  depth: number;
  /** The web URL the row shows when it is one of a todo's URL or link fields, which Copy URL and Open URL use. */
  url?: string;
  /** Set on the row that stands for the opened item, which `ori-view` knows as `header:<path>`. */
  opened?: true;
  /** Set on query results: the query that matched the item, which Paste beside the result pastes into (QRY-05). */
  resultOf?: string;
};

/**
 * A row only the TUI has, which the clipboard commands treat as text: a line
 * of a file in its file view (FIL-04), or a drawer or comment field. The web
 * edits a file in its document editor and a field in place, so it has none.
 */
export type LineTarget = {
  kind: "line";
  key: string;
  depth: number;
  /** What the row shows, which Copy text copies. */
  text: string;
  /** What Copy copies, or null where Copy does not apply (CLP-04, CLP-12). */
  value: string | null;
};

/**
 * A field or list-item row of an item's drawer or inline properties block. It
 * stands for the field, not the item, so only the field commands act on it
 * (ORI-163).
 */
export type FieldTarget = FieldBlockRow;

export type ActionTarget = TextTarget | ItemTarget | LineTarget | FieldTarget;

/** A target that is a row placed in a list: an item or a text item. */
type PlacedTarget = TextTarget | ItemTarget;

function isPlaced(target: ActionTarget): target is PlacedTarget {
  return target.kind === "text-item" || target.kind === "item";
}

/** A form or chooser a command opens, which each client shows its own way. */
export type ActionForm =
  | { kind: "status"; paths: string[] }
  | { kind: "schedule"; paths: string[] }
  | { kind: "reminder"; path: string }
  | { kind: "block-time"; path: string }
  | { kind: "link-event"; path: string }
  | { kind: "blocked"; path: string }
  | { kind: "todo-text"; path: string; field: TodoTextField }
  | { kind: "url-chooser"; urls: string[] }
  | { kind: "comment"; path: string; about?: string }
  /** A plugin command's input, or a command's own questions, in the one form every client draws (docs/PLUGINS.md). */
  | { kind: "form"; form: FormSpec }
  /** Every field of a link provider's details (VW-08). */
  | { kind: "link-details"; title: string; rows: DetailRow[] }
  /** The folder chooser for Move to…, Add link in…, and Move and leave link…: `paths` are the entries, `targetPaths` what a link points at. */
  | { kind: "move"; operation: "move" | "link-into" | "move-and-leave-link"; paths: string[]; targetPaths: string[]; title: string; rows?: MovePlanRow[] }
  /** The chooser among a text item's item links, which Follow item link opens. */
  | { kind: "inline-links"; paths: string[] }
  | { kind: "trash" }
  | { kind: "help" }
  | { kind: "settings" }
  /** The opened query's expression, sort, or group, in the client's field editor. */
  | { kind: "query"; path: string; field: "query" | "sort" | "group" }
  /** The filter or hidden items setting, or the opened query's filters, as field and value choices. */
  | { kind: "facets"; target: "filter" | "hidden" | "query"; path?: string }
  | { kind: "save-query" }
  /** The client's own search bars: commands (and on the web, items), items, and text in the view. */
  | { kind: "command-search" }
  | { kind: "item-search" }
  | { kind: "find" };

export type TodoTextField = "description" | "next" | "url" | "links" | "review";

/** What a creation command makes: a draft of a type, or a link the client asks for in a picker. `query` makes a folder with a query. */
export type { Creation } from "./drafts";

/**
 * Where a new item goes: its host, its anchor there, and the indent its row
 * shows at. `rowKey` is the row it goes beside; `type`, `text` and `caret` are
 * the draft it starts (ori-view's `creation`).
 */
export type Insertion = CreationInsertion;

/** What an inline editor edits: a text item's text, an item's name, or the file under a text item (BLK-02). */
export type EditField = "text" | "name" | "file-name";

/**
 * Where the view goes: an item, reached through the link entry or query
 * placement `via`, or at its own path with a physical route; a heading link's section (LNK-07); a
 * heading's section zoomed into from the view; the opened item's parent; or
 * the folder an entry lives in, with the cursor on it.
 */
export type Place =
  | { kind: "item"; path: string; via?: string; physical?: boolean; focus?: string }
  | { kind: "section"; directoryPath: string; entryPath: string }
  | { kind: "zoom"; scope: DirectoryZoom }
  | { kind: "parent" }
  | { kind: "reveal"; path: string };

/** What only a client can do for a command. */
export type ClientUi = {
  /** What the client is, for the command rules: its platform, how it is operated (the web's depends on the screen). */
  platform: CommandsClient["platform"];
  input(): CommandsClient["input"];
  /**
   * Whether the client has this form. The web edits a todo's text fields in
   * place in its drawer rather than in a form (PA-43).
   */
  shows(kind: ActionForm["kind"]): boolean;
  open(form: ActionForm): void;
  /** Writes `text` to the system clipboard and says so, naming it `label`. */
  copy(text: string, label: string): void;
  /** Opens a web page outside Ori: a new tab on the web, the system opener in the TUI (PA-25). */
  openUrl(url: string): void;
  /** Runs a command in the user's terminal, as a plugin's `terminal` effect asks, and resolves to whether it did; null where the client has no terminal (the TUI suspends itself to run it). */
  runTerminal: ((argv: string[]) => boolean) | null;
  /** The Ori clipboard, which the TUI shares among its processes on one machine (CLP-01). */
  clipboard(): OriClipboard | null;
  /** Replaces the Ori clipboard and writes its plain-text form to the system clipboard (CLP-05). */
  setClipboard(clipboard: OriClipboard): void;
  /** What Paste pastes: the system clipboard's text when the client can read it and it differs, else the Ori clipboard (CLP-09). */
  readClipboard(): Promise<OriClipboard | null>;
  /** Puts the cursor on an entry a paste or conversion placed (PLC-10). */
  showPlaced(directoryPath: string, entryPath: string): void;
  /** Puts the cursor on rows a move took to another container, given each moved target's key and its new row (PLC-10). */
  showMoved(moved: Record<string, { key: string; path: string }>): void;
  /** Readies the view for Undo or Redo, such as committing an open inline editor; false stops it. */
  beforeHistory(direction: "undo" | "redo"): Promise<boolean>;
  /**
   * Moves the cursor off the entries a removal took, or back where it was
   * when nothing went; kept for Taylor: the web's Delete key moves its cursor
   * before the removal runs and its menus leave the cursor to the list.
   */
  showRemoved(paths: string[]): void;
  /** Starts a draft at `insertion`, or the picker a link starts from; what the draft does as it is typed stays with the client. */
  startDraft(insertion: Insertion): void;
  /** Opens the inline editor on a row's text, name, or file name. */
  edit(target: TextTarget | ItemTarget, field: EditField): void;
  /**
   * Takes the view to `place` in the client's own route and history: the
   * browser's on the web, the store's in the TUI. `replace` takes the place
   * of the current history entry, as leaving a removed item does (ORG-07).
   */
  go(place: Place, options?: { replace?: boolean }): Promise<void>;
  /** Whether the client's history has an entry that way; the web cannot read the browser's forward entries, so says yes. */
  canStep(direction: "back" | "forward"): boolean;
  step(direction: "back" | "forward"): unknown;
  /** Closes the app; null where the browser owns closing its tab. */
  quit: (() => void) | null;
  /** Opens the workspace settings file in `$EDITOR`; null without a terminal and the file on this machine. */
  editSettings: (() => Promise<void>) | null;
  /** Opens an item's native source in `$EDITOR`; null without a terminal and the workspace's files on this machine. */
  editSource: ((item: OriItem) => Promise<void>) | null;
  /** Opens the chooser that inserts an item link at the open text editor's caret; null when none is open. */
  insertItemLink: (() => void) | null;
  /** The selectable lines of files the client lists, a host per file (INT-02); null where files show no line rows, as on the web, which edits a file's text in place. */
  fileLines: (() => SelectionRow[]) | null;
  /** Picks single rows into a selection; kept for Taylor: the TUI selects runs only (INT-05, DEC-47b). */
  picksRows: boolean;
  /** Shows pages in split panes, so a row can open in the pane to the right. */
  opensToSide: boolean;
  /** Runs `open`, a navigation, so that its page appears in the pane to the right. */
  openToSide(open: () => unknown): void;
  /** Starts the client's editor for a field, as clicking its value does: an editor in place, a sheet, or an input (ORI-163). */
  editField(target: FieldTarget): void;
  /** What Expand and Collapse do to a field the client can disclose, such as a cut-off text or the Links list; null where it cannot. */
  fieldDisclosure(target: FieldTarget): { open: boolean; toggle(): void } | null;
  /** Moves the cursor off a field row that is about to be cleared, since the row goes with its value. */
  leaveField(target: FieldTarget): void;
  /** Puts the cursor on a field row once its block shows it where it now is, as after Move up or Move down. A link row also gives its list's key and its place in it, which the TUI keys its rows by. */
  showField(key: string, link?: { field: string; index: number }): void;
  /** Opens an editor for a link in place of the one in its row, or in a new row at its place, as the client edits a field. Saving goes through `saveLink`. */
  editLink(edit: LinkEdit): void;
  /** Opens the editor of a field that was just placed and has no value yet, as the client's own Add field does: an editor in place, a form, or an input. `base` is the key prefix of the block it was placed in. */
  startField(item: OriItem, name: FieldName, base: string): void;
  /** Lets the user pick one of `choices`, a chooser the client shows its own way. */
  choose(title: string, choices: Array<{ label: string; run(): unknown }>): void;
};

export type ActionContext = {
  store: OriStore;
  /** The action target: the selection, else the row the command was used on. */
  targets: ActionTarget[];
  ui: ClientUi;
  /** Where the command was run from, which counts its use (ST-16); a client that counts elsewhere leaves it out. */
  origin?: CommandOrigin;
};

type Action = {
  /**
   * It writes on paths alone, so its targets are checked against the server
   * before it runs. Every other command starts at once: it opens a view or a
   * form, or its write checks the targets it captured.
   */
  checksFirst?: true;
  run(context: ActionContext): unknown;
};

/** The todos a command acts on: every target, when every target is a todo. */
function todos(context: ActionContext): OriItem[] | null {
  const items = context.targets.flatMap((target) => target.kind === "item" && target.item.type === "todo" ? [target.item] : []);
  if (!items.length || items.length !== context.targets.length) return null;
  return [...new Map(items.map((item) => [item.path, item])).values()];
}

function todo(context: ActionContext): OriItem | null {
  const items = todos(context);
  return items?.length === 1 ? items[0]! : null;
}

const paths = (items: OriItem[]) => items.map((item) => item.path);

function isDone(item: OriItem): boolean {
  return ["done", "closed"].includes(getStatusCategory(todoStatus(item)));
}

/** The one target, when the command acts on a single row. */
function single(context: ActionContext): ActionTarget | null {
  return context.targets.length === 1 ? context.targets[0]! : null;
}

/** The web URLs Copy URL offers: a URL or link row's own, else the todo's URL, else its links. */
function todoUrls(context: ActionContext): string[] {
  const item = todo(context);
  const target = single(context);
  if (!item || target?.kind !== "item") return [];
  if (target.url) return [target.url];
  const url = typeof item.frontmatter.url === "string" ? item.frontmatter.url.trim() : "";
  if (url) return [url];
  const links = Array.isArray(item.frontmatter.links) ? item.frontmatter.links : [];
  return [...new Set(links.flatMap((link) => typeof link === "string" && link.trim() ? [link.trim()] : []))];
}

/** What Open URL opens: the only web URL Copy URL would copy. */
function openableUrl(context: ActionContext): string | null {
  const urls = todoUrls(context);
  return urls.length === 1 && /^https?:\/\//i.test(urls[0]!) ? urls[0]! : null;
}

function assignedTodo(context: ActionContext): OriItem | null {
  const item = todo(context);
  return item?.assignee ? item : null;
}

function agentTitle(context: ActionContext): string | null {
  return assignedTodo(context)?.assignee?.title?.trim() || null;
}

/** The link whose details the target's link commands act on: a link item's own, or a todo's assignee. */
function providerLink(context: ActionContext): LinkWithDetails | null {
  const target = single(context);
  return target?.kind === "item" ? itemLink(target.item) : null;
}

/** The details a provider gave the target's link, or a todo's `url` or `links` match. */
function detailsOf(context: ActionContext): { uri: string; title: string; details: LinkWithDetails["details"] } | null {
  const link = providerLink(context);
  if (link) return { uri: link.uri, title: link.title ?? link.details.title ?? link.uri, details: link.details };
  const target = single(context);
  const matched = target?.kind === "item" ? target.item.linkDetails : undefined;
  return matched ? { uri: matched.uri, title: matched.title ?? matched.uri, details: matched } : null;
}

/** The agent's main action where it can run, which clicking the agent runs (AGT-13). */
function mainAgentAction(context: ActionContext): ActionId | null {
  return providerLink(context) ? agentActionIds().find((id) => actionAvailable(id, context)) ?? null : null;
}

const openAgent: Action = {
  run: (context) => action(mainAgentAction(context)!).run(context),
};

/** Opens a link the way Open does: in a terminal where the client has one and the provider gives how, else where its provider says, else its URI; a link with an unread update is marked read first (AGT-02). */
function openProviderLink(context: ActionContext, link: LinkWithDetails): void {
  const state = context.store.getState();
  if (link.details.unread) void state.markLinkRead(link);
  if (link.details.terminal && context.ui.runTerminal?.(link.details.terminal)) return;
  context.ui.openUrl(link.details.open ?? link.uri);
}

/** Where Add comment… lands (COM-06): a directory, or an entry's directory about the entry; a symlink row acts on its target. */
function commentTarget(context: ActionContext): { path: string; about?: string } | null {
  const target = single(context);
  if (!target || !isPlaced(target)) return null;
  if (target.kind === "text-item") return commentTargetFor({ path: target.entryPath, entryKind: "file", type: "file" });
  return commentTargetFor(target.symlink ? target.item : { ...target.item, path: target.entryPath });
}

/** The comment the target stands for: a comment, or a link to one. */
function commentPath(context: ActionContext): string | null {
  const target = single(context);
  if (target?.kind !== "item") return null;
  if (target.item.type === "comment") return target.item.path;
  const link = target.item.link?.target;
  return link?.kind === "ori-heading" && isCommentPath(link.entryPath) ? link.entryPath : null;
}

/** The form of Message assignee…: the text goes to the link's provider, which relays it (AGT-12). */
function messageAssigneeForm(context: ActionContext): FormSpec {
  const link = providerLink(context)!;
  const title = assigneeDisplayLabel({ ...link, title: link.title ?? link.details.title });
  return {
    title: "Message assignee",
    summary: [title, link.details.stateLabel ?? link.details.state],
    submitLabel: "Send",
    fields: [{ name: "text", label: "Message", required: true, kind: "multiline" }],
    submit: async ({ text }) => {
      if (!await context.store.getState().sendToLink({ uri: link.uri, text: text!.trim(), label: link.title ?? link.details.title ?? link.uri })) {
        throw new Error(context.store.getState().error ?? "Could not send the message");
      }
    },
  };
}

/** The picker of Assign…: searches every provider that can search and send, since an assignee is something you can message, and assigns the chosen thing. */
function assignForm(context: ActionContext): FormSpec {
  const item = todo(context)!;
  return {
    title: "Assign",
    summary: [displayTitle(item)],
    submitLabel: "Assign",
    fields: [{ name: "assignee", label: "Assignee", required: true, kind: "link", send: true }],
    search: (provider, query, send) => context.store.getState().searchLinks(provider, query, send),
    submit: async ({ assignee }) => {
      if (!await context.store.getState().assignTodo(item.path, assignee!)) throw new Error(context.store.getState().error ?? "Could not assign");
    },
  };
}

function todoTextForm(field: TodoTextField): Action {
  return {
    run: (context) => context.ui.open({ kind: "todo-text", path: todo(context)!.path, field }),
  };
}

/** What a target shows, which Copy text copies (CLP-04). */
function shownText(target: ActionTarget): string {
  if (target.kind === "item") return displayTitle(target.item);
  if (target.kind === "text-item") return parseDirectoryText(target.rawText).text;
  if (target.kind === "line") return target.text;
  return fieldTitle(target);
}

/** A query match's path through its query, as opening it goes (NAV-03), which the plain text shows (CLP-05). */
function resultPath(target: ItemTarget): string | undefined {
  return target.resultOf === undefined ? undefined : [target.resultOf, target.item.path.split("/").at(-1)].filter(Boolean).join("/");
}

function viewPath(target: ItemTarget): { viewPath?: string } {
  const path = resultPath(target);
  return path === undefined ? {} : { viewPath: path };
}

/** What linking a target refers to (CLP-03): the item it shows, or its heading. */
function reference(target: ActionTarget): OriClipboardEntry | null {
  if (!isPlaced(target)) return null;
  if (target.kind === "text-item") {
    return target.headingLevel === null
      ? { kind: "entry", path: target.entryPath, targetPath: target.entryPath, paste: "link" }
      : { kind: "heading-link", directoryPath: target.directoryPath, entryPath: target.entryPath, text: parseDirectoryText(target.rawText).text };
  }
  const link = target.item.link?.target;
  if (link?.kind === "ori-heading") return { kind: "heading-link", directoryPath: link.directoryPath, entryPath: link.entryPath, text: displayTitle(target.item) };
  if (target.item.type === "error") return null;
  return { kind: "entry", path: target.item.path, targetPath: target.item.path, paste: "link", ...viewPath(target) };
}

/** What Copy stores for a target (CLP-02): the entry or matched item to duplicate, or a line's text. A comment has no Copy (COM-05). */
function copied(target: ActionTarget, context: ActionContext): OriClipboardEntry | null {
  if (isFieldRow(target)) {
    const text = fieldText(context.store.getState(), target);
    return text ? { kind: "text", text } : null;
  }
  if (target.kind === "line") return target.value === null ? null : { kind: "text", text: target.value };
  if (target.kind === "text-item") return { kind: "entry", path: target.entryPath, targetPath: target.entryPath, paste: "copy" };
  if (isComment(target)) return null;
  const item = target.item;
  if (target.directoryPath === null) return item.type === "error" || item.path === "" ? null : { kind: "entry", path: item.path, targetPath: item.path, paste: "copy", ...viewPath(target) };
  return { kind: "entry", path: target.entryPath, targetPath: item.entryKind === "symlink" && item.targetPath !== null ? item.targetPath : item.path, paste: "copy" };
}

/** Each target's clipboard item in display order, once each; null unless every target has one. */
function clipboardEntries(context: ActionContext, entry: (target: ActionTarget, context: ActionContext) => OriClipboardEntry | null): OriClipboardEntry[] | null {
  const entries = context.targets.map((target) => entry(target, context));
  if (!entries.length || !entries.every((candidate) => candidate !== null)) return null;
  return [...new Map(entries.map((candidate) => [JSON.stringify(candidate), candidate])).values()];
}

/** Replaces the clipboard and ends the selection, so a following Paste lands at the cursor (INT-05). */
function copy(context: ActionContext, entries: OriClipboardEntry[], status: string): void {
  context.ui.setClipboard({ entries });
  const state = context.store.getState();
  state.clearRowSelection();
  state.setStatus(status);
}

function copiedTitle(context: ActionContext): string {
  return shownText(context.targets[0]!) || "blank line";
}

/** The paths not inside another of them, once each. */
function topLevel(paths: string[]): string[] {
  const unique = [...new Set(paths)];
  return unique.filter((path) => !unique.some((candidate) => candidate !== path && path.startsWith(`${candidate}/`)));
}

/** The captured targets for a removal plan, when every entry it deletes is one of them. */
function capturedFor(context: ActionContext, rows: RemovePlan["rows"]): CapturedTarget[] | undefined {
  const captured = placementTargets(context);
  return rows.every((row) => !row.delete || captured.some((target) => target.path === row.delete)) ? captured : undefined;
}

/** Remove or Delete on rows by their plan, one undo step whose feedback names what happened (ORG-04). */
async function removeRows(context: ActionContext, plan: RemovePlan): Promise<void> {
  const result = await context.store.getState().removeRows(plan.rows, capturedFor(context, plan.rows));
  const removed = result?.results.map((entry) => entry.path) ?? [];
  context.ui.showRemoved(removed);
  await leaveIfGone(context, removed, result?.records);
}

/** Once Delete or Cut took the opened item, or a folder it is in, the view leaves for where it lived (ORG-07). */
async function leaveIfGone(context: ActionContext, paths: string[], records: Array<{ originalPath: string; previousPath: string | null; nextPath: string | null }> = []): Promise<void> {
  const current = context.store.getState().currentPath;
  const gone = paths.find((path) => path && (current === path || current.startsWith(`${path}/`)));
  if (gone === undefined) return;
  const record = records.find((candidate) => candidate.originalPath === gone);
  const focus = record?.nextPath ?? record?.previousPath ?? undefined;
  await context.ui.go({ kind: "item", path: isCommentPath(gone) ? commentDirectoryPath(gone) : parentItemPath(gone), focus }, { replace: true });
}

/** Comments have no placement, so the commands that place an entry skip them (COM-05). */
function isComment(target: ActionTarget): boolean {
  return target.kind === "item" && target.item.type === "comment" && !target.symlink;
}

/** Where a target is placed: its entry, or for a query's result the item itself. */
function placedPath(target: ActionTarget): string | null {
  if (!isPlaced(target) || isComment(target)) return null;
  if (target.kind === "text-item") return target.entryPath;
  return (target.directoryPath === null ? target.item.path : target.entryPath) || null;
}

/** The rest of a folded heading's section, which the heading stands for (PLC-11), as a Kanban column's heading stands for its column (LAY-27). */
function foldedSection(context: ActionContext, target: ActionTarget): string[] {
  const state = context.store.getState();
  if (target.kind !== "text-item" || target.headingLevel === null || !(target.collapsed || state.layout === "kanban")) return [];
  const entries = state.directoriesByPath[target.directoryPath]?.entries ?? state.queriesByPath[target.directoryPath]?.children ?? [];
  return [...headingSectionPaths(entries, { entryPath: target.entryPath, level: target.headingLevel })].slice(1);
}

/** What Move to… and Move and leave link… move: each target's entry, with any folded section it stands for. */
function movedPaths(context: ActionContext): string[] | null {
  const paths = context.targets.map(placedPath);
  if (!paths.length || !paths.every((path) => path !== null)) return null;
  return topLevel(context.targets.flatMap((target, index) => [paths[index]!, ...foldedSection(context, target)]));
}

/** What Add link in… links: each target's item, a symlink's target, or a text item. */
function linkedPaths(context: ActionContext): string[] | null {
  const paths = context.targets.map((target) => {
    if (target.kind === "text-item") return target.entryPath;
    if (target.kind === "line" || isComment(target) || target.item.type === "error") return null;
    return target.item.entryKind === "symlink" && target.item.targetPath !== null ? target.item.targetPath : target.item.path;
  });
  return paths.length && paths.every((path) => path !== null) ? topLevel(paths) : null;
}

/** Whether every target is a symlink or link entry, so the command takes only the link and the item it points to survives. */
function onlyLinks(context: ActionContext): boolean {
  return context.targets.length > 0 && context.targets.every((target) => target.kind === "item" && (isSymlink(target) || target.item.type === "link"));
}

function isSymlink(target: ActionTarget): boolean {
  return target.kind === "item" && (target.symlink || target.item.entryKind === "symlink");
}

/** What the folder chooser names the targets. */
function chooserTitle(context: ActionContext): string {
  return context.targets.length === 1 ? shownText(context.targets[0]!) || "text item" : `${context.targets.length} selected`;
}

function moveAction(operation: "move" | "move-and-leave-link"): Action {
  return {
    run: (context) => {
      const rows = operation === "move" ? commandAnswers(context).move ?? undefined : undefined;
      const paths = rows ? rows.map((row) => (row.move ?? row.link)!) : movedPaths(context)!;
      context.ui.open({ kind: "move", operation, paths, targetPaths: paths, title: chooserTitle(context), ...(rows?.some((row) => !row.move) ? { rows } : {}) });
    },
  };
}

/** Where a favourite points: an item's entry, or a result's item; never a text item (WSP-04), a comment, or the root. */
function favouritePath(context: ActionContext): string | null {
  const target = single(context);
  if (target?.kind !== "item" || target.item.type === "error") return null;
  return placedPath(target);
}

/** How each target shows in Document, where the choice shows; null when one has no choice. */
function displays(context: ActionContext): { path: string; display: ItemDisplay }[] | null {
  const state = context.store.getState();
  if (isFlatLayout(state.layout)) return null;
  const shown = context.targets.map((target) => {
    if (!isPlaced(target) || target.directoryPath === null) return null;
    const directory = state.directoriesByPath[target.directoryPath];
    const entry = directory?.entries.find((candidate) => candidate.path === target.entryPath);
    const kind = entry && displayKind(entry.target ?? entry);
    return entry && kind ? { path: entry.path, display: resolveDisplay(kind, entry.name, directory!.display) } : null;
  });
  return shown.length && shown.every((target) => target !== null) ? shown : null;
}

function displayAction(display: ItemDisplay): Action {
  return {
    checksFirst: true,
    run: (context) => context.store.getState().setItemDisplay(displays(context)!.map((target) => target.path), display),
  };
}

/** The opened container's Markdown default, where it lists entries in Document. */
function markdownDisplay(context: ActionContext): ItemDisplay | null {
  const state = context.store.getState();
  const current = state.itemsByPath[state.currentPath];
  const directory = state.directoriesByPath[state.currentPath];
  if (!current || current.type === "error" || !isDirectoryItem(current) || !directory || isFlatLayout(state.layout)) return null;
  return directory.display?.default === "content" ? "content" : "file";
}

/** Every target, when every target is a text item. */
function textTargets(context: ActionContext): TextTarget[] | null {
  const texts = context.targets.filter((target): target is TextTarget => target.kind === "text-item");
  return texts.length && texts.length === context.targets.length ? texts : null;
}

/** The text items' current versions, so a change made since they showed is not overwritten. */
async function textVersions(context: ActionContext, texts: TextTarget[]): Promise<Array<{ path: string; expectedHash: string }> | null> {
  const state = context.store.getState();
  const versions = await Promise.all(texts.map((target) => state.readTextVersion(target.entryPath)));
  const missing = versions.findIndex((version) => !version?.contentHash);
  if (missing !== -1) {
    state.setStatus(`Could not verify /${texts[missing]!.entryPath}`);
    return null;
  }
  return texts.map((target, index) => ({ path: target.entryPath, expectedHash: versions[index]!.contentHash! }));
}

function shiftAction(direction: "indent" | "outdent"): Action {
  return {
    checksFirst: true,
    run: async (context) => {
      const entries = await textVersions(context, textTargets(context)!);
      if (entries) await context.store.getState().shiftTextItems(entries, direction);
    },
  };
}

/** How Move up, Move down, Indent, or Outdent would arrange the targets, found among the view's rows; null where it does not apply. */
function arrangement(context: ActionContext, kind: "up" | "down" | "indent" | "outdent"): Structure | null {
  const keys = context.targets.map((target) => target.key);
  return keys.length ? arrange(context.store.getState(), kind, keys) : null;
}

/**
 * Move up, Move down, Indent, and Outdent (PLC-03, PLC-05, PLC-11, LAY-23).
 * Once rows land in another container, the client puts its cursor and
 * selection on them (PLC-10).
 */
function structureAction(kind: "up" | "down" | "indent" | "outdent"): Action {
  return {
    run: async (context) => {
      const plan = arrangement(context, kind)!;
      const state = context.store.getState();
      if (plan.kind === "reorder") {
        const { kind: _, ...reorder } = plan;
        return state.reorderEntries(reorder);
      }
      if (plan.kind === "group") return state.dropOnGroup(plan.drop);
      if (plan.kind !== "move") return;
      const { paths, parentPath, relativeTo, position, expand } = plan;
      const moved = await state.moveItems({ paths, parentPath, relativeTo, position });
      if (!moved) return;
      if (expand && !expand.expanded) await context.store.getState().toggleExpand(expand.key, expand.path);
      context.ui.showMoved(Object.fromEntries(context.targets.flatMap((target) => {
        const entry = target.kind === "line" ? undefined : moved.find((candidate) => candidate.oldPath === placedPath(target));
        return entry ? [[target.key, { key: entryRowKey(parentPath, entry.item.path), path: entry.item.path }]] : [];
      })));
    },
  };
}

function textTarget(context: ActionContext): TextTarget | null {
  const target = single(context);
  return target?.kind === "text-item" ? target : null;
}

type Placement = { directoryPath: string; relativeTo?: string; position: "top" | "above" | "below" | "end" };

function isContainer(item: OriItem): boolean {
  return isDirectoryItem(item) && item.type !== "error";
}

/** The end of a container target, or of the opened item when there is no target. */
function insidePlacement(context: ActionContext): Placement | null {
  const state = context.store.getState();
  const target = context.targets.length ? single(context) : null;
  const item = context.targets.length ? (target?.kind === "item" ? target.item : null) : state.itemsByPath[state.currentPath];
  return item && isContainer(item) ? { directoryPath: item.path, position: "end" } : null;
}

/**
 * Next to the first target for above and the last for below, in its host or
 * in the query whose ungrouped results list it (CLP-06), or with `grouped` any
 * results. On the opened item's header, or with no target, it is the end of the
 * opened item.
 */
function besidePlacement(context: ActionContext, position: "above" | "below", grouped = false): Placement | null {
  const target = position === "above" ? context.targets[0] : context.targets.at(-1);
  const state = context.store.getState();
  if (!target || (target.kind === "item" && target.item.path === state.currentPath)) return insidePlacement(context);
  if (!isPlaced(target)) return null;
  if (target.kind === "text-item" || target.directoryPath !== null) return { directoryPath: target.directoryPath!, relativeTo: target.entryPath, position };
  const query = target.resultOf ? state.queriesByPath[target.resultOf] : undefined;
  return query && (grouped || !query.group) ? { directoryPath: target.resultOf!, relativeTo: target.item.path, position } : null;
}

/** `p`: inside an expanded container, otherwise below the row (PLC-02). */
function cursorPlacement(context: ActionContext): Placement | null {
  const target = single(context);
  return target?.kind === "item" && target.expanded && isContainer(target.item) ? insidePlacement(context) : besidePlacement(context, "below");
}

/** The draft a creation command starts for the targets (ori-view's `creation`, PLC-02, NEW-02, NEW-04). */
function insertion(context: ActionContext, id: CommandId): Insertion | null {
  return creationInsertion(context.store.getState(), id, context.targets.map((target) => target.key));
}

function insertAction(id: CommandId): Action {
  return { run: (context) => context.ui.startDraft(insertion(context, id)!) };
}

/**
 * An item the target names that has a name to edit: never an unreadable item
 * or the workspace root, and a comment only once opened, where its title is
 * its name (COM-07).
 */
function renameable(context: ActionContext): ItemTarget | null {
  const target = single(context);
  if (target?.kind !== "item" || target.item.type === "error" || target.item.path === "") return null;
  return target.item.type !== "comment" || target.item.path === context.store.getState().currentPath ? target : null;
}

function editTextAction(field: "text" | "file-name"): Action {
  return {
    run: (context) => context.ui.edit(textTarget(context)!, field),
  };
}

/** What Edit source opens: the target item, or the opened item when there is no target. */
function sourceItem(context: ActionContext): OriItem | null {
  const state = context.store.getState();
  const target = single(context);
  const item = context.targets.length ? target?.kind === "item" ? target.item : null : state.itemsByPath[state.currentPath];
  return item?.editableSource ? item : null;
}

function isCurrentHeading(context: ActionContext, entry: Extract<OriClipboardEntry, { kind: "heading-link" }>): boolean {
  const state = context.store.getState();
  const textItem = state.directoriesByPath[entry.directoryPath]?.entries.find((candidate) => candidate.path === entry.entryPath);
  if (textItem && textItem.rawText !== null) return parseDirectoryText(textItem.rawText).kind === "heading";
  const content = state.contentByPath[entry.entryPath];
  if (content?.body !== null && content !== undefined) return parseDirectoryText(textItemEditorText(content.body)).kind === "heading";
  return entry.text.trim().length > 0;
}

async function paste(context: ActionContext, placement: Placement, asLink: boolean): Promise<void> {
  const state = context.store.getState();
  const clipboard = await context.ui.readClipboard();
  if (!clipboard?.entries.length) {
    state.setStatus("Clipboard is empty");
    return;
  }
  const { entries } = clipboard;
  if (asLink && entries.some((entry) => entry.kind === "cut-entry")) {
    state.setStatus("Paste as link is unavailable for cut entries");
    return;
  }
  if (asLink && entries.some((entry) => entry.kind === "text")) {
    state.setStatus("Paste as link is unavailable for text");
    return;
  }
  const gone = entries.find((entry) => entry.kind === "heading-link" && !isCurrentHeading(context, entry));
  if (gone?.kind === "heading-link") {
    state.setStatus(`Heading ${gone.entryPath} is no longer available`);
    return;
  }
  const items = entries.flatMap((entry): OriClipboardEntry[] => {
    if (entry.kind === "text") return entry.text.split(/\r?\n/).filter((line) => line.trim()).map((text) => ({ kind: "text" as const, text }));
    if (entry.kind === "entry") return [{ ...entry, paste: asLink ? "link" as const : entry.paste }];
    return [entry];
  });
  if (!items.length) return;
  const placed = await state.pasteEntries({ ...placement, items });
  const shown = placed?.at(placement.position === "above" ? 0 : -1);
  if (shown) context.ui.showPlaced(placement.directoryPath, shown);
}

function pasteAction(placement: (context: ActionContext) => Placement | null, asLink = false): Action {
  return {
    checksFirst: true,
    run: (context) => paste(context, placement(context)!, asLink),
  };
}

function historyAction(direction: "undo" | "redo"): Action {
  return {
    run: async (context) => {
      if (await context.ui.beforeHistory(direction)) await context.store.getState()[direction]();
    },
  };
}

function scheduleAction(when: "today" | "tomorrow" | "this-weekend" | "next-week"): Action {
  return {
    checksFirst: true,
    run: (context) => context.store.getState().scheduleTodos(paths(todos(context)!), when),
  };
}

function openForTodo(form: (path: string) => ActionForm): Action {
  return { run: (context) => context.ui.open(form(todo(context)!.path)) };
}

function headingScope(target: TextTarget & { headingLevel: number }): DirectoryZoom {
  const { directoryPath, entryPath, headingLevel: level } = target;
  return { directoryPath, entryPath, level, text: parseDirectoryText(target.rawText).text || "#".repeat(level) };
}

/**
 * What opening the target does (INT-15, LNK-06): a link follows what it
 * points at, a text item opens as its file, a heading zooms into its
 * section, and an unreadable item retries the view. The opened item opens
 * only when it is a symlink, to its target. The route keeps the symlink or
 * query that led there, or with `physical` is the item's own path (NAV-03).
 */
function opening(context: ActionContext, physical = false): (() => unknown) | null {
  const target = single(context);
  const state = context.store.getState();
  const go = (place: Place) => () => context.ui.go(place);
  const place = (path: string, via?: string): Place => physical ? { kind: "item", path, physical } : { kind: "item", path, via };
  if (!target || target.kind === "line") return null;
  if (isFieldRow(target)) return physical ? fieldOpening(context, target) : null;
  if (target.kind === "text-item") {
    const { headingLevel } = target;
    return headingLevel === null ? go(place(target.entryPath)) : go({ kind: "zoom", scope: headingScope({ ...target, headingLevel }) });
  }
  const item = target.item;
  if (item.type === "error") return () => state.reloadCurrentView();
  const symlinkTarget = item.entryKind !== "symlink" ? null : () => item.targetPath !== null
    ? context.ui.go(place(item.targetPath, item.path))
    : state.setStatus(`Symlink target is unavailable: ${item.path}`);
  if (item.path === state.currentPath) return symlinkTarget;
  const link = item.link;
  if (link?.target?.kind === "ori-heading") {
    const { directoryPath, entryPath } = link.target;
    return go(isCommentPath(entryPath) ? { kind: "item", path: entryPath } : { kind: "section", directoryPath, entryPath });
  }
  if (link?.details) return () => openProviderLink(context, link as LinkWithDetails);
  const uri = link?.uri;
  if (item.type === "link" && uri && /^https?:\/\//i.test(uri)) return () => context.ui.openUrl(uri);
  if (target.symlink) return go(place(item.path, target.entryPath));
  // A result opens through its query, as a link placed there would, so Up returns to the query (NAV-03, ORI-96).
  return symlinkTarget ?? go(place(item.path, resultPath(target)));
}

function fieldOf(context: ActionContext): FieldTarget | null {
  const target = single(context);
  return target !== null && isFieldRow(target) ? target : null;
}

/** What Enter does on a field row: a link or event opens, Location goes to where the item lives, and any other field is edited as clicking its value does. */
function fieldOpening(context: ActionContext, target: FieldTarget): (() => unknown) | null {
  if (target.kind === "field" && target.name === "location") return () => context.ui.go({ kind: "reveal", path: target.item.path });
  if (target.kind === "field") return canEditField(target) ? () => context.ui.editField(target) : null;
  if (target.name === "links") return () => openLink(context, target);
  const url = todoEventsFromItem(target.item)[target.index]?.url;
  return () => url ? context.ui.openUrl(url) : context.store.getState().setStatus("Calendar event has no URL");
}

/** A link opens by what it names: where its provider says, a web page, or a path in the workspace. */
function openLink(context: ActionContext, target: FieldTarget): unknown {
  const link = target.kind === "field-value" ? target.value : "";
  const state = context.store.getState();
  const provided = linkNamed(target.item, link);
  if (provided) return openProviderLink(context, provided);
  if (/^https?:\/\//i.test(link)) return context.ui.openUrl(link);
  const root = state.config?.workspaceRoot?.replace(/\/+$/, "");
  if (root && link.startsWith(`${root}/`)) return context.ui.go({ kind: "item", path: link.slice(root.length + 1) });
  state.setStatus(`Cannot open ${link}`);
}

/**
 * Clears a field, or removes one item of a list field, on the item as the
 * client showed it; false when the item changed or the write failed.
 */
async function clearField(context: ActionContext, target: FieldTarget): Promise<boolean> {
  const state = context.store.getState();
  if (!await state.revalidateTargets([captureTarget(target.item, target.name)])) return false;
  const path = target.item.path;
  state.setAddingField(null);
  if (target.kind === "field" && !fieldText(state, target)) return true;
  if (target.kind === "field-value") {
    const links = stringFields(target.item.frontmatter.links);
    if (target.name === "calendar") return state.removeTodoDetail(path, "events", target.index, target.value);
    if (links.length === 1) state.setMetadataFieldOpen(target.field, false);
    return state.setTodoLinks(path, links.filter((_, index) => index !== target.index));
  }
  switch (target.name) {
    case "schedule":
      return state.setTodoSchedule(path, null);
    case "reminder":
      return state.setTodoReminder(path, null);
    case "description":
      return state.setTodoDescription(path, "");
    case "next":
      return state.setTodoNext(path, null);
    case "url":
      return state.setTodoUrl(path, null);
    case "review":
      return state.setTodoReview(path, null);
    case "links":
      state.setMetadataFieldOpen(target.key, false);
      return state.setTodoLinks(path, []);
    case "blocked":
      return state.clearTodoBlocked(path);
    case "assignee":
      return state.clearTodoAssignee(path);
    case "sort":
    case "group":
      return state.updateListingField(path, target.name, null);
    default:
      return false;
  }
}

/** The block a field row or an item's title line shows its fields in, read from the store as it is now. */
function blockFor(context: ActionContext, item: OriItem, base: string, away: boolean): { item: OriItem; block: ReturnType<typeof fieldBlock> } {
  const state = context.store.getState();
  const current = state.itemsByPath[item.path] ?? item;
  return { item: current, block: fieldBlock(state, current, { base, depth: 0, away }) };
}

/** Where a field is added: below or above the field the cursor is on, else after the item's last field. */
type FieldSite = { item: OriItem; base: string; away: boolean; anchor: { name: FieldName; position: "above" | "below" } | null };

function fieldSite(context: ActionContext, position: "above" | "below"): FieldSite | null {
  const target = single(context);
  if (target?.kind === "field") return { item: target.item, base: fieldBase(target), away: target.away, anchor: { name: target.name, position } };
  if (target?.kind !== "item" || !isLayer(target.item)) return null;
  const state = context.store.getState();
  const opened = target.item.path === state.currentPath;
  if (!opened && !(target.item.type === "todo" && target.expanded)) return null;
  return { item: target.item, base: opened ? `field:${target.item.path}` : `field:${target.key}`, away: opened ? openedAway(state, target.item) : shownAway(target), anchor: null };
}

/** The fields a site can still add: those the item has no value for, and an agent only where a server is configured. */
function addableOf(context: ActionContext, site: FieldSite): FieldName[] {
  return addableFields(blockFor(context, site.item, site.base, site.away).block.unset, Boolean(context.store.getState().plugins?.providers.some((provider) => provider.search && provider.send)));
}

async function writeFieldOrder(store: OriStore, item: OriItem, names: string[]): Promise<boolean> {
  const state = store.getState();
  if (!await state.revalidateTargets([captureTarget(item)])) return false;
  return state.setFieldOrder(item.path, names);
}

async function writeLinks(store: OriStore, item: OriItem, links: string[]): Promise<boolean> {
  const state = store.getState();
  if (!await state.revalidateTargets([captureTarget(item, "links")])) return false;
  return state.setTodoLinks(item.path, links);
}

/** What Save does to an edited link: adds it at its place, or renames the link there. An empty or unchanged value writes nothing. Resolves to the saved link's place, null when nothing was written. */
export async function saveLink(store: OriStore, edit: LinkEdit, value: string): Promise<{ index: number; key: string } | null> {
  const link = value.trim();
  if (!link || (edit.replace && link === edit.value)) return null;
  const current = store.getState().itemsByPath[edit.item.path] ?? edit.item;
  const links = linksWith(stringFields(current.frontmatter.links), edit.index, link, edit.replace);
  return await writeLinks(store, edit.item, links) ? { index: edit.index, key: linkRowKey(edit.field, links, edit.index) } : null;
}

/** Drop of a field's drag handle: the field is placed beside another shown field. `names` are the shown fields in the order the block shows them. */
export async function dropField(store: OriStore, row: FieldBlockRow, names: FieldName[], anchor: { name: FieldName; position: "above" | "below" }): Promise<boolean> {
  if (row.kind !== "field") return false;
  const item = store.getState().itemsByPath[row.item.path] ?? row.item;
  return writeFieldOrder(store, item, placedFieldOrder(item, names, row.name, anchor));
}

/** Drop of a link's drag handle: the link ends up at place `to` of its list. */
export async function dropLink(store: OriStore, row: FieldBlockRow, to: number): Promise<boolean> {
  if (row.kind !== "field-value" || row.name !== "links") return false;
  const item = store.getState().itemsByPath[row.item.path] ?? row.item;
  const links = linksMoved(stringFields(item.frontmatter.links), row.index, to);
  return links !== null && writeLinks(store, row.item, links);
}

/** Places a field in the item's order, then opens its editor. */
async function placeField(context: ActionContext, site: FieldSite, name: FieldName): Promise<void> {
  const { item, block } = blockFor(context, site.item, site.base, site.away);
  if (await writeFieldOrder(context.store, item, placedFieldOrder(item, block.names, name, site.anchor))) context.ui.startField(item, name, site.base);
}

function chooseField(context: ActionContext, site: FieldSite): void {
  context.ui.choose("Add field", addableOf(context, site).map((name) => ({ label: ADD_LABELS[name] ?? FIELD_LABELS[name], run: () => placeField(context, site, name) })));
}

function linkOf(context: ActionContext): FieldValueRow | null {
  const field = fieldOf(context);
  return field?.kind === "field-value" && field.name === "links" ? field : null;
}

/** Insert above and below on a field row add a field beside it; on a link row, a link. */
function addFieldAction(position: "above" | "below"): Action {
  return {
    run: (context) => {
      const link = linkOf(context);
      if (link) return context.ui.editLink({ item: link.item, field: link.field, index: link.index + (position === "below" ? 1 : 0), replace: false, value: "", from: link.key });
      chooseField(context, fieldSite(context, position)!);
    },
  };
}

/** Move up and Move down on a field row: the field changes places with its neighbor among the fields shown. On a link row, the link changes places with its neighbor in the list. */
function moveFieldAction(direction: -1 | 1): Action {
  const order = (context: ActionContext): { item: OriItem; names: string[] } | null => {
    const field = fieldOf(context);
    if (field?.kind !== "field") return null;
    const { item, block } = blockFor(context, field.item, fieldBase(field), field.away);
    const names = movedFieldOrder(item, block.names, field.name, direction);
    return names && { item, names };
  };
  const reorder = (context: ActionContext): { link: FieldValueRow; links: string[] } | null => {
    const link = linkOf(context);
    if (!link) return null;
    const item = context.store.getState().itemsByPath[link.item.path] ?? link.item;
    const links = linksMoved(stringFields(item.frontmatter.links), link.index, link.index + direction);
    return links && { link, links };
  };
  return {
    run: async (context) => {
      const moved = reorder(context);
      if (moved) {
        if (await writeLinks(context.store, moved.link.item, moved.links)) {
          const index = moved.link.index + direction;
          context.ui.showField(linkRowKey(moved.link.field, moved.links, index), { field: moved.link.field, index });
        }
        return;
      }
      const { item, names } = order(context)!;
      if (await writeFieldOrder(context.store, item, names)) context.ui.showField(fieldOf(context)!.key);
    },
  };
}

/** Edit on a field row edits the field as activating its value does, and on a link row edits that link where it is. */
const editFieldAction: Action = {
  run: (context) => {
    const link = linkOf(context);
    if (link) context.ui.editLink({ item: link.item, field: link.field, index: link.index, replace: true, value: link.value, from: link.key });
    else context.ui.editField(fieldOf(context)!);
  },
};

/** A command that, on a field row, is the field's own version of it. */
function onFieldRows(id: CommandId, action: Action, field: Action): Action {
  const pick = (context: ActionContext) => context.targets.some(isFieldRow) ? field : action;
  return {
    ...action,
    run: (context) => pick(context).run(context),
  };
}

/** Whether the row stands for an item that lives elsewhere, as a symlink or a query's result, so opening it at its location differs from opening it where it is. */
export function opensElsewhere(target: ActionTarget | null | undefined): boolean {
  return target?.kind === "item" && (target.symlink || target.item.entryKind === "symlink" || target.resultOf !== undefined);
}

/** What Reveal in folder shows: the target's entry, or the opened item when the entry's folder is the view already. */
function revealedPath(context: ActionContext): string | null {
  const state = context.store.getState();
  const target = single(context);
  const entry = !target || !isPlaced(target) ? null : target.kind === "item" && target.directoryPath === null ? target.item.path : target.entryPath;
  if (entry && entry !== state.currentPath && parentItemPath(entry) !== state.currentPath) return entry;
  return state.currentPath || null;
}

/** The item a symlink row points at. */
function symlinkTargetPath(context: ActionContext): string | null {
  const target = single(context);
  return target?.kind === "item" && target.symlink ? target.item.path : null;
}

function inlineLinks(context: ActionContext): string[] {
  const target = textTarget(context);
  return target ? inlineItemLinkPaths(target.rawText) : [];
}

type WorkspaceConfig = ReturnType<OriStore["getState"]>["config"];

function goToAction(destination: (config: WorkspaceConfig) => string | undefined): Action {
  return {
    run: (context) => context.ui.go({ kind: "item", path: destination(context.store.getState().config)! }),
  };
}

function stepAction(direction: "back" | "forward"): Action {
  return {
    run: (context) => context.ui.step(direction),
  };
}

function formAction(kind: "trash" | "help" | "settings" | "command-search" | "item-search" | "find"): Action {
  return { run: (context) => context.ui.open({ kind }) };
}

/** Only Document shows disclosure (DIS-14). */
function showsDisclosure(context: ActionContext): boolean {
  return !isFlatLayout(context.store.getState().layout);
}

/** The one target's disclosure: an item that reveals contents, or a heading's fold where its page is not grouped. */
function disclosure(context: ActionContext): { open: boolean; toggle(): unknown } | null {
  const target = single(context);
  const state = context.store.getState();
  if (!target || target.kind === "line" || !showsDisclosure(context)) return null;
  if (isFieldRow(target)) return context.ui.fieldDisclosure(target);
  if (target.kind === "item") return target.expandable ? { open: target.expanded, toggle: () => state.toggleExpand(target.key, target.item.path) } : null;
  if (target.headingLevel === null || pageGroup(state, target.directoryPath)) return null;
  return { open: !target.collapsed, toggle: () => state.toggleHeading(target.key) };
}

/** Expand or Collapse on the target, which on a heading folds its section. */
function disclosureAction(open: boolean): Action {
  return {
    run: (context) => disclosure(context)!.toggle(),
  };
}

/** Layer commands open folders and todos, which reveal structure; files, queries, and links reveal content (DIS-06). */
function isLayer(item: OriItem): boolean {
  return isDirectoryItem(item) && (item.type === "folder" || item.type === "todo");
}

/** The opened page's entry rows in display order, built from the store as it is now. */
function viewRows(context: ActionContext): PlacedRow[] {
  return placementRows(context.store.getState()).filter((row): row is PlacedRow => row.kind === "item" || row.kind === "text-item");
}

/** The collapsed folders and todos among `rows` with entries to show; one already open higher in its chain, as through a symlink to an ancestor, stays closed. */
function collapsedLayers(context: ActionContext, rows: ActionTarget[]): ItemTarget[] {
  const current = context.store.getState().currentPath;
  const outer: ActionTarget[] = [];
  return rows.flatMap((row) => {
    while (outer.length && outer.at(-1)!.depth >= row.depth) outer.pop();
    const inside = outer.flatMap((candidate) => candidate.kind === "item" ? [candidate.item.path] : []);
    outer.push(row);
    return row.kind === "item" && isLayer(row.item) && row.item.hasChildren && !row.expanded && row.item.path !== current && !inside.includes(row.item.path) ? [row] : [];
  });
}

function expandedLayers(rows: ActionTarget[]): ItemTarget[] {
  return rows.filter((row): row is ItemTarget => row.kind === "item" && isLayer(row.item) && row.expanded);
}

/** The row `key` and the rows nested beneath it. */
function subtree(rows: ActionTarget[], key: string): ActionTarget[] {
  const start = rows.findIndex((row) => row.key === key);
  if (start < 0) return [];
  const end = rows.findIndex((row, index) => index > start && row.depth <= rows[start]!.depth);
  return rows.slice(start, end < 0 ? rows.length : end);
}

type Expansion = { total: number; stopped: "rows" | "layers" | null };

/**
 * Each pass opens every collapsed folder and todo shallower than `below`
 * (within `root`'s subtree when set), so pass N reveals layer N. The rows
 * are rebuilt after each pass, and expanding stops at the row and layer caps.
 */
async function expandLayers(context: ActionContext, passes: number, options: { below?: number; root?: string } = {}): Promise<Expansion> {
  const targets = (rows: ActionTarget[]) =>
    collapsedLayers(context, options.root ? subtree(rows, options.root) : rows).filter((row) => row.depth < (options.below ?? Infinity));
  let total = 0;
  for (let pass = 0; pass < passes; pass++) {
    const rows = viewRows(context);
    const next = targets(rows);
    if (!next.length) return { total, stopped: null };
    if (rows.length >= EXPAND_MAX_ROWS) return { total, stopped: "rows" };
    await context.store.getState().expandRows(next.map((row) => ({ rowKey: row.key, path: row.item.path })));
    total += next.length;
  }
  return { total, stopped: passes === EXPAND_MAX_LAYERS && targets(viewRows(context)).length ? "layers" : null };
}

function expandedStatus({ total, stopped }: Expansion): string {
  if (!total) return "Nothing to expand";
  const suffix = stopped === "rows" ? ` (stopped at ${EXPAND_MAX_ROWS} rows)` : stopped === "layers" ? ` (stopped at ${EXPAND_MAX_LAYERS} layers)` : "";
  return `Expanded ${total} items${suffix}`;
}

/** Collapses rows of the view; the client moves its cursor off any it hid (DIS-05). */
function collapseLayers(context: ActionContext, rows: ItemTarget[]): number {
  context.store.getState().collapseRows(rows.map((row) => row.key));
  return rows.length;
}

function expandLayerAction(passes: number): Action {
  return {
    run: async (context) => context.store.getState().setStatus(expandedStatus(await expandLayers(context, passes))),
  };
}

function collapseLayerAction(deepestOnly: boolean): Action {
  return {
    run: (context) => {
      const expanded = expandedLayers(viewRows(context));
      const deepest = Math.max(...expanded.map((row) => row.depth));
      const count = collapseLayers(context, deepestOnly ? expanded.filter((row) => row.depth === deepest) : expanded);
      context.store.getState().setStatus(`Collapsed ${count} items`);
    },
  };
}

/** Vim's foldlevel: exactly `count` layers of folders and todos open. */
function showLayersAction(count: LayerCount): Action {
  return {
    run: async (context) => {
      const collapsed = collapseLayers(context, expandedLayers(viewRows(context)).filter((row) => row.depth >= count));
      const { total } = await expandLayers(context, count, { below: count });
      context.store.getState().setStatus(`Showing ${count} ${count === 1 ? "layer" : "layers"}` + (total || collapsed ? ` (+${total} −${collapsed})` : ""));
    },
  };
}

/** The one target, when it is a folder or todo in Document. */
function layerTarget(context: ActionContext): ItemTarget | null {
  const target = single(context);
  return target?.kind === "item" && isLayer(target.item) && showsDisclosure(context) ? target : null;
}

/** The one target, when it is an expanded item in Document. */
function expandedTarget(context: ActionContext): ItemTarget | null {
  const target = single(context);
  return target?.kind === "item" && target.expanded && showsDisclosure(context) ? target : null;
}

/** The opened query, which its own definition commands act on. */
function openedQuery(context: ActionContext) {
  const state = context.store.getState();
  const query = state.queriesByPath[state.currentPath];
  return query ? { path: state.currentPath, query } : null;
}

/** The folder or todo Add query and Remove query act on: the one target row's item, or the opened page's. */
function queryHost(context: ActionContext): OriItem | null {
  const target = single(context);
  if (target?.kind !== "item") return null;
  const item = target.item;
  return item.path !== "" && item.type !== "error" && isDirectoryItem(item) ? item : null;
}

/** The opened folder or todo, which its saved sort and group act on, with or without a query. */
function openedListing(context: ActionContext): OriItem | null {
  const state = context.store.getState();
  const item = state.itemsByPath[state.currentPath];
  return item && item.path !== "" && item.type !== "error" && isDirectoryItem(item) ? item : null;
}

function listingFieldAction(field: "sort" | "group"): Action {
  return {
    run: (context) => context.ui.open({ kind: "query", path: openedListing(context)!.path, field }),
  };
}

/** The filter and hidden items settings, where the client can save them. */
function settingsFacets(target: "filter" | "hidden"): Action {
  return {
    run: (context) => context.ui.open({ kind: "facets", target }),
  };
}

/** The view's selectable rows in display order with their hosts, built from the store as it is now. */
/** Sends a selection event to the machine (`selection.ts`) with the rows the context shows, and a command's first target as the row cursor. */
function selectWith(context: ActionContext, event: SelectionEvent): void {
  const state = context.store.getState();
  selectionEvent(context.store, placementRows(state), event, { cursor: context.targets[0]?.key, extra: context.ui.fileLines?.() });
}

const ACTIONS = {
  "item.complete": {
    checksFirst: true,
    run: (context) => {
      const items = todos(context)!;
      if (items.length === 1) return context.store.getState().toggleTodo(items[0]!.path);
      const complete = !items.every(isDone);
      return context.store.getState().setTodosCompleted(paths(complete ? items.filter((item) => !isDone(item)) : items), complete);
    },
  },
  "todo.status": {
    run: (context) => context.ui.open({ kind: "status", paths: paths(todos(context)!) }),
  },
  "todo.schedule.today": scheduleAction("today"),
  "todo.schedule.tomorrow": scheduleAction("tomorrow"),
  "todo.schedule.this-weekend": scheduleAction("this-weekend"),
  "todo.schedule.next-week": scheduleAction("next-week"),
  "todo.schedule.later": {
    checksFirst: true,
    run: (context) => {
      const items = todos(context)!;
      return items.length === 1
        ? context.store.getState().scheduleTodoLater(items[0]!.path)
        : context.store.getState().scheduleTodos(paths(items), "later");
    },
  },
  "todo.schedule.set": {
    run: (context) => context.ui.open({ kind: "schedule", paths: paths(todos(context)!) }),
  },
  "todo.schedule.clear": {
    checksFirst: true,
    run: (context) => context.store.getState().updateTodos(paths(todos(context)!), { schedule: null }),
  },
  "todo.reminder.set": openForTodo((path) => ({ kind: "reminder", path })),
  "todo.calendar.block": openForTodo((path) => ({ kind: "block-time", path })),
  "todo.calendar.link": openForTodo((path) => ({ kind: "link-event", path })),
  "todo.block": {
    run: (context) => context.ui.open({ kind: "blocked", path: todo(context)!.path }),
  },
  "todo.unblock": {
    checksFirst: true,
    run: (context) => context.store.getState().clearTodoBlocked(todo(context)!.path),
  },
  "todo.description": todoTextForm("description"),
  "todo.next.set": todoTextForm("next"),
  "todo.url.set": todoTextForm("url"),
  "todo.links.set": todoTextForm("links"),
  "todo.review.set": todoTextForm("review"),
  "todo.open-url": {
    run: (context) => context.ui.openUrl(openableUrl(context)!),
  },
  "todo.copy-url": {
    run: (context) => {
      const urls = todoUrls(context);
      if (urls.length === 1) context.ui.copy(urls[0]!, "URL");
      else context.ui.open({ kind: "url-chooser", urls });
    },
  },
  "item.message-assignee": {
    run: (context) => context.ui.open({ kind: "form", form: messageAssigneeForm(context) }),
  },
  "todo.assign": {
    run: (context) => context.ui.open({ kind: "form", form: assignForm(context) }),
  },
  "todo.copy-agent-title": {
    run: (context) => context.ui.copy(agentTitle(context)!, "agent title"),
  },
  "todo.clear-assignee": {
    checksFirst: true,
    run: (context) => context.store.getState().clearTodoAssignee(assignedTodo(context)!.path),
  },
  "link.open": {
    run: (context) => openProviderLink(context, providerLink(context)!),
  },
  "link.mark-read": {
    run: (context) => void context.store.getState().markLinkRead(providerLink(context)!),
  },
  "link.details": {
    run: (context) => {
      const found = detailsOf(context)!;
      context.ui.open({ kind: "link-details", title: found.title, rows: linkDetailsRows(found.uri, found.details) });
    },
  },
  // An agent's own actions, which its menu lists with the main one first (AGT-13).
  "agent.open": openAgent,
  "link.copy": {
    run: (context) => context.ui.copy(providerLink(context)!.uri, "link"),
  },
  "comment.add": {
    run: (context) => context.ui.open({ kind: "comment", ...commentTarget(context)! }),
  },
  "comment.copy-link": {
    run: (context) => context.ui.copy(commentLinkUri(commentPath(context)!), "comment link"),
  },
  "history.undo": historyAction("undo"),
  "history.redo": historyAction("redo"),
  "item.copy": {
    run: (context) => {
      const entries = clipboardEntries(context, copied)!;
      copy(context, entries, entries.length > 1 ? `Copied ${entries.length} rows` : `Copied ${copiedTitle(context)}`);
    },
  },
  "item.copy-rendered": {
    run: (context) => copy(
      context,
      context.targets.map((target) => ({ kind: "text", text: isFieldRow(target) ? fieldText(context.store.getState(), target) : shownText(target) })),
      context.targets.length === 1 ? "Copied rendered text" : `Copied rendered text from ${context.targets.length} rows`,
    ),
  },
  "item.copy-links": {
    run: (context) => {
      const entries = clipboardEntries(context, reference)!;
      copy(context, entries, entries.length === 1 ? `Copied link to ${copiedTitle(context)}` : `Copied ${entries.length} links`);
    },
  },
  "item.cut": {
    checksFirst: true,
    run: async (context) => {
      const field = fieldOf(context);
      if (field) {
        const text = fieldText(context.store.getState(), field);
        context.ui.leaveField(field);
        if (await clearField(context, field) && text) copy(context, [{ kind: "text", text }], `Cut ${fieldTitle(field)}`);
        return;
      }
      const plan = commandAnswers(context).cut!;
      const result = await context.store.getState().cutRows(plan.rows, capturedFor(context, plan.rows));
      if (!result) return;
      const state = context.store.getState();
      if (state.clipboard) context.ui.setClipboard(state.clipboard);
      const removed = result.results.map((entry) => entry.path);
      context.ui.showRemoved(removed);
      await leaveIfGone(context, removed, result.records);
    },
  },
  "item.paste": pasteAction(cursorPlacement),
  "item.paste-below": pasteAction((context) => besidePlacement(context, "below")),
  "item.paste-above": pasteAction((context) => besidePlacement(context, "above")),
  "item.paste-inside": pasteAction(insidePlacement),
  "item.paste-symlink-below": pasteAction((context) => besidePlacement(context, "below"), true),
  "item.paste-symlink-above": pasteAction((context) => besidePlacement(context, "above"), true),
  "item.paste-symlink-inside": pasteAction(insidePlacement, true),
  "item.move-to": moveAction("move"),
  "item.symlink-in": {
    run: (context) => context.ui.open({
      kind: "move",
      operation: "link-into",
      paths: linkedPaths(context)!,
      targetPaths: linkedPaths(context)!,
      title: chooserTitle(context),
    }),
  },
  "item.move-and-leave-links": moveAction("move-and-leave-link"),
  "item.favourite": {
    checksFirst: true,
    run: async (context) => {
      const path = favouritePath(context)!;
      const state = context.store.getState();
      const favourites = state.config?.favourites ?? [];
      const title = shownText(context.targets[0]!);
      const removing = favourites.includes(path);
      if (await state.saveFavourites(removing ? favourites.filter((candidate) => candidate !== path) : [...favourites, path])) {
        context.store.getState().setStatus(removing ? `Removed ${title} from favourites` : `Added ${title} to favourites`);
      }
    },
  },
  "item.remove": {
    run: async (context) => {
      const field = fieldOf(context);
      if (field) {
        context.ui.leaveField(field);
        await clearField(context, field);
        return;
      }
      await removeRows(context, commandAnswers(context).remove!);
    },
  },
  "item.delete": {
    run: (context) => removeRows(context, commandAnswers(context).delete!),
  },
  "item.show-as-content": displayAction("content"),
  "item.show-as-file": displayAction("file"),
  "view.markdown-display": {
    checksFirst: true,
    run: (context) => {
      const state = context.store.getState();
      return state.setDirectoryDisplay(state.currentPath, markdownDisplay(context) === "content" ? "file" : "content");
    },
  },
  "item.convert-text-to-todo": {
    checksFirst: true,
    run: async (context) => {
      const entries = await textVersions(context, textTargets(context)!);
      if (!entries) return;
      const converted = (await context.store.getState().convertTextItemsToTodos(entries))?.converted.at(-1);
      if (converted) context.ui.showPlaced(parentItemPath(converted.todoPath), converted.todoPath);
    },
  },
  "item.turn-into-heading": {
    checksFirst: true,
    run: (context) => {
      const target = textTarget(context)!;
      return context.store.getState().updateDirectoryTextEntry(
        target.entryPath,
        draftRule<string>({ event: "turn-into", text: target.rawText, heading: target.headingLevel === null }),
      );
    },
  },
  "item.reorder-up": onFieldRows("item.reorder-up", structureAction("up"), moveFieldAction(-1)),
  "item.reorder-down": onFieldRows("item.reorder-down", structureAction("down"), moveFieldAction(1)),
  "item.indent": structureAction("indent"),
  "item.outdent": structureAction("outdent"),
  "text.shift-right": shiftAction("indent"),
  "text.shift-left": shiftAction("outdent"),
  "item.create": insertAction("item.create"),
  "item.insert-below": onFieldRows("item.insert-below", insertAction("item.insert-below"), addFieldAction("below")),
  "item.insert-above": onFieldRows("item.insert-above", insertAction("item.insert-above"), addFieldAction("above")),
  "item.add-field": {
    run: (context) => chooseField(context, fieldSite(context, "below")!),
  },
  "item.add-inside": {
    run: async (context) => {
      const draft = insertion(context, "item.add-inside")!;
      const target = single(context) as ItemTarget;
      const state = context.store.getState();
      if (!target.expanded && target.item.path !== state.currentPath) await state.toggleExpand(target.key, target.item.path);
      context.ui.startDraft(draft);
    },
  },
  "item.add-to-section": insertAction("item.add-to-section"),
  "item.create-text": insertAction("item.create-text"),
  "item.create-heading": insertAction("item.create-heading"),
  "item.create-todo": insertAction("item.create-todo"),
  "item.create-folder": insertAction("item.create-folder"),
  "item.create-file": insertAction("item.create-file"),
  "item.create-note": insertAction("item.create-note"),
  "query.create": insertAction("query.create"),
  "directory.item-picker": insertAction("directory.item-picker"),
  "directory.link-from": insertAction("directory.link-from"),
  "item.quick-note": {
    run: async (context) => {
      const item = await createQuickNote(context.store.getState());
      if (item) await context.ui.go({ kind: "item", path: item.path });
    },
  },
  "item.edit": onFieldRows("item.edit", {
    run: (context) => {
      const text = textTarget(context);
      if (text) context.ui.edit(text, "text");
      else context.ui.edit(renameable(context)!, "name");
    },
  }, editFieldAction),
  "item.edit-text": editTextAction("text"),
  "item.rename-file": editTextAction("file-name"),
  "item.open-file": {
    run: (context) => context.ui.go({ kind: "item", path: textTarget(context)!.entryPath }),
  },
  // Editing a source file in `$EDITOR` needs a terminal and the workspace's files on this machine.
  "item.edit-source": {
    run: (context) => context.ui.editSource!(sourceItem(context)!),
  },
  // Only an open text editor has a caret to insert at; the web's inserts one as it types @ or [[.
  "directory.insert-inline-link": {
    run: (context) => context.ui.insertItemLink!(),
  },
  "item.open-physical": {
    run: (context) => opening(context, true)!(),
  },
  "item.open": {
    run: (context) => opening(context)!(),
  },
  "item.open-to-right": {
    run: (context) => context.ui.openToSide(opening(context)!),
  },
  "view.zoom-in": {
    run: (context) => opening(context)!(),
  },
  "nav.parent": {
    run: (context) => context.ui.go({ kind: "parent" }),
  },
  "nav.back": stepAction("back"),
  "nav.forward": stepAction("forward"),
  "nav.reveal": {
    run: (context) => context.ui.go({ kind: "reveal", path: revealedPath(context)! }),
  },
  "nav.reveal-target": {
    run: (context) => context.ui.go({ kind: "reveal", path: symlinkTargetPath(context)! }),
  },
  "nav.root": goToAction(() => ""),
  "nav.todos": goToAction((config) => config?.todoParent),
  "nav.views": goToAction((config) => config?.viewParent),
  "nav.notes": goToAction((config) => config?.notesParent),
  "directory.open-inline-link": {
    run: (context) => {
      const paths = inlineLinks(context);
      return paths.length === 1 ? context.ui.go({ kind: "item", path: paths[0]! }) : context.ui.open({ kind: "inline-links", paths });
    },
  },
  "view.refresh": { run: (context) => context.store.getState().refresh() },
  "index.refresh": { run: (context) => context.store.getState().refreshIndex() },
  "workspace.migrate": { run: (context) => context.store.getState().openMigrations() },
  "help.open": formAction("help"),
  // Quitting closes the terminal app; a browser tab is closed by the browser.
  "app.quit": {
    run: (context) => context.ui.quit!(),
  },
  "trash.open": formAction("trash"),
  // Editing the settings file in `$EDITOR` needs a terminal and the workspace's files on this machine.
  "settings.edit-workspace": {
    run: (context) => context.ui.editSettings!(),
  },
  // Kept for Taylor: the TUI has no settings form; it edits the same settings in the file with Edit settings file.
  "settings.workspace": formAction("settings"),
  "item.expand": disclosureAction(true),
  "item.collapse": disclosureAction(false),
  "item.toggle-contents": {
    run: (context) => disclosure(context)!.toggle(),
  },
  "item.fold-section": {
    run: (context) => disclosure(context)!.toggle(),
  },
  "item.expand-subtree": {
    run: async (context) => context.store.getState().setStatus(expandedStatus(await expandLayers(context, EXPAND_MAX_LAYERS, { root: layerTarget(context)!.key }))),
  },
  "item.collapse-subtree": {
    run: (context) => {
      const target = expandedTarget(context)!;
      const state = context.store.getState();
      state.collapseRows([target.key], { forgetSubtreesOf: [target.item.path] });
      state.setStatus(`Collapsed /${target.item.path}`);
    },
  },
  "view.expand-layer": expandLayerAction(1),
  "view.collapse-layer": collapseLayerAction(true),
  "view.expand-all": expandLayerAction(EXPAND_MAX_LAYERS),
  "view.collapse-all": collapseLayerAction(false),
  ...Object.fromEntries(LAYER_COUNTS.map((count) => [`view.expand-to-layers.${count}`, showLayersAction(count)])) as Record<`view.expand-to-layers.${LayerCount}`, Action>,
  "view.layout-toggle": {
    run: (context) => {
      const state = context.store.getState();
      state.setLayout(state.layout === "document" ? "list" : "document");
    },
  },
  "query.add": {
    run: (context) => context.ui.open({ kind: "query", path: queryHost(context)!.path, field: "query" }),
  },
  "query.remove": {
    run: (context) => void context.store.getState().removeQuery(queryHost(context)!.path),
  },
  "query.expression": {
    run: (context) => context.ui.open({ kind: "query", path: openedQuery(context)!.path, field: "query" }),
  },
  "query.edit": {
    run: (context) => context.ui.open({ kind: "facets", target: "query", path: openedQuery(context)!.path }),
  },
  "view.sort.add": listingFieldAction("sort"),
  "view.group.add": listingFieldAction("group"),
  "query.order.clear": {
    run: (context) => context.store.getState().clearQueryManualOrder(openedQuery(context)!.path),
  },
  "view.hidden-toggle": {
    run: (context) => context.store.getState().toggleHidden(),
  },
  "view.filter": settingsFacets("filter"),
  "view.filter-clear": {
    run: (context) => context.store.getState().saveVisibility({ filter: "" }),
  },
  "view.filter-save": {
    run: (context) => context.ui.open({ kind: "save-query" }),
  },
  "settings.hidden": settingsFacets("hidden"),
  "selection.all": {
    run: (context) => {
      selectWith(context, { kind: "select-all" });
      const { selectionRowKeys, setStatus } = context.store.getState();
      if (selectionRowKeys.length) setStatus(`${selectionRowKeys.length} selected`);
    },
  },
  "selection.section": {
    run: (context) => {
      const heading = single(context) as TextTarget;
      if (heading.collapsed) context.store.getState().toggleHeading(heading.key);
      selectWith(context, { kind: "section", id: heading.key });
    },
  },
  "selection.row": {
    run: (context) => selectWith(context, { kind: "toggle", id: single(context)!.key }),
  },
  "selection.through": {
    run: (context) => selectWith(context, { kind: "through", id: single(context)!.key }),
  },
  "selection.clear": {
    run: (context) => {
      selectWith(context, { kind: "clear" });
      context.store.getState().setStatus("Selection cleared");
    },
  },
  "command.open": formAction("command-search"),
  // The web's command search finds items too, so only the TUI has a separate item search.
  "jump.open": formAction("item-search"),
  // The browser owns find in page, so only the TUI finds text in the view.
  "search.open": formAction("find"),
} satisfies Partial<Record<CommandId, Action>>;

export type ActionId = keyof typeof ACTIONS;

export function isActionId(id: string): id is ActionId {
  return Object.hasOwn(ACTIONS, id);
}

/** The commands the client runs: `ori-view` offers these and the plugin commands, and no other. */
export const HANDLED_COMMANDS: readonly string[] = Object.keys(ACTIONS);

function action(id: ActionId): Action {
  return ACTIONS[id];
}

const VIEW_COMMANDS: ReadonlySet<CommandId> = new Set(["item.create", "item.quick-note"]);

const ITEM_COMMANDS: ReadonlySet<CommandId> = new Set(["view.zoom-in", "query.add", "query.remove"]);

/** Whether a command acts on an item, so on a field row it either is a field command or says it works on the title line. */
export function isItemCommand(id: CommandId): boolean {
  return (/^(item|todo|comment|link|opencode|session|text|directory)\./.test(id) || ITEM_COMMANDS.has(id)) && !VIEW_COMMANDS.has(id);
}

const FORMS = Object.keys({
  status: 1, schedule: 1, reminder: 1, "block-time": 1, "link-event": 1, blocked: 1, "todo-text": 1, "url-chooser": 1, comment: 1, form: 1, "link-details": 1,
  move: 1, "inline-links": 1, trash: 1, help: 1, settings: 1, query: 1, facets: 1, "save-query": 1, "command-search": 1, "item-search": 1, find: 1,
} satisfies Record<ActionForm["kind"], 1>) as ActionForm["kind"][];

/** What the client is and the state its rules read, as `ori-view` takes them. */
export function commandsClient(context: ActionContext): CommandsClient {
  const { ui } = context;
  const state = context.store.getState();
  const config = state.config;
  const fieldDisclosure: Record<string, boolean> = {};
  for (const target of context.targets) {
    const owner = !isFieldRow(target) ? null : target.kind === "field" ? target.key : target.name === "links" ? target.field : null;
    const disclosed = owner === null || !isFieldRow(target) ? null : ui.fieldDisclosure(target);
    if (owner !== null && disclosed) fieldDisclosure[owner] = disclosed.open;
  }
  return {
    platform: ui.platform,
    input: ui.input(),
    handles: [...HANDLED_COMMANDS],
    forms: FORMS.filter((kind) => ui.shows(kind)),
    picksRows: ui.picksRows,
    opensToSide: ui.opensToSide,
    editsSource: ui.editSource !== null,
    editsSettings: ui.editSettings !== null,
    quits: ui.quit !== null,
    insertsItemLink: ui.insertItemLink !== null,
    fieldDisclosure,
    clipboard: ui.clipboard()?.entries ?? [],
    history: { open: state.historyOpen, undo: state.undoSteps.at(-1)?.label ?? null, redo: state.redoSteps.at(-1)?.label ?? null },
    config: config ? { favourites: config.favourites ?? [], filter: Boolean(config.filter), todoParent: config.todoParent !== undefined, viewParent: config.viewParent !== undefined, notesParent: config.notesParent !== undefined } : null,
    canStep: { back: ui.canStep("back"), forward: ui.canStep("forward") },
    routeLevels: state.routeLevels.length,
    pickAnchor: state.selectionPickAnchor,
  };
}

/** The row keys `ori-view` knows the targets by: the opened item's row is `header:`; a TUI-only line is none. */
function answerKeys(context: ActionContext): string[] {
  return context.targets.flatMap((target) => target.kind === "line" ? [] : [target.kind === "item" && target.opened ? `header:${target.item.path}` : target.key]);
}

type Answered = { commands: RowCommands; byId: Map<string, CommandAnswer> };
const answered = new WeakMap<object, Map<string, Answered>>();

/** What `ori-view` answers for the context's targets; once per set of targets and state, so a menu or command list reads one call. */
export function commandAnswers(context: ActionContext, extra: { selection?: boolean } = {}): RowCommands {
  return answersOf(context, extra).commands;
}

const byContext = new WeakMap<ActionContext, Answered>();

function answersOf(context: ActionContext, extra: { selection?: boolean } = {}): Answered {
  const known = extra.selection ? undefined : byContext.get(context);
  if (known) return known;
  const answers = answersFor(context, extra);
  if (!extra.selection) byContext.set(context, answers);
  return answers;
}

function answersFor(context: ActionContext, extra: { selection?: boolean }): Answered {
  const state = context.store.getState();
  const keys = answerKeys(context);
  const field = context.targets.find(isFieldRow);
  const client = commandsClient(context);
  const drawer = field?.item.path;
  const id = JSON.stringify([keys, client, drawer, extra.selection]);
  let byState = answered.get(state);
  if (!byState) answered.set(state, byState = new Map());
  let known = byState.get(id);
  if (!known) {
    const commands = rowCommands(state, keys, client, { ...extra, drawer });
    byState.set(id, known = { commands, byId: new Map(commands.commands.map((command) => [command.id, command])) });
  }
  return known;
}

export function commandAnswer(id: string, context: ActionContext): CommandAnswer | undefined {
  const answer = answersOf(context).byId.get(id);
  return answer && lineAnswer(id, context, answer);
}

/** A TUI line of a file or field has no row `ori-view` knows: Copy takes its own text, and Select all counts the file's lines. */
function lineAnswer(id: string, context: ActionContext, answer: CommandAnswer): CommandAnswer {
  if (id === "selection.all" && context.ui.fileLines?.().length) return { ...answer, available: true };
  if (!context.targets.some((target) => target.kind === "line")) return answer;
  if (id === "item.copy") return { ...answer, available: context.targets.every((target) => target.kind === "line" ? target.value !== null : false) };
  if (id === "item.copy-rendered") return { ...answer, available: true };
  return answer;
}

export function actionAvailable(id: string, context: ActionContext): boolean {
  return commandAnswer(id, context)?.available ?? false;
}

export function actionLabel(id: string, context: ActionContext): string {
  return commandAnswer(id, context)?.label ?? (isActionId(id) ? commandName(id) : id);
}

export function actionHint(id: string, context: ActionContext): string | undefined {
  return commandAnswer(id, context)?.hint;
}

export function actionUnavailable(id: string, context: ActionContext): string {
  return commandAnswer(id, context)?.reason ?? `${actionLabel(id, context).replace("…", "")} is unavailable here`;
}

export function actionCurrent(id: string, context: ActionContext): boolean {
  return commandAnswer(id, context)?.current ?? false;
}

/** The identities of where the targets are placed; a query result is placed nowhere. */
function placementTargets(context: ActionContext): CapturedTarget[] {
  const state = context.store.getState();
  return context.targets.flatMap((target) => {
    if (!isPlaced(target)) return [];
    if (target.directoryPath === null) return target.kind === "item" && (!isComment(target) || target.resultOf === undefined) ? [captureTarget(target.item)] : [];
    const placement = state.directoriesByPath[target.directoryPath]?.entries.find((entry) => entry.path === target.entryPath) ?? state.itemsByPath[target.entryPath];
    return placement ? [captureTarget(placement)] : [];
  });
}

/** The identities a command captured from its targets, to check before it acts. */
function capturedTargets(context: ActionContext): CapturedTarget[] {
  const targets = new Map(placementTargets(context).map((target) => [target.path, target]));
  for (const target of context.targets) {
    if (target.kind === "item") targets.set(target.item.path, captureTarget(target.item));
  }
  return [...targets.values()];
}

/**
 * Runs a command on its targets once it is available and its targets are
 * still what the client showed, reporting a failure on the status line.
 */
export async function runAction(id: string, context: ActionContext): Promise<void> {
  const state = context.store.getState();
  if (!actionAvailable(id, context)) {
    state.setStatus(actionUnavailable(id, context));
    return;
  }
  if (context.origin) recordCommandUse({ command: id, ...context.origin, target: context.origin.target ?? commandTarget(context.targets) });
  if (!isActionId(id)) return runPluginCommand(id, context);
  const targets = action(id).checksFirst ? capturedTargets(context) : [];
  if (targets.length && !await state.revalidateTargets(targets)) return;
  try {
    await action(id).run(context);
  } catch (error) {
    state.setStatus(error instanceof Error ? error.message : String(error));
  }
}

/** The paths a plugin command acts on: the items of its targets. */
function pluginPaths(context: ActionContext): string[] {
  return [...new Set(context.targets.flatMap((target) => target.kind === "item" ? [target.item.path] : []))];
}

/** Runs a plugin command: at once when it asks for nothing, else through the generic form, and carries out the effects it returns. */
async function runPluginCommand(id: string, context: ActionContext): Promise<void> {
  const state = context.store.getState();
  const command = state.plugins?.commands.find((candidate) => candidate.id === id);
  if (!command) return state.setStatus(`${id} is not available`);
  const paths = pluginPaths(context);
  const label = command.name.replace(/…$/, "");
  const run = async (input: Record<string, string>) => {
    const result = await context.store.getState().runPluginCommand({ id, label, paths, input });
    if (!result) throw new Error(context.store.getState().error ?? `${label} failed`);
    applyEffects(result.effects, context.ui, context.store);
  };
  if (!command.input.length) {
    try {
      await run({});
    } catch (error) {
      state.setStatus(error instanceof Error ? error.message : String(error));
    }
    return;
  }
  context.ui.open({ kind: "form", form: pluginCommandForm(context.store, command, paths, run) });
}

export type { PluginCommand };
