# Layouts and item display

This document owns layouts (how a container's entries are arranged), grouping (how a layout sorts a page's rows into groups), and item display (whether Document shows an entry as its content or as a file row). Row anatomy is owned by [opened-views.md](opened-views.md) VW-11.

## Shared rules

**LAY-01 One current layout.** The layouts are Document, List, Cards, Icons and Kanban. One current layout applies at once to every container in this client, lasts across restarts, starts as Document, and is stored on the device, never in the workspace, so it is not shared and is not an undo step ([state-and-persistence.md](../foundations/state-and-persistence.md) ST-15). File and link details pages have no layout; section pages do. Why: ORI-65, ORI-68, ORI-224.

**LAY-02 Document.** Document is the arrangement the rest of this catalogue describes: entries inline in directory order, with expansions, heading folds, drafts in place, and text edited where it reads. When the page is grouped (LAY-19) it keeps all of that under group headings, and the rows nested under an expanded entry stay with it.

**LAY-03 List.** List shows every entry as one row in directory order, with nothing inline. Everything is a file: a text or heading is a file row labeled by its filename. Long titles stay on one line with an ellipsis.

**LAY-04 Cards.** Cards is a responsive grid. Each card shows the glyph and title, a plain-text preview (a todo's description or next action, a folder's first entries or its expression, a link's activity or URI, a text file's first lines, a binary file's media type), and the row's state and chips.

**LAY-05 Icons.** Icons is a grid of large type icons with the name beneath, clamped to two lines. A todo's icon is its state shape and a session link's icon shows its session state. Chips and previews do not show.

**LAY-06 What only Document shows.** The other layouts show each entry exactly once: expansions, previews and section folds do not apply, Expand, Collapse and the layer commands are not offered, and blank texts do not show. Kanban keeps the headings that head its columns and shows no others (LAY-26). Group headings show and fold in every layout (LAY-22). A flat layout never writes disclosure, so automatic reveals (DIS-10) do not happen there, and returning to Document shows the shared disclosure as it was ([disclosure.md](../patterns/disclosure.md)). Selection, Select section and Move in a flat layout act only on what shows.

**LAY-07 Grids keep the row grammar.** Cards and Icons use the same rows, targets and commands as Document. Three things differ because a cell is not a line of text:

- The words of a cell's title edit it, its icon opens it (a todo's icon is its checkbox), and the rest of its surface opens it (INT-15, ORG-01).
- Moving down or up moves the cursor to the nearest cell of the next or previous line; moving left or right goes to the previous or next cell in directory order, wrapping across line ends. Extending a selection selects the run in directory order.
- A drag lands between two cells, shown by a vertical bar, or inside a folder or todo when dropped on the middle of its cell.

**LAY-09 Editing in a grid.** A creation draft or pending row takes a whole grid line at its position until it closes. Rename edits the title inside its cell. A text's cell is a file cell, so its text edits in the file page or back in Document.

**LAY-10 Creation in flat layouts.** Creation commands work in every layout, with drafts at their insertion point. A text is a file row with no inline text editor, and an empty draft creates nothing: leaving it abandons it and Enter on it does nothing, unlike EDT-06. Add inside and Indent put entries in a container this layout does not reveal, so they leave the screen.

**LAY-11 Switching.** View as offers Document, List, Cards, Icons and Kanban with the current one marked, and Group by sits beside it (LAY-19). Command search lists View as Document, View as List, View as Cards, View as Icons and View as Kanban. Why: ORI-82, ORI-224.

**LAY-12 Item display.** Content and file are two modes of showing an entry in Document, a choice about the entry stored in the parent directory's metadata, shared by every client and device, and undoable. A todo's row counts as its content, so a todo has no choice. A Markdown file follows its directory's default, which starts as file, so Ori stores content as an override on each text and heading it creates. A plain text file and an image show as a file. Folders, queries, links and other files have one way to show. A symlink can flip when its target can, and its choice belongs to the symlink's own placement. Why: ORI-65, ORI-68, ORI-75.

**LAY-13 Storage.** Only what differs from the directory's default is stored. A malformed stored value counts as unset, the rest of the listing keeps working, and `check` reports it.

**LAY-14 Showing as content.** One line of Markdown reads as a text ([text-items.md](text-items.md) BLK-01). Longer Markdown shows rendered in full, with the file page's reading rules (FIL-05) plus tables, task lists and images; task-list checkboxes are read-only. Plain text shows as wrapped lines. An image shows the picture, up to the page's width, or its file name if it cannot be read. A file that cannot be shown, such as one over the edit limit, keeps its file row.

**LAY-15 Editing content in place.** Activating the text, or Enter on its row, edits a Markdown or plain text entry shown as content in place as raw source, with the caret at the activated words. It is an inline editor: leaving it commits (EDT-04) and Escape commits and returns the row cursor. Each commit is one undo step, version-checked; a conflict keeps the text and offers Reload and Copy my text. Enter inserts a line break, except in one line of Markdown, where it composes ([text-items.md](text-items.md) BLK-03). Rename shows the file row while it edits. The row keeps its menu, selection, drag and Open control, which opens the file page.

**LAY-16 Showing as file.** A text shown as a file is an ordinary file row: the file glyph, its filename, and an Open control that opens the file page. A heading shown as a file is no longer a heading, so its section ends until it shows as content again ([model.md](../foundations/model.md) MOD-08, MOD-18).

**LAY-17 Choosing.** Show as content and Show as file appear in Document on rows that can flip, and on a selection when every selected row can; a mixed selection offers both. The opened container's header offers Show Markdown as content here, or Show Markdown as files here when that is its default. Setting a default drops overrides that now equal it. Each command is one undo step across every directory it touches.

**LAY-18 Display travels with its entry.** Rename, Move and Copy carry an entry's override to its new name, directory or copy. Delete and Cut take it out with the entry and record it with the trash entry; Restore, Paste of a cut entry and Undo bring it back unchanged.

**LAY-19 Group by belongs to every layout.** Group by groups a page's rows under whole-line group headings in Document, List, Cards and Icons, and into columns in Kanban (LAY-26). The page's grouping is one choice on this device, even None, over the saved group of the folder or todo, else Heading on a Kanban board and nothing elsewhere. Section pages have no Group by. The command offers None, Heading, Attention, Agent, Status, Type and, on a page with a query, Parent, with the current one marked; a saved group is also offered as As saved. A saved Heading, Attention, Agent, Status, Type or Parent is that same grouping; any other saved field groups by its value, with or without a query. Command search lists Group by: None and the rest. Why: ORI-225.

**LAY-20 The groupings.** Groups appear in a fixed order, except Heading groups, which appear in page order. Empty groups do not show, and each row sits in exactly one group.

- Heading. Each top-level heading of the page's own entries, the shallowest level among them, is a group named by its text, and that heading row is the group's header. Entries before the first heading form No heading, which comes first. A deeper heading joins its top-level group. A query's results are not under any heading, so they are in No heading.
- Attention. A todo that is not done or closed goes to the first that fits, judged by the state its row shows ([todos.md](todos.md) TDO-02). Needs you: its agent's unread reply, needs permission, question or failure, or Your move. Working: its agent working or watching. Due: due today or overdue. Waiting: blocked or scheduled later. Every other row goes to Everything else, including done and closed todos, folders, files and links. An unreachable session counts as no session. Why: ORI-134, ORI-135, ORI-143.
- Agent. Each row goes to its session link's session's live state, or for a todo its assignee's ([agents.md](agents.md) AGT-02), whatever the todo's own state: Working (working or watching), Needs you (needs permission, question, or an unread reply on an open todo or session link), Failed, Idle, Unknown (the session is unreachable, not answered yet, or in an unknown state), then No session (no session, one missing from a reachable server, or an assignee that is not a session). A row moves to its new group as soon as its session's state changes. Why: ORI-189.
- Status. In progress, Your move, Ready, Blocked, Scheduled, Backlog, Done, Closed, then No status for rows that are not todos. A todo's group is the state its row shows.
- Type. Todos, Folders, Links, Files, then Other. A folder with a query is in Folders.
- Parent. One group for each directory the rows live in, in order of first appearance, named by the directory, so its rows drop their parent chip.

**LAY-21 One choice per page, on this device.** A grouping applies to the opened page alone, at once, lasts across restarts, and is never written to the workspace or an undo step. Folded groups are remembered the same way. A page's grouping follows its path, so renaming or moving the page starts it fresh.

**LAY-22 Grouped rows keep the grammar.** Inside a group, rows keep the page's order, so a manual order still shows. A page is one list of its entries in one order and grouping only regroups it for display: a query's own entries are not forced above the groups. A row's nested rows stay with it in its group. Group headings are labels (QRY-06): the cursor, ranges and selection pass over them. A heading shows its row count and activating it folds the group; folded rows leave the screen, the cursor and any selection. The filtered row and what it reveals stay after the last group. The page's own headings do not fold while it is grouped, and a stored fold is ignored until the grouping is removed. Rows keep their usual menus, targets, selection and Undo; a selection can span groups but cannot be moved up, down or dragged while it does (LAY-23).

**LAY-23 Reordering in a grouped page.** Move up and Move down change the page's order, landing next to the neighbour in the group. At a group's edge they cross into the neighbouring group exactly as dragging onto it does: the row lands at the near edge and takes that group's value, as one undo step. A drag within a group reorders it. A drag onto another group is an explicit request to change what sorted the row there: it writes that group's value, overwriting an existing one, and lands next to its neighbour in the new group, as one undo step; the item keeps its folder (PLC-12). What sits directly above the drop decides the group: the gap above a group's heading is the end of the group before it, and the gap below the heading is the top of that group. It uses the write that fills a new item (QRY-13): a status, a date, an assignee or owner, or a folder. Where the value cannot be written, for a Type, Attention, Agent or `(none)` group or a group on `createdAt`, `activityAt` or `touchedAt`, a move stays put and says so with the edge status, and a drop is refused. A row with no field to hold the value, such as an own text or file, moves across with nothing written and follows LAY-24's row-before rule. A selection inside one group crosses together, and the group must be writable. Moved a level sideways onto a row that holds children, a drag drops into it as on any page ([placement-and-ranges.md](../patterns/placement-and-ranges.md) PLC-06). A Heading group has no value to write: a drop on it moves the rows into that heading's section, placed beside the row the gap is by, or under the heading when no other row of the group is there, and a drop on a query's Heading group is refused. Indent needs a container directly above in the same group. Why: ORI-79, ORI-141, ORI-213, ORI-225.

**LAY-24 Creating in a grouped page.** Insert above and below open their draft next to the row, on directory entries and on results alike. The new entry is placed next to that row in the page's order and, on commit, shows in the group it belongs to, which may not be the row's. The page fills its empty fields from the group's value where it can hold one (QRY-13), so a todo made with `[] ` under Tomorrow gets tomorrow's date and stays there. A new text has no value for a grouped field, so it stays with the row before it: Insert below under Tomorrow stays under Tomorrow, and on a Heading group a new entry joins the section of the row before it. Insert above the first row of a group is the known edge: the text joins the previous group after commit, or "(none)" when nothing precedes it. A draft with no neighbour, from Add or a new item command, opens at the end of the last group, above any filtered row.

**LAY-25 Kanban.** Kanban is a board of columns side by side, left to right in the page's order, that scrolls sideways when they do not fit. Each column is a group (LAY-26) and, under its group heading, one flat list of cards in the page's order. A card is a Cards cell (LAY-04, LAY-07) laid out denser: the glyph and title, up to three lines, the description or next action of a todo or the first lines of a file in up to two dim lines, then the row's chips; a folder or todo does not preview its entries. A column's heading shows how many cards it holds. The filtered row heads a last column of what it reveals. Why: ORI-224, ORI-225.

**LAY-26 Columns are the groups.** A page's columns are its groups (LAY-19). A Kanban page with no Group by choice and no saved group groups by Heading, so a page whose headings start at `##` has a column per `##`, and the entries before the first heading form a No heading column, first. Group by None gives one column with no heading. A section page groups the same way inside the section: zoomed into a `##` heading whose entries use `###`, the `###` headings are the columns, and the zoomed heading is not one. On a board grouped by Heading a deeper heading does not show, so its entries read as part of its column; on a board grouped by anything else, headings show as file cards as in the other flat layouts. Why: ORI-224, ORI-225.

**LAY-27 Moving on a board.** On a board grouped by Heading, a column's heading stands for its whole section, hidden deeper headings included, as a folded heading stands for its section (PLC-11): dragging it between two columns moves the section there, before the column it lands left of or after the last, and Move to… carries the section too. Delete, Cut and Copy still act on the heading alone (BLK-09). A card dragged onto a column lands in the gap the pointer shows, at the top of the column directly below its heading, between two cards, or after the last; the entry moves in the directory's order, so a card dropped on another column joins that heading's section, as one undo step. On a board grouped by another field, a drop on another column writes that group's value as LAY-23 says. Why: ORI-224, ORI-225.

## Context variants

Queries use the same layouts, and Group by applies to a folder's own entries and a query's results alike. A query only decides which items a page includes: in List a text or heading result is a file row, and in Document a result in content mode in its home directory shows as rendered text and edits its source file; a result keeps its query chip and stays a result row (QRY-07). Dropping onto a group writes its value on a plain folder's entries as on a query's results; a todo with a query refuses it, since what is dropped into it is placed physically (QRY-14). Why: ORI-125.

## Client profiles

### TUI

LAY-01, LAY-11: Document and List only (PA-39); a stored Cards, Icons or Kanban falls back to List.

LAY-14, LAY-15, LAY-16: Show as content puts every line of a text file under its row as line rows (FIL-04) with Markdown raw, and an image keeps its file row (PA-40, ORI-65).

LAY-19, LAY-21: No Group by control yet (OD-12). It groups a folder's saved group only, by the saved field's value, with the same own-entry placement and order as the web (LAY-22, LAY-24) but no count or fold on headings, and moves rows across groups writing the neighbouring group's value (ORI-75, ORI-79).

### Web

LAY-01, LAY-11, LAY-19: All four layouts and Group by, in the header menu (ORI-65).

LAY-17: Show as content and Show as file are in a row's menu and action sheet; the header-level commands are in the header menu.

### Web desktop

LAY-11, LAY-19: View as and Group by are submenus of the header menu, with a check on the choice in effect; the top bar has no View control (ORI-173).

LAY-07: In Cards the hover Open control also opens a cell, and a cell's hover controls float above its top edge.

### Web phone

LAY-11, LAY-19: The header menu's sheet offers View as and Group by. Cards shows two columns and Icons three.

LAY-25: A Kanban column is most of the screen wide and the board snaps to a column's left edge as it scrolls; a card moves by press, hold and drag.

### iOS

LAY-25, LAY-26: The board's columns are drawn as on the web phone, and a column's cards are Cards cells laid out denser.

LAY-27: A card moves to another column by its menu's Move to column…, offered on a board grouped by Heading, which lists the columns and puts the card at the end of the chosen section, not by a drag across columns (PA-62).
