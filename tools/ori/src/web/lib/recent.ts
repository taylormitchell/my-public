import { displayTitle } from "../../client/types";
import type { IconName } from "../components/ui/Icon";
import { client, store } from "./api";
import { activeBackend } from "./backend";
import { itemIcon } from "./item-icon";

/** Tells the server the user opened this page, for its `openedAt`. A browser driven by a script is not the user. */
export function noteOpened(path: string): void {
  if (!path || navigator.webdriver) return;
  void client.ori.opened({ path }).catch(() => undefined);
}

export type RecentItem = { path: string; label: string; icon: IconName };

const RECENT_LIMIT = 8;
const recentKey = `ori:recent:${activeBackend.url}`;

export function readRecent(): RecentItem[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(recentKey) ?? "[]");
    return Array.isArray(saved) ? saved.filter((entry): entry is RecentItem => typeof entry?.path === "string" && typeof entry.label === "string" && typeof entry.icon === "string") : [];
  } catch {
    return [];
  }
}

/** Remembers an opened item, newest first. */
export function recordRecent(path: string): void {
  const item = store.getState().itemsByPath[path];
  if (!path || !item || item.type === "error") return;
  const next = [{ path, label: displayTitle(item), icon: itemIcon(item) }, ...readRecent().filter((entry) => entry.path !== path)].slice(0, RECENT_LIMIT);
  try { localStorage.setItem(recentKey, JSON.stringify(next)); } catch {}
}
