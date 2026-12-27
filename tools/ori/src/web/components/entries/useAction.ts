import { useCallback, type MouseEvent } from "react";
import type { Action } from "../../../client/screen-types";
import { isFieldRow } from "../../../client/fields";
import type { Row } from "../../../client/rows";
import { store } from "../../lib/api";
import { openPath } from "../../lib/location";
import { runRowAction } from "../../lib/actions";
import { useCompose } from "../../lib/compose";
import { keepKeyboardOpen } from "../../lib/keyboard";
import { canOpenRow, renameValue } from "../../lib/item";
import { addInsideDraft, gutterDraft, openFieldActions, selectAndOpenRowActions } from "../../lib/row-actions";
import { useSheet } from "../../lib/sheet";
import { caretFromPoint } from "./InlineText";
import { clickedTitleText, runChip } from "./ItemParts";
import { useListRows } from "./list";

export type Press = (action: Action, event?: MouseEvent) => void;

function unreachable(action: never): never {
  throw new Error(`unhandled screen action ${JSON.stringify(action)}`);
}

/** Maps what a press on a part of `row` does, as its screen node says, to web's handlers: the `ACTIONS` map by command id, and the store's and composer's row handlers. */
export function useAction(row: Row): Press {
  const listRows = useListRows();
  return useCallback((action, event) => {
    const rows = () => listRows().filter((candidate): candidate is Row => candidate.kind !== "draft");
    const reorderable = row.kind === "item" || row.kind === "text-item" ? row : null;
    const rowAt = (key: string) => listRows().find((candidate) => candidate.key === key);
    switch (action.kind) {
      case "complete-todo":
        return void store.getState().toggleTodo(action.path);
      case "open-item":
        return void runRowAction("item.open", [row]);
      case "expand":
        return reorderable ? void store.getState().toggleExpand(action.key, reorderable.kind === "item" ? reorderable.item.path : reorderable.entryPath) : undefined;
      case "fold-section":
        return store.getState().toggleHeading(action.key);
      case "zoom-section":
        return void runRowAction("view.zoom-in", [row]);
      case "collapse-group": {
        const group = rowAt(action.key);
        return group?.kind === "group" ? store.getState().toggleGroup(group.pagePath, group.key) : undefined;
      }
      case "reveal-filtered":
        return store.getState().toggleDisclosure(action.collection);
      case "toggle-comments":
        return store.getState().toggleComments(action.path);
      case "toggle-metadata":
        return store.getState().toggleMetadata(action.path, action.place);
      case "insert-below":
        return reorderable ? gutterDraft(reorderable, event?.altKey ?? false) : undefined;
      case "add-inside": {
        const ghost = rowAt(action.key);
        return ghost?.kind === "ghost" ? addInsideDraft(ghost.directoryPath, ghost.depth) : undefined;
      }
      case "row-menu":
        return selectAndOpenRowActions(row, rows());
      case "show-more-lines":
        return store.getState().revealFileRows(action.key.replace(/^show-more:/, ""));
      case "add-comment":
        return useSheet.getState().open({ kind: "comment", path: action.path, anchor: event?.currentTarget instanceof HTMLElement ? event.currentTarget : undefined });
      case "add-field-beside":
        return void runRowAction(event?.altKey ? "item.insert-above" : "item.insert-below", [row]);
      case "field-menu":
        return isFieldRow(row) ? openFieldActions(row) : undefined;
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
      case "open-location":
        return void openPath(action.path, { physical: true });
      case "retry-create":
        return useCompose.getState().retryPending(action.id);
      case "status-menu":
      case "edit-field":
        return;
      default:
        return unreachable(action);
    }
  }, [row, listRows]);
}
