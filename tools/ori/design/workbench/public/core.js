// The one shared model both skins render from, and the one dispatcher both skins send named actions to.
import init, { View, resolveDrop } from "/ori_view.js";
import { buildIndex } from "/docs.js";
import { sections, findCommand } from "/commands.js";

await init({ module_or_path: "/ori_view_bg.wasm" });
const view = new View();

/** The component mapping (components.json) and the copied docs' index, shared by the panel and both skins' inspectors. */
export const knowledge = { mapping: { components: {}, scenes: {} }, docs: [], index: null };
const PALETTE = ["#ff375f", "#0a84ff", "#30d158", "#ff9f0a", "#bf5af2", "#64d2ff", "#ffd60a", "#ac8e68", "#5e5ce6", "#ff453a", "#66d4cf", "#e5a00d", "#8944ab", "#32ade6", "#a2845e", "#34c759", "#ff6482", "#7d7aff", "#e0457b", "#30b0c7", "#ff9500", "#5ac8fa", "#af52de", "#0071e3", "#ffcc00", "#8e8e93", "#c2185b"];
export async function reloadKnowledge() {
  const [mapping, docs] = await Promise.all([fetch("/components.json", { cache: "no-store" }).then((r) => r.json()), fetch("/wb/docs").then((r) => r.json())]);
  Object.entries(mapping.components).forEach(([, c], i) => { c.color ??= PALETTE[i % PALETTE.length]; });
  knowledge.mapping = mapping;
  knowledge.docs = docs.files;
  knowledge.index = buildIndex(docs.files);
  emit();
}
export async function saveDoc(path, content) {
  const response = await fetch("/wb/docs/save", { method: "POST", body: JSON.stringify({ path, content }) });
  const json = await response.json();
  if (!json.ok) throw new Error(json.error);
  await reloadKnowledge();
  return json;
}

const today = () => new Date().toLocaleDateString("en-CA");

const state = {
  data: { items: {}, listings: {}, queries: {} },
  rows: [],
  ui: {
    iosHome: false,
    menu: null,
    submenu: null,
    drag: null,
    swipe: null,
    inspector: false,
    component: null,
    toast: null,
    busy: false,
    sidebarHidden: localStorage.getItem("workbench:sidebar:hidden") === "1",
    metadata: JSON.parse(localStorage.getItem("workbench:metadata") ?? "{}"),
  },
  log: [],
};

// ---- The iPhone skin's page --------------------------------------------------
// One tab holds the page, history, cursor and expansions; state.ui.path/history/cursor/expanded and state.rows read and
// write it. Ori web owns desktop tabs and panes; the bridge in host.js keeps this tab on web's focused page.
let nextId = 1;
const newTab = (path, from) => ({ id: `t${nextId++}`, path, history: [], cursor: null, expanded: from ? from.expanded.map((e) => ({ ...e })) : [], rows: [] });
const newPane = (tab) => ({ kind: "pane", id: `p${nextId++}`, tabs: [tab.id], active: tab.id });
/** One tab: the iPhone skin's stack, which follows the page focused in Ori web's frame. */
function demoDesk() {
  const home = newTab("areas/home");
  const pane = newPane(home);
  return { tabs: { [home.id]: home }, root: pane, focus: pane.id };
}
state.desk = demoDesk();
export function panes(node = state.desk.root) { return node.kind === "pane" ? [node] : node.children.flatMap((c) => panes(c)); }
export const paneById = (id) => panes().find((p) => p.id === id);
export const focusedPane = () => paneById(state.desk.focus) ?? panes()[0];
export const focusedTab = () => state.desk.tabs[focusedPane().active];
export const visibleTabs = () => panes().map((p) => state.desk.tabs[p.active]);
for (const field of ["path", "history", "cursor", "expanded"]) Object.defineProperty(state.ui, field, { get: () => focusedTab()[field], set: (value) => { focusedTab()[field] = value; }, enumerable: true });
Object.defineProperty(state, "rows", { get: () => focusedTab().rows, set: (value) => { focusedTab().rows = value; }, enumerable: true });

export const tabLabel = (tab) => tab.path === "" ? "my" : itemLabel(state.data.items[tab.path]) || tab.title || tab.path.split("/").pop();

const listeners = new Set();
export const subscribe = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const emit = () => { for (const fn of listeners) fn(state); };
export const getState = () => state;

const synced = { item: new Map(), listing: new Map(), query: new Map(), content: new Map() };
function sync(kind, record) {
  const known = synced[kind];
  for (const [key, value] of Object.entries(record)) {
    const json = JSON.stringify(value);
    if (known.get(key) !== json) { view.put(kind, key, json); known.set(key, json); }
  }
  for (const key of [...known.keys()]) if (!(key in record)) { view.remove(kind, key); known.delete(key); }
}

function options(extra = {}, tab = focusedTab()) {
  return {
    mode: "page", path: tab.path, scoped: true, todoProperties: false, today: today(),
    expandedRows: tab.expanded.map((e) => e.key), collapsedHeadings: [], revealedCollections: [], revealedFileRows: [],
    collapsedMetadata: [], expandedMetadataFields: [], crossedSymlink: false, selectionActive: false, selectionRowKeys: [], ...extra,
  };
}

const placement = (request) => JSON.parse(view.placement(JSON.stringify(options()), JSON.stringify(request)));

function resolveItem(ref) {
  const { items, listings, queries } = state.data;
  const entry = (host) => listings[host]?.entries.find((e) => e.path === ref.path) ?? queries[host]?.children?.find((e) => e.path === ref.path);
  switch (ref.src) {
    case "store": return items[ref.path];
    case "entry": return listings[ref.host]?.entries.find((e) => e.path === ref.path);
    case "child": return queries[ref.host]?.children?.find((e) => e.path === ref.path);
    case "target": return entry(ref.host)?.target;
    case "result": return queries[ref.host]?.items.find((e) => e.path === ref.path);
    default: return undefined;
  }
}

async function api(path, body) {
  const response = await fetch(path, { method: "POST", body: JSON.stringify(body ?? {}) });
  const json = await response.json();
  if (!response.ok || json.ok === false) throw new Error(json.error ?? response.statusText);
  return json;
}

/** One snapshot for every visible tab, then each tab's rows: a page open in two panes is built from the same data, so both stay live. */
async function reload() {
  const tabs = [...new Set([...visibleTabs(), focusedTab()])];
  const paths = new Set(tabs.flatMap((tab) => [tab.path, ...tab.expanded.map((e) => e.path)]));
  state.data = await api("/wb/snapshot", { paths: [...paths] });
  sync("item", state.data.items);
  sync("listing", state.data.listings);
  sync("query", state.data.queries);
  sync("content", state.data.contents ?? {});
  for (const tab of tabs) {
    const { rows } = JSON.parse(view.rows(JSON.stringify(options({}, tab))));
    for (const row of rows) if (row.item) row.item = resolveItem(row.item);
    tab.rows = rows;
    tab.title = itemLabel(state.data.items[tab.path]) || tab.title;
    if (tab.cursor && !rows.some((r) => r.key === tab.cursor)) tab.cursor = null;
  }
  emit();
}

export const rowByKey = (key) => state.rows.find((r) => r.key === key);
export const pageItem = (tab = focusedTab()) => state.data.items[tab.path];
export const isTodo = (item) => item?.type === "todo";
export const itemLabel = (item) => item?.path === "" ? "my" : item?.title ?? item?.name?.replace(/\.(md|uri)$/, "") ?? "";
/** The item's type as the user sees it (a heading is a text whose content is a heading), and whether it is placed here or a query result. */
export function uiType(row) {
  if (row.kind === "text-item") return row.headingLevel ? "heading" : "text";
  const item = row.item;
  if (!item) return null;
  if (item.entryKind === "symlink") return "symlink";
  if (item.type === "todo" || item.type === "folder") return item.type;
  if (item.type === "uri" || item.link) return "link";
  return "file";
}
/** What an expanded item's contents are: entries (and results) for a folder or todo, a preview for a file, details for a link. */
export const contentsKind = (type) => type === "file" ? "preview" : type === "link" ? "details" : "entries";
/** The page's rows as a tree: each expanded item row owns the deeper rows that follow it, its contents. */
export function contentsTree(rows) {
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.kind === "item" && row.expanded) {
      let j = i + 1;
      while (j < rows.length && rows[j].depth > row.depth) j++;
      out.push({ row, contents: contentsTree(rows.slice(i + 1, j)), kind: contentsKind(uiType(row)) });
      i = j - 1;
    } else out.push({ row });
  }
  return out;
}
/** The opened item's page body: entries (and results when it has a query), or a file's text. */
export function pageContentsKind(tab = focusedTab()) {
  const item = state.data.items[tab.path];
  if (!item) return "entries";
  if (item.frontmatter?.query !== undefined) return "entries and results";
  return item.type === "todo" || item.type === "folder" || item.path === "" ? "entries" : "preview";
}
/** The opened item's metadata drawer (DIS-09): open unless closed, as on the web; iOS shows its Details sheet only once it was opened explicitly. */
export const metadataOpen = (path) => state.ui.metadata[path] !== false;
export const detailsSheetOpen = (path) => state.ui.metadata[path] === true;

const shortDate = (date) => new Date(`${date}T12:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
/** A row's chips (PRE-04), standing (ask for the user) or quiet (hover only on desktop), as the web's useItemChips builds them. */
export function rowChips(row) {
  const item = row.item ?? {};
  const fm = item.frontmatter ?? {};
  const todo = item.type === "todo";
  const done = ["done", "closed"].includes(row.todo?.display);
  const standing = [];
  const quiet = [];
  if (typeof fm.error === "string") standing.push({ kind: "error", label: `Error: ${fm.error}` });
  if (row.reply) standing.push({ kind: "reply", label: "Replied" });
  const by = fm.schedule?.by;
  if (todo && by) {
    const overdue = !done && by < today();
    (overdue ? standing : quiet).push({ kind: overdue ? "overdue" : "schedule", label: by === today() ? "Today" : shortDate(by) });
  }
  if (todo && typeof fm.blocked === "string") quiet.push({ kind: "blocked", label: fm.blocked });
  if (todo && /^https?:/i.test(fm.url ?? "")) quiet.push({ kind: "link", label: "" });
  if (todo && item.assignee) quiet.push({ kind: "agent", label: "" });
  if (row.symlink && !todo && item.targetPath) quiet.push({ kind: "symlink", label: item.targetPath.split("/").slice(-2, -1)[0] ?? "my" });
  if (row.resultParent !== undefined && row.resultParent !== null && !todo) quiet.push({ kind: "parent", label: row.resultParent });
  return { standing, quiet };
}
export const rowAttrs = (row) => `data-type="${uiType(row)}" data-placement="${row.resultOf ? "query result" : "placed here"}"`;
export const rowPath = (row) => row?.item?.path ?? row?.entryPath;
export const openTarget = (row) => row.item?.targetPath ?? row.item?.path;
export const headingText = (raw) => raw.replace(/^#+\s*/, "");
export function routeOf(path) {
  const parts = path ? path.split("/") : [];
  return [{ label: "my", path: "" }, ...parts.map((part, i) => ({ label: part, path: parts.slice(0, i + 1).join("/") }))];
}

function toast(text) {
  state.ui.toast = { text, at: Date.now() };
}

function log(origin, name, detail) {
  state.log.unshift({ origin, name, detail, at: new Date().toLocaleTimeString() });
  state.log.length = Math.min(state.log.length, 40);
}

/** Runs an `ori-view` structure (reorder, move, refused) against the fixture server. */
async function apply(structure, key) {
  if (!structure || structure.kind === "none") return;
  if (structure.kind === "refused") return toast(structure.reason);
  if (structure.kind === "reorder") {
    for (const path of structure.paths) await api("/wb/act", { op: "reorder", hostKind: structure.hostKind, hostPath: structure.hostPath, path, relativeTo: structure.relativeTo, position: structure.position });
  } else if (structure.kind === "move") {
    for (const path of structure.paths) await api("/wb/act", { op: "move", path, parentPath: structure.parentPath, relativeTo: structure.relativeTo, position: structure.position });
    if (structure.expand && !state.ui.expanded.some((e) => e.key === structure.expand.key)) state.ui.expanded.push({ key: structure.expand.key, path: structure.expand.path });
    const moved = structure.paths[0];
    state.ui.pendingCursorPath = `${structure.parentPath}/${moved.split("/").pop()}`;
  } else {
    toast(`${structure.kind} drops are not wired in the prototype`);
  }
  await reload();
  if (state.ui.pendingCursorPath) {
    const row = state.rows.find((r) => rowPath(r) === state.ui.pendingCursorPath);
    if (row) state.ui.cursor = row.key;
    state.ui.pendingCursorPath = null;
  } else if (key && rowByKey(key)) state.ui.cursor = key;
}

function closeTransient() {
  state.ui.menu = null;
  state.ui.submenu = null;
  state.ui.swipe = null;
}

const ACTIONS = {
  async "navigate"({ path }) {
    if (path === state.ui.path && !state.ui.iosHome) return;
    if (!state.ui.iosHome) state.ui.history.push(state.ui.path);
    state.ui.iosHome = false;
    state.ui.path = path;
    state.ui.cursor = null;
    state.ui.expanded = [];
    closeTransient();
    await reload();
  },
  async "back"() {
    closeTransient();
    const previous = state.ui.history.pop();
    if (previous === undefined) { state.ui.iosHome = true; return; }
    state.ui.path = previous;
    state.ui.cursor = null;
    state.ui.expanded = [];
    await reload();
  },
  "show home"() { closeTransient(); state.ui.iosHome = true; },
  "set cursor"({ key }) { state.ui.cursor = key; },
  "follow cursor"({ key }) { state.ui.cursor = key; },
  "move cursor"({ delta }) {
    const keys = state.rows.filter((r) => r.kind !== "filtered").map((r) => r.key);
    const at = keys.indexOf(state.ui.cursor);
    state.ui.cursor = keys[Math.max(0, Math.min(keys.length - 1, at < 0 ? 0 : at + delta))] ?? null;
  },
  async "open row"({ key }) {
    const row = rowByKey(key);
    if (!row?.item) return;
    await ACTIONS.navigate({ path: openTarget(row) });
  },
  "open row menu"({ key }) { state.ui.menu = { key }; state.ui.submenu = null; state.ui.cursor = key; state.ui.swipe = null; },
  "close row menu"() { closeTransient(); },
  "open more commands"() { state.ui.submenu = "more"; },
  "close more commands"() { state.ui.submenu = null; },
  /** Matches Ori web's expansions on this page without logging an action, after web loads or navigates. */
  async "set expanded"({ paths }) {
    const want = new Set(paths);
    const rows = state.rows.filter((r) => r.expandable && want.has(r.entryPath ?? rowPath(r)));
    state.ui.expanded = rows.map((row) => ({ key: row.key, path: row.item?.targetPath ?? rowPath(row) }));
    await reload();
  },
  async "toggle expanded"({ key }) {
    const row = rowByKey(key);
    if (!row) return;
    const at = state.ui.expanded.findIndex((e) => e.key === key);
    if (at >= 0) state.ui.expanded.splice(at, 1);
    else state.ui.expanded.push({ key, path: row.item?.targetPath ?? rowPath(row) });
    await reload();
  },
  async "complete"({ key }) {
    const row = rowByKey(key);
    if (!isTodo(row?.item)) return;
    const done = row.todo?.display === "done";
    await api("/wb/act", { op: "complete", path: row.item.path, completed: !done });
    toast(done ? `Reopened “${itemLabel(row.item)}”` : `Completed “${itemLabel(row.item)}”`);
    closeTransient();
    await reload();
  },
  async "arrange"({ key, kind }) {
    closeTransient();
    const structure = placement({ op: "structure", kind, keys: [key] });
    if (!structure) return toast(`${kind[0].toUpperCase()}${kind.slice(1)} does not apply here`);
    await apply(structure, key);
  },
  "drag start"({ key }) {
    closeTransient();
    const flat = placement({ op: "flat-drag", key });
    if (flat) state.ui.drag = { key, mode: "flat", keys: flat.keys.filter((k) => k !== key), confined: flat.confined, gap: null, depth: 0, target: null };
    else state.ui.drag = { key, mode: "tree", keys: placement({ op: "drag-candidates", key }).map((c) => c.key), candidates: placement({ op: "drag-candidates", key }), gap: null, depth: 0, target: null };
    state.ui.cursor = key;
  },
  "drag over"({ gap, depth, point }) {
    const drag = state.ui.drag;
    if (!drag) return;
    drag.gap = gap;
    drag.point = point;
    if (drag.mode === "tree") {
      drag.target = JSON.parse(resolveDrop(JSON.stringify(drag.candidates), gap, Math.max(0, depth), state.ui.path));
      drag.depth = drag.target.depth;
    } else drag.depth = rowByKey(drag.keys[Math.max(0, gap - 1)])?.depth ?? 0;
  },
  async "drop"() {
    const drag = state.ui.drag;
    state.ui.drag = null;
    if (!drag || drag.gap === null) return;
    const structure = drag.mode === "tree"
      ? placement({ op: "drop", key: drag.key, target: { parentPath: drag.target.parentPath, relativeTo: drag.target.relativeTo, position: drag.target.position } })
      : placement({ op: "flat-drop", key: drag.key, above: drag.keys[drag.gap - 1] ?? null, below: drag.keys[drag.gap] ?? null });
    if (drag.target?.into && !state.ui.expanded.some((e) => e.key === drag.target.into.key)) state.ui.expanded.push({ key: drag.target.into.key, path: drag.target.into.path });
    await apply(structure, drag.key);
  },
  "drag cancel"() { state.ui.drag = null; },
  "swipe row"({ key }) { closeTransient(); state.ui.swipe = key ? { key } : null; },
  "toggle metadata"({ path }) {
    state.ui.metadata[path] = !metadataOpen(path);
    localStorage.setItem("workbench:metadata", JSON.stringify(state.ui.metadata));
  },
  "toggle sidebar"() {
    state.ui.sidebarHidden = !state.ui.sidebarHidden;
    localStorage.setItem("workbench:sidebar:hidden", state.ui.sidebarHidden ? "1" : "0");
  },
  "toggle inspector"() { state.ui.inspector = !state.ui.inspector; },
  "set inspector"({ on }) { state.ui.inspector = on; },
  "open command bar"({ key }) {
    closeTransient();
    state.ui.palette = { query: "", selected: 0, target: key ?? state.ui.cursor ?? null };
  },
  "filter commands"({ query }) { if (state.ui.palette) Object.assign(state.ui.palette, { query, selected: 0 }); },
  "select command"({ index }) { if (state.ui.palette) state.ui.palette.selected = index; },
  "close command bar"() { state.ui.palette = null; },
  "inspect component"({ name, detail }) { state.ui.component = name; state.ui.componentDetail = name ? detail ?? null : null; },
  async "show scene"({ name }) {
    const scene = SCENES[name];
    if (!scene) return toast(`No scene ${name}`);
    closeTransient();
    state.ui.drag = null;
    await scene(`scene · ${name}`);
  },
  "not in prototype"({ label }) { closeTransient(); toast(`${label}: not in this prototype`); },
  async "reset"() {
    state.desk = demoDesk();
    Object.assign(state.ui, { iosHome: false, drag: null });
    closeTransient();
    await api("/wb/reset");
    await reload();
  },
};

const findRow = (label) => state.rows.find((r) => itemLabel(r.item) === label || r.rawText === label);
async function openPage(path, origin) {
  if (state.ui.path !== path || state.ui.iosHome) await (origin ? dispatch("navigate", { path }, origin) : ACTIONS.navigate({ path }));
}
/** States a platform-adaptation row describes, which "show me" puts both skins into (components.json "scenes"). */
/** Each step goes through `dispatch`, so Ori web follows over the bridge; web has no drag message, so "dragging" shows on iOS only. */
const SCENES = {
  "focus": async (o) => { await openPage("areas/home", o); await dispatch("set cursor", { key: findRow("Fix the leaky tap")?.key ?? null }, o); },
  "row-menu": async (o) => { await openPage("areas/home", o); await dispatch("open row menu", { key: findRow("Book the furnace service").key }, o); },
  "expanded": async (o) => { await openPage("areas/home", o); if (!state.ui.expanded.some((e) => e.key === findRow("Fix the leaky tap").key)) await dispatch("toggle expanded", { key: findRow("Fix the leaky tap").key }, o); },
  "dragging": async () => { await openPage("areas/home"); ACTIONS["drag start"]({ key: findRow("Repaint the hallway").key }); ACTIONS["drag over"]({ gap: 1, depth: 0 }); },
  "deep-route": async (o) => { await openPage("areas/home", o); await dispatch("open row", { key: findRow("Fix the leaky tap").key }, o); },
};

const QUIET = new Set(["drag over", "set inspector", "resize", "filter commands", "select command", "set expanded", "follow cursor"]);
const actionListeners = new Set();
/** Called after each dispatched action with its payload, including the row's entry path for row actions; the host bridges these to Ori web. */
export const onAction = (fn) => { actionListeners.add(fn); return () => actionListeners.delete(fn); };
export const rowKeyForPath = (path) => state.rows.find((r) => (r.kind === "item" || r.kind === "text-item") && (r.entryPath ?? rowPath(r)) === path)?.key ?? null;

/** Every interaction on either skin comes through here as a named action; `origin` is the skin and the trigger that sent it. */
export async function dispatch(name, payload = {}, origin = "?") {
  const action = ACTIONS[name];
  if (!action) throw new Error(`Unknown action ${name}`);
  if (!QUIET.has(name)) state.lastAction = { name, kind: payload.kind, key: payload.key, command: payload.command ?? (name === "not in prototype" ? payload.label : undefined), origin, at: Date.now() };
  if (!QUIET.has(name)) log(origin, name, payload.key ? itemLabel(rowByKey(payload.key)?.item) || rowByKey(payload.key)?.rawText : payload.path ?? payload.kind ?? "");
  const row = payload.key ? rowByKey(payload.key) : null;
  const path = row ? row.entryPath ?? rowPath(row) : payload.path;
  try {
    const result = action(payload);
    emit();
    if (result instanceof Promise) { await result; emit(); }
  } catch (error) {
    toast(String(error.message ?? error));
    emit();
  }
  for (const fn of actionListeners) fn(name, { ...payload, path }, origin);
}

/** Data changes made in Ori web (or anywhere else) reach the iPhone skin through the engine's change cursor. */
async function watchChanges() {
  let after;
  const client = `workbench-${Math.random().toString(36).slice(2)}`;
  for (;;) {
    try {
      const response = await fetch("/api/changes/poll", { method: "POST", headers: { "content-type": "application/json", "x-ori-client": client }, body: JSON.stringify(after === undefined ? {} : { after }) });
      const { revision, changed } = await response.json();
      if (after !== undefined && changed && !state.ui.drag) await reload();
      after = revision;
    } catch {}
    await new Promise((done) => setTimeout(done, 600));
  }
}

/** The command bar's sections for its target (the row it opened on, else the page), filtered by its query; both skins list these. */
export function paletteSections(platform) {
  const palette = state.ui.palette;
  if (!palette) return [];
  const row = palette.target ? rowByKey(palette.target) : null;
  const page = { path: state.ui.path };
  return sections({ row, type: row ? uiType(row) : null, page, pageTitle: state.ui.path === "" ? "my" : itemLabel(state.data.items[state.ui.path]) || state.ui.path, query: palette.query, platform });
}
/** Runs a command from the command bar through the dispatcher, named after the command so the last-action line shows it. */
export async function runCommand(id, platform) {
  const command = findCommand(id);
  const row = state.ui.palette?.target ? rowByKey(state.ui.palette.target) : null;
  state.ui.palette = null;
  const origin = `${platform === "ios" ? "iOS" : "desktop"} · command bar${platform === "ios" ? " (More…)" : " (⌘K)"}`;
  if (!command?.run) return dispatch("not in prototype", { label: command?.label ?? id }, origin);
  const [name, payload] = command.run(row, { path: state.ui.path }, focusedTab());
  return dispatch(name, { ...payload, command: command.label }, origin);
}

await reload();
await reloadKnowledge();
void watchChanges();
