import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { useOriStore } from "../../../client/store";
import { displayTitle, type OriItem } from "../../../client/types";
import { store } from "../../lib/api";
import { variantPath } from "../../lib/components";
import { runRowAction } from "../../lib/actions";
import { placeFavourite, removeFavourite, shiftFavourite } from "../../lib/favourites";
import { pageRow } from "../../lib/row-actions";
import { openPath, openTrashView, useLocation } from "../../lib/location";
import { focusRowCursor } from "../../lib/row-cursor";
import { groups, useSheet } from "../../lib/sheet";
import { SIDEBAR_SHORTCUT, takeTreeFocusRequest, useSidebar } from "../../lib/sidebar";
import { Icon } from "../ui/Icon";
import { ItemShape } from "../ui/ItemShape";
import { isMac, useDesktop } from "../../lib/desktop";
import { openSearch, useAddTextItem } from "./actions";

const SEARCH_HINT = isMac() ? "⌘K" : "Ctrl K";

const NO_FAVOURITES: string[] = [];

const IsCurrent = createContext<(path: string, symlinkTarget: string | null) => boolean>(() => false);

function symlinkTargetOf(item: OriItem | undefined): string | null {
  return item?.entryKind === "symlink" ? item.targetPath : null;
}

function lastSegment(path: string): string {
  return path.split("/").at(-1) ?? path;
}

export function Sidebar() {
  const currentPath = useOriStore((state) => state.currentPath);
  const trash = useLocation((state) => state.view === "trash");
  const toggleOpen = useSidebar((state) => state.toggleOpen);
  const setDrawer = useSidebar((state) => state.setDrawer);
  const desktop = useDesktop();
  const setTreeFocus = useSidebar((state) => state.setTreeFocus);
  useSidebar((state) => state.treeFocus);
  const tree = useRef<HTMLDivElement>(null);
  const addTextItem = useAddTextItem();
  const route = useOriStore((state) => state.routeLevels.at(-1)?.path ?? state.currentPath);
  const [scrolled, setScrolled] = useState(false);
  const isCurrent = (path: string, symlinkTarget: string | null) => !trash && (path === route || (symlinkTarget !== null && symlinkTarget === currentPath && route === currentPath));

  useEffect(() => {
    setTreeFocus(null);
  }, [currentPath, setTreeFocus]);

  useEffect(() => {
    const stop = tree.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]');
    if (!stop) {
      const start = tree.current?.querySelector<HTMLElement>('[role="treeitem"][aria-current="page"]') ?? tree.current?.querySelector<HTMLElement>('[role="treeitem"]');
      if (start?.dataset.key) setTreeFocus(start.dataset.key);
    } else if (takeTreeFocusRequest()) {
      stop.focus();
    }
  });

  return (
    <nav className="sidebar" aria-label="Sidebar">
      <div className="sidebar-header">
        {desktop ? (
          <button type="button" className="sidebar-icon-button" data-component="sidebar-toggle" data-action="toggle" aria-label="Collapse sidebar" title={`Collapse sidebar (${SIDEBAR_SHORTCUT.hint})`} onClick={toggleOpen}>
            <Icon name="sidebar" size={16} />
          </button>
        ) : (
          <button type="button" className="sidebar-icon-button" aria-label="Close sidebar" onClick={() => setDrawer(false)}>
            <Icon name="sidebar" size={20} />
          </button>
        )}
      </div>
      <div className="sidebar-actions">
        <button type="button" className="sidebar-action" data-component="item-search" data-action="search" onClick={openSearch}>
          <Icon name="search" size={16} />
          <span className="sidebar-label">Search</span>
          <kbd className="sidebar-hint">{SEARCH_HINT}</kbd>
        </button>
        <button type="button" className="sidebar-action" data-component="draft" data-action={addTextItem ? "create" : undefined} disabled={!addTextItem} title={addTextItem ? undefined : "Open a folder or todo to add items"} onClick={addTextItem ?? undefined}>
          <Icon name="plus" size={16} />
          <span className="sidebar-label">New item</span>
        </button>
      </div>
      <IsCurrent.Provider value={isCurrent}>
      <div
        ref={tree}
        className={`sidebar-scroll${scrolled ? " scrolled" : ""}`}
        role="tree"
        aria-label="Files"
        onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
        onKeyDown={(event) => treeKeyDown(event, tree.current)}
      >
        <Favourites />
      </div>
      </IsCurrent.Provider>
      <div className="sidebar-footer">
        <button type="button" className={`sidebar-action${trash ? " current" : ""}`} aria-current={trash ? "page" : undefined} onClick={() => void openTrashView()}>
          <Icon name="trash" size={16} />
          <span className="sidebar-label">Trash</span>
        </button>
        <button type="button" className="sidebar-action" onClick={() => useSheet.getState().open({ kind: "settings" })}>
          <Icon name="settings" size={16} />
          <span className="sidebar-label">Settings</span>
        </button>
      </div>
    </nav>
  );
}

/** A phone's sidebar: a drawer over the page that closes once something in it is chosen. */
export function SidebarDrawer() {
  const close = () => useSidebar.getState().setDrawer(false);
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  return (
    <div className="sidebar-drawer">
      <div className="sidebar-drawer-backdrop" onClick={close} />
      <div className="sidebar-drawer-panel" onClick={(event) => { if (event.target instanceof Element && event.target.closest("button, [role='treeitem']")) close(); }}>
        <Sidebar />
      </div>
    </div>
  );
}

let suppressClick = false;

type Drop = { path: string; line: { left: number; top: number; width: number } };

// PA-37: web desktop lists favourites in the sidebar and edits them by menus, hover, drag, and keys; web phone only adds and removes; iOS lists them on Home and reorders and removes them in Edit Favourites (handles, the delete control, or a swipe). Why: ORI-60. Reason: a phone's sidebar is a drawer over the page.
function Favourites() {
  const favourites = useOriStore((state) => state.config?.favourites) ?? NO_FAVOURITES;
  const list = useRef<HTMLUListElement>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const startDrag = (path: string, event: PointerEvent) => {
    if (event.button !== 0 || event.pointerType !== "mouse" || (event.target instanceof Element && event.target.closest("button"))) return;
    const startY = event.clientY;
    let moved = false;
    let gap = 0;
    const move = (next: globalThis.PointerEvent) => {
      const rows = Array.from(list.current?.children ?? []);
      if (!rows.length || (!moved && Math.abs(next.clientY - startY) < 5)) return;
      moved = true;
      gap = rows.filter((row) => next.clientY > row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2).length;
      const bounds = list.current!.getBoundingClientRect();
      const edge = gap < rows.length ? rows[gap]!.getBoundingClientRect().top : rows[rows.length - 1]!.getBoundingClientRect().bottom;
      setDrop({ path, line: { left: bounds.left, top: edge - 1, width: bounds.width } });
    };
    const finish = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      setDrop(null);
      if (!moved) return;
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      const from = favourites.indexOf(path);
      void placeFavourite(path, gap > from ? gap - 1 : gap);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };
  return (
    <section role="none">
      <h2 className="sidebar-heading" aria-hidden="true">Favourites</h2>
      <ul ref={list} className="sidebar-list" data-component="favourites" role="group" aria-label="Favourites">
        {favourites.map((path) => <FavouriteRow key={path} path={path} dragging={drop?.path === path} onPointerDown={(event) => startDrag(path, event)} />)}
      </ul>
      {favourites.length ? null : <p className="sidebar-empty" role="none">Right-click an item to add it</p>}
      {drop ? <div className="drop-indicator" style={drop.line} /> : null}
    </section>
  );
}

function FavouriteRow({ path, dragging, onPointerDown }: { path: string; dragging: boolean; onPointerDown(event: PointerEvent): void }) {
  const item = useOriStore((state) => state.itemsByPath[path]);
  const symlinkTarget = symlinkTargetOf(item);
  const target = useOriStore((state) => symlinkTarget === null ? undefined : state.itemsByPath[symlinkTarget]);
  const [missing, setMissing] = useState(false);
  const key = `fav:${path}`;
  const tabStop = useSidebar((state) => state.treeFocus === key);
  const setTreeFocus = useSidebar((state) => state.setTreeFocus);
  const current = useContext(IsCurrent)(path, symlinkTarget);
  const shown = target ?? item;
  const label = shown && !missing ? displayTitle(shown) : lastSegment(path);
  useEffect(() => {
    if (item) {
      setMissing(false);
      return;
    }
    let live = true;
    void store.getState().loadItems([path]).then((failed) => { if (live) setMissing(failed.length > 0); });
    return () => { live = false; };
  }, [path, item]);
  useEffect(() => {
    if (symlinkTarget !== null && !target) void store.getState().loadItems([symlinkTarget]);
  }, [symlinkTarget, target]);
  useEffect(() => () => {
    if (useSidebar.getState().treeFocus === key) setTreeFocus(null);
  }, [key, setTreeFocus]);
  const open = () => {
    if (suppressClick || !shown || missing) return;
    if (symlinkTarget !== null && target) void openPath(target.path, { symlinkPath: path });
    else void runRowAction("item.open", [pageRow(shown)]);
  };
  const menu = (event: MouseEvent) => {
    event.preventDefault();
    const order = store.getState().config?.favourites ?? NO_FAVOURITES;
    const index = order.indexOf(path);
    useSheet.getState().open({
      kind: "actions",
      title: label,
      actions: groups(
        shown && !missing ? [{ label: "Open", icon: "open", run: open }] : [],
        [
          ...(index > 0 ? [{ label: "Move up", run: () => shiftFavourite(path, -1) }] : []),
          ...(index < order.length - 1 ? [{ label: "Move down", run: () => shiftFavourite(path, 1) }] : []),
        ],
        [{ label: "Remove from favourites", icon: "star", run: () => removeFavourite(path, label) }],
      ),
    });
  };
  return (
    <li role="none">
      <div
        className={`sidebar-row favourite${current ? " current" : ""}${missing ? " missing" : ""}${dragging ? " dragging" : ""}`}
        role="treeitem"
        data-component="favourite"
        data-variant={`path:${variantPath(path)}`}
        data-action="item.open"
        tabIndex={tabStop ? 0 : -1}
        data-key={key}
        data-path={path}
        data-favourite=""
        aria-level={1}
        aria-selected={current}
        aria-current={current ? "page" : undefined}
        aria-label={label}
        onFocus={(event) => { if (event.target === event.currentTarget) setTreeFocus(key); }}
        onClick={open}
        onContextMenu={menu}
        onPointerDown={(event) => { store.getState().prefetchView(path); onPointerDown(event); }}
      >
        <span className="sidebar-name">
          {shown && !missing ? <ItemShape item={shown} /> : <Icon name="file" size={16} />}
          <span className="sidebar-label">{label}</span>
        </span>
        <button type="button" tabIndex={-1} className="sidebar-row-remove" aria-label={`Remove ${label} from favourites`} title="Remove from favourites" onClick={(event) => { event.stopPropagation(); void removeFavourite(path, label); }}>
          <Icon name="close" size={12} />
        </button>
      </div>
    </li>
  );
}

function treeKeyDown(event: KeyboardEvent, tree: HTMLElement | null) {
  const target = event.target;
  if (!tree || !(target instanceof HTMLElement) || target.getAttribute("role") !== "treeitem") return;
  const items = Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]'));
  const index = items.indexOf(target);
  if (target.dataset.favourite !== undefined && favouriteKeyDown(event, target, items[index + 1] ?? items[index - 1])) {
    event.preventDefault();
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const focusAt = (item: HTMLElement | undefined) => item?.focus();
  switch (event.key) {
    case "ArrowDown": focusAt(items[index + 1]); break;
    case "ArrowUp": focusAt(items[index - 1]); break;
    case "Home": focusAt(items[0]); break;
    case "End": focusAt(items.at(-1)); break;
    case "Enter": target.click(); break;
    case "Escape": if (!focusRowCursor()) return; break;
    default: return;
  }
  event.preventDefault();
}

function favouriteKeyDown(event: KeyboardEvent, row: HTMLElement, neighbour: HTMLElement | undefined): boolean {
  const path = row.dataset.path ?? "";
  const label = row.getAttribute("aria-label") ?? path;
  if (event.ctrlKey || event.metaKey) return false;
  if (event.altKey && event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
    void shiftFavourite(path, event.key === "ArrowUp" ? -1 : 1);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.sidebar [data-key="fav:${CSS.escape(path)}"]`)?.focus());
    return true;
  }
  if (!event.altKey && !event.shiftKey && (event.key === "Delete" || event.key === "Backspace")) {
    neighbour?.focus();
    void removeFavourite(path, label);
    return true;
  }
  return false;
}
