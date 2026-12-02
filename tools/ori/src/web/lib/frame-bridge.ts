import { store } from "./api";
import { designMode } from "./design";
import { focusEntryPath, goToPreviousEntry, openPath, useLocation } from "./location";
import { usePanes } from "./panes";
import { useSheet } from "./sheet";
import { useSidebar } from "./sidebar";

/**
 * The design workbench shows Ori web in a frame beside its iPhone skin and
 * keeps the two in step. Under the design flag, web posts each UI action and
 * page change to its parent frame as `{ source: "ori-web", action, payload }`
 * and applies the same messages sent to it as `{ target: "ori-web", action,
 * payload }`. Actions use the workbench dispatcher's names; rows are named by
 * their entry path. Only UI state crosses: data changes (complete, reorder)
 * reach both sides through the shared workspace. The list is in
 * `design/workbench/README.md`.
 */
type Payload = { path?: string; pane?: string; tab?: string; side?: "right" | "bottom" };

let applying = 0;

function post(action: string, payload: Payload = {}): void {
  if (applying) return;
  window.parent.postMessage({ source: "ori-web", action, payload }, "*");
}

function rowElement(path: string): HTMLElement | null {
  const wrapper = document.querySelector<HTMLElement>(`.row-with-actions[data-entry-path="${CSS.escape(path)}"]`);
  return wrapper?.querySelector<HTMLElement>(".row[data-row-key]") ?? null;
}

function entryPathOf(element: Element | null): string | undefined {
  return element?.closest<HTMLElement>("[data-entry-path]")?.dataset.entryPath;
}

function openRowMenu(path: string): void {
  const row = rowElement(path);
  if (!row) return;
  const box = row.getBoundingClientRect();
  row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }));
}

/** Applies one message from the parent frame through web's own actions. */
async function apply(action: string, payload: Payload): Promise<void> {
  const path = payload.path ?? "";
  const panes = usePanes.getState();
  switch (action) {
    case "navigate":
    case "open row":
      return openPath(path);
    case "back":
      goToPreviousEntry();
      return;
    case "set cursor":
      return focusEntryPath(path);
    case "open row menu":
      return openRowMenu(path);
    case "close row menu":
    case "close command bar":
      return useSheet.getState().close();
    case "open command bar":
      return useSheet.getState().open({ kind: "command" });
    case "toggle expanded": {
      const key = rowElement(path)?.dataset.rowKey;
      if (key) await store.getState().toggleExpand(key, path);
      return;
    }
    case "toggle metadata":
      return store.getState().toggleMetadata(path);
    case "toggle sidebar":
      return useSidebar.getState().toggleOpen();
    case "select tab":
      if (payload.pane && payload.tab) panes.focusTab(payload.pane, payload.tab);
      return;
    case "new tab":
      return panes.openTab(payload.pane);
    case "close tab":
      if (payload.pane && payload.tab) panes.closeTab(payload.pane, payload.tab);
      return;
    case "split":
      return panes.split(payload.side ?? "right");
    case "open to side":
      panes.openToSide();
      return path ? openPath(path) : undefined;
  }
}

export function startFrameBridge(): () => void {
  if (!designMode || window.parent === window) return () => {};
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window.parent) return;
    const data: unknown = event.data;
    if (typeof data !== "object" || data === null || Reflect.get(data, "target") !== "ori-web") return;
    const action = Reflect.get(data, "action");
    const payload = Reflect.get(data, "payload");
    if (typeof action !== "string") return;
    applying++;
    void apply(action, typeof payload === "object" && payload !== null ? payload : {}).finally(() => { applying--; });
  };
  const onFocusIn = (event: FocusEvent) => {
    const path = event.target instanceof Element && event.target.closest(".row[data-row-key]") ? entryPathOf(event.target) : undefined;
    if (path !== undefined) post("set cursor", { path });
  };
  let menuPath: string | undefined;
  const onContextMenu = (event: MouseEvent) => {
    menuPath = event.target instanceof Element ? entryPathOf(event.target.closest(".row[data-row-key]")) : undefined;
  };
  const stopSheet = useSheet.subscribe((state, previous) => {
    const kind = state.sheet?.kind;
    const before = previous.sheet?.kind;
    if (kind === before) return;
    if (before === "command") post("close command bar");
    else if (before === "actions" && menuPath !== undefined) {
      post("close row menu");
      menuPath = undefined;
    }
    if (kind === "command") post("open command bar");
    else if (kind === "actions" && menuPath !== undefined) post("open row menu", { path: menuPath });
  });
  const stopLocation = useLocation.subscribe(() => post("navigate", { path: store.getState().currentPath }));
  const stopStore = store.subscribe((state, previous) => {
    if (state.expandedRows !== previous.expandedRows) {
      const was = new Set(Object.keys(previous.expandedRows));
      const now = new Set(Object.keys(state.expandedRows));
      for (const key of [...now].filter((key) => !was.has(key)).concat([...was].filter((key) => !now.has(key)))) {
        const path = entryPathOf(document.querySelector(`[data-row-key="${CSS.escape(key)}"]`));
        if (path !== undefined) post("toggle expanded", { path });
      }
    }
    if (state.collapsedMetadata !== previous.collapsedMetadata) {
      for (const path of new Set([...Object.keys(state.collapsedMetadata), ...Object.keys(previous.collapsedMetadata)])) {
        if (!state.collapsedMetadata[path] !== !previous.collapsedMetadata[path]) post("toggle metadata", { path });
      }
    }
  });
  const stopSidebar = useSidebar.subscribe((state, previous) => { if (state.open !== previous.open) post("toggle sidebar"); });
  window.addEventListener("message", onMessage);
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("contextmenu", onContextMenu, true);
  post("ready", { path: store.getState().currentPath });
  return () => {
    window.removeEventListener("message", onMessage);
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("contextmenu", onContextMenu, true);
    stopSheet();
    stopLocation();
    stopStore();
    stopSidebar();
  };
}
