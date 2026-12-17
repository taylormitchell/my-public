import { isDesktop } from "./desktop";
import { hasQuerySource, savedListingField } from "../../shared/directory";
import { GROUPING_LABELS, GROUPINGS, LAYOUT_LABELS, LAYOUTS, type Grouping, type Layout } from "../../shared/layout";
import { store } from "./api";
import type { Row } from "../../client/rows";
import { directoryRows, pageGroup, queryViewRows } from "../../client/view";
import type { SheetAction } from "./sheet";
import type { IconName } from "../components/ui/Icon";

export function currentViewRows(): Row[] {
  const state = { ...store.getState(), todoProperties: isDesktop() };
  const item = state.itemsByPath[state.currentPath];
  const rows = item && hasQuerySource(item)
    ? queryViewRows(state, state.currentPath, { scoped: true })
    : directoryRows(state, state.currentPath, { scoped: true });
  return rows;
}

export const LAYOUT_ICONS = { document: "file", list: "logs", cards: "cards", icons: "icons", kanban: "kanban" } as const satisfies Record<Layout, IconName>;

/** The layouts to choose from, with the device's current one marked. */
export function layoutChoices(): SheetAction[] {
  const current = store.getState().layout;
  return LAYOUTS.map((layout) => ({
    label: LAYOUT_LABELS[layout],
    flatLabel: `View as ${LAYOUT_LABELS[layout]}`,
    icon: LAYOUT_ICONS[layout],
    checked: layout === current,
    run: () => store.getState().setLayout(layout),
  }));
}

/** The groupings to choose from for the opened page. A page with a saved group can always go back to it. */
export function groupingChoices(): SheetAction[] {
  const state = store.getState();
  const path = state.currentPath;
  const query = state.queriesByPath[path];
  const stored = savedListingField(state.itemsByPath[path], "group");
  const chosen = state.groupings[path]?.by;
  const shown = pageGroup(state, path) ?? "none";
  const choice = (label: string, by: Grouping | undefined, current: boolean): SheetAction => ({
    label,
    flatLabel: `Group by: ${label}`,
    checked: current,
    run: () => store.getState().setGrouping(path, by),
  });
  return [
    ...(stored ? [choice(`As saved (${stored})`, undefined, chosen === undefined)] : []),
    ...GROUPINGS.filter((by) => by !== "parent" || query).map((by) => choice(GROUPING_LABELS[by], by, chosen === by || (!stored && !chosen && by === shown))),
  ];
}
