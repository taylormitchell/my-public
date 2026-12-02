import { create } from "zustand";
import { isMac } from "./desktop";

/** Control-Command-S, as in Finder and Notes; Control-Alt-S where there is no Command key. */
export const SIDEBAR_SHORTCUT = { key: "s", label: "Toggle sidebar", hint: isMac() ? "⌃⌘S" : "Ctrl+Alt+S" } as const;

export function isSidebarShortcut(event: KeyboardEvent): boolean {
  return event.ctrlKey && (isMac() ? event.metaKey && !event.altKey : event.altKey && !event.metaKey) && !event.shiftKey && event.key.toLowerCase() === SIDEBAR_SHORTCUT.key;
}

export const SIDEBAR_TREE_SHORTCUT = { key: "e", shift: true, label: "Focus the sidebar tree", gesture: "Tab into the sidebar", scope: "desktop; Escape returns to the page" } as const;

export const TREE_SHORTCUTS = [
  { keys: "Down / Up", label: "Move to the next or previous item" },
  { keys: "Home / End", label: "Go to the first or last item" },
  { keys: "Enter", label: "Open the item" },
  { keys: "Escape", label: "Return to the page's row cursor" },
] as const;

let treeFocusRequested = false;

const openKey = "ori:sidebar:open";
const NARROW_DESKTOP = 1000;

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch {}
}

function initialOpen(): boolean {
  const saved = read(openKey);
  return saved === null ? window.innerWidth >= NARROW_DESKTOP : saved === "1";
}

export function focusSidebarTree(): void {
  const state = useSidebar.getState();
  if (!state.open) {
    treeFocusRequested = true;
    state.toggleOpen();
    return;
  }
  document.querySelector<HTMLElement>('.sidebar [role="treeitem"][tabindex="0"]')?.focus();
}

export function takeTreeFocusRequest(): boolean {
  const requested = treeFocusRequested;
  treeFocusRequested = false;
  return requested;
}

export const useSidebar = create<{
  open: boolean;
  /** A phone's sidebar, a drawer over the page that is never remembered. */
  drawer: boolean;
  treeFocus: string | null;
  setTreeFocus(key: string | null): void;
  toggleOpen(): void;
  setDrawer(drawer: boolean): void;
}>((set, get) => ({
  open: initialOpen(),
  drawer: false,
  treeFocus: null,
  setDrawer: (drawer) => set({ drawer }),
  setTreeFocus: (treeFocus) => set({ treeFocus }),
  toggleOpen: () => {
    const open = !get().open;
    write(openKey, open ? "1" : "0");
    set({ open });
  },
}));
