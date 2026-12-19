import { useSyncExternalStore } from "react";

/**
 * The one place the web decides what device it is on. Each fact changes
 * layout or input only, never what a command does (PRODUCT.md). styles.css
 * uses the same media query.
 */

/**
 * A mouse or trackpad: the desktop layout, hover affordances and the keyboard
 * row cursor, at any window width. Touch screens get the phone layout.
 */
const DESKTOP_MEDIA = "(hover: hover) and (pointer: fine)";

/** Every row asks, and a query list is costly to make; its `matches` stays live. */
const queries = new Map<string, MediaQueryList>();

function query(media: string): MediaQueryList {
  let list = queries.get(media);
  if (!list) {
    list = window.matchMedia(media);
    queries.set(media, list);
  }
  return list;
}

// PA-54: tabs, split panes and their dividers, the sidebar toggle, the location bar and the selection pill are desktop only; web phone and iOS show one page at a time, go back by swipe and Up through the page's location sheet or title menu, and act on a selection from a bottom toolbar (ORI-172, ORI-185). Reason: a phone's screen holds one page.
export function isDesktop(): boolean {
  return query(DESKTOP_MEDIA).matches;
}

const desktopListeners = new Set<() => void>();
const notifyDesktop = () => desktopListeners.forEach((notify) => notify());

function subscribeDesktop(notify: () => void): () => void {
  const media = query(DESKTOP_MEDIA);
  if (!desktopListeners.size) media.addEventListener("change", notifyDesktop);
  desktopListeners.add(notify);
  return () => {
    desktopListeners.delete(notify);
    if (!desktopListeners.size) media.removeEventListener("change", notifyDesktop);
  };
}

export function useDesktop(): boolean {
  return useSyncExternalStore(subscribeDesktop, isDesktop);
}

/** Apple keyboards, whose shortcuts read with ⌘ rather than Ctrl. */
export function isMac(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform);
}
