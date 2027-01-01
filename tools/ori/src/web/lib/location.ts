import { create } from "zustand";
import { addressFromLocation, addressUrl, legacyAddressUrl } from "../../shared/address";
import type { DirectoryZoom, RouteLevel } from "../../client/types";
import { store } from "./api";
import { bare } from "./bare";
import { activeBackend, hasBackendChoice } from "./backend";
import { commitEditorsBeforeLeave } from "./editor-recovery";
import { noteOpened, recordRecent } from "./recent";
import { entryRowKey } from "../../client/rows";
import { viewReadKey, type ViewRead } from "../../client/store";
import { isDesktop } from "./desktop";
import { MOUNT_ROW_EVENT, rowAtViewportY } from "./row-cursor";
import { commentDirectoryPath, isCommentPath } from "../../client/comments";
import type { Place } from "../../client/actions";

type WebView = "item" | "trash";
type HistoryState = { backend?: string; depth: number; scrollY: number; anchor: { path: string; top: number } | null; focus: string | null; routeLevels: RouteLevel[]; zoomStack: DirectoryZoom[]; view: WebView };
let locationSequence = 0;
let locationTransitionCount = 0;
let lastStableEntry: { state: HistoryState; url: string } | null = null;
export const useLocation = create<{ revision: number; view: WebView }>(() => ({ revision: 0, view: "item" }));

/** A page's address and its saved position, as one entry of a tab's history. */
export type LocationEntry = { url: string; state: unknown };

/** With tabs and panes on, each tab keeps its own Back and Forward, and the browser's history holds only the focused tab's page. */
export type TabHistory = {
  /** Before a navigation: a modified click or key may open it in a new tab or to the side, which moves the focus there. True when it showed another page, so the navigation starts from it. */
  beforeOpen(): Promise<boolean>;
  /** After a navigation away from `leaving` in the focused tab. */
  navigated(leaving: LocationEntry): void;
  back(current: LocationEntry): LocationEntry | null;
  forward(current: LocationEntry): LocationEntry | null;
  canGoBack(): boolean;
};
let tabHistory: TabHistory | null = null;
let restoring: Promise<void> = Promise.resolve();

export function setTabHistory(history: TabHistory | null): void {
  tabHistory = history;
}

/** The focused pane's scroller when panes are on; otherwise the window scrolls. */
function paneScroller(): HTMLElement | null {
  return tabHistory ? document.querySelector<HTMLElement>(".pane.focused .pane-scroll") : null;
}

function scrollY(): number {
  return paneScroller()?.scrollTop ?? window.scrollY;
}

function scrollToY(y: number): void {
  const pane = paneScroller();
  if (pane) pane.scrollTop = y;
  else window.scrollTo(0, y);
}

/** The focused page's entry, with its position saved. */
export function currentEntry(): LocationEntry {
  savePosition();
  return { url: window.location.pathname + window.location.search, state: window.history.state };
}

/** Shows `entry` in the focused tab, as Back would. */
export function showEntry(entry: LocationEntry): void {
  window.history.replaceState(entry.state, "", entry.url);
  window.dispatchEvent(new PopStateEvent("popstate", { state: entry.state }));
}

/** Resolves when the page `showEntry` or the browser's Back last showed has loaded. */
export function shownEntry(): Promise<void> {
  return restoring;
}

export function pathFromLocation(): string {
  return addressFromLocation(window.location.pathname, window.location.search);
}

function physicalRoute(path: string): RouteLevel[] {
  if (isCommentPath(path)) return [...physicalRoute(commentDirectoryPath(path)), { label: "comment", path, crossedSymlink: false }];
  const parts = path.split("/").filter(Boolean);
  return parts.map((label, index) => ({ label, path: parts.slice(0, index + 1).join("/"), crossedSymlink: false }));
}

function urlForView(): string {
  if (useLocation.getState().view === "trash") return "/?view=trash";
  const state = store.getState();
  const params = new URLSearchParams();
  const heading = state.zoomStack.at(-1);
  if (heading) params.set("section", heading.entryPath);
  const url = addressUrl(state.currentPath, params);
  return bare ? `${url}${url.includes("?") ? "&" : "?"}bare` : url;
}

function parseAnchor(value: unknown): HistoryState["anchor"] {
  const path = typeof value === "object" && value !== null ? Reflect.get(value, "path") : undefined;
  const top = typeof value === "object" && value !== null ? Reflect.get(value, "top") : undefined;
  return typeof path === "string" && typeof top === "number" ? { path, top } : null;
}

/** The entry rows of the list, placeholders included. */
function entryWrappers(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(".row-with-actions[data-entry-path]"));
}

/** Mounts `row` if it is a placeholder, so that it has its real content and focusable row. */
function mountRow(row: HTMLElement): void {
  if (row.classList.contains("row-unmounted")) row.dispatchEvent(new Event(MOUNT_ROW_EVENT, { bubbles: true }));
}

function historyState(value: unknown = window.history.state): HistoryState {
  const read = (key: string): unknown => typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
  if (hasBackendChoice && read("backend") !== activeBackend.url) value = null;
  const route = read("routeLevels");
  const zoom = read("zoomStack");
  const view = read("view");
  return {
    backend: hasBackendChoice ? activeBackend.url : undefined,
    depth: typeof read("depth") === "number" ? Number(read("depth")) : 0,
    scrollY: typeof read("scrollY") === "number" ? Number(read("scrollY")) : 0,
    anchor: parseAnchor(read("anchor")),
    focus: typeof read("focus") === "string" ? String(read("focus")) : null,
    routeLevels: Array.isArray(route) ? route.filter((level): level is RouteLevel => typeof level === "object" && level !== null && typeof level.path === "string" && typeof level.label === "string" && typeof level.crossedSymlink === "boolean") : [],
    zoomStack: Array.isArray(zoom) ? zoom.filter((scope): scope is DirectoryZoom => typeof scope === "object" && scope !== null && typeof scope.directoryPath === "string" && typeof scope.entryPath === "string" && typeof scope.level === "number" && typeof scope.text === "string") : [],
    view: view === "item" || view === "trash" ? view : new URLSearchParams(window.location.search).get("view") === "trash" ? "trash" : "item",
  };
}

const lastLocationKey = `ori:last-location:${activeBackend.url}`;

function rememberLocation(): void {
  // The next plain Ori window resumes here, and it has its bars.
  if (bare) return;
  try { localStorage.setItem(lastLocationKey, window.location.pathname + window.location.search); } catch {}
}

const lastReadKey = `ori:last-read:${activeBackend.url}`;
const viewReads: ViewRead[] = ["query", "directory", "content:raw", "content:parsed"];

function rememberRead(): void {
  const { currentPath, itemsByPath } = store.getState();
  const item = itemsByPath[currentPath];
  if (!item) return;
  try { localStorage.setItem(lastReadKey, JSON.stringify({ path: currentPath, read: viewReadKey(item) })); } catch {}
}

/** What `path` read as when it was last opened. A wrong guess only costs one request. */
function lastRead(path: string): ViewRead | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(lastReadKey) ?? "null");
    return saved?.path === path ? viewReads.find((read) => read === saved.read) : undefined;
  } catch {
    return undefined;
  }
}

let resumedLastLocation: boolean | null = null;

function resumeLastLocation(): boolean {
  if (resumedLastLocation !== null) return resumedLastLocation;
  resumedLastLocation = false;
  if (window.location.pathname !== "/" || window.location.search) return false;
  let saved: string | null = null;
  try { saved = localStorage.getItem(lastLocationKey); } catch {}
  if (!saved || saved === "/") return false;
  const url = new URL(saved.startsWith("/") ? saved : `/?${saved}`, window.location.origin);
  window.history.replaceState(window.history.state, "", legacyAddressUrl(url.pathname, url.search) ?? url.pathname + url.search);
  resumedLastLocation = true;
  return true;
}

function publish(): void {
  const current = historyState();
  if (current.view === "item") {
    rememberLocation();
    rememberRead();
  }
  lastStableEntry = { state: current, url: window.location.href };
  useLocation.setState((state) => ({ revision: state.revision + 1, view: current.view }));
}

function savePosition(): void {
  const focus = document.activeElement?.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey ?? null;
  const first = rowAtViewportY(0);
  const anchor = first ? { path: first.dataset.entryPath!, top: first.getBoundingClientRect().top } : null;
  const state = { ...historyState(), scrollY: scrollY(), anchor, focus };
  window.history.replaceState(state, "");
  lastStableEntry = { state, url: window.location.href };
}

async function navigate(action: (isCurrent: () => boolean) => void | Promise<void>, replace = false): Promise<boolean> {
  let sequence = ++locationSequence;
  locationTransitionCount++;
  try {
    if (!await commitEditorsBeforeLeave() || sequence !== locationSequence) return false;
    if (tabHistory && await tabHistory.beforeOpen()) sequence = ++locationSequence;
    const isCurrent = () => sequence === locationSequence;
    const previous = historyState();
    const before = store.getState();
    const beforeView = useLocation.getState().view;
    const beforePath = before.currentPath;
    const beforeZoom = before.zoomStack.map((scope) => scope.entryPath).join("\u0000");
    const beforeRoute = before.routeLevels.map((level) => `${level.path}:${level.crossedSymlink}`).join("\u0000");
    savePosition();
    const leaving: LocationEntry = { url: window.location.pathname + window.location.search, state: window.history.state };
    await action(isCurrent);
    if (!isCurrent()) return false;
    const state = store.getState();
    const afterView = useLocation.getState().view;
    const afterZoom = state.zoomStack.map((scope) => scope.entryPath).join("\u0000");
    const afterRoute = state.routeLevels.map((level) => `${level.path}:${level.crossedSymlink}`).join("\u0000");
    if (beforePath === state.currentPath && beforeZoom === afterZoom && beforeRoute === afterRoute && beforeView === afterView) return true;
    const next: HistoryState = { backend: previous.backend, depth: previous.depth + (replace ? 0 : 1), scrollY: 0, anchor: null, focus: null, routeLevels: state.routeLevels, zoomStack: state.zoomStack, view: afterView };
    if (tabHistory) {
      if (!replace) tabHistory.navigated(leaving);
      window.history.replaceState({ ...next, depth: previous.depth }, "", urlForView());
    } else if (replace) window.history.replaceState(next, "", urlForView());
    else window.history.pushState(next, "", urlForView());
    publish();
    scrollToY(0);
    return true;
  } finally {
    locationTransitionCount--;
  }
}

export async function openPath(path: string, options?: { symlinkPath?: string; physical?: boolean }): Promise<void> {
  if (path === store.getState().currentPath && store.getState().zoomStack.length === 0 && useLocation.getState().view === "item" && !options?.physical && !options?.symlinkPath) return;
  await navigate(async (isCurrent) => {
    const current = store.getState();
    if (options?.symlinkPath && path === current.currentPath && current.zoomStack.length === 0) {
      store.setState({ routeLevels: routeThroughSymlink(current.routeLevels, current.currentPath, options.symlinkPath, path) });
      useLocation.setState({ view: "item" });
      return;
    }
    if (options?.physical) {
      if (path === store.getState().currentPath && store.getState().zoomStack.length === 0) {
        store.setState({ routeLevels: physicalRoute(path), zoomStack: [] });
        return;
      }
      store.setState({ routeLevels: [], zoomStack: [] });
      await store.getState().open(path);
      if (!isCurrent()) return;
      store.setState({ routeLevels: physicalRoute(store.getState().currentPath), zoomStack: [] });
      useLocation.setState({ view: "item" });
      return;
    }
    await store.getState().open(path, options);
    if (isCurrent() && store.getState().currentPath === path) {
      useLocation.setState({ view: "item" });
      recordRecent(path);
      noteOpened(path);
    }
  });
}

export async function openTrashView(): Promise<void> {
  await navigate(async (isCurrent) => {
    const trash = await store.getState().loadTrash();
    if (!trash || !isCurrent()) return;
    store.getState().clearRowSelection();
    useLocation.setState({ view: "trash" });
  });
}

export async function navigateWith(action: () => void | Promise<void>): Promise<void> {
  await navigate(() => action());
}

export async function replacePath(path: string): Promise<void> {
  await navigate(async (isCurrent) => {
    await store.getState().open(path);
    if (isCurrent() && store.getState().currentPath === path) useLocation.setState({ view: "item" });
  }, true);
}

export async function openSection(directoryPath: string, entryPath: string): Promise<void> {
  await navigate(() => store.getState().openHeading({ directoryPath, entryPath }));
}

export async function zoomSection(scope: DirectoryZoom): Promise<void> {
  await navigate(() => {
    const state = store.getState();
    return scope.directoryPath === state.currentPath ? state.zoomIn(scope) : state.openHeading({ ...scope, route: "projection" });
  });
}

export async function openZoomScopes(scopes: DirectoryZoom[], focusPath?: string): Promise<void> {
  const navigated = await navigate(() => {
    store.getState().clearRowSelection();
    store.setState({ zoomStack: scopes });
  });
  if (navigated && focusPath) focusEntryPath(focusPath);
}

export async function openRouteSegment(path: string, focusEntry?: string): Promise<void> {
  const navigated = await navigate(async (isCurrent) => {
    const route = historyState().routeLevels;
    const routeIndex = path === "" ? -1 : route.findIndex((level) => level.path === path);
    const nextRoute = routeIndex < 0 ? physicalRoute(path) : route.slice(0, routeIndex + 1);
    await store.getState().open(path);
    if (!isCurrent()) return;
    store.setState({ routeLevels: nextRoute });
    useLocation.setState({ view: "item" });
  });
  if (navigated && focusEntry) focusEntryPath(focusEntry);
}

export function focusEntryPath(path: string): void {
  requestAnimationFrame(() => {
    const placeholder = entryWrappers().find((element) => element.dataset.entryPath === path);
    if (placeholder) mountRow(placeholder);
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    const keyedRow = Array.from(document.querySelectorAll<HTMLElement>("[data-row-key]"))
      .find((element) => element.dataset.rowKey === entryRowKey(parent, path));
    const row = keyedRow?.closest<HTMLElement>(".row-with-actions, .row, .section-title")
      ?? Array.from(document.querySelectorAll<HTMLElement>("[data-entry-path]"))
        .find((element) => element.dataset.entryPath === path);
    const target = row?.classList.contains("text-item") || (keyedRow && isDesktop()) ? keyedRow ?? row
      : row?.querySelector<HTMLElement>(".item-main, textarea, input")
        ?? row?.querySelector<HTMLElement>(".text-item")
        ?? row?.querySelector<HTMLElement>("[data-row-key]");
    const rowKey = keyedRow?.dataset.rowKey ?? row?.dataset.rowKey ?? row?.querySelector<HTMLElement>("[data-row-key]")?.dataset.rowKey;
    if (rowKey) {
      const state = { ...historyState(), focus: rowKey };
      window.history.replaceState(state, "");
      lastStableEntry = { state, url: window.location.href };
    }
    row?.scrollIntoView({ block: "center" });
    if (target?.dataset.rowKey !== undefined) target.tabIndex = -1;
    target?.focus({ preventScroll: true });
  });
}

/** Takes the view to a shared command's place, in the browser's history. */
export async function goTo(place: Place, options?: { replace?: boolean }): Promise<void> {
  switch (place.kind) {
    case "item":
      if (options?.replace) {
        await replacePath(place.path);
        if (place.focus) focusEntryPath(place.focus);
        return;
      }
      return openPath(place.path, place.physical ? { physical: true } : place.via ? { symlinkPath: place.via } : undefined);
    case "section":
      return openSection(place.directoryPath, place.entryPath);
    case "zoom":
      return zoomSection(place.scope);
    case "parent":
      return goUp();
    case "reveal":
      return revealInFolder(place.path);
  }
}

export function canGoBack(): boolean {
  return tabHistory ? tabHistory.canGoBack() : historyState().depth > 0;
}

/** Back, where the session has an earlier entry. */
export function goToPreviousEntry(): boolean {
  if (tabHistory) {
    const entry = tabHistory.back(currentEntry());
    if (entry) showEntry(entry);
    return entry !== null;
  }
  if (historyState().depth === 0) return false;
  window.history.back();
  return true;
}

export function goForward(): void {
  if (tabHistory) {
    const entry = tabHistory.forward(currentEntry());
    if (entry) showEntry(entry);
    return;
  }
  window.history.forward();
}

export function goUp(): void {
  let focusPath: string | undefined;
  void navigate(async () => {
    const before = store.getState();
    const scope = before.zoomStack.at(-1);
    if (scope) {
      focusPath = scope.entryPath;
      store.getState().zoomOut();
      return;
    }
    if (before.currentPath || before.routeLevels.length > 0) {
      const last = before.routeLevels.at(-1);
      const parentPath = before.routeLevels.at(-2)?.path ?? "";
      focusPath = last ? routeEntryPath(parentPath, last) : before.currentPath;
      await store.getState().goParent();
    }
  }).then((navigated) => { if (navigated && focusPath) focusEntryPath(focusPath); });
}

function routeThroughSymlink(route: RouteLevel[], currentPath: string, symlinkPath: string, targetPath: string): RouteLevel[] {
  const placement = symlinkPath.split("/").filter(Boolean);
  const current = currentPath.split("/").filter(Boolean);
  const levels = [...route];
  let index = 0;
  while (index < current.length && placement[index] === current[index]) index++;
  if (index === current.length) {
    for (; index < placement.length - 1; index++) {
      levels.push({ label: placement[index]!, path: placement.slice(0, index + 1).join("/"), crossedSymlink: false });
    }
    levels.push({ label: placement.at(-1)!, path: targetPath, crossedSymlink: true });
    return levels;
  }
  return physicalRoute(symlinkPath).map((level, levelIndex, all) => ({
    ...level,
    crossedSymlink: levelIndex === all.length - 1,
    path: levelIndex === all.length - 1 ? targetPath : level.path,
  }));
}

export function revealInFolder(path: string): void {
  const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  void openPath(parent, { physical: true }).then(() => focusEntryPath(path));
}

function routeEntryPath(parentPath: string, level: RouteLevel): string {
  if (!level.crossedSymlink) return level.path;
  return store.getState().directoriesByPath[parentPath]?.entries.find((entry) => entry.target?.path === level.path || entry.name === level.label)?.path ?? level.path;
}

let hydration: Promise<void> | null = null;
/** Whether the first page is one the browser or Ori came back to, rather than one the user went to. */
let cameBack = false;

/** Starts loading the workspace and the opened view, so the requests overlap the rest of the page's startup. */
export function beginHydration(): Promise<void> {
  hydration ??= (() => {
    const legacyUrl = legacyAddressUrl(window.location.pathname, window.location.search);
    if (legacyUrl) window.history.replaceState(window.history.state, "", legacyUrl + window.location.hash);
    const resumed = resumeLastLocation();
    cameBack = resumed || (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type !== "navigate";
    const path = pathFromLocation();
    return store.getState().hydrate({ path, explicit: !resumed, read: lastRead(path) });
  })();
  return hydration;
}

export function startLocationSync(): () => void {
  window.history.scrollRestoration = "manual";
  void beginHydration();
  lastStableEntry = { state: historyState(), url: window.location.href };
  const restorePosition = (saved: HistoryState, sequence: number) => requestAnimationFrame(() => {
    if (sequence !== locationSequence) return;
    const anchor = saved.anchor ? entryWrappers().find((element) => element.dataset.entryPath === saved.anchor!.path) : undefined;
    if (anchor && saved.anchor) {
      mountRow(anchor);
      scrollToY(scrollY() + anchor.getBoundingClientRect().top - saved.anchor.top);
    } else scrollToY(saved.scrollY);
    if (!saved.focus) return;
    const row = Array.from(document.querySelectorAll<HTMLElement>("[data-row-key]")).find((element) => element.dataset.rowKey === saved.focus);
    focusRow(row ?? null);
  });
  const restore = async (hydrate = false) => {
    const wasTransitioning = locationTransitionCount > 0;
    const sequence = ++locationSequence;
    const isCurrent = () => sequence === locationSequence;
    locationTransitionCount++;
    const saved = historyState();
    const path = pathFromLocation();
    const section = new URLSearchParams(window.location.search).get("section");
    const stable = lastStableEntry;
    try {
      if (hydrate) useLocation.setState({ view: saved.view });
      const current = store.getState();
      const sameCurrentView = !hydrate && !wasTransitioning && path === current.currentPath && section === (current.zoomStack.at(-1)?.entryPath ?? null)
        && saved.view === useLocation.getState().view && sameRoutes(saved.routeLevels, current.routeLevels) && sameZooms(saved.zoomStack, current.zoomStack);
      if (sameCurrentView) {
        window.history.replaceState({ ...saved, routeLevels: current.routeLevels, zoomStack: current.zoomStack }, "", urlForView());
        publish();
        restorePosition(saved, sequence);
        return;
      }

      if (!await commitEditorsBeforeLeave() || !isCurrent()) {
        if (!isCurrent()) return;
        if (stable && saved.depth < stable.state.depth) window.history.forward();
        else if (stable && saved.depth > stable.state.depth) window.history.back();
        else if (stable) {
          window.history.replaceState(stable.state, "", stable.url);
          publish();
          restorePosition(stable.state, sequence);
        }
        return;
      }

      if (hydrate) await beginHydration();
      if (!isCurrent()) return;
      if (saved.view === "trash") {
        await store.getState().loadTrash();
        if (!isCurrent()) return;
        useLocation.setState({ view: "trash" });
      } else {
        if (!hydrate) await store.getState().open(path);
        if (!isCurrent()) return;
        if (hydrate && !cameBack && store.getState().itemsByPath[path]) noteOpened(path);
        if (section) await store.getState().openHeading({ directoryPath: path, entryPath: section });
        if (!isCurrent()) return;
        if (saved.routeLevels.length) store.setState({ routeLevels: saved.routeLevels });
        if (section && saved.zoomStack.at(-1)?.entryPath === section) store.setState({ zoomStack: saved.zoomStack });
        useLocation.setState({ view: "item" });
      }
      window.history.replaceState({ ...saved, routeLevels: store.getState().routeLevels, zoomStack: store.getState().zoomStack, view: saved.view }, "", urlForView());
      publish();
      restorePosition(saved, sequence);
    } finally {
      locationTransitionCount--;
    }
  };
  void restore(true);
  const onPopState = () => { restoring = restore(); };
  window.addEventListener("popstate", onPopState);
  const unsubscribe = store.subscribe((state, previous) => {
    const left = previous.zoomStack.at(-1);
    if (locationTransitionCount === 0 && state.currentPath === previous.currentPath && left && state.zoomStack.at(-1)?.entryPath !== left.entryPath && pathFromLocation() === state.currentPath) {
      // The section's heading stopped being one or went away, so the store fell back to the enclosing scope (NAV-08).
      window.history.replaceState({ ...historyState(), routeLevels: state.routeLevels, zoomStack: state.zoomStack }, "", urlForView());
      publish();
      focusEntryPath(left.entryPath);
      return;
    }
    if (locationTransitionCount > 0 || state.currentPath === previous.currentPath) return;
    if (state.currentPath !== pathFromLocation()) {
      window.history.replaceState({ ...historyState(), routeLevels: state.routeLevels, zoomStack: state.zoomStack }, "", urlForView());
      publish();
    }
  });
  return () => {
    locationSequence++;
    window.removeEventListener("popstate", onPopState);
    unsubscribe();
  };
}

function sameRoutes(left: RouteLevel[], right: RouteLevel[]): boolean {
  return left.length === right.length && left.every((level, index) => {
    const other = right[index];
    return other !== undefined && level.path === other.path && level.label === other.label && level.crossedSymlink === other.crossedSymlink;
  });
}

function sameZooms(left: DirectoryZoom[], right: DirectoryZoom[]): boolean {
  return left.length === right.length && left.every((scope, index) => {
    const other = right[index];
    return other !== undefined && scope.directoryPath === other.directoryPath && scope.entryPath === other.entryPath && scope.level === other.level && scope.text === other.text;
  });
}

function focusRow(row: HTMLElement | null): void {
  if (!row) return;
  const target = isDesktop() ? row : row.querySelector<HTMLElement>(".item-main, textarea, input")
    ?? (row.classList.contains("text-item") ? row : null);
  if (!target) return;
  if (target.dataset.rowKey !== undefined) target.tabIndex = -1;
  target.focus({ preventScroll: true });
}
