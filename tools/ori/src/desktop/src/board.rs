//! A Kanban page's board (LAY-25, LAY-26): its columns from the rows `ori-view` built, grouped as web's `kanbanColumns` groups them.

use crate::page::Kind;
use crate::tab::{Line, Tab};

/// A column: the line that heads it (none for the entries before the first heading) and the lines under it, in the page's order.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Column { pub head: Option<usize>, pub cards: Vec<usize> }

/// Whether a line heads a column: a heading the page's rows kept, a group, or the filtered row (LAY-26).
pub fn heads(line: &Line) -> bool {
    line.row.depth == 0 && matches!(line.row.kind, Kind::Group | Kind::Filtered { .. } | Kind::Text { heading: Some(_), .. })
}

/// The board's columns, left to right, as indexes of the tab's lines. Comments are not part of the board.
pub fn columns(tab: &Tab) -> Vec<Column> {
    let mut columns: Vec<Column> = Vec::new();
    for (i, line) in tab.lines.iter().enumerate().filter(|(_, line)| !tab.after(line)) {
        if heads(line) {
            columns.push(Column { head: Some(i), cards: Vec::new() });
        } else if let Some(column) = columns.last_mut() {
            column.cards.push(i);
        } else {
            columns.push(Column { head: None, cards: vec![i] });
        }
    }
    columns
}
