import init, { Store, View, commandCatalogue, draft as wasmDraft, fileKind as wasmFileKind, parseDelimited as wasmParseDelimited, groupingLabel as wasmGroupingLabel, initSync, itemExpandable as wasmItemExpandable, itemStates, mergeText as wasmMergeText, markdownBlocks as wasmMarkdownBlocks, pageGroup as wasmPageGroup, phoneMenu as wasmPhoneMenu, quickSchedule as wasmQuickSchedule, quickScheduleHint as wasmQuickScheduleHint, resolveDrop as wasmResolveDrop, select as wasmSelect, settingsForm as wasmSettingsForm, settingsPatch as wasmSettingsPatch, stateLabels } from "./view-wasm/ori_view.js";
import { todayLocalDate, type TodoSchedule } from "../shared/todo";
import { commentItem } from "./comments";
import type { FieldBlockRow, FieldName, FieldRow, FieldState, FieldValueRow } from "./fields";
import type { PluginCommands } from "./plugins";
import type { ItemRow, Row, RowState, TodoRowState } from "./rows";
import type { Node as ScreenNode } from "./screen-types";
import type { OriClipboard } from "./clipboard";
import type { OriStoreState } from "./store";
import type { TodoDisplayState } from "./todo-state";
import type { DirectoryZoom, OriComment, OriItem, SettingsPatch } from "./types";
import type { DraftType, InsertionPoint, Placement } from "./drafts";
import type { ViewContext } from "../shared/view-fill";
import { viewWasmBytes } from "./view-wasm/node";

/**
 * The client's one call into `ori-view`, the Rust crate that owns what a page shows: its rows, the grouping, folds and zoom, and each row's todo and agent state.
 * The wasm `View` keeps copies of what the store loaded, so a page build sends only what changed since the last one and the disclosure the user chose.
 */
let view: View | null = null;
let loading: Promise<void> | null = null;

/** Loads the wasm module once at startup, from `source` in the browser and from the committed `view-wasm` file in Bun and Node. */
export function loadView(source?: string | URL): Promise<void> {
  return (loading ??= (async () => {
    const bytes = source ? undefined : viewWasmBytes();
    if (bytes) initSync({ module: bytes });
    else await init({ module_or_path: source });
    view = new View();
  })());
}

/** Settles once the wasm has loaded: in the browser after `loadView(source)` fetched it, in Bun and Node at once. */
export function viewLoaded(): Promise<void> {
  return loading ?? loadView();
}

function ready(): View {
  if (view) return view;
  const bytes = viewWasmBytes();
  if (!bytes) throw new Error("ori-view is not loaded: call loadView() at startup");
  initSync({ module: bytes });
  return (view = new View());
}

/** A client store from `ori-store` (detached: it holds what was read and decides what to read, and the caller keeps its own copy for this module's `View`). */
export function createStoreCore(): Store {
  ready();
  return new Store();
}

const synced = { item: new Map<string, unknown>(), listing: new Map<string, unknown>(), query: new Map<string, unknown>(), content: new Map<string, unknown>(), comments: new Map<string, unknown>() };

function sync(kind: keyof typeof synced, record: Record<string, unknown> | undefined): void {
  const known = synced[kind];
  const next = record ?? {};
  const target = ready();
  let count = 0;
  for (const key in next) {
    count++;
    if (known.get(key) !== next[key]) {
      target.put(kind, key, JSON.stringify(next[key]));
      known.set(key, next[key]);
    }
  }
  if (known.size !== count) for (const key of [...known.keys()]) if (!(key in next)) {
    target.remove(kind, key);
    known.delete(key);
  }
}

let shownPlugins: unknown = null;

/** Tells `ori-view` the plugin commands and link providers the server lists, which its command answers then include (docs/PLUGINS.md). */
export function putPlugins(plugins: unknown): void {
  if (shownPlugins === plugins) return;
  ready().put("plugins", "", JSON.stringify(plugins));
  shownPlugins = plugins;
}

type ViewState = Pick<RowState, "itemsByPath" | "directoriesByPath" | "queriesByPath" | "contentByPath"> & Partial<RowState>;

let shownConfig: unknown = null;

function syncState(state: ViewState): void {
  if (state.config && state.config !== shownConfig) {
    ready().put("config", "", JSON.stringify(state.config));
    shownConfig = state.config;
  }
  sync("item", state.itemsByPath);
  sync("listing", state.directoriesByPath);
  sync("query", state.queriesByPath);
  sync("content", state.contentByPath);
  sync("comments", state.commentsByPath);
}

const keys = (record: Record<string, unknown> | undefined, present: (value: unknown) => boolean = Boolean) => Object.keys(record ?? {}).filter((key) => present(record![key]));

type Mode = "page" | "grouped" | "directory" | "query";
export type ViewOptions = { scopes?: DirectoryZoom[]; scoped?: boolean; crossedSymlink?: boolean };

function optionsOf(state: ViewState & { todoProperties?: boolean }, path: string, mode: Mode, extra: ViewOptions = {}): string {
  return JSON.stringify(optionsObject(state, path, mode, extra));
}

function optionsObject(state: ViewState & { todoProperties?: boolean }, path: string, mode: Mode, extra: ViewOptions = {}) {
  return {
    mode,
    path,
    scoped: extra.scoped ?? extra.scopes !== undefined,
    scopes: extra.scopes?.map(({ directoryPath, entryPath, level }) => ({ directoryPath, entryPath, level })),
    todoProperties: state.todoProperties ?? false,
    crossedSymlink: extra.crossedSymlink ?? false,
    today: todayLocalDate(),
    showHidden: state.showHidden,
    layout: state.layout,
    expandedRows: keys(state.expandedRows, (value) => value !== undefined),
    collapsedHeadings: keys(state.collapsedHeadings),
    revealedCollections: keys(state.revealedCollections),
    revealedFileRows: keys(state.revealedFileRows),
    collapsedMetadata: keys(state.collapsedMetadata),
    expandedMetadata: keys(state.expandedMetadata),
    expandedMetadataFields: keys(state.expandedMetadataFields),
    addingField: state.addingField,
    editingLink: state.editingLink ?? undefined,
    zoomStack: state.zoomStack?.map(({ directoryPath, entryPath, level }) => ({ directoryPath, entryPath, level })),
    pendingRemovals: state.pendingRemovals,
    expansionErrors: state.expansionErrors,
    queryErrorsByPath: state.queryErrorsByPath,
    groupings: state.groupings,
  };
}

type ItemRef = { src: "store" | "entry" | "child" | "target" | "result" | "comment" | "given"; host: string; path: string; rename?: string };
type Raw = Row | (Omit<ItemRow, "item"> & { item: ItemRef }) | { kind: string; item?: ItemRef };

const entryIndexes = new WeakMap<object, Map<string, OriItem & { target?: OriItem | null }>>();
function entryAt<T extends { path: string }>(entries: T[] | undefined, path: string): T | undefined {
  if (!entries) return undefined;
  let index = entryIndexes.get(entries) as Map<string, T> | undefined;
  if (!index) entryIndexes.set(entries, index = new Map(entries.map((entry) => [entry.path, entry])) as never);
  return index.get(path);
}

const commentItems = new WeakMap<OriComment, OriItem>();
function cachedCommentItem(comment: OriComment): OriItem {
  let item = commentItems.get(comment);
  if (!item) commentItems.set(comment, item = commentItem(comment));
  return item;
}

function resolveItem(state: ViewState, ref: ItemRef, given?: OriItem): OriItem {
  const listing = (host: string) => entryAt(state.directoriesByPath[host]?.entries, ref.path) ?? entryAt(state.queriesByPath[host]?.children, ref.path);
  const found = ((): OriItem | undefined => {
    switch (ref.src) {
      case "store": return state.itemsByPath[ref.path];
      case "entry": return entryAt(state.directoriesByPath[ref.host]?.entries, ref.path);
      case "child": return entryAt(state.queriesByPath[ref.host]?.children, ref.path);
      case "target": return listing(ref.host)?.target ?? undefined;
      case "result": return state.queriesByPath[ref.host]?.items.find((item) => item.path === ref.path);
      case "comment": {
        const comment = state.commentsByPath?.[ref.host]?.entries.find((entry) => entry.path === ref.path);
        return comment && cachedCommentItem(comment);
      }
      case "given": return given;
    }
  })();
  if (!found) throw new Error(`ori-view row refers to an item the client does not hold: ${ref.src} ${ref.host} ${ref.path}`);
  return ref.rename === undefined ? found : { ...found, name: ref.rename, title: null };
}

function resolveRows(state: ViewState, rows: Raw[], given?: OriItem): Row[] {
  for (const row of rows) if ("item" in row && row.item) (row as { item: unknown }).item = resolveItem(state, row.item as ItemRef, given);
  return rows as Row[];
}

function build(state: ViewState & { todoProperties?: boolean }, path: string, mode: Mode, extra?: ViewOptions): Row[] {
  syncState(state);
  const { rows } = JSON.parse(ready().rows(optionsOf(state, path, mode, extra))) as { rows: Raw[] };
  return resolveRows(state, rows);
}

const viewRowsByState = new WeakMap<object, Row[]>();

/** The opened page's rows in display order, as both clients list them and cut to a zoomed section, built once for each store state. */
export function viewRows(state: OriStoreState): Row[] {
  let rows = viewRowsByState.get(state);
  if (!rows) viewRowsByState.set(state, rows = pageRows({ ...state, todoProperties: false }, state.currentPath, { scoped: true }));
  return rows;
}

/** The rows an opened directory or query page shows below its own header, under its grouping, then its Comments section; `scoped` cuts them to the zoomed section. */
export function pageRows(state: RowState, path: string, extra?: ViewOptions): Row[] {
  return build(state, path, "page", extra);
}

const screens = new WeakMap<Row[], ScreenNode>();

/** What the screen reads besides the page's options: the client's platform facts and the page's own UI state (`Request` in `core/ori-view/src/screen.rs`). */
export type ScreenRequest = { client: Pick<CommandsClient, "platform" | "input">; ui: { metadataFlipped: boolean } };

const screenNodes = new Map<number, ScreenNode>();

/** The rows `pageRows` answers, built once together with the page's screen tree; `screenOf(rows)` gives the tree. Item and text nodes the client already holds are not sent again: the tree's stubs for them are swapped for the held node, which keeps its identity from one build to the next. */
export function pageScreen(state: RowState, path: string, request: ScreenRequest, extra?: ViewOptions): Row[] {
  syncState(state);
  const answer = JSON.parse(ready().screen(optionsOf(state, path, "page", extra), JSON.stringify({ ...request, known: [...screenNodes.keys()] }))) as { rows: Raw[]; screen: ScreenNode };
  const used = new Set<number>();
  for (const part of answer.screen.children ?? []) {
    const nodes = part.component === "contents" && part.key === undefined ? part.children : undefined;
    nodes?.forEach((node, index) => {
      if (node.fp === undefined) return;
      used.add(node.fp);
      if (node.component) screenNodes.set(node.fp, node);
      else nodes[index] = screenNodes.get(node.fp)!;
    });
  }
  if (screenNodes.size > 2 * used.size + 500) for (const fp of screenNodes.keys()) if (!used.has(fp)) screenNodes.delete(fp);
  const rows = resolveRows(state, answer.rows);
  screens.set(rows, answer.screen);
  return rows;
}

/** The screen tree built with `rows` by `pageScreen`, or undefined for rows built any other way. */
export function screenOf(rows: Row[]): ScreenNode | undefined {
  return screens.get(rows);
}

/** A directory's own rows, as its page lists them before grouping. */
export function directoryRows(state: RowState, path: string, extra?: ViewOptions): Row[] {
  return build(state, path, "directory", extra);
}

/** A query's one list of entries and results, before grouping. */
export function queryViewRows(state: RowState, path: string, extra?: ViewOptions): Row[] {
  return build(state, path, "query", extra);
}

/** The directory's or query's rows under the page's grouping, without the Comments section. */
export function groupedRows(state: RowState, path: string, extra?: ViewOptions): Row[] {
  return build(state, path, "grouped", extra);
}

type GroupState = Pick<RowState, "itemsByPath"> & Partial<Pick<RowState, "zoomStack" | "groupings" | "layout">>;
const groupMemo = new WeakMap<object, Map<string, { group: string | null; label: string | null }>>();

function groupOf(state: GroupState, path: string): { group: string | null; label: string | null } {
  const item = state.itemsByPath[path];
  const zoom = Boolean(state.zoomStack?.length);
  const chosen = state.groupings?.[path]?.by;
  const layout = state.layout ?? null;
  const memoKey = `${layout}:${zoom}:${chosen}`;
  const memo = item ? groupMemo.get(item) ?? (groupMemo.set(item, new Map()), groupMemo.get(item)!) : null;
  const known = memo?.get(memoKey);
  if (known) return known;
  const json = item ? JSON.stringify(item) : "null";
  const result = { group: JSON.parse(wasmPageGroup(layout, zoom, chosen, json)) as string | null, label: JSON.parse(wasmGroupingLabel(layout, zoom, chosen, json)) as string | null };
  memo?.set(memoKey, result);
  return result;
}

/** The grouping this page shows on this device, or null for none. */
export function pageGroup(state: GroupState, path: string): string | null {
  ready();
  return groupOf(state, path).group;
}

/** What the Group by control shows for this page, or null where grouping does not apply. */
export function groupingLabel(state: GroupState, path: string): string | null {
  ready();
  return groupOf(state, path).label;
}

export type PlacementState = Omit<RowState, "todoProperties"> & Pick<OriStoreState, "currentPath" | "routeLevels" | "selectionHost" | "selectionRowKeys">;
export type Position = "top" | "above" | "below" | "end";
export type GroupDrop = { paths: string[]; group: { field: string; key: string }; hostKind: "listing" | "query"; hostPath: string; relativeTo?: string; position: "above" | "below" | "end" };

/** A structural change: the request the client makes, or why it cannot; `none` is a drop that changes nothing. */
export type Structure =
  | { kind: "reorder"; hostKind: "listing" | "query"; hostPath: string; paths: string[]; relativeTo?: string; position: "above" | "below" | "end" }
  | { kind: "group"; drop: GroupDrop }
  | { kind: "move"; paths: string[]; parentPath: string; relativeTo?: string; position: Position; expand?: { key: string; directoryPath: string; entryPath: string; path: string; expanded: boolean; title: string } }
  | { kind: "view-move"; rows: MovePlanRow[]; parentPath: string; relativeTo?: string; position: Position }
  | { kind: "refused"; reason: string }
  | { kind: "none" };

/** What Move does to one row (ORI-213): moves the entry that lives on the page, or links the item at the destination and takes its query match's fact away. */
export type MovePlanRow = { move?: string; link?: string; unmatch?: { path: string; query: string } };

/** A row a drop may land beside, as `dragCandidates` answers and `resolveDrop` takes back. */
export type DropRow = { key: string; depth: number; directoryPath: string; entryPath: string; container: boolean; expanded: boolean; path: string };
export type DropTarget = { parentPath: string; relativeTo?: string; position: "above" | "below" | "end"; depth: number; into: { key: string; path: string; expanded: boolean } | null };

function pageOptions(state: PlacementState): string {
  syncState(state);
  return JSON.stringify({ ...optionsObject(state, state.currentPath, "page", { scoped: true }), crossedSymlink: state.routeLevels.some((level) => level.crossedSymlink), selectionActive: state.selectionHost !== null, selectionRowKeys: state.selectionRowKeys });
}

function placement<T>(state: PlacementState, request: object): T {
  return JSON.parse(ready().placement(pageOptions(state), JSON.stringify(request))) as T;
}

const arrangements = new WeakMap<object, Map<string, Structure | null>>();

/** How Move up, Move down, Move to top or bottom, Indent, or Outdent would arrange the rows with `keys`, a run among the page's rows; null where it does not apply. */
export function arrange(state: PlacementState, kind: "up" | "down" | "top" | "bottom" | "indent" | "outdent", keys: string[]): Structure | null {
  let known = arrangements.get(state);
  if (!known) arrangements.set(state, known = new Map());
  const memo = `${kind}:${keys.join("\n")}`;
  if (!known.has(memo)) known.set(memo, placement(state, { op: "structure", kind, keys }));
  return known.get(memo)!;
}

/** Whether each row lists with its query's results (`merged`) and which group it shows in. */
export function reorderHosts(state: PlacementState, keys: string[]): Array<{ merged: boolean; group: string | null } | null> {
  return placement(state, { op: "hosts", keys });
}

/** The paths that placing the rows moves, in order: each with any folded section it stands for. */
export function carriedPaths(state: PlacementState, keys: string[], withResults = false): string[] {
  return placement(state, { op: "carried", keys, withResults });
}

/** The rows a dragged row may land between, which `resolveDrop` takes back for each hovered gap. */
export function dragCandidates(state: PlacementState, key: string): DropRow[] {
  return placement(state, { op: "drag-candidates", key });
}

const candidateJson = new WeakMap<DropRow[], string>();

/** Where a drop lands in the gap between `candidates[gap - 1]` and `candidates[gap]` at the depth the pointer asks for. */
export function resolveDrop(candidates: DropRow[], gap: number, requestedDepth: number, pagePath: string): DropTarget {
  ready();
  let json = candidateJson.get(candidates);
  if (json === undefined) candidateJson.set(candidates, json = JSON.stringify(candidates));
  return JSON.parse(wasmResolveDrop(json, gap, requestedDepth, pagePath)) as DropTarget;
}

/** The request dropping the row with `key`, or the selected run it belongs to, at `target` makes. */
export function dropPlan(state: PlacementState, key: string, target: { parentPath: string; relativeTo?: string; position: "above" | "below" | "end" }): Structure {
  return placement(state, { op: "drop", key, target });
}

/** The row keys a drag of a query's list or a grouped page's row moves among, and whether it stays in its group; null when the row is not dragged that way. */
export function flatDrag(state: PlacementState, key: string): { keys: string[]; confined: boolean } | null {
  return placement(state, { op: "flat-drag", key });
}

/** The request dropping the row with `key` between `above` and `below` makes: a move within its group, or a write of another group's value. */
export function flatDrop(state: PlacementState, key: string, above: string | null, below: string | null): Structure {
  return placement(state, { op: "flat-drop", key, above, below });
}

/** What the platform can do and the client-side state the command rules read (`Client` in `core/ori-view/src/commands.rs`); the rest comes from the page's row options. */
export type CommandsClient = {
  platform: "web" | "tui" | "ios" | "desktop";
  /** Touch clients reorder by drag, so their menus and sheets leave out the Arrange commands. */
  input: "pointer" | "touch" | "keyboard";
  /** The forms and choosers the client shows (`ActionForm` kinds). */
  forms: string[];
  picksRows: boolean;
  opensToSide: boolean;
  editsSource: boolean;
  editsSettings: boolean;
  quits: boolean;
  insertsItemLink: boolean;
  /** The field rows the client can disclose, by the key of the row that discloses them, with whether each is open. */
  fieldDisclosure: Record<string, boolean>;
  clipboard: OriClipboard["entries"];
  history: { open: boolean; undo: string | null; redo: string | null };
  /** The commands the client runs, which `ori-view` offers and no others (`ACTIONS`); every command when absent. */
  handles?: string[];
  config: { favourites: string[]; filter: boolean; todoParent: boolean; viewParent: boolean; notesParent: boolean } | null;
  canStep: { back: boolean; forward: boolean };
  routeLevels: number;
  pickAnchor: string | null;
};

/** One command's answer for the targets: `hint` is the target's current value, `current` marks a tile already chosen, `reason` says why it is unavailable, `icon` is the web's icon name. A plugin's command also has its `group`, its `plugin` and `input` when it asks for a form first; it is run through the server (`/plugins/run`). */
export type CommandAnswer = { id: string; label: string; hint?: string; current?: true; available: boolean; reason?: string; icon?: string; destructive?: boolean; group?: string; plugin?: string; input?: true };

export type RemoveEffect = "delete-link" | "delete-item" | "later" | "clear-schedule" | "clear-reminder" | "unassign" | "unblock" | "set-ready" | "remove-tag";

/** What Remove does to the targets (ORG-04): the rows `/view/remove` takes, each row's effects, a swipe button's short text, whether anything is deleted, and whether Remove differs from Delete. */
export type RemovePlan = {
  rows: Array<{ delete?: string; link?: true; unmatch?: { path: string; query: string } }>;
  effects: RemoveEffect[][];
  short: string;
  deletes: boolean;
  differs: boolean;
};

/** A menu row: a command by `id`, or a named submenu with `children`, or a `slot` the client fills. `label` and `hint` are given for non-commands and where a command keeps its place though it does not apply (`reason`). */
export type MenuEntry = { id?: string; label?: string; hint?: string; icon?: string; slot?: string; reason?: string; divider?: true; expand?: true; children?: MenuEntry[] };

/** A row of a phone sheet or its More list, with its label and hint resolved; `family` is the label with the path of the submenu it came from. */
export type PhoneEntry = { id?: string; label: string; hint?: string; current?: true; destructive?: true; icon?: string; slot?: string; divider?: true; family?: string; children?: PhoneEntry[]; expand?: true; reason?: string };
export type PhoneSheet = { strip: PhoneEntry[]; rows: PhoneEntry[]; more: Array<{ title?: string; actions: PhoneEntry[] }>; pinned: PhoneEntry[] };

export type RowCommands = {
  /** Every command with a rule, for the targets. */
  commands: CommandAnswer[];
  /** The row's menu: a field row's, a selection's when `selection` is set, else one row's; null where it has none. */
  menu: { title: string | null; entries: MenuEntry[] } | null;
  /** The phone sheet of that menu; null where the menu has no sheet. */
  phone: PhoneSheet | null;
  phoneKind: string | null;
  /** The target's commands the menu leaves out to stay short, which command search still lists. */
  unlisted: string[] | null;
  /** What Remove does to the targets; null where it cannot remove them or they are field rows. */
  remove: RemovePlan | null;
  /** What Move does to each target (ORI-213); null where they cannot move. */
  move: MovePlanRow[] | null;
  /** What Delete does to the targets: deletes the item each row is, and only the link on a link row; null where it cannot take them. */
  delete: RemovePlan | null;
  /** What Cut does to the targets: Remove's plan where a query match has a fact to take away, else Delete's; null where it cannot take them. */
  cut: RemovePlan | null;
};

/**
 * What each command offers for the rows with `keys` among the opened page's rows (the selection's rows, or the one row; `header:<path>` stands for the opened item's own row, none for a page or global menu), and the menu and phone sheet they get.
 * `drawer` names the opened item whose drawer's field rows `keys` may name.
 */
export function rowCommands(state: PlacementState, keys: string[], client: CommandsClient, extra: { selection?: boolean; drawer?: string } = {}): RowCommands {
  return JSON.parse(ready().commands(pageOptions(state), JSON.stringify({ keys, client, ...extra }))) as RowCommands;
}

/** Every command with a rule: its name, opposite name, group, web icon and whether it is destructive. */
export function commandsCatalogue(): Array<{ id: string; name: string; opposite: string | null; group: string; icon: string | null; destructive: boolean; aliases: string | null }> {
  ready();
  return JSON.parse(commandCatalogue());
}

/** The phone sheet a menu a client composed itself (a page's header) gets, from its entries with labels resolved. */
export function phoneSheet(kind: string, entries: PhoneEntry[]): PhoneSheet {
  ready();
  return JSON.parse(wasmPhoneMenu(kind, JSON.stringify(entries))) as PhoneSheet;
}

/** The setting a settings form field writes: a display setting, a chip's presence, or one field of a plugin's settings. */
export type SettingTarget = { display: string } | { chips: string } | { integrations: [string, string] };
export type SettingsFormField = {
  key: string;
  label: string;
  description?: string;
  kind: "toggle" | "choice" | "text";
  options?: Array<{ value: string; label: string }>;
  default: unknown;
  /** The stored value, or the default when nothing is stored. */
  value: unknown;
  target: SettingTarget;
};
export type SettingsForm = { sections: Array<{ title: string; fields: SettingsFormField[] }> };
export type SettingChange = { target: SettingTarget; value: unknown };

/** The settings form: the display settings, the chips on rows and each plugin's declared settings, with the value each holds now. */
export function settingsForm(plugins: PluginCommands | null, display: unknown, integrations: unknown): SettingsForm {
  ready();
  return JSON.parse(wasmSettingsForm(JSON.stringify(plugins ?? {}), JSON.stringify(display), JSON.stringify(integrations))) as SettingsForm;
}

/** The `/settings/update` patch for the changes made on the settings form, given the stored display settings. */
export function settingsPatch(changes: SettingChange[], display: unknown): SettingsPatch {
  ready();
  return JSON.parse(wasmSettingsPatch(JSON.stringify(changes), JSON.stringify(display))) as SettingsPatch;
}

export type FieldScope = { base: string; depth: number; away?: boolean };
export type FieldBlock = { rows: FieldBlockRow[]; unset: FieldName[]; names: FieldName[] };

/** The rows of an item's metadata block, for an item the client holds outside a page's rows (the opened item's drawer). */
export function fieldBlock(state: FieldState, item: OriItem, scope: FieldScope): FieldBlock {
  const order = state.queriesByPath[item.path]?.query.frontmatter.order;
  const options = JSON.stringify({
    path: item.path,
    today: todayLocalDate(),
    expandedMetadataFields: keys(state.expandedMetadataFields),
    addingField: state.addingField,
    editingLink: state.editingLink ?? undefined,
    queryErrorsByPath: state.queryErrorsByPath,
    fieldQueryOrder: state.queriesByPath[item.path] ? (Array.isArray(order) ? order.filter((slot) => typeof slot === "string") : []) : undefined,
  });
  const block = JSON.parse(ready().fieldBlock(JSON.stringify(item), options, scope.base, scope.depth, Boolean(scope.away))) as { rows: Raw[]; unset: FieldName[]; names: FieldName[] };
  return { ...block, rows: resolveRows({ itemsByPath: {}, directoriesByPath: {}, queriesByPath: {}, contentByPath: {} }, block.rows, item) as FieldBlockRow[] };
}

let labels: Record<string, string> | null = null;

/** The label of a todo display state, such as "Your move" for review. */
export function stateLabel(state: TodoDisplayState): string {
  ready();
  return (labels ??= JSON.parse(stateLabels()) as Record<string, string>)[state]!;
}

const itemStateCache = new WeakMap<object, { today: string; state: TodoRowState }>();

/** An item's display state outside a page's rows: a todo's state, its agent's state and dimming, a link's signal, and whether a reply is unread. */
export function itemState(item: OriItem): TodoRowState {
  ready();
  const today = todayLocalDate();
  const cached = itemStateCache.get(item);
  if (cached?.today === today) return cached.state;
  const [state] = JSON.parse(itemStates(JSON.stringify([item]), today)) as TodoRowState[];
  itemStateCache.set(item, { today, state: state! });
  return state!;
}

const expandableCache = new WeakMap<object, boolean>();

/** Whether a row for the item reveals contents beneath it, for rows the client makes itself. */
export function itemExpandable(item: OriItem): boolean {
  ready();
  const known = expandableCache.get(item);
  if (known !== undefined) return known;
  const expandable = wasmItemExpandable(JSON.stringify(item));
  expandableCache.set(item, expandable);
  return expandable;
}

/** Where a creation command starts its draft for the rows with `keys`, and the draft's type, text and caret (NEW-04); null where it does not apply. `followRow` is the gutter's Add: a todo draft beside a todo row. */
export type CreationInsertion = { directoryPath: string; relativeTo?: string; position: Position; depth: number; rowKey?: string; type: DraftType; text: string; caret: number };

function creation<T>(state: PlacementState, request: object): T {
  return JSON.parse(ready().creation(pageOptions(state), JSON.stringify(request))) as T;
}

export function creationInsertion(state: PlacementState, command: string, keys: string[], followRow = false): CreationInsertion | null {
  return creation(state, { kind: "insertion", command, keys, followRow });
}

/** Where Enter in the title or name editor of the row `key` continues (NEW-04): where Insert below starts, which for a query result is the query's order, and an expanded todo's first visible child. */
export function renameTarget(state: PlacementState, key: string): { point: InsertionPoint | null; firstChild?: Placement } {
  const target = creation<{ point: InsertionPoint | null; firstChild: Placement | null } | null>(state, { kind: "rename-target", keys: [key] });
  return { point: target?.point ?? null, firstChild: target?.firstChild ?? undefined };
}

/** The type a new row starts as in `directoryPath`: Text, or what its query's `type:` predicate names; a row that starts with text stays Text (NEW-04). */
export function defaultDraftType(state: PlacementState, directoryPath: string, text = ""): DraftType {
  return creation(state, { kind: "default-type", directoryPath, text });
}

/** The view a creation in `directoryPath` happens in: its query and, in a grouped page, the group next to `relativeTo` (QRY-13, LAY-24). */
export function viewContext(state: PlacementState, directoryPath: string, relativeTo?: string): ViewContext | undefined {
  return creation<ViewContext | null>(state, { kind: "view", directoryPath, relativeTo }) ?? undefined;
}

/** One draft event or stateless creation rule (`creation.rs`): `event` names it. */
export function draftRule<T>(request: { event: string } & Record<string, unknown>): T {
  ready();
  return JSON.parse(wasmDraft(JSON.stringify(request))) as T;
}

/** One selection event and the rows and state it applies to (`selection.rs`). */
export function select<T>(request: object): T {
  ready();
  return JSON.parse(wasmSelect(JSON.stringify(request))) as T;
}

/** One event of the pages' in-between rows (`compose.rs`): drafts, the creation queue and edits of existing rows, which the next build places among the rows. */
export function compose<T>(event: { event: string } & Record<string, unknown>): T {
  return JSON.parse(ready().compose(JSON.stringify(event))) as T;
}

export type QuickScheduleAction = "today" | "tomorrow" | "this-weekend" | "next-week" | "later";

/** The schedule a quick schedule action writes over `schedule`, the one rule the web, TUI, service, iOS and desktop share. */
/** How a file's page shows it. */
export type FileViewer = "markdown" | "html" | "code" | "text" | "table" | "json" | "link" | "image" | "pdf" | "audio" | "video" | "font" | "decision" | "none";

/** What a file with this name is: its media type, the type its raw bytes are served with, whether Ori edits it as text, its viewer, the language a code viewer highlights, and how long after the last key an editor saves it. */
export type FileKind = { mediaType: string; servedType: string; text: boolean; viewer: FileViewer; language: string | null; saveAfterMs: number };

const fileKinds = new Map<string, FileKind>();

/** What a file is, from its name or path (`ori-view`'s `file_kind`). */
export function fileKind(name: string): FileKind {
  const dot = name.lastIndexOf(".");
  const extension = dot > name.lastIndexOf("/") + 1 ? name.slice(dot).toLowerCase() : "";
  let kind = fileKinds.get(extension);
  if (!kind) {
    ready();
    kind = JSON.parse(wasmFileKind(name)) as FileKind;
    fileKinds.set(extension, kind);
  }
  return kind;
}

export type TextMergeEdit = { start: number; end: number; text: string };

/** The edits that bring `theirs`, a newer version of `was`, into `mine`, typed over `was`; `both` when they changed the same lines, which the text then has twice (`ori-view`'s `merge`). */
export function mergeText(was: string, mine: string, theirs: string): { edits: TextMergeEdit[]; both: boolean } {
  ready();
  return JSON.parse(wasmMergeText(was, mine, theirs)) as { edits: TextMergeEdit[]; both: boolean };
}

/** A CSV or TSV file's rows of cells (`ori-view`'s `parse_delimited`). */
export function parseDelimited(text: string, delimiter: "," | "\t"): string[][] {
  ready();
  return JSON.parse(wasmParseDelimited(text, delimiter)) as string[][];
}

/** A Markdown document split around its GFM tables (`ori-view`'s `markdown::split_tables`): a table's cells are inline Markdown, one per column in every row. */
export type MarkdownBlock =
  | { kind: "text"; text: string }
  | { kind: "table"; align: ("left" | "center" | "right" | null)[]; header: string[]; rows: string[][] };

export function markdownBlocks(text: string): MarkdownBlock[] {
  ready();
  return JSON.parse(wasmMarkdownBlocks(text)) as MarkdownBlock[];
}

export function quickSchedule(schedule: TodoSchedule | undefined, action: QuickScheduleAction, today: string): TodoSchedule {
  ready();
  const next = JSON.parse(wasmQuickSchedule(JSON.stringify(schedule ?? null), action, today)) as TodoSchedule | null;
  if (!next) throw new Error(`Cannot schedule ${action} from ${today}`);
  return next;
}

/** What a quick schedule tile shows under its name: the weekday, "by <date>", or nothing. */
export function quickScheduleHint(action: QuickScheduleAction, today: string): string {
  ready();
  return wasmQuickScheduleHint(action, today);
}

export type { FieldRow, FieldValueRow };

export type PredictRequest =
  | { kind: "complete"; paths: string[]; completed?: boolean; beat?: boolean }
  | { kind: "status"; paths: string[]; status: string }
  | { kind: "schedule"; paths: string[]; action: "today" | "tomorrow" | "this-weekend" | "next-week" | "later"; today: string }
  | { kind: "rename"; path: string; title: string; field?: "title" | "name" }
  | { kind: "reorder"; hostKind: "listing" | "query"; hostPath: string; paths: string[]; relativeTo?: string; position?: Position }
  | { kind: "move"; paths: string[]; parentPath: string; relativeTo?: string; position?: Position }
  | { kind: "remove"; paths: string[] }
  | { kind: "mark-read"; link: NonNullable<OriItem["link"]> };
/** A mutation's result before the service answers (ASY-01): replaced items, listing orders by path with the entries a listing lacked, query orders, and the rows shown pending or hidden meanwhile. */
export type Prediction = {
  items: Array<{ path: string; item: OriItem }>;
  listings: Array<{ path: string; entries: string[]; added: OriItem[] }>;
  queries: Array<{ path: string; order: string[]; children: string[] }>;
  pending: string[];
  removals: string[];
  placed: string[];
};

/** What `request` is predicted to make of what the store holds, from `ori-view`, which every client asks. */
export function predict(state: ViewState, request: PredictRequest): Prediction {
  syncState(state);
  return JSON.parse(ready().predict(JSON.stringify(request))) as Prediction;
}
