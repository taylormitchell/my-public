export type QueryOrderEntry = { kind: "entry" | "result"; path: string };

export function queryOrderKey(path: string, entryPaths: string[]): string {
  return entryPaths.includes(path) ? path.slice(path.lastIndexOf("/") + 1) : `/${path}`;
}

/** Order slots name children or reference workspace paths with a leading slash. */
export function mergeQueryOrder(entryPaths: string[], resultPaths: string[], order: string[]): QueryOrderEntry[] {
  const entries = entryPaths.map((path) => ({ kind: "entry" as const, path }));
  const own = new Set(entryPaths);
  const results = resultPaths.filter((path) => !own.has(path)).map((path) => ({ kind: "result" as const, path }));
  const byKey = new Map([...entries, ...results].map((slot) => [queryOrderKey(slot.path, entryPaths), slot]));
  const placed = new Set<string>();
  const slots: QueryOrderEntry[] = [];
  for (const key of order) {
    const slot = byKey.get(key);
    if (!slot || placed.has(slot.path)) continue;
    placed.add(slot.path);
    slots.push(slot);
  }
  return [...entries.filter((slot) => !placed.has(slot.path)), ...results.filter((slot) => !placed.has(slot.path)), ...slots];
}

/** Moves `keys` together next to `relativeTo`, or to the end when it is absent. */
/** `top` and `end` ignore any anchor; `above` and `below` place next to it. */
export type PlacementPosition = "top" | "above" | "below" | "end";

export function placeKeys(
  existing: string[],
  keys: string[],
  relativeTo: string | undefined,
  position: PlacementPosition,
): string[] {
  const selected = new Set(keys);
  const remaining = existing.filter((entry) => !selected.has(entry));
  if (position === "top") return [...keys, ...remaining];
  if (position === "end" || !relativeTo) return [...remaining, ...keys];
  const relative = remaining.indexOf(relativeTo);
  if (relative === -1) return [...remaining, ...keys];
  remaining.splice(relative + (position === "below" ? 1 : 0), 0, ...keys);
  return remaining;
}

/**
 * The manual order a query records when `paths` are placed, as the server
 * records it, retaining slots which are not currently shown or matching.
 */
export function placeQueryOrder(
  query: { entryPaths: string[]; resultPaths: string[]; order: string[] },
  paths: string[],
  relativeTo: string | undefined,
  position: PlacementPosition,
): string[] {
  const layout = mergeQueryOrder(query.entryPaths, query.resultPaths, query.order).map((entry) => queryOrderKey(entry.path, query.entryPaths));
  const full = [...new Set(query.order)];
  let previous: string | undefined;
  for (const key of layout) {
    if (!full.includes(key)) {
      const at = previous === undefined ? -1 : full.indexOf(previous);
      full.splice(at + 1, 0, key);
    }
    previous = key;
  }
  return placeKeys(full, paths.map((path) => queryOrderKey(path, query.entryPaths)), relativeTo === undefined ? undefined : queryOrderKey(relativeTo, query.entryPaths), position);
}
