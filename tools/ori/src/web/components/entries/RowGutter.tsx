import { parseDirectoryText } from "../../../shared/directory";
import { displayTitle } from "../../../client/types";
import type { TextItemRow, ItemRow, Row } from "../../../client/rows";
import { fieldRowTitle, isFieldRow } from "../../../client/fields";
import { canInsertDraft, gutterDraft, selectAndOpenRowActions } from "../../lib/row-actions";
import { Icon } from "../ui/Icon";
import { useListRows } from "./list";

/** Desktop hover controls in the margin left of a row: insert beside it, and drag or open its actions. */
export function rowName(row: Row): string {
  return row.kind === "item" ? displayTitle(row.item) : row.kind === "text-item" ? parseDirectoryText(row.rawText).text.trim() || "text item" : isFieldRow(row) ? fieldRowTitle(row) : "row";
}

export function RowGutter({ row }: { row: ItemRow | TextItemRow }) {
  const listRows = useListRows();
  const name = rowName(row);
  return (
    <span className="row-gutter" data-component="gutter" data-no-select>
      {canInsertDraft(row) ? (
        <button
          type="button"
          className="row-add"
          data-component="add-control"
          data-action="create"
          tabIndex={-1}
          data-no-gesture
          aria-label={`Add below ${name}`}
          title="Add below (Alt-click: above)"
          onClick={(event) => {
            event.stopPropagation();
            gutterDraft(row, event.altKey);
          }}
        ><Icon name="plus" size={16} /></button>
      ) : null}
      <button
        type="button"
        className="row-handle"
        data-component="drag-handle"
        data-action="menu"
        tabIndex={-1}
        aria-label={`Actions for ${name}`}
        title="Drag to move, click for actions"
        onClick={(event) => {
          event.stopPropagation();
          selectAndOpenRowActions(row, listRows().filter((candidate) => candidate.kind !== "draft"));
        }}
      ><Icon name="grip" size={16} /></button>
    </span>
  );
}
