import { useEffect, useMemo } from "react";
import { useOriStore } from "../../../client/store";
import type { OriItem } from "../../../client/types";
import { store } from "../../lib/api";
import { itemLabel } from "../../lib/item";
import { itemState } from "../../../client/view";

const SEARCH_DEBOUNCE_MS = 40;

/** Fuzzy path search over the workspace index, debounced while typing. */
export function useItemSearch(query: string): OriItem[] {
  useEffect(() => {
    const timer = window.setTimeout(() => void store.getState().search(query), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);
  useEffect(() => () => void store.getState().search(""), []);
  const paths = useOriStore((state) => state.searchResults);
  const itemsByPath = useOriStore((state) => state.itemsByPath);
  const showHidden = useOriStore((state) => state.showHidden);
  return useMemo(
    () =>
      paths.flatMap((path) => {
        const item = itemsByPath[path];
        // Search ignores the workspace's hidden rules; dot entries are the
        // ones that matter here, including directory metadata.
        if (!item || (!showHidden && path.split("/").some((part) => part.startsWith(".")))) return [];
        return [item];
      }),
    [paths, itemsByPath, showHidden],
  );
}

/** Stable re-rank: open before done; exact, then prefix, then word title matches before path-only matches; current folder first. */
export function rankItems(items: OriItem[], query: string, currentPath: string, workspaceRoot: string | undefined): OriItem[] {
  const needle = query.trim().toLowerCase();
  const words = needle.split(/\s+/).filter(Boolean);
  const folder = currentPath.includes("/") ? currentPath.slice(0, currentPath.lastIndexOf("/") + 1) : "";
  const score = (item: OriItem) => {
    const state = itemState(item).todo?.display ?? null;
    const label = itemLabel(item, workspaceRoot).toLowerCase();
    const title = label === needle ? 0 : label.startsWith(needle) ? 1 : words.every((word) => label.includes(word)) ? 2 : 3;
    const nearby = folder !== "" && item.path.startsWith(folder) || currentPath !== "" && item.path.startsWith(`${currentPath}/`);
    return (state === "done" || state === "closed" ? 8 : 0) + title * 2 + (nearby ? 0 : 1);
  };
  return items.map((item, index) => ({ item, index, rank: score(item) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.item);
}
