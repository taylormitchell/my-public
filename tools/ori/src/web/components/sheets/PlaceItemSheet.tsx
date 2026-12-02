import { useEffect, useMemo, useState } from "react";
import { captureTarget } from "../../../client/interaction";
import { useOriStore } from "../../../client/store";
import { type OriItem } from "../../../client/types";
import { client, store } from "../../lib/api";
import { itemLabel } from "../../lib/item";
import { currentViewRows } from "../../lib/view-commands";
import { SearchPanel } from "../ui/SearchPanel";
import { ItemShape } from "../ui/ItemShape";
import { useItemSearch } from "./search";
import { useSheet } from "../../lib/sheet";

function linkable(item: OriItem): boolean {
  return item.type !== "error" && (item.entryKind !== "symlink" || item.targetPath !== null);
}

/** The path a link to the item points at, or null when it is a symlink whose target is unavailable. */
export function targetPath(item: OriItem): string | null {
  return item.entryKind === "symlink" ? item.targetPath : item.path;
}

/**
 * Items a link can point to: search matches, or the items visible in the view
 * before anything is typed. A symlink can point at the root, which search
 * does not index, so `root` adds it when the query matches its name.
 */
export function useLinkCandidates(query: string, options: { root?: boolean } = {}): OriItem[] {
  const results = useItemSearch(query);
  const root = useOriStore((state) => options.root ? state.itemsByPath[""] : undefined);
  const workspaceRoot = useOriStore((state) => state.config?.workspaceRoot);
  const wantsRoot = Boolean(options.root && query.trim() && !root);
  useEffect(() => {
    if (wantsRoot) void store.getState().loadItems([""]);
  }, [wantsRoot]);
  return useMemo(() => {
    const needle = query.trim().toLowerCase();
    const source = needle
      ? [...(root && itemLabel(root, workspaceRoot).toLowerCase().includes(needle) ? [root] : []), ...results]
      : currentViewRows().flatMap((row) => row.kind === "item" ? [row.item] : []);
    const seen = new Set<string>();
    return source.filter((item) => {
      const path = targetPath(item);
      if (!linkable(item) || path === null || (path === "" && !options.root) || seen.has(path)) return false;
      seen.add(path);
      return true;
    });
  }, [query, results, root, workspaceRoot, options.root]);
}

export function PlaceItemSheet({ directoryPath, relativeTo, position, title }: { directoryPath: string; relativeTo?: string; position: "above" | "below"; title: string }) {
  const close = useSheet((state) => state.close);
  const config = useOriStore((state) => state.config);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const candidates = useLinkCandidates(query, { root: true });

  const place = async (item: OriItem) => {
    const owner = "place-item";
    const state = store.getState();
    const path = targetPath(item);
    if (path === null) {
      setError(`${itemLabel(item, config?.workspaceRoot)} is no longer available.`);
      return;
    }
    try {
      const targetItem = state.itemsByPath[path] ?? await client.ori.get({ path }, { throwOnError: true });
      if (!linkable(targetItem)) {
        setError(`${itemLabel(item, config?.workspaceRoot)} cannot be linked.`);
        return;
      }
      state.captureTargets(owner, [captureTarget(targetItem)]);
      const targets = await state.revalidateCapturedTargets(owner);
      const target = targets?.[0];
      if (!target) {
        setError(state.error ?? `${itemLabel(item, config?.workspaceRoot)} is no longer available.`);
        return;
      }
      const created = await state.createSymlink({ directoryPath, targetPath: target.path, relativeTo, position });
      if (!created) {
        setError(state.error ?? "Could not place this item here.");
        return;
      }
      close();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not place this item here.");
    } finally {
      state.releaseTargets(owner);
    }
  };

  return (
    <SearchPanel
      label={`Link to item ${position} ${title}`}
      caption={`Choose an item to place ${position} ${title}.`}
      placeholder="Search items"
      query={query}
      onQuery={setQuery}
      onClose={close}
    >
      {candidates.map((item) => (
        <button key={item.path} type="button" className="result" onClick={() => void place(item)}>
          <ItemShape item={item} />
          <span className="result-title">{itemLabel(item, config?.workspaceRoot)}</span>
          <span className="result-path">/{item.path}</span>
        </button>
      ))}
      {error ? <p role="alert">{error}</p> : null}
      {query && candidates.length === 0 ? <p className="search-panel-empty">No matching items</p> : null}
    </SearchPanel>
  );
}
