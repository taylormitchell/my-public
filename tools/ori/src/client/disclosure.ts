import type { OriViewStateGetResponse, OriViewStateUpdateData } from "../sdk/client";

/** Show N layers (`z1`…`z9`) opens the view to exactly that many layers of containers. */
export const LAYER_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export type LayerCount = (typeof LAYER_COUNTS)[number];
/** Expanding stops at this many layers or view rows, so a symlink cycle or huge tree stays navigable. */
export const EXPAND_MAX_LAYERS = 12;
export const EXPAND_MAX_ROWS = 2000;

export type DisclosurePlacement = {
  hostKind: "directory" | "query";
  hostPath: string;
  path: string;
};

export type DisclosureState = {
  expandedRows: Record<string, string>;
  collapsedHeadings: Record<string, boolean>;
  /** Items whose metadata the user closed. */
  collapsedMetadata: Record<string, true>;
  /** Items whose metadata the user opened. An item in neither has made no choice (DIS-09, DIS-13). */
  expandedMetadata: Record<string, true>;
};

/** Whether a todo's metadata shows in its page's drawer or `inline` under its expanded row, as `Options::metadata_open` in `ori-view` decides it for every screen. */
export function metadataOpen(state: Pick<DisclosureState, "collapsedMetadata" | "expandedMetadata">, path: string, inline: boolean): boolean {
  if (state.collapsedMetadata[path]) return false;
  return !inline || Boolean(state.expandedMetadata[path]);
}

export function disclosureRowKey(entry: DisclosurePlacement): string {
  return entry.hostKind === "directory"
    ? `directory:${entry.hostPath}:entry:${entry.path}`
    : `query:${entry.hostPath}:item:${entry.path}`;
}

export function disclosurePlacement(key: string): DisclosurePlacement | null {
  const hostKind = key.startsWith("directory:") ? "directory" : key.startsWith("query:") ? "query" : null;
  if (!hostKind) return null;
  const separator = hostKind === "directory" ? ":entry:" : ":item:";
  const index = key.indexOf(separator, hostKind.length + 1);
  if (index === -1) return null;
  return { hostKind, hostPath: key.slice(hostKind.length + 1, index), path: key.slice(index + separator.length) };
}

export function disclosureFromService(value: OriViewStateGetResponse): DisclosureState {
  const expandedRows: Record<string, string> = {};
  const collapsedHeadings: Record<string, boolean> = {};
  for (const entry of value.entries ?? []) {
    const key = disclosureRowKey(entry);
    if (entry.expanded) expandedRows[key] = entry.path;
    if (entry.folded) collapsedHeadings[key] = true;
  }
  const collapsedMetadata: Record<string, true> = {};
  for (const path of value.collapsedMetadata ?? []) collapsedMetadata[path] = true;
  const expandedMetadata: Record<string, true> = {};
  for (const path of value.expandedMetadata ?? []) expandedMetadata[path] = true;
  return { expandedRows, collapsedHeadings, collapsedMetadata, expandedMetadata };
}

export function disclosurePatch(previous: DisclosureState, next: DisclosureState): OriViewStateUpdateData["body"] {
  const keys = new Set([
    ...Object.keys(previous.expandedRows), ...Object.keys(next.expandedRows),
    ...Object.keys(previous.collapsedHeadings), ...Object.keys(next.collapsedHeadings),
  ]);
  const entries: NonNullable<OriViewStateUpdateData["body"]["entries"]> = [];
  for (const key of keys) {
    const placement = disclosurePlacement(key);
    if (!placement) continue;
    const expanded = next.expandedRows[key] !== undefined;
    const folded = Boolean(next.collapsedHeadings[key]);
    const changedExpanded = (previous.expandedRows[key] !== undefined) !== expanded;
    const changedFolded = Boolean(previous.collapsedHeadings[key]) !== folded;
    if (changedExpanded || changedFolded) entries.push({
      ...placement,
      ...(changedExpanded ? { expanded } : {}),
      ...(changedFolded ? { folded } : {}),
    });
  }
  const choice = (state: DisclosureState, path: string) => state.collapsedMetadata[path] ? "closed" : state.expandedMetadata[path] ? "open" : "none";
  const metadata = [...new Set([...Object.keys(previous.collapsedMetadata), ...Object.keys(previous.expandedMetadata), ...Object.keys(next.collapsedMetadata), ...Object.keys(next.expandedMetadata)])]
    .filter((path) => choice(previous, path) !== choice(next, path) && choice(next, path) !== "none")
    .map((path) => ({ path, expanded: choice(next, path) === "open" }));
  return {
    ...(entries.length ? { entries } : {}),
    ...(metadata.length ? { metadata } : {}),
  };
}
