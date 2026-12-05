export const LAYOUTS = ["document", "list", "cards", "icons"] as const;

/** How a container's entries are arranged on this device. It is never stored in the workspace. */
export type Layout = (typeof LAYOUTS)[number];

export const LAYOUT_LABELS: Record<Layout, string> = {
  document: "Document",
  list: "List",
  cards: "Cards",
  icons: "Icons",
};

export function parseLayout(value: unknown): Layout | null {
  return LAYOUTS.find((layout) => layout === value) ?? null;
}

/** Every layout but Document shows each entry once, with nothing inline and no section folds. */
export function isFlatLayout(layout: Layout): boolean {
  return layout !== "document";
}

export function isGridLayout(layout: Layout): boolean {
  return layout === "cards" || layout === "icons";
}

export const GROUPINGS = ["none", "attention", "agent", "status", "type", "parent"] as const;

/** What sorts a page's entries into groups: headings in a list, and whatever else a layout makes of them. */
export type Grouping = (typeof GROUPINGS)[number];

export const GROUPING_LABELS: Record<Grouping, string> = {
  none: "None",
  attention: "Attention",
  agent: "Agent",
  status: "Status",
  type: "Type",
  parent: "Parent",
};

/**
 * One page's grouping on this device. Without `by`, the page keeps its own:
 * a query's saved default, or nothing. `collapsed` holds folded groups' row keys.
 */
export type PageGrouping = { by?: Grouping; collapsed: string[] };
