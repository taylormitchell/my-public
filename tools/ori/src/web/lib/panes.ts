import { create } from "zustand";
import { addressFromLocation } from "../../shared/address";
import { displayTitle } from "../../client/types";
import { store } from "./api";
import { activeBackend } from "./backend";
import { designMode } from "./design";
import { isDesktop } from "./desktop";
import { currentEntry, setTabHistory, shownEntry, showEntry, useLocation, type LocationEntry } from "./location";

/**
 * Tabs and split panes on web desktop, behind the design flag. The window is a
 * tree of resizable splits whose leaves are panes; each pane holds tabs, and
 * each tab has its own page and its own Back and Forward. The focused pane's
 * active tab is the page the store and the address show; the other panes show
 * their active tab's page from the same store, so a page open twice stays the
 * same in both.
 */
export type Tab = { id: string; entry: LocationEntry; back: LocationEntry[]; forward: LocationEntry[] };
export type Pane = { kind: "pane"; id: string; tabs: Tab[]; active: string };
export type Split = { kind: "split"; id: string; axis: "row" | "column"; children: PaneNode[]; sizes: number[] };
export type PaneNode = Pane | Split;
export type Edge = "left" | "right" | "top" | "bottom";
type Layout = { root: PaneNode; focused: string };

export const panesEnabled = designMode && isDesktop();

const HISTORY_LIMIT = 50;
const OPEN_INTENT_MS = 1000;
const storageKey = `ori:panes:${activeBackend.url}`;
let lastId = 0;
const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(lastId++).toString(36)}`;

function locationEntry(): LocationEntry {
  return { url: window.location.pathname + window.location.search, state: window.history.state };
}

function newTab(entry: LocationEntry): Tab {
  return { id: newId("t"), entry, back: [], forward: [] };
}

function newPane(tab: Tab): Pane {
  return { kind: "pane", id: newId("p"), tabs: [tab], active: tab.id };
}

export function allPanes(node: PaneNode): Pane[] {
  return node.kind === "pane" ? [node] : node.children.flatMap(allPanes);
}

export function findPane(root: PaneNode, id: string): Pane | undefined {
  return allPanes(root).find((pane) => pane.id === id);
}

export function activeTab(pane: Pane): Tab {
  return pane.tabs.find((tab) => tab.id === pane.active) ?? pane.tabs[0]!;
}

function replacePane(node: PaneNode, id: string, next: (pane: Pane) => PaneNode | null): PaneNode | null {
  if (node.kind === "pane") return node.id === id ? next(node) : node;
  const children: PaneNode[] = [];
  const sizes: number[] = [];
  node.children.forEach((child, index) => {
    const replaced = replacePane(child, id, next);
    if (!replaced) return;
    if (replaced.kind === "split" && replaced.axis === node.axis) {
      replaced.children.forEach((grandchild, inner) => {
        children.push(grandchild);
        sizes.push(node.sizes[index]! * replaced.sizes[inner]!);
      });
    } else {
      children.push(replaced);
      sizes.push(node.sizes[index]!);
    }
  });
  if (!children.length) return null;
  if (children.length === 1) return children[0]!;
  const total = sizes.reduce((sum, size) => sum + size, 0);
  return { ...node, children, sizes: sizes.map((size) => size / total) };
}

/** `pane` with `added` beside it on `edge`. */
function splitAt(root: PaneNode, paneId: string, edge: Edge, added: Pane): PaneNode {
  const axis = edge === "left" || edge === "right" ? "row" : "column";
  return replacePane(root, paneId, (pane) => ({
    kind: "split",
    id: newId("s"),
    axis,
    children: edge === "left" || edge === "top" ? [added, pane] : [pane, added],
    sizes: [0.5, 0.5],
  }))!;
}

/** The page a tab shows, as a workspace path, or null for Trash. */
export function entryPath(entry: LocationEntry): string | null {
  const url = new URL(entry.url, window.location.origin);
  if (url.searchParams.get("view") === "trash") return null;
  return addressFromLocation(url.pathname, url.search);
}

export function tabLabel(entry: LocationEntry): string {
  const path = entryPath(entry);
  if (path === null) return "Trash";
  const state = store.getState();
  const item = state.itemsByPath[path];
  if (item) return displayTitle(item);
  return path.split("/").at(-1) || (state.config?.workspaceRoot?.split("/").filter(Boolean).at(-1) ?? "Workspace");
}

function restored(): Layout {
  const here = locationEntry();
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as Layout | null;
    const focused = saved && findPane(saved.root, saved.focused);
    if (saved && focused) {
      // The address is the focused tab's page, so a link opened from elsewhere lands in it.
      const tab = activeTab(focused);
      if (tab.entry.url !== here.url) tab.entry = here;
      return saved;
    }
  } catch {}
  const pane = newPane(newTab(here));
  return { root: pane, focused: pane.id };
}

let openIntent: { kind: "tab" | "side"; at: number } | null = null;
/** Set by a just-opened tab or side pane, whose first navigation must not count as Back. */
let freshTab = false;

/** A modified click or key just before a navigation opens it in a new tab or to the side. */
export function intendOpen(kind: "tab" | "side"): void {
  openIntent = { kind, at: Date.now() };
}

export const usePanes = create<Layout & {
  focusTab(paneId: string, tabId: string): void;
  openTab(paneId?: string, options?: { index?: number }): void;
  closeTab(paneId: string, tabId: string): void;
  split(edge: Edge): void;
  /** Focuses the pane after the focused one, or splits one off; true when it is new, so that its first page is not a step Back. */
  openToSide(): boolean;
  cycleTab(step: number): void;
  selectTab(index: number): void;
  moveTab(fromPane: string, tabId: string, toPane: string, target: { index: number } | { edge: Edge }): void;
  resize(splitId: string, sizes: number[]): void;
}>((set, get) => {
  /** Keeps the focused tab's current page and position before the focus moves. */
  const saveFocused = (): Layout => {
    const { root, focused } = get();
    const pane = findPane(root, focused);
    if (pane) activeTab(pane).entry = currentEntry();
    return { root, focused };
  };
  const commit = (root: PaneNode, focused: string) => set({ root: structuredClone(root), focused });
  return {
    ...(panesEnabled ? restored() : { root: newPane(newTab(locationEntry())), focused: "" }),

    focusTab: (paneId, tabId) => {
      const { root, focused } = saveFocused();
      const pane = findPane(root, paneId);
      const tab = pane?.tabs.find((candidate) => candidate.id === tabId);
      if (!pane || !tab) return;
      const changed = focused !== paneId || pane.active !== tabId;
      pane.active = tabId;
      commit(root, paneId);
      if (changed) showEntry(tab.entry);
    },

    openTab: (paneId, options) => {
      const { root, focused } = saveFocused();
      const pane = findPane(root, paneId ?? focused);
      if (!pane) return;
      const tab = newTab(structuredClone(locationEntry()));
      const index = options?.index ?? pane.tabs.findIndex((candidate) => candidate.id === pane.active) + 1;
      pane.tabs.splice(index, 0, tab);
      pane.active = tab.id;
      commit(root, pane.id);
    },

    closeTab: (paneId, tabId) => {
      const { root, focused } = saveFocused();
      const pane = findPane(root, paneId);
      if (!pane) return;
      const index = pane.tabs.findIndex((tab) => tab.id === tabId);
      if (index < 0) return;
      if (pane.tabs.length === 1 && allPanes(root).length === 1) return;
      pane.tabs.splice(index, 1);
      if (pane.active === tabId && pane.tabs.length) pane.active = pane.tabs[Math.min(index, pane.tabs.length - 1)]!.id;
      const next = pane.tabs.length ? root : replacePane(root, paneId, () => null)!;
      const nextFocus = findPane(next, focused) ?? allPanes(next)[0]!;
      commit(next, nextFocus.id);
      if (focused === paneId) showEntry(activeTab(nextFocus).entry);
    },

    split: (edge) => {
      const { root, focused } = saveFocused();
      const added = newPane(newTab(structuredClone(locationEntry())));
      commit(splitAt(root, focused, edge, added), added.id);
    },

    openToSide: () => {
      const { root, focused } = saveFocused();
      const panes = allPanes(root);
      const beside = panes[panes.findIndex((pane) => pane.id === focused) + 1];
      if (beside) {
        commit(root, beside.id);
        showEntry(activeTab(beside).entry);
        return false;
      }
      const added = newPane(newTab(structuredClone(locationEntry())));
      commit(splitAt(root, focused, "right", added), added.id);
      return true;
    },

    cycleTab: (step) => {
      const pane = findPane(get().root, get().focused);
      if (!pane || pane.tabs.length < 2) return;
      const index = pane.tabs.findIndex((tab) => tab.id === pane.active);
      get().focusTab(pane.id, pane.tabs[(index + step + pane.tabs.length) % pane.tabs.length]!.id);
    },

    selectTab: (index) => {
      const pane = findPane(get().root, get().focused);
      const tab = pane && (index < 0 ? pane.tabs.at(-1) : pane.tabs[index]);
      if (pane && tab) get().focusTab(pane.id, tab.id);
    },

    moveTab: (fromPane, tabId, toPane, target) => {
      const { root, focused } = saveFocused();
      const source = findPane(root, fromPane);
      const tab = source?.tabs.find((candidate) => candidate.id === tabId);
      if (!source || !tab) return;
      if ("edge" in target && fromPane === toPane && source.tabs.length === 1) return;
      const index = source.tabs.indexOf(tab);
      source.tabs.splice(index, 1);
      if (source.active === tabId && source.tabs.length) source.active = source.tabs[Math.min(index, source.tabs.length - 1)]!.id;
      let next = root;
      let destination: Pane;
      if ("edge" in target) {
        destination = newPane(tab);
        next = splitAt(next, toPane, target.edge, destination);
      } else {
        destination = findPane(next, toPane)!;
        const at = fromPane === toPane && target.index > index ? target.index - 1 : target.index;
        destination.tabs.splice(Math.min(at, destination.tabs.length), 0, tab);
        destination.active = tab.id;
      }
      if (!source.tabs.length) next = replacePane(next, fromPane, () => null)!;
      commit(next, destination.id);
      if (focused !== destination.id || fromPane !== toPane) showEntry(tab.entry);
    },

    resize: (splitId, sizes) => {
      const root = structuredClone(get().root);
      const visit = (node: PaneNode): void => {
        if (node.kind === "pane") return;
        if (node.id === splitId) node.sizes = sizes;
        node.children.forEach(visit);
      };
      visit(root);
      set({ root });
    },
  };
});

/** Whether the focused tab has an earlier page (`back`) or a later one, for the toolbar's Back and Forward. */
export function useFocusedHistory(side: "back" | "forward"): boolean {
  return usePanes((state) => {
    const pane = findPane(state.root, state.focused);
    return (pane ? activeTab(pane)[side].length : 0) > 0;
  });
}

/** Wires the tabs into navigation: each tab's Back and Forward, and the address following the focused tab. */
export function startPanes(): () => void {
  if (!panesEnabled) return () => {};
  const focusedTab = (): Tab | undefined => {
    const { root, focused } = usePanes.getState();
    const pane = findPane(root, focused);
    return pane && activeTab(pane);
  };
  const update = (change: (tab: Tab) => void) => {
    const { root, focused } = usePanes.getState();
    const next = structuredClone(root);
    const pane = findPane(next, focused);
    if (!pane) return;
    change(activeTab(pane));
    usePanes.setState({ root: next });
  };
  setTabHistory({
    beforeOpen: async () => {
      const intent = openIntent;
      openIntent = null;
      if (!intent || Date.now() - intent.at > OPEN_INTENT_MS) return false;
      if (intent.kind === "tab") {
        freshTab = true;
        usePanes.getState().openTab();
        return false;
      }
      freshTab = usePanes.getState().openToSide();
      if (freshTab) return false;
      await shownEntry();
      return true;
    },
    navigated: (leaving) => {
      if (freshTab) {
        freshTab = false;
        return;
      }
      update((tab) => {
        tab.back = [...tab.back, leaving].slice(-HISTORY_LIMIT);
        tab.forward = [];
      });
    },
    back: (current) => {
      const entry = focusedTab()?.back.at(-1) ?? null;
      if (entry) update((tab) => {
        tab.back = tab.back.slice(0, -1);
        tab.forward = [current, ...tab.forward];
      });
      return entry;
    },
    forward: (current) => {
      const entry = focusedTab()?.forward[0] ?? null;
      if (entry) update((tab) => {
        tab.forward = tab.forward.slice(1);
        tab.back = [...tab.back, current];
      });
      return entry;
    },
    canGoBack: () => (focusedTab()?.back.length ?? 0) > 0,
  });
  const followAddress = useLocation.subscribe(() => update((tab) => { tab.entry = locationEntry(); }));
  const save = usePanes.subscribe(({ root, focused }) => {
    try { localStorage.setItem(storageKey, JSON.stringify({ root, focused })); } catch {}
  });
  return () => {
    setTabHistory(null);
    followAddress();
    save();
  };
}
