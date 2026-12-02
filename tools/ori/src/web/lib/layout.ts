import { z } from "zod";
import { GROUPINGS, parseLayout, type Layout, type PageGrouping } from "../../shared/layout";

const LAYOUT_KEY = "ori:layout";
const GROUPINGS_KEY = "ori:groupings";

const Groupings = z.record(z.string(), z.object({ by: z.enum(GROUPINGS).optional(), collapsed: z.array(z.string()) }));

export function storedLayout(): Layout {
  try {
    return parseLayout(localStorage.getItem(LAYOUT_KEY)) ?? "document";
  } catch {
    return "document";
  }
}

export function rememberLayout(layout: Layout): void {
  try { localStorage.setItem(LAYOUT_KEY, layout); } catch {}
}

export function storedGroupings(): Record<string, PageGrouping> {
  try {
    const stored = Groupings.parse(JSON.parse(localStorage.getItem(GROUPINGS_KEY) ?? "{}"));
    return Object.fromEntries(Object.entries(stored).map(([page, grouping]) => [page, { ...grouping, collapsed: grouping.collapsed.map((key) => key.replace(/:type:block$/, ":type:text")) }]));
  } catch {
    return {};
  }
}

export function rememberGroupings(groupings: Record<string, PageGrouping>): void {
  try { localStorage.setItem(GROUPINGS_KEY, JSON.stringify(groupings)); } catch {}
}
