# Interaction model

Owns what a command acts on: rows, focus, selection, and the target a command captures. Command names and bindings are in [commands-and-choosers.md](../patterns/commands-and-choosers.md). Focus, selection, hosts, activation, and availability are decided by `core/ori-view` and held by its tests and the property suite.

## Shared rules

**INT-01 Rows represent, they do not identify.** Commands act on what a row represents, never its position, index, or label.

**INT-03 Five separate states.** Focus, selection, disclosure, editing, and activation are independent: none of them silently changes another. Moving around never expands, edits, or selects, so looking is always safe.

**INT-06 Action target.** A command acts on the selection when one exists, otherwise on what the user pointed at. The identity line is the opened item's row, so a command used there acts on the opened item as from its row in its parent (VW-12). A todo's completion checkbox keeps its single-todo scope. Why: ORI-161, ORI-163.

**INT-09 Target capture.** A menu, chooser, or form captures its target when it opens, so a cursor move, a refresh, or another client's reorder cannot retarget it.

**INT-10 Revalidation on apply.** On confirm, Ori resolves the captured target again. If it no longer exists or is no longer eligible, the client says which item and why, makes no substitute mutation, and keeps typed input.

**INT-14 Selection targets.** A command on a selection applies to every selected row as one undo step, in display order rather than pick order.

**INT-15 Each part of a row does one thing.** With a pointer, the words of an entry's title edit it and the rest of the row opens it, so a person never has to aim at a small target to open something. By touch, the whole row opens it, words included, and Edit in its long-press actions edits the words in place. Controls on the row keep their own actions, a todo's icon is its completion checkbox and does not open it, and no type has a private way to open. A chevron only expands or folds. Why: ORI-58, ORI-145, ORI-246.

**INT-16 The cursor rests only on what is drawn.** Up and Down move the row cursor between rows that draw something, so a section that is closed or hidden, such as a todo's closed metadata, costs no key press. Why: ORI-244.

## Lifecycle and failure

A background refresh keeps focus on the same represented thing, or the nearest surviving row. When a command cannot apply, nothing changes and the message names the target and the reason; a command never falls back to a different row.
