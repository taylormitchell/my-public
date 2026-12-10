import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useOriStore } from "../../../client/store";
import { store } from "../../lib/api";
import { activeTab, entryPath, findPane, intendOpen, startPanes, tabLabel, usePanes, type Edge, type Pane, type PaneNode, type Split, type Tab } from "../../lib/panes";
import { ItemPage } from "../../pages/ItemPage";
import { PaneMirror } from "../../lib/pane-mirror";
import { Icon } from "../ui/Icon";
import { TopBar } from "./TopBar";
import { openSearch } from "./actions";
import { openPathActions } from "../../lib/actions";

const LivePage = createContext<ReactNode>(null);

export function PaneTree({ live }: { live: ReactNode }) {
  const root = usePanes((state) => state.root);
  return <LivePage.Provider value={live}><PaneNodeView node={root} /></LivePage.Provider>;
}

function PaneNodeView({ node }: { node: PaneNode }) {
  return node.kind === "pane" ? <PaneView pane={node} /> : <SplitView split={node} />;
}

function SplitView({ split }: { split: Split }) {
  const element = useRef<HTMLDivElement>(null);
  const resize = (index: number) => (event: ReactPointerEvent) => {
    const box = element.current?.getBoundingClientRect();
    if (!box) return;
    event.preventDefault();
    const row = split.axis === "row";
    const start = split.sizes.slice();
    const origin = row ? event.clientX : event.clientY;
    const length = row ? box.width : box.height;
    const move = (moved: PointerEvent) => {
      const delta = ((row ? moved.clientX : moved.clientY) - origin) / length;
      const pair = start[index]! + start[index + 1]!;
      const first = Math.min(pair - 0.08, Math.max(0.08, start[index]! + delta));
      const sizes = start.slice();
      sizes[index] = first;
      sizes[index + 1] = pair - first;
      usePanes.getState().resize(split.id, sizes);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div ref={element} className="pane-split" data-axis={split.axis}>
      {split.children.map((child, index) => (
        <div key={child.id} className="pane-cell" style={{ flex: `${split.sizes[index]} 1 0` }}>
          {index ? <div className="pane-divider" data-component="pane-divider" role="separator" aria-orientation={split.axis === "row" ? "vertical" : "horizontal"} onPointerDown={resize(index - 1)} /> : null}
          <PaneNodeView node={child} />
        </div>
      ))}
    </div>
  );
}

function PaneView({ pane }: { pane: Pane }) {
  const focused = usePanes((state) => state.focused === pane.id);
  const live = useContext(LivePage);
  const tab = activeTab(pane);
  return (
    <section
      className={`pane${focused ? " focused" : ""}`}
      data-component="pane"
      data-pane-id={pane.id}
      aria-label={tabLabel(tab.entry)}
      onPointerDownCapture={(event) => {
        if (!focused && !(event.target instanceof Element && event.target.closest(".tab-strip"))) usePanes.getState().focusTab(pane.id, pane.active);
      }}
    >
      <TabStrip pane={pane} />
      {focused ? (
        <div className="pane-scroll">
          <TopBar />
          {live}
        </div>
      ) : <MirroredPage key={tab.id} tab={tab} />}
    </section>
  );
}

function TabStrip({ pane }: { pane: Pane }) {
  useOriStore((state) => state.itemsByPath);
  return (
    <div className="tab-strip" role="tablist" data-pane-id={pane.id}>
      {pane.tabs.map((tab) => (
        <TabView key={tab.id} pane={pane} tab={tab} active={tab.id === pane.active} />
      ))}
      <button type="button" className="tab-add" aria-label="New tab" title="New tab (Ctrl+T)" onClick={() => usePanes.getState().openTab(pane.id)}>
        <Icon name="plus" size={14} />
      </button>
    </div>
  );
}

function TabView({ pane, tab, active }: { pane: Pane; tab: Tab; active: boolean }) {
  const label = tabLabel(tab.entry);
  const path = entryPath(tab.entry);
  return (
    <div
      className={`tab${active ? " active" : ""}`}
      role="tab"
      aria-selected={active}
      data-component="tab"
      data-action="select"
      data-tab-id={tab.id}
      title={label}
      onPointerDown={(event) => startTabDrag(event, pane, tab)}
      onAuxClick={(event) => { if (event.button === 1) usePanes.getState().closeTab(pane.id, tab.id); }}
      onContextMenu={path === null ? undefined : (event) => { event.preventDefault(); openPathActions(path, label); }}
    >
      <span className="tab-label">{label}</span>
      <button type="button" className="tab-close" aria-label={`Close ${label}`} onPointerDown={(event) => event.stopPropagation()} onClick={() => usePanes.getState().closeTab(pane.id, tab.id)}>
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

/** Where a dragged tab would land: a place in a strip, or a pane's edge or middle. */
function dropTarget(x: number, y: number): { pane: string; target: { index: number } | { edge: Edge }; box: DOMRect } | null {
  const element = document.elementFromPoint(x, y);
  const strip = element?.closest<HTMLElement>(".tab-strip");
  if (strip?.dataset.paneId) {
    const tabs = Array.from(strip.querySelectorAll<HTMLElement>(".tab"));
    const index = tabs.filter((tab) => tab.getBoundingClientRect().left + tab.offsetWidth / 2 < x).length;
    return { pane: strip.dataset.paneId, target: { index }, box: strip.getBoundingClientRect() };
  }
  const pane = element?.closest<HTMLElement>(".pane");
  if (!pane?.dataset.paneId) return null;
  const box = pane.getBoundingClientRect();
  const fx = (x - box.left) / box.width;
  const fy = (y - box.top) / box.height;
  const edges: Array<[Edge, number]> = [["left", fx], ["right", 1 - fx], ["top", fy], ["bottom", 1 - fy]];
  const [edge, distance] = edges.reduce((best, next) => (next[1] < best[1] ? next : best));
  if (distance > 0.25) return { pane: pane.dataset.paneId, target: { index: Infinity }, box };
  const half = edge === "left" ? new DOMRect(box.left, box.top, box.width / 2, box.height)
    : edge === "right" ? new DOMRect(box.left + box.width / 2, box.top, box.width / 2, box.height)
    : edge === "top" ? new DOMRect(box.left, box.top, box.width, box.height / 2)
    : new DOMRect(box.left, box.top + box.height / 2, box.width, box.height / 2);
  return { pane: pane.dataset.paneId, target: { edge }, box: half };
}

function startTabDrag(event: ReactPointerEvent, pane: Pane, tab: Tab) {
  if (event.button !== 0) return;
  const startX = event.clientX;
  const startY = event.clientY;
  let ghost: HTMLElement | null = null;
  let zone: HTMLElement | null = null;
  const move = (moved: PointerEvent) => {
    if (!ghost && Math.hypot(moved.clientX - startX, moved.clientY - startY) < 5) return;
    if (!ghost) {
      ghost = document.createElement("div");
      ghost.className = "tab-ghost";
      ghost.textContent = tabLabel(tab.entry);
      zone = document.createElement("div");
      zone.className = "pane-dropzone";
      document.body.append(ghost, zone);
      document.body.classList.add("dragging-tab");
    }
    ghost.style.transform = `translate(${moved.clientX + 8}px, ${moved.clientY + 8}px)`;
    const target = dropTarget(moved.clientX, moved.clientY);
    zone!.hidden = !target;
    if (target) Object.assign(zone!.style, { left: `${target.box.left}px`, top: `${target.box.top}px`, width: `${target.box.width}px`, height: `${target.box.height}px` });
  };
  const up = (released: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    document.body.classList.remove("dragging-tab");
    ghost?.remove();
    zone?.remove();
    if (!ghost) {
      usePanes.getState().focusTab(pane.id, tab.id);
      return;
    }
    const target = dropTarget(released.clientX, released.clientY);
    if (target) usePanes.getState().moveTab(pane.id, tab.id, target.pane, target.target);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

/**
 * An unfocused pane's page, drawn by the same components from the same store
 * inside a shadow root, so the focused page's lookups never find its rows and
 * it takes no input until a click focuses the pane.
 */
function MirroredPage({ tab }: { tab: Tab }) {
  const host = useRef<HTMLDivElement>(null);
  const [mount, setMount] = useState<HTMLElement | null>(null);
  const path = entryPath(tab.entry);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    shadow.replaceChildren(...Array.from(document.head.querySelectorAll('link[rel="stylesheet"], style'), (node) => node.cloneNode(true)));
    const container = document.createElement("div");
    shadow.append(container);
    setMount(container);
    return () => shadow.replaceChildren();
  }, []);
  useEffect(() => {
    if (path !== null) void store.getState().loadPage(path).catch(() => undefined);
  }, [path]);
  const page = path === null ? <p className="page-note">Trash</p> : <ItemPage path={path} />;
  return (
    <div ref={host} className="pane-scroll mirror" inert>
      {mount ? createPortal(
        <PaneMirror.Provider value={true}>
          <div className="app desktop mirror-app">
            <header className="topbar mirror-topbar"><nav className="crumbs"><span className="crumb current">{tabLabel(tab.entry)}</span></nav></header>
            <main className="page in-pane">{page}</main>
          </div>
        </PaneMirror.Provider>,
        mount,
      ) : null}
    </div>
  );
}

/**
 * The tab and pane keys, and modified clicks that open in a new tab or to the
 * side. Browsers keep Cmd-T, Cmd-W and Cmd-1 to 9 for their own tabs, so the
 * tab keys use Control on every platform.
 */
export function usePaneInput(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const panes = usePanes.getState();
      const control = event.ctrlKey && !event.metaKey && !event.altKey;
      const key = event.key.toLowerCase();
      let handled = true;
      if (control && !event.shiftKey && key === "t") {
        panes.openTab();
        openSearch();
      } else if (control && !event.shiftKey && key === "w") {
        panes.closeTab(panes.focused, activeTab(findPane(panes.root, panes.focused)!).id);
      } else if ((event.ctrlKey || event.metaKey) && !event.altKey && event.code === "Backslash") {
        panes.split(event.shiftKey ? "bottom" : "right");
      } else if (control && event.shiftKey && (event.code === "BracketLeft" || event.code === "BracketRight")) {
        panes.cycleTab(event.code === "BracketLeft" ? -1 : 1);
      } else if (control && !event.shiftKey && /^Digit[1-9]$/.test(event.code)) {
        panes.selectTab(event.code === "Digit9" ? -1 : Number(event.code.slice(5)) - 1);
      } else {
        handled = false;
        if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key === "Enter") intendOpen("side");
      }
      if (handled) event.preventDefault();
    };
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0) return;
      if (event.metaKey || event.ctrlKey) intendOpen("tab");
      else if (event.altKey) intendOpen("side");
    };
    const onAuxClick = (event: MouseEvent) => {
      if (event.button !== 1 || !(event.target instanceof Element) || event.target.closest(".tab")) return;
      const opener = event.target.closest<HTMLElement>("button, a, [role='treeitem']");
      if (!opener) return;
      event.preventDefault();
      intendOpen("tab");
      opener.click();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("auxclick", onAuxClick, true);
    const stop = startPanes();
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("auxclick", onAuxClick, true);
      stop();
    };
  }, []);
}
