import { useCallback, type MouseEvent } from "react";
import type { Action } from "../../../client/screen-types";
import type { ItemRow, Row, TextItemRow } from "../../../client/rows";
import { store } from "../../lib/api";
import { runRowAction } from "../../lib/actions";
import { useCompose } from "../../lib/compose";
import { keepKeyboardOpen } from "../../lib/keyboard";
import { canOpenRow, renameValue } from "../../lib/item";
import { addInsideDraft, gutterDraft, selectAndOpenRowActions } from "../../lib/row-actions";
import { caretFromPoint } from "./InlineText";
import { clickedTitleText, runChip } from "./ItemParts";
import { useListRows } from "./list";

export type Press = (action: Action, event?: MouseEvent) => void;

function unreachable(action: never): never {
  throw new Error(`unhandled screen action ${JSON.stringify(action)}`);
}

/** Maps what a press on a part of `row` does, as its screen node says, to web's handlers: the `ACTIONS` map by command id, and the store's and composer's row handlers. */
export function useAction(row: ItemRow | TextItemRow): Press {
  const listRows = useListRows();
  return useCallback((action, event) => {
    const rows = () => listRows().filter((candidate): candidate is Row => candidate.kind !== "draft");
    const rowAt = (key: string) => listRows().find((candidate) => candidate.key === key);
    switch (action.kind) {
      case "complete-todo":
        return void store.getState().toggleTodo(action.path);
      case "open-item":
        return void runRowAction("item.open", [row]);
      case "expand":
        return void store.getState().toggleExpand(action.key, row.kind === "item" ? row.item.path : row.entryPath);
      case "fold-section":
        return store.getState().toggleHeading(action.key);
      case "collapse-group": {
        const group = rowAt(action.key);
        return group?.kind === "group" ? store.getState().toggleGroup(group.pagePath, group.key) : undefined;
      }
      case "reveal-filtered":
        return store.getState().toggleDisclosure(action.collection);
      case "toggle-comments":
        return store.getState().toggleComments(action.path);
      case "toggle-metadata":
        return store.getState().toggleMetadata(action.path);
      case "insert-below":
        return gutterDraft(row, event?.altKey ?? false);
      case "add-inside": {
        const ghost = rowAt(action.key);
        return ghost?.kind === "ghost" ? addInsideDraft(ghost.directoryPath, ghost.depth) : undefined;
      }
      case "row-menu":
        return selectAndOpenRowActions(row, rows());
      case "edit-text": {
        if (row.kind !== "text-item") return;
        keepKeyboardOpen();
        return useCompose.getState().edit(row.key, event ? caretFromPoint(event.clientX, event.clientY, row.rawText.length) : row.rawText.length);
      }
      case "rename": {
        if (row.kind !== "item") return;
        if (event && !clickedTitleText(event)) return canOpenRow(row) ? void runRowAction("item.open", [row]) : undefined;
        const length = renameValue(row.item).length;
        keepKeyboardOpen();
        return useCompose.getState().edit(row.key, event && event.detail !== 0 ? caretFromPoint(event.clientX, event.clientY, length) : length);
      }
      case "open-chip": {
        if (row.kind !== "item") return;
        const chip = row.chips?.[action.index];
        return chip?.action ? runChip(row.item, chip.action) : undefined;
      }
      case "add-field-beside":
      case "field-menu":
      case "status-menu":
      case "edit-field":
        return;
      default:
        return unreachable(action);
    }
  }, [row, listRows]);
}
