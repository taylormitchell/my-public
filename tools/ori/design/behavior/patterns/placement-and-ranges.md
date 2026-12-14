# Placement and ranges

This document owns where things go: insertion points for every creation and paste route, reordering, moving, indenting, drag and keyboard equivalence, anchor validation, selection compatibility, and focus after structural changes.

## Shared rules

**PLC-01 Placement intents.** Every placement resolves to a container plus either an anchor sibling with above or below, or the container's top or end. Any physical entry can be placed between any siblings regardless of kind, or inside any container (a folder or todo). Files have no children, and headings are not containers. A symlink to a container accepts entries into its target (MOD-11). Workspace boundaries, cycle prevention, and move-collision checks (PLC-04) still apply; query results keep their own rules (QRY-07). Above and below refer to siblings in the container's full order, never to the next visual row. Why: ORI-46, ORI-42.

**PLC-02 Insertion points.** Each creation and paste route has one insertion point:

| Route | Container | Position |
| --- | --- | --- |
| Insert above or below a row | The row's host directory | Above or below that entry |
| Add inside a container row | That container | Its end; the container expands |
| Add in a directory page, or Insert in an empty page | The opened directory | Its top |
| Add in a section page | The section's directory | Directly below the section's heading |
| Add to section on a heading row | The heading's directory | After the last entry of that heading's section |
| Paste below or above a row | The row's host directory | Below or above that entry |
| Paste inside a container row | That container | Its end |
| Enter continuation | The draft's container | Directly after the committed entry |

A placement in a query page uses the query directory; next to a result it also records the query's manual order (QRY-05). The Paste command pastes inside an expanded container, while Paste below and Paste above always place next to the row. Creating or pasting into folded or collapsed content reveals it (DIS-10). Why: DEC-15, ORI-66, ORI-123.

**PLC-03 Reorder.** Move up and Move down place the target immediately above or below the adjacent visible sibling in the same host, so every press visibly moves it past one row. If the new position lies inside a folded section, that section unfolds and the target keeps focus. An unfolded heading moves alone (MOD-09); a folded one carries its section (PLC-11). At the first or last position of a folder shown in an inline expansion, the move steps out into the folder's parent, above or below the folder, with focus following; repeated moves keep stepping out until the opened page's own container, where the command is unavailable and says so. Stepping out is unavailable inside symlinked folders and in query results. In query results, reordering changes the manual result order (QRY-05). In a grouped page it crosses into the neighbouring group and writes its value (LAY-23). Why: DEC-16, ORI-37.

**PLC-04 Move to.** Move to… places the targets into a chosen container at its end in their order, by why each is on its page (PLC-12): a row that lives in the page's folder is relocated with its references rewritten (MOD-12), and any other row is linked there and leaves its query as Remove takes it away (ORG-04). Destinations are containers, excluding each target and its descendants and any container that already holds every target. A name collision rejects the move, keeps the chooser open with the error, and changes nothing; the same holds for every other move (Indent, Outdent, drag, Move and leave link…). Move and leave link… takes only rows that live in the page's folder. Why: ORI-126, ORI-213.

**PLC-05 Indent and Outdent.** Indent moves the targets into the entry immediately above them in the same host when it is a container, at its end, and expands it; otherwise it is unavailable. Outdent moves the targets out of the inline-expanded container that holds them, to just below that container; it is unavailable at the top level of the opened page, where leaving the page is a Move. Neither changes text level (BLK-08). In an open creation draft Tab and Shift+Tab do the same to the draft's insertion point (NEW-01), keeping its text and caret: it goes into the container above it at its depth, at that container's end, which expands, or out to just below its parent entry; where a row would not move, nothing happens. Why: DEC-14, DEC-15.

**PLC-06 Gestures resolve to the same intents.** Dragging and keyboard moves produce the same placements as the menu commands. A drag previews the destination container and the exact gap; moving sideways changes depth one level at a time, nesting into the container above or leaving an expanded container as Indent and Outdent would. A row's top and bottom edges always offer a sibling gap; a container's nesting target never consumes it. Dropping onto a heading's text is not nesting. In a grouped page a drop onto another group writes that group's value (LAY-23). Dragging a row of a selected run moves the whole run, on every kind of page, landing together at the drop in its order; the run's rows dim while it moves and the drag preview shows how many it carries. With the link modifier it places links instead (LNK-04). Where rows drag along one order instead of by depth (a query or grouped page), moving a level sideways onto a row that holds children drops into it, at its end. A drop of a row that does not live in the page's folder follows PLC-12, on every kind of page and into any expanded row's children. While a scattered selection exists, dragging its rows does not start, and the client says the selection moves with Move to…. Why: ORI-46, ORI-48, ORI-141, ORI-188, ORI-213.

**PLC-07 Anchors are revalidated.** A placement captured in a menu, chooser, drag, or draft is checked when applied. If the anchor or destination is gone, a move or reorder is rejected with a message and nothing changes; a creation or paste lands at the end of its container (or section) and the feedback says so, because losing new content is worse than misplacing it. Ori never retargets a placement to a different neighbor. Why: DEC-15.

**PLC-08 Selection compatibility.** A selection used as a target lies in one host (INT-05) and may be a run or scattered. A multi-target command is available only when every selected row is eligible; its owner states eligibility (Complete needs todos, Turn into todo needs texts). Mixed kinds are fine for structural commands, and for Remove, which removes each row by its own reason in one undo step (ORG-04).

| Accepts a scattered selection | Needs a run |
| --- | --- |
| Complete or Reopen, Today, Tomorrow, Later, Move to…, Add to…, Move and leave link…, Delete, Cut, Copy, Copy as link, Copy text, Turn into, Shift text, and in the Trash page Restore and Delete permanently | Move up, Move down, Indent, Outdent, and dragging the selection |

A command that needs a run is unavailable on a scattered selection and says why (INT-14). Why: ORI-08, DEC-17, DEC-47b.

**PLC-09 Selections move as a text.** Reordering, indenting, and outdenting a run keep it one contiguous run in order. Move to…, Add to…, and pasting place a selection's items, run or scattered, as one contiguous run in display order at the destination. Move and leave link… leaves each link at its own original position. Why: ORI-08, DEC-17.

**PLC-10 Focus after structural changes.** After a structural change made here, focus stays on the moved or created entry when it is visible; otherwise it moves to the next surviving row from its old position, then the previous one, then the header. If the opened item moved or was renamed, the page follows it (NAV-11).

**PLC-11 A folded heading stands for its section.** Every placement of a folded heading's row (reorder, Indent, Outdent, Move to…, drag, and on a selection including it) carries the heading and its whole section, hidden entries included. An unfolded heading moves alone. A moved folded heading that would land directly below a folded heading whose section it ends (equal or lower level) lands after that section instead of splitting it; anything else placed below a folded heading lands first in its section, which unfolds (DIS-10). If a move leaves other entries inside a moved folded heading's section, it unfolds. Delete, Cut, and Copy still act on the heading alone (BLK-09). Why: DEC-56, ORI-126.


**PLC-12 Move by why the row is there.** Move, by drag, Move to… or Cut then Paste, gives a row the destination's reason to be there and takes away the source's, and never deletes. A destination is a place (a folder's or todo's children, including an expanded row's children on any page) or a fact (a query page, or a group of a grouped page). On a place, a row that lives in the page's folder moves its file, a link moves the link, and any other row is linked there; a query match then loses the fact its query selects it by, as Remove takes it away (ORG-04), and a row with nothing to take away, such as one in a list of recent todos, stays. On a fact, the item gets the field creating it there would write (QRY-13, LAY-23) and keeps its folder. A match's file never moves by Move; opening it or revealing it in its folder is how to move it. Alt places a link and leaves the source as it was (LNK-04). Each drop is one undo step, and no outcome is shown before it: the feedback names what happened, both halves ("Linked Call Sunlife in Christmas · Later in Today"), with Undo. Why: ORI-213.
## Context variants

Inside an inline expansion a row's host is the expanded container. In a section page, reorders and inserts stay in the section's directory, and an entry reordered past the boundary leaves the page. Next to a query result, Insert and Paste use the query directory and its combined order; Indent and Outdent are unavailable on results (QRY-07).

## Client profiles

### TUI

- PLC-03, PLC-06, ORI-181: Alt with `j`/`k` or the arrow keys reorders (Alt+Shift with either also does, and in Cards and Icons Alt+Shift with `h`/`l` or Left and Right), Tab and Shift+Tab indent and outdent, `m` is Move to…, and `M` is Add to….
- PLC-02: `p` pastes inside an expanded container, and `P` is Paste above.
- PLC-08: The selection is always a run, so every multi-target command is available.

### Web

- PLC-04: Move to… is in the action sheet, so a placement is possible without dragging.
- PLC-03, PLC-05: With a hardware keyboard, Alt+Shift or Cmd and Ctrl+Shift with Up and Down move the cursor row, Tab and Shift+Tab indent and outdent it, and Alt with `j`/`k` or Up and Down also move it, as does Alt+Shift with `j`/`k` (ORI-181).
- PLC-02: `p` and Cmd or Ctrl+V paste inside an expanded container.

### Web desktop

- PLC-06: Rows are dragged with the pointer or from the drag handle in the gutter. Why: ORI-55.
- PLC-06, LNK-04: Holding Alt during a drag places links.
- PLC-06: A field row's or link row's drag handle moves it only among its own item's fields or its own list's links, never among entries, and each drop is one undo step (VW-12, TDO-05, TDO-08, ORI-163).

### Web phone

- PLC-03, PLC-05, PLC-06: Rows are reordered, nested and un-nested by hold-and-drag; the action sheet has no Move up, Move down, Indent, Outdent, or Shift text (PA-07).
