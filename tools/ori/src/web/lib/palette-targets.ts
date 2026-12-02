import { store } from "./api";
import { useCompose } from "./compose";
import { useLocation } from "./location";
import { fieldRowByKey, isTitleRowKey } from "./field-rows";
import { currentSelectionMenu, fieldRowMenu, headerMenu, identityLineMenu, rowMenu, sectionHeaderMenu } from "./row-actions";
import { currentRowList } from "./row-cursor";
import type { PaletteTargets } from "./sheet";

/** What Cmd+K acts on, read before opening it steals focus from the row or editor. */
export function resolvePaletteTargets(): PaletteTargets {
  const trash = useLocation.getState().view === "trash";
  const row = trash ? null : rowTarget();
  return { row, page: trash || row?.source === "identity-line" ? null : pageMenu(), insertion: trash ? [] : insertionRows() };
}

function rowTarget(): PaletteTargets["row"] {
  const list = currentRowList();
  if (!list) return null;
  const rows = list.rows();
  const selection = currentSelectionMenu(rows);
  if (selection) return { menu: selection, source: "selection" };
  const editing = useCompose.getState().editing?.key;
  const edited = editing === undefined ? undefined : rows.find((row) => row.key === editing);
  if (edited) {
    const menu = rowMenu(edited, rows);
    if (menu) return { menu, source: "edit" };
  }
  const cursorKey = list.cursorKey();
  if (isTitleRowKey(cursorKey)) return identityLineTarget();
  const field = cursorKey === null ? null : fieldRowByKey(cursorKey, rows);
  if (field) return { menu: fieldRowMenu(field), source: "cursor" };
  const cursor = cursorKey === null ? undefined : rows.find((row) => row.key === cursorKey);
  const menu = cursor ? rowMenu(cursor, rows) : null;
  return menu ? { menu, source: "cursor" } : null;
}

/** The opened item's identity line, whose commands are the opened item's own. */
function identityLineTarget(): PaletteTargets["row"] {
  const state = store.getState();
  const item = state.zoomStack.length ? undefined : state.itemsByPath[state.currentPath];
  return item ? { menu: identityLineMenu(item), source: "identity-line" } : null;
}

/** The row being edited, else the row cursor, which a new item goes below, like `o`. */
function insertionRows(): PaletteTargets["insertion"] {
  const list = currentRowList();
  if (!list) return [];
  const rows = list.rows();
  const editing = useCompose.getState().editing?.key;
  const key = editing !== undefined && rows.some((row) => row.key === editing) ? editing : list.cursorKey();
  const row = rows.find((candidate) => candidate.key === key);
  return row && (row.kind === "item" || row.kind === "text-item") ? [row] : [];
}

function pageMenu(): PaletteTargets["page"] {
  const state = store.getState();
  const section = state.zoomStack.at(-1);
  const item = state.itemsByPath[state.currentPath];
  const menu = section ? sectionHeaderMenu(section) : item ? headerMenu(item) : null;
  return menu?.own?.length ? menu : null;
}
