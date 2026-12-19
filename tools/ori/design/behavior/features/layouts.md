# Layouts and item display

This document owns the intent behind layouts (how a container's entries are arranged), grouping (how a layout sorts a page's rows into groups), and item display (whether Document shows an entry as its content or as a file row). The layouts are Document, List, Cards, Icons and Kanban; what each draws is in `core/ori-view`.

## Shared rules

**LAY-01 One current layout.** The layout is one choice per device, applied to every container. It is stored on the device, never in the workspace, so it is not shared and is not an undo step. Why: ORI-65, ORI-68, ORI-224.

**LAY-06 What only Document shows.** The other layouts show each entry exactly once, with no expansions, previews or section folds, and they never write disclosure, so returning to Document shows the shared disclosure as it was.

**LAY-10 Creation in flat layouts.** Creation works in every layout, but a text there is a file row with no inline editor, so a blank text shows as an untitled file. An empty draft left by any route keeps a blank text there, as in Document (EDT-06). Why: ORI-229.

**LAY-12 Item display.** Content and file are two ways Document shows an entry, a choice stored in the parent directory's metadata, so every client and device shares it and it is undoable. A heading shown as a file is no longer a heading, so its section ends until it shows as content again. Why: ORI-65, ORI-68, ORI-75.

**LAY-18 Display travels with its entry.** Rename, Move, Copy, Delete, Cut and Restore carry an entry's display choice with it, so an entry looks the same after any of them.

**LAY-19 Group by belongs to every layout.** Group by regroups a page's rows under headings in every layout, as columns in Kanban, so a board is a grouped page seen sideways. It is one choice per page on this device, over the folder's or todo's saved group, and follows the page's path. Section pages have no Group by. Why: ORI-224, ORI-225.

**LAY-20 The groupings.** Each row sits in exactly one group. Attention puts a todo that is not done or closed in the first group that fits, judged by the state its row shows: Needs you, Working, Due, Waiting. Everything else, including done and closed todos and every non-todo, goes to Everything else. Why: ORI-134, ORI-135, ORI-143, ORI-189.

**LAY-22 Grouped rows keep the grammar.** Grouping only regroups a page's one ordered list for display, so rows keep the page's order inside a group and a row's nested rows stay with it. Group headings are labels the cursor and selection pass over, and the filtered row stays after the last group.

**LAY-23 Reordering in a grouped page.** A drag onto another group is an explicit request to change what sorted the row there: it writes that group's value, overwriting any, as one undo step, and the item keeps its folder (PLC-12). Where a group's value cannot be written, a move says so and a drop is refused. Why: ORI-79, ORI-141, ORI-213, ORI-225.

**LAY-24 Creating in a grouped page.** A new entry takes the group's value where the page can hold one, so a todo made under Tomorrow gets tomorrow's date. A text has no such value, so it stays with the row before it.

## Context variants

Queries use the same layouts: a query only decides which items a page includes, and a result keeps its query chip and stays a result row. Dropping onto a group writes its value on a plain folder's entries as on a query's results, but a todo with a query refuses it, since what is dropped into it is placed physically. Why: ORI-125.
