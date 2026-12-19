# Placement and ranges

This document owns the intent behind where things go: insertion, reorder, move, indent, and drag. `core/ori-view` decides each placement, and the property suite in `core/ori-host/tests/sessions.rs` holds that an item lands where the core placed it.

## Shared rules

**PLC-01 Placement intents.** Any physical entry can be placed between any siblings regardless of kind, or inside any container. Above and below refer to the container's full order, never to the next visual row. Why: ORI-46, ORI-42.

**PLC-03 Reorder.** Every press of Move up or Move down visibly moves the target past one row. Why: DEC-16, ORI-37.

**PLC-04 Move to.** A name collision rejects the whole move, keeps the chooser open with the error, and changes nothing. Why: ORI-126, ORI-213.

**PLC-06 Gestures resolve to the same intents.** Dragging, keyboard moves, and menu commands produce the same placements. While a scattered selection exists, its rows do not drag, and the client says the selection moves with Move to…. Why: ORI-46, ORI-48, ORI-141, ORI-188, ORI-213.

**PLC-07 Anchors are revalidated.** A placement captured earlier is checked when applied. If its anchor is gone, a move is rejected and a creation or paste lands at the end of its container with feedback saying so, because losing new content is worse than misplacing it. Ori never retargets a placement to a different neighbour. Why: DEC-15.

**PLC-10 Focus after structural changes.** After a structural change, focus stays on the moved or created entry, and when it is not visible moves to the nearest surviving row.

**PLC-11 A folded heading stands for its section.** Every placement of a folded heading carries its whole section, hidden entries included; an unfolded heading moves alone. Delete, Cut, and Copy still act on the heading alone. Why: DEC-56, ORI-126.

**PLC-12 Move by why the row is there.** Move gives a row the destination's reason to be there and takes away the source's, and never deletes. A match's file never moves by Move; opening it or revealing it in its folder is how to move it. The feedback names both halves of what happened and offers Undo. Why: ORI-213.
