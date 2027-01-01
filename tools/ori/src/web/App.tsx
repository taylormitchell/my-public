import { installFileSaves } from "./lib/file-drafts";
import { useEffect } from "react";
import { installSyncTelemetry } from "./lib/sync-telemetry";
import { useOriStore } from "../client/store";
import { createInteractionRecorder } from "../client/interaction-timing";
import { flushCommandUsage, startCommandUsage } from "../client/command-usage";
import { PhoneBar } from "./components/navigation/PhoneBar";
import { Sidebar, SidebarDrawer } from "./components/navigation/Sidebar";
import { TopBar } from "./components/navigation/TopBar";
import { SheetHost } from "./components/sheets/SheetHost";
import { FileDrop } from "./components/ui/FileDrop";
import { FileModeButton } from "./components/page/FileModeButton";
import { ErrorToast } from "./components/ui/ErrorToast";
import { SentToast } from "./components/ui/SentToast";
import { awaitPendingWebRequests, hasPendingWebRequests, store } from "./lib/api";
import { startLocationSync, useLocation } from "./lib/location";
import { bare } from "./lib/bare";
import { registerPollingControl } from "./lib/lifecycle";
import { reportRunningClient } from "./lib/running-client";
import { ItemPage } from "./pages/ItemPage";
import { TrashPage } from "./pages/TrashPage";
import { useSheet } from "./lib/sheet";
import { useDesktop } from "./lib/desktop";
import { focusSidebarTree, isSidebarShortcut, SIDEBAR_TREE_SHORTCUT, useSidebar } from "./lib/sidebar";
import { runRowAction } from "./lib/actions";
import { WEB_SHORTCUTS } from "./lib/commands";
import { BottomSheet } from "./components/ui/BottomSheet";
import { PaneTree, usePaneInput } from "./components/navigation/Panes";
import { panesEnabled } from "./lib/panes";
import { startComponentStates } from "./lib/components";

const CHANGE_POLL_MS = 2000;
const LIVE_REFRESH_MS = 5000;

export function App() {
  const hydrated = useOriStore((state) => state.hydrated);
  const migrationPrompt = useOriStore((state) => state.migrationPrompt);
  const migrations = useOriStore((state) => state.migrations);
  const migrationRunning = useOriStore((state) => state.migrationRunning);
  const currentPath = useOriStore((state) => state.currentPath);
  const view = useLocation((state) => state.view);
  const desktop = useDesktop();
  const sidebarOpen = useSidebar((state) => state.open);
  const drawer = useSidebar((state) => state.drawer);

  useEffect(() => startLocationSync(), []);
  useEffect(() => startComponentStates(), []);
  useEffect(() => installSyncTelemetry(), []);
  useEffect(() => installFileSaves(), []);

  useEffect(() => {
    const stop = startCommandUsage((summaries) => store.getState().reportCommandUsage("web", summaries));
    // A hidden page may never come back, so it reports what it has rather than waiting for the minute.
    const onHide = () => { if (document.visibilityState === "hidden") flushCommandUsage(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      stop();
    };
  }, []);

  useEffect(() => {
    if (!desktop) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isSidebarShortcut(event)) {
        event.preventDefault();
        useSidebar.getState().toggleOpen();
        return;
      }
      if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;
      if (event.shiftKey && event.key.toLowerCase() === SIDEBAR_TREE_SHORTCUT.key) {
        event.preventDefault();
        focusSidebarTree();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [desktop]);

  // The browser times each interaction from input to the next paint (the
  // Event Timing API behind INP); this only names and reports them.
  useEffect(() => {
    if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes("event")) return;
    const interactions = createInteractionRecorder((summaries) => store.getState().reportInteractions("web", summaries));
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const interactionId: unknown = Reflect.get(entry, "interactionId");
        if (!(entry instanceof PerformanceEventTiming) || typeof interactionId !== "number" || interactionId === 0) continue;
        const target = entry.target instanceof Element ? entry.target.closest("[aria-label], button, [role], textarea, input") ?? entry.target : null;
        const name = target?.getAttribute("aria-label") || target?.getAttribute("name") || target?.getAttribute("placeholder")
          || target?.getAttribute("role") || target?.getAttribute("class") || target?.tagName.toLowerCase() || "page";
        interactions.record(`${entry.name} ${name.replace(/\s+/g, " ").slice(0, 60)}`, entry.duration);
      }
    });
    // durationThreshold is newer than this TypeScript DOM lib; 16 ms is its minimum.
    const options = { type: "event", durationThreshold: 16 };
    observer.observe(options);
    return () => {
      observer.disconnect();
      interactions.stop();
    };
  }, []);

  // Picks up changes from other clients and hosts, and views agents ask it to open, while the app is in view.
  useEffect(() => {
    const visible = () => document.visibilityState === "visible";
    const poll = () => {
      if (!visible()) return;
      void store.getState().pollChanges();
      void reportRunningClient();
    };
    const refreshLive = () => {
      if (visible()) void store.getState().refreshLiveItems().catch(() => undefined);
    };
    const onVisibility = () => {
      if (!visible()) void reportRunningClient();
      poll();
      refreshLive();
    };
    let timer: number | null = null;
    let liveTimer: number | null = null;
    const start = () => {
      if (timer !== null) return;
      timer = window.setInterval(poll, CHANGE_POLL_MS);
      liveTimer = window.setInterval(refreshLive, LIVE_REFRESH_MS);
      document.addEventListener("visibilitychange", onVisibility);
    };
    const stop = () => {
      if (timer === null) return;
      window.clearInterval(timer);
      timer = null;
      if (liveTimer !== null) window.clearInterval(liveTimer);
      liveTimer = null;
      document.removeEventListener("visibilitychange", onVisibility);
    };
    start();
    const unregister = registerPollingControl(start, stop);
    return () => {
      stop();
      unregister();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.defaultPrevented) return;
      const key = event.key.toLowerCase();
      const sheet = useSheet.getState().sheet;
      if (key === WEB_SHORTCUTS.search.key && event.shiftKey === WEB_SHORTCUTS.search.shift) {
        if (sheet && sheet.kind !== "command") return;
        if (!sheet && document.querySelector('[role="dialog"]')) return;
        event.preventDefault();
        if (sheet) {
          useSheet.getState().close();
          return;
        }
        void runRowAction("command.open", [], {}, { surface: "web.keys" });
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('input, textarea, select, [role="textbox"], [contenteditable="true"]')) return;
      if (key !== WEB_SHORTCUTS.undo.key) return;
      if (event.shiftKey !== WEB_SHORTCUTS.undo.shift && event.shiftKey !== WEB_SHORTCUTS.redo.shift) return;
      const direction = event.shiftKey === WEB_SHORTCUTS.redo.shift ? "redo" : "undo";
      const formOpen = () => !!useSheet.getState().sheet || !!document.querySelector('[role="dialog"]');
      if (formOpen()) {
        if (!hasPendingWebRequests()) return;
        event.preventDefault();
        void awaitPendingWebRequests().then(() => formOpen() ? undefined : runRowAction(`history.${direction}`, [], {}, { surface: "web.keys" }));
        return;
      }
      event.preventDefault();
      void runRowAction(`history.${direction}`, [], {}, { surface: "web.keys" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const panes = panesEnabled && desktop && !bare;
  const page = hydrated ? view === "trash" ? <TrashPage /> : <ItemPage key={currentPath} path={currentPath} /> : null;
  const sidebar = desktop && !bare && sidebarOpen;
  return (
    <div className={desktop ? `app desktop${sidebar ? " sidebar-open" : ""}${panes ? " panes" : ""}${bare ? " bare" : ""}` : bare ? "app bare" : "app"}>
      {panes ? <PaneInput /> : null}
      {sidebar ? <Sidebar /> : null}
      <div className="app-main" data-component="main-area">
        {panes ? <PaneTree live={<main className="page in-pane">{page}</main>} /> : <>
          {bare ? <div className="bare-mode"><FileModeButton /></div> : <TopBar />}
          <main className="page">{page}</main>
        </>}
      </div>
      {desktop || bare ? null : <PhoneBar />}
      {!desktop && !bare && drawer ? <SidebarDrawer /> : null}
      <LiveStatus />
      <SheetHost />
      <ErrorToast />
      <SentToast />
      <FileDrop />
      {migrationPrompt ? <BottomSheet title="Workspace migrations" onClose={() => { if (!migrationRunning) store.getState().dismissMigrations(); }}>
        {migrations?.pending.map((step) => <p key={step.version}><strong>{step.name}</strong>: {step.description}{step.affected === null ? "" : ` (${step.affected} affected)`}</p>)}
        {!migrations?.pending.length ? <p>Workspace is up to date.</p> : null}
        <div className="sheet-buttons">
          <button type="button" className="secondary" disabled={migrationRunning} onClick={() => store.getState().dismissMigrations()}>Not now</button>
          <button type="button" className="primary" disabled={migrationRunning} onClick={() => void store.getState().runMigrations()}>{migrationRunning ? "Running…" : "Run"}</button>
        </div>
      </BottomSheet> : null}
    </div>
  );
}

function PaneInput() {
  usePaneInput();
  return null;
}

/** Announces results to assistive technology without showing a status bar. */
function LiveStatus() {
  const status = useOriStore((state) => state.status);
  const notice = useOriStore((state) => state.historyNotice);
  return <div className="visually-hidden" role="status" aria-live="polite">{notice ?? (status === "Starting" ? "" : status)}</div>;
}
