import type { Row } from "../../../client/rows";

/** A Kanban column: the row that heads it, and the cards under it. The entries before the first heading form a column with no head. */
export type KanbanColumn = { head: Row | null; cards: Row[] };

/** Whether a row heads a Kanban column: a group heading, or the filtered row, whose column holds what it reveals (LAY-26). */
function headsColumn(row: Row): boolean {
  if (row.depth > 0) return false;
  return row.kind === "group" || row.kind === "filtered";
}

/** A Kanban page's rows as its columns, left to right in the page's order. */
export function kanbanColumns(rows: Row[]): KanbanColumn[] {
  const columns: KanbanColumn[] = [];
  for (const row of rows) {
    if (headsColumn(row)) columns.push({ head: row, cards: [] });
    else if (columns.length) columns.at(-1)!.cards.push(row);
    else columns.push({ head: null, cards: [row] });
  }
  return columns;
}
