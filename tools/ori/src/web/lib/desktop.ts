import { useSyncExternalStore } from "react";

/**
 * The one place the web decides what device it is on. Each fact changes
 * layout or input only, never what a command does (PRODUCT.md). styles.css
 * uses the same two media queries.
 */

/** A mouse or trackpad, which gets hover affordances and the keyboard row cursor. */
const FINE_POINTER_MEDIA = "(hover: hover) and (pointer: fine)";

/** A fine pointer on a wide screen: the desktop layout, as opposed to the phone's. */
export const DESKTOP_MEDIA = `${FINE_POINTER_MEDIA} and (min-width: 768px)`;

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

export function hasFinePointer(): boolean {
  return query(FINE_POINTER_MEDIA).matches;
}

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
