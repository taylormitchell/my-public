// The one client core every skin draws from: the committed ori-view wasm builds the page's rows and screen tree from the
// engine's data, one shared UI state holds what the user did, and `dispatch` runs a node's typed Action once for every skin.
import init, { View } from "./ori_view.js";
import { buildIndex } from "./docs.js";

export const API = "/api/workbench";

await init({ module_or_path: "./ori_view_bg.wasm" });
const view = new View();

const PALETTE = ["#ff375f", "#0a84ff", "#30d158", "#ff9f0a", "#bf5af2", "#64d2ff", "#ffd60a", "#ac8e68", "#5e5ce6", "#ff453a", "#66d4cf", "#e5a00d", "#8944ab", "#32ade6", "#a2845e", "#34c759", "#ff6482", "#7d7aff", "#e0457b", "#30b0c7"];
export const knowledge = { mapping: { components: {}, scenes: {} }, docs: [], index: null };
export const componentId = (name) => name.toLowerCase().replaceAll(" ", "-");
export async function reloadKnowledge() {
  const [mapping, docs] = await Promise.all([fetch("./components.json", { cache: "no-store" }).then((r) => r.json()), fetch(`${API}/wb/docs`).then((r) => r.json())]);
  Object.entries(mapping.components).forEach(([, c], i) => { c.color ??= PALETTE[i % PALETTE.length]; });
  knowledge.mapping = mapping;
  knowledge.docs = docs.files;
  knowledge.index = buildIndex(docs.files);
}
export async function saveDoc(path, content) {
  const response = await fetch(`${API}/wb/docs/save`, { method: "POST", body: JSON.stringify({ path, content }) });
  const json = await response.json();
  if (!json.ok) throw new Error(json.error);
  await reloadKnowledge();
  return json;
}
export const colorOf = (id) => Object.entries(knowledge.mapping.components).find(([name]) => componentId(name) === id)?.[1].color ?? "#8e8e93";

const today = () => new Date().toLocaleDateString("en-CA");
export const CLIENTS = { pointer: { platform: "desktop", input: "pointer" }, touch: { platform: "ios", input: "touch" } };

/** Everything the user changed: the page, history, expansions, folds, drawers, the row cursor and an open row menu. */
const ui = { path: "areas/home", history: [], expanded: [], folded: [], revealed: [], flipped: {}, cursor: null, menu: null, toast: null, log: [] };
export const model = { ui, data: { items: {}, listings: {}, queries: {}, contents: {} }, item: null, rows: [], byKey: new Map(), screens: { pointer: null, touch: null } };

const listeners = new Set();
export const subscribe = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const emit = () => { for (const fn of listeners) fn(model); };

const synced = { item: new Map(), listing: new Map(), query: new Map(), content: new Map() };
function sync(kind, record) {
  const known = synced[kind];
  for (const [key, value] of Object.entries(record)) {
    const json = JSON.stringify(value);
    if (known.get(key) !== json) { view.put(kind, key, json); known.set(key, json); }
  }
  for (const key of [...known.keys()]) if (!(key in record)) { view.remove(kind, key); known.delete(key); }
}

const options = () => ({
  mode: "page", path: ui.path, scoped: true, todoProperties: false, today: today(),
  expandedRows: ui.expanded.map((e) => e.key), collapsedHeadings: ui.folded, revealedCollections: ui.revealed, revealedFileRows: [],
  collapsedMetadata: [], expandedMetadataFields: [], crossedSymlink: false, selectionActive: false, selectionRowKeys: [],
});

function resolveItem(ref) {
  const { items, listings, queries } = model.data;
  const entry = (host) => listings[host]?.entries.find((e) => e.path === ref.path) ?? queries[host]?.children?.find((e) => e.path === ref.path);
  switch (ref.src) {
    case "store": return items[ref.path];
    case "entry": return listings[ref.host]?.entries.find((e) => e.path === ref.path);
    case "child": return queries[ref.host]?.children?.find((e) => e.path === ref.path);
    case "target": return entry(ref.host)?.target;
    case "result": return queries[ref.host]?.items.find((e) => e.path === ref.path);
  }
}

async function api(path, body) {
  const response = await fetch(`${API}${path}`, { method: "POST", body: JSON.stringify(body ?? {}) });
  const json = await response.json();
  if (!response.ok || json.ok === false) throw new Error(json.error ?? response.statusText);
  return json;
}

/** One snapshot of the page and its expanded rows, then the page's screen once per input kind: pointer for the macOS app and web desktop, touch for web phone and iOS. */
async function reload() {
  model.data = await api("/wb/snapshot", { paths: [ui.path, ...ui.expanded.map((e) => e.path)] });
  sync("item", model.data.items);
  sync("listing", model.data.listings);
  sync("query", model.data.queries);
  sync("content", model.data.contents ?? {});
  for (const input of ["pointer", "touch"]) {
    const request = { client: CLIENTS[input], ui: { metadataFlipped: !!ui.flipped[ui.path] } };
    const answer = JSON.parse(view.screen(JSON.stringify(options()), JSON.stringify(request)));
    for (const row of answer.rows) if (row.item) row.item = resolveItem(row.item);
    model.screens[input] = answer.screen;
    if (input === "pointer") model.rows = answer.rows;
  }
  model.byKey = new Map(model.rows.map((row) => [row.key, row]));
  model.item = model.data.items[ui.path];
  if (ui.cursor && !model.byKey.has(ui.cursor)) ui.cursor = null;
  emit();
}

const toggle = (list, value) => { const at = list.indexOf(value); if (at >= 0) list.splice(at, 1); else list.push(value); };
const say = (text) => { ui.toast = text; emit(); setTimeout(() => { if (ui.toast === text) { ui.toast = null; emit(); } }, 2400); };
const rowPath = (row) => row?.item?.path ?? row?.entryPath;

const OFF_MENU = /^(nav\.|index\.|workspace\.|help\.|view\.refresh|view\.zoom)/;
export function commandsFor(key) {
  const client = CLIENTS.pointer;
  return JSON.parse(view.commands(JSON.stringify(options()), JSON.stringify({ keys: [key], client }))).commands.filter((c) => c.available && !OFF_MENU.test(c.id)).slice(0, 12);
}

/** Runs one node's typed Action (`screen-types.ts`): data changes go to the engine, UI changes to the shared state; every skin redraws from the result. */
export async function dispatch(action, from = "") {
  ui.log.unshift({ action, from });
  ui.log.length = Math.min(ui.log.length, 30);
  try {
    switch (action.kind) {
      case "complete-todo": {
        const row = model.rows.find((r) => rowPath(r) === action.path) ?? { item: model.item, todo: model.item && { display: model.item.frontmatter?.status } };
        const done = ["done", "closed"].includes(row.todo?.display);
        await api("/wb/act", { op: "complete", path: action.path, completed: !done });
        return reload();
      }
      case "open-item":
        ui.history.push(ui.path); ui.path = action.path; ui.expanded = []; ui.folded = []; ui.revealed = []; ui.cursor = null; ui.menu = null;
        return reload();
      case "expand": {
        const row = model.byKey.get(action.key);
        const at = ui.expanded.findIndex((e) => e.key === action.key);
        if (at >= 0) ui.expanded.splice(at, 1); else ui.expanded.push({ key: action.key, path: row.item?.targetPath ?? rowPath(row) });
        return reload();
      }
      case "fold-section": case "collapse-group": toggle(ui.folded, action.key); return reload();
      case "reveal-filtered": toggle(ui.revealed, action.collection); return reload();
      case "toggle-metadata": ui.flipped[ui.path] = !ui.flipped[ui.path]; return reload();
      case "command": {
        const key = ui.menu?.key;
        ui.menu = null;
        const row = model.byKey.get(key);
        if (action.id === "item.open" && row) return dispatch({ kind: "open-item", path: row.item?.targetPath ?? rowPath(row) });
        say(`${action.label}: not wired in the workbench`);
        return emit();
      }
      case "row-menu": ui.cursor = action.key; ui.menu = { key: action.key, from, commands: commandsFor(action.key) }; return emit();
      default: say(`${action.kind}: editing is not in the workbench`);
    }
  } catch (error) { say(String(error.message ?? error)); }
}

export function back() { const previous = ui.history.pop(); if (previous !== undefined) { ui.path = previous; ui.expanded = []; ui.folded = []; ui.revealed = []; return reload(); } }
export const setCursor = (key) => { ui.cursor = key; ui.menu = null; emit(); };
export const closeMenu = () => { ui.menu = null; emit(); };
export const goto = (path) => dispatch({ kind: "open-item", path }, "host");
export async function resetData() { await api("/wb/reset"); ui.expanded = []; ui.folded = []; ui.revealed = []; ui.history = []; ui.cursor = null; ui.menu = null; await reload(); }
export const note = say;

/** Data changes made in any skin (or anywhere else) reach the others through the engine's change cursor. */
async function watchChanges() {
  let after;
  const client = `workbench-${Math.random().toString(36).slice(2)}`;
  for (;;) {
    try {
      const response = await fetch(`${API}/changes/poll`, { method: "POST", headers: { "content-type": "application/json", "x-ori-client": client }, body: JSON.stringify(after === undefined ? {} : { after }) });
      const { revision, changed } = await response.json();
      if (after !== undefined && changed) await reload();
      after = revision;
    } catch {}
    await new Promise((done) => setTimeout(done, 600));
  }
}

await reload();
await reloadKnowledge();
void watchChanges();
