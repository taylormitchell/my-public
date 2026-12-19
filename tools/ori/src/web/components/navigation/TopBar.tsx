import { Fragment, useEffect, useState, type MouseEvent } from "react";
import { useOriStore } from "../../../client/store";
import { goForward, goToPreviousEntry, openPath, openRouteSegment, openZoomScopes, revealInFolder, useLocation } from "../../lib/location";
import { store } from "../../lib/api";
import { openHeaderActions, openSectionHeaderActions, openTrashHeaderActions } from "../../lib/row-actions";
import { displayTitle, type OriItem } from "../../../client/types";
import { useDesktop } from "../../lib/desktop";
import { panesEnabled, useFocusedHistory } from "../../lib/panes";
import { useSheet, type LocationLevel } from "../../lib/sheet";
import { SIDEBAR_SHORTCUT, useSidebar } from "../../lib/sidebar";
import { Icon, type IconName } from "../ui/Icon";
import { itemIcon } from "../../lib/item-icon";
import { TodoBox } from "../entries/ItemParts";
import { longPress } from "../../lib/gestures";
import { useFileMode } from "../../lib/file-mode";
import { commandTitle } from "../../lib/commands";
import { commandName } from "../../../client/commands";
import { openPathActions } from "../../lib/actions";

/** `path` is the folder or item a location segment stands for; a zoomed section has none. */
type Crumb = { key: string; label: string; icon: IconName; path?: string; current?: boolean; onClick: () => void };

function CrumbLabel({ crumb }: { crumb: Crumb }) {
  return <>{crumb.icon === "chain" ? <Icon name="chain" size={12} /> : null}{crumb.label}</>;
}

/** A location segment; the current one opens the whole location when `onCurrent` is given. */
function CrumbView({ crumb, onCurrent }: { crumb: Crumb; onCurrent?: (anchor: HTMLElement) => void }) {
  const menu = crumb.path === undefined ? undefined : (event: MouseEvent) => { event.preventDefault(); openPathActions(crumb.path!, crumb.label); };
  if (crumb.current && !onCurrent) return <span className="crumb current" aria-current="location" title={crumb.label} onContextMenu={menu}><CrumbLabel crumb={crumb} /></span>;
  return (
    <button
      type="button"
      onContextMenu={menu}
      className={`crumb${crumb.current ? " current" : ""}`}
      aria-current={crumb.current ? "location" : undefined}
      aria-haspopup={crumb.current ? "dialog" : undefined}
      title={crumb.label}
      onClick={(event) => crumb.current ? onCurrent?.(event.currentTarget) : crumb.onClick()}
    >
      <CrumbLabel crumb={crumb} />
    </button>
  );
}

function CrumbMenu({ crumbs }: { crumbs: Crumb[] }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!anchor) return;
    const close = () => setAnchor(null);
    const onKeyDown = (event: KeyboardEvent) => event.key === "Escape" && close();
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [anchor]);
  return (
    <>
      <span className="crumb-slot">
        <button type="button" className="crumb-more" aria-label="Show hidden locations" aria-expanded={anchor !== null} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => setAnchor(anchor ? null : event.currentTarget.getBoundingClientRect())}>…</button>
      </span>
      {anchor ? (
        <div className="crumb-menu" role="menu" style={{ left: anchor.left, top: anchor.bottom + 4 }} onPointerDown={(event) => event.stopPropagation()}>
          {crumbs.map((crumb) => <button key={crumb.key} type="button" role="menuitem" onClick={() => { setAnchor(null); crumb.onClick(); }}><CrumbLabel crumb={crumb} /></button>)}
        </div>
      ) : null}
    </>
  );
}

/** A phone's location: the opened item's name, after a todo's completion control or a section's level marker; a tap or long press opens its actions. */
function PhonePath({ current, todo, sectionLevel, onOpen }: { current: Crumb; todo: OriItem | null; sectionLevel: number | null; onOpen(): void }) {
  return (
    <span className="phone-path">
      {todo ? <TodoBox item={todo} /> : null}
      <button type="button" className="phone-path-name" aria-current="location" aria-haspopup="dialog" onClick={onOpen} {...longPress(onOpen)}>
        {sectionLevel !== null ? <span className="phone-path-marker" aria-hidden="true">{"#".repeat(sectionLevel)}</span> : null}
        <span className="phone-path-current"><CrumbLabel crumb={current} /></span>
      </button>
    </span>
  );
}

/** Where the opened item lives: the workspace root, each folder above it, and the item itself. */
function physicalLevels(path: string, rootLabel: string, itemsByPath: Record<string, OriItem>): LocationLevel[] {
  const segments = path.split("/");
  const paths = segments.map((_, index) => segments.slice(0, index + 1).join("/"));
  return [
    { key: "physical:", label: rootLabel, icon: "folder", run: () => revealInFolder(paths[0]!) },
    ...paths.map((ancestor, index): LocationLevel => {
      const item = itemsByPath[ancestor];
      const next = paths[index + 1];
      return {
        key: `physical:${ancestor}`,
        label: item ? displayTitle(item) : segments[index]!,
        icon: item ? itemIcon(item) : "folder",
        run: next === undefined ? () => void openPath(ancestor, { physical: true }) : () => revealInFolder(next),
      };
    }),
  ];
}

export function TopBar() {
  const currentPath = useOriStore((state) => state.currentPath);
  const fileMode = useFileMode((state) => state.path !== null && state.path === currentPath ? state : null);
  const editHtml = fileMode?.html && fileMode.previewing;
  const editButton = fileMode ? (
    <button type="button" className="secondary file-mode" title={commandTitle("file.toggle-preview", !fileMode.previewing)} onClick={fileMode.toggle}>
      {fileMode.previewing ? <Icon name="edit" size={14} /> : null}{commandName("file.toggle-preview", !fileMode.previewing)}
    </button>
  ) : null;
  const item = useOriStore((state) => state.hydrated ? state.itemsByPath[state.currentPath] : undefined);
  const routeLevels = useOriStore((state) => state.routeLevels);
  const workspaceRoot = useOriStore((state) => state.config?.workspaceRoot);
  const loading = useOriStore((state) => state.loading);
  const view = useLocation((state) => state.view);
  const zoomStack = useOriStore((state) => state.zoomStack);
  const desktop = useDesktop();
  const canBack = useFocusedHistory("back");
  const canForward = useFocusedHistory("forward");
  const sidebarOpen = useSidebar((state) => state.open);
  const toggleSidebar = useSidebar((state) => state.toggleOpen);
  const ancestors = routeLevels;
  const itemsByPath = useOriStore((state) => state.itemsByPath);
  const levelLabel = (level: (typeof routeLevels)[number]) => {
    const levelItem = itemsByPath[level.path];
    if (level.crossedSymlink) return levelItem && levelItem.type === "todo" ? displayTitle(levelItem) : level.label;
    return levelItem ? displayTitle(levelItem) : level.label;
  };

  const focusNextRouteEntry = (index: number) => {
    const next = ancestors[index + 1];
    const current = ancestors[index];
    if (!next || !current) return undefined;
    if (!next.crossedSymlink) return next.path;
    const directory = store.getState().directoriesByPath[current.path];
    return directory?.entries.find((entry) => entry.target?.path === next.path || entry.path.endsWith(`/${next.label}`))?.path;
  };

  const rootLabel = workspaceRoot?.split("/").filter(Boolean).at(-1) ?? "Workspace";
  const crumbList: Crumb[] = view === "trash" ? [] : [
    ...(currentPath || ancestors.length || zoomStack.length ? [{
      key: "root",
      label: rootLabel,
      icon: "folder" as const,
      path: "",
      onClick: () => currentPath || ancestors.length ? void openRouteSegment("", ancestors[0]?.path) : void openZoomScopes([], zoomStack[0]?.entryPath),
    }] : []),
    ...ancestors.map((level, index): Crumb => {
      const last = index === ancestors.length - 1;
      return {
        key: `${level.path}:${index}`,
        label: levelLabel(level),
        path: level.path,
        icon: level.crossedSymlink ? "chain" : itemsByPath[level.path] ? itemIcon(itemsByPath[level.path]!) : "folder",
        current: last && !zoomStack.length,
        onClick: () => last ? void openZoomScopes([], zoomStack[0]?.entryPath) : void openRouteSegment(level.path, focusNextRouteEntry(index)),
      };
    }),
    ...zoomStack.map((scope, index): Crumb => ({
      key: scope.entryPath,
      label: scope.text,
      icon: "heading",
      current: index === zoomStack.length - 1,
      onClick: () => void openZoomScopes(zoomStack.slice(0, index + 1), zoomStack[index + 1]?.entryPath),
    })),
  ];

  const locationCrumbs: Crumb[] = crumbList.length ? crumbList : [{ key: "root", label: rootLabel, icon: "folder", current: true, onClick: () => {} }];
  const aliased = routeLevels.some((level) => level.crossedSymlink);
  const openLocation = (anchor: HTMLElement) => useSheet.getState().open({
    kind: "location",
    route: locationCrumbs.map((crumb) => ({ key: crumb.key, label: crumb.label, icon: crumb.icon, current: crumb.current, run: crumb.onClick })),
    physical: aliased ? currentPath ? physicalLevels(currentPath, rootLabel, itemsByPath) : [{ key: "physical:", label: rootLabel, icon: "folder", run: () => void openPath("", { physical: true }) }] : null,
    anchor,
  });
  const openActions = () => {
    const section = zoomStack.at(-1);
    if (view === "trash") openTrashHeaderActions();
    else if (section) openSectionHeaderActions(section);
    else if (item) openHeaderActions(item);
  };

  // PA-18: web phone uses swipe-back for Back and a location of only the opened item whose sheet lists the route for Up; web desktop the browser's Back and location segments, or with the design flag the toolbar's Back and Forward buttons for the focused tab. Why: ORI-17, ORI-59, ORI-67, ORI-95, ORI-99, ORI-186. Reason: a phone's top bar fits little.
  if (!desktop) {
    const trash = view === "trash";
    const rootCrumb: Crumb = { key: "root", label: rootLabel, icon: "folder", onClick: () => void openPath("") };
    const trail = trash ? [rootCrumb] : locationCrumbs.slice(0, -1);
    const shown = trail.length > 3 ? [trail[0]!, null, ...trail.slice(-2)] : trail;
    const todo = !trash && !zoomStack.length && item?.type === "todo" ? item : null;
    const current: Crumb = trash ? { key: "trash", label: "Trash", icon: "trash", current: true, onClick: () => {} } : locationCrumbs.at(-1)!;
    return (
      <header className={`topbar phone-topbar${editHtml ? " compact" : ""}`}>
        <nav className="phone-location" aria-label="Location">
          <div className="phone-pathline">
            <button type="button" className="icon-button phone-sidebar" aria-label="Show sidebar" onClick={() => useSidebar.getState().setDrawer(true)}>
              <Icon name="sidebar" size={20} />
            </button>
            {trail.length ? (
              <button type="button" className="phone-trail" aria-label={`Location: ${trail.map((crumb) => crumb.label).join(" / ")}`} aria-haspopup="dialog" onClick={(event) => openLocation(event.currentTarget)}>
                {shown.map((crumb, index) => (
                  <Fragment key={crumb?.key ?? "elided"}>
                    {index ? <span className="phone-trail-separator" aria-hidden="true">/</span> : null}
                    <span className={`phone-trail-level${crumb ? "" : " elided"}`}>{crumb ? <CrumbLabel crumb={crumb} /> : "…"}</span>
                  </Fragment>
                ))}
              </button>
            ) : <span className="phone-trail" />}
            {editButton}
          </div>
          {editHtml ? null : <div className="phone-titleline">
            <PhonePath current={current} todo={todo} sectionLevel={trash ? null : zoomStack.at(-1)?.level ?? null} onOpen={openActions} />
            {todo ? (
              <button type="button" className="icon-button" aria-label={`Details of ${displayTitle(todo)}`} aria-haspopup="dialog" onClick={() => useSheet.getState().open({ kind: "details", path: todo.path })}>
                <Icon name="info" size={22} />
              </button>
            ) : null}
          </div>}
        </nav>
        <span className={`activity${loading ? " active" : ""}`} aria-hidden="true" />
      </header>
    );
  }

  return (
    <header className="topbar">
      {desktop && !sidebarOpen ? (
        <button type="button" className="icon-button" data-component="sidebar-toggle" data-action="toggle" aria-label="Show sidebar" title={`Show sidebar (${SIDEBAR_SHORTCUT.hint})`} onClick={toggleSidebar}>
          <Icon name="sidebar" size={20} />
        </button>
      ) : null}
      {panesEnabled ? <>
        <button type="button" className="icon-button history-button" data-component="history" data-action={canBack ? "nav.back" : undefined} aria-label="Back" title={commandTitle("nav.back")} disabled={!canBack} onClick={() => void goToPreviousEntry()}>
          <Icon name="back" size={18} />
        </button>
        <button type="button" className="icon-button history-button" data-component="history" data-action={canForward ? "nav.forward" : undefined} aria-label="Forward" title={commandTitle("nav.forward")} disabled={!canForward} onClick={goForward}>
          <Icon name="chevron" size={18} />
        </button>
      </> : null}
      <nav className="crumbs" data-component="location" aria-label="Location">
        {view === "trash" ? <>
          <button type="button" className="crumb" onClick={() => void openPath("")} onContextMenu={(event) => { event.preventDefault(); openPathActions("", rootLabel); }}>{workspaceRoot?.split("/").filter(Boolean).at(-1) ?? "Workspace"}</button>
          <span className="crumb current" aria-current="location">Trash</span>
        </> : <>
          {crumbList.length > 4 && desktop ? <>
            <CrumbView crumb={crumbList[0]!} />
            <CrumbMenu crumbs={crumbList.slice(1, -2)} />
            {crumbList.slice(-2).map((crumb) => <CrumbView key={crumb.key} crumb={crumb} onCurrent={aliased ? openLocation : undefined} />)}
          </> : crumbList.map((crumb) => <CrumbView key={crumb.key} crumb={crumb} onCurrent={aliased ? openLocation : undefined} />)}
        </>}
      </nav>
      {editButton}
      {view === "trash" || item ? (
        <button
          type="button"
          className="icon-button"
          data-component="header-menu"
          data-action="menu"
          aria-label={view === "trash" ? "More actions for Trash" : `More actions for ${zoomStack.at(-1)?.text ?? (item ? displayTitle(item) : "")}`}
          onClick={openActions}
        >
          <Icon name="more" size={22} />
        </button>
      ) : null}
      <span className={`activity${loading ? " active" : ""}`} aria-hidden="true" />
    </header>
  );
}
