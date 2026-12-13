import type { MovePlanRow } from "../../../client/view";
import { useEffect, useMemo, useState } from "react";
import { useOriStore } from "../../../client/store";
import { displayTitle, parentItemPath, type OriItem } from "../../../client/types";
import { store } from "../../lib/api";
import { itemLabel } from "../../lib/item";
import { isContainer } from "../../../client/rows";
import { useSheet } from "../../lib/sheet";
import { Icon } from "../ui/Icon";
import { ItemShape } from "../ui/ItemShape";
import { SearchPanel } from "../ui/SearchPanel";
import { useItemSearch } from "./search";

type Destination = { path: string; label: string; item?: OriItem };

export function MoveSheet({ paths, title, operation = "move", targetPaths = paths, rows }: { paths: string[]; title: string; operation?: "move" | "link-into" | "move-and-leave-link"; targetPaths?: string[]; rows?: MovePlanRow[] }) {
  const close = useSheet((state) => state.close);
  const [query, setQuery] = useState("");
  const results = useItemSearch(query);
  const itemsByPath = useOriStore((state) => state.itemsByPath);
  const currentPath = useOriStore((state) => state.currentPath);
  const currentListing = useOriStore((state) => state.directoriesByPath[state.currentPath]);
  const routeLevels = useOriStore((state) => state.routeLevels);
  const config = useOriStore((state) => state.config);
  const path = paths[0] ?? "";
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => store.getState().releaseTargets("move-chooser"), []);

  const destinations = useMemo(() => {
    const restrictions = operation === "link-into" ? targetPaths : paths;
    const allowed = (candidate: string) =>
      !restrictions.every((target) => parentItemPath(target) === candidate) &&
      restrictions.every((target) => candidate !== target && (operation === "link-into" && target === "" || !candidate.startsWith(`${target}/`)));
    if (query.trim()) {
      return results
        .filter((item) => isContainer(item) && allowed(item.path))
        .map((item) => ({ path: item.path, label: itemLabel(item, config?.workspaceRoot), item }));
    }
    // Nearby places first: this page and what it holds, its ancestors, then
    // the usual homes. Labels come from what is on screen, so nothing needs
    // to load first.
    const label = (candidate: string) => {
      const item = itemsByPath[candidate];
      if (item) return { label: itemLabel(item, config?.workspaceRoot), item };
      const name = candidate.split("/").at(-1) || config?.workspaceRoot?.split("/").filter(Boolean).at(-1) || "Workspace";
      return { label: name };
    };
    const nearby: Destination[] = [
      { path: currentPath, ...label(currentPath) },
      ...(currentListing?.entries ?? [])
        .filter(
          (entry) => !currentListing?.hiddenPaths.includes(entry.path) && !currentListing?.filteredPaths.includes(entry.path),
        )
        .map((entry) => entry.target ?? itemsByPath[entry.path] ?? entry)
        .filter(isContainer)
        .map((item) => ({ path: item.path, label: displayTitle(item), item })),
      ...routeLevels
        .slice(0, -1)
        .reverse()
        .map((level) => ({ path: level.path, label: level.label, item: itemsByPath[level.path] })),
      { path: "", ...label("") },
      ...[config?.todoParent, config?.defaultParent].flatMap((home) =>
        home === undefined ? [] : [{ path: home, ...label(home) }],
      ),
    ];
    const seen = new Set<string>();
    return nearby.filter((destination) => {
      if (seen.has(destination.path) || !allowed(destination.path)) return false;
      seen.add(destination.path);
      return true;
    });
  }, [query, results, currentPath, currentListing, routeLevels, config, itemsByPath, paths, operation, targetPaths]);

  const moveTo = async (destination: Destination) => {
    const state = store.getState();
    const targets = state.capturedTargets["move-chooser"] ?? [];
    if (!await state.revalidateTargets(targets)) {
      setError(state.error ?? "A selected entry changed. Choose it again.");
      return;
    }
    const result = rows
      ? await state.viewMove(rows, destination.path, { position: "end" })
      : operation === "link-into"
      ? await state.createSymlinks({ directoryPath: destination.path, targetPaths, position: "top" })
      : operation === "move-and-leave-link"
        ? await state.moveAndLeaveLinks({ paths, parentPath: destination.path })
        : paths.length > 1
          ? await state.moveItems({ paths, parentPath: destination.path, position: "end" })
          : path ? await state.moveItem({ path, parentPath: destination.path, position: "end" }) : null;
    if (!result) {
      setError(state.error ?? `${operation === "move" ? "Move" : operation === "link-into" ? "Add to" : "Move and leave link"} failed. Choose another destination or cancel.`);
      return;
    }
    close();
  };

  return (
    <SearchPanel
      label={`${operation === "move" ? "Move" : operation === "link-into" ? "Add to" : "Move and leave link"} ${title}`}
      caption={`${operation === "move" ? "Move" : operation === "link-into" ? "Add to" : "Move and leave links for"} “${title}”`}
      placeholder="Search containers"
      query={query}
      onQuery={setQuery}
      onClose={close}
    >
      {destinations.map((destination) => (
        <button key={destination.path} type="button" className="result" onClick={() => moveTo(destination)}>
          {destination.item ? <ItemShape item={destination.item} /> : <Icon name="folder" size={16} />}
          <span className="result-title">{destination.label}</span>
          <span className="result-path">{destination.path ? `/${parentItemPath(destination.path)}` : ""}</span>
        </button>
      ))}
      {error ? <p role="alert">{error}</p> : null}
      {destinations.length === 0 ? <p className="search-panel-empty">No matching folders</p> : null}
    </SearchPanel>
  );
}
