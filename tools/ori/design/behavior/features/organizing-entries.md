# Organizing entries

This document owns renaming, deleting, undoing a deletion, the Trash page, restoring, permanent deletion, and how reorder, indent, outdent, and move present to the user. Renames and moves rewrite references (MOD-12), deletion moves entries to trash (MOD-14), and every rename, structural change, delete, and restore is an undo step (UND-02).

## Shared rules

**ORG-01 Rename.** Rename edits what the row or identity line labels the item by. For a todo or query it edits the title in metadata and leaves the path unchanged. For a folder, named file, or Markdown note it edits the exact filesystem name, extension included, and saves exactly what was typed; a taken name becomes the numbered name with nothing else renamed or overwritten, and the feedback reports it (NEW-08, NEW-09); an invalid name is rejected with the editor open. Renames that change a path rewrite references silently, or roll back entirely with the reason if they cannot (ST-07, MOD-12), and an open renamed item's page follows it (NAV-11). Rename is an inline editor, so Escape saves it (EDT-04), and Enter continues as NEW-04. A text's Rename file edits its filename; Rename edits its text (BLK-02). The root cannot be renamed. Why: ORI-14, ORI-53.

**ORG-02 Renaming links.** On a symlink row, Rename edits whatever labels the row (PRE-03). A symlink to a todo is labeled with the target's title, so Rename edits the target's title and leaves the symlink's name alone. A symlink to anything without a title is labeled with its own name, so Rename renames the symlink by ORG-01's rules and leaves its target alone. Rename from the header of a page opened through a symlink renames the target (VW-09). A link entry is renamed by its filename; live titles of headings and sessions are not editable through the link. Why: ORI-03.

**ORG-03 Structural commands.** Move up and down, Indent and Outdent, Move to…, and dragging rearrange entries as PLC-03 to PLC-06 specify, on every physical entry kind and on selections (PLC-08). Feedback names what moved and where ("Moved plan.md to old") and offers Undo.

**ORG-04 Remove and Delete.** Remove takes a row off its page by undoing the reason it is there, computed from the row and the page it is on, with no setting per folder. A link placed there (a symlink or link entry) is deleted and its target is untouched: Remove (Delete link). An item that lives there, a text, a comment, a child shown under an expanded row that lives inside the page's folder, and the opened item from its header, is deleted: Remove (Delete item). A query match loses the fact the query selects it by, as QRY-13's table says: Remove (Later), Remove (Unassign), and so on. A row that does not live inside the page's folder, a query match or a child shown under an expanded match or link, is never deleted or moved by Remove: when nothing about its place on the page can be taken away, as on a list of recent or created todos, Remove is refused and the feedback says why and that Delete deletes the item itself. A link whose target also matches its folder's query has both undone: Remove (Delete link, Later). On a selection each row is removed by its own reason, and the label counts them: Remove 3 (2 Later, 1 Delete link). Remove never asks; it is one undo step, and the feedback names what happened ("Moved Call Sunlife to Mon, Dec 14", "Deleted link to Buy Home Depot") and offers Undo (CMD-08). Its menu row is in the danger colour when it deletes.

Delete deletes the file or folder the row is, on every row of every item type: the link on a link row (LNK-09), the item or text that lives there, the matched item on a query match (QRY-12), and the item a child row under an expanded match or link is. Its menu row shows wherever it does something other than Remove or Remove is refused, such as on a query match; where the two do the same, the menu shows only Remove (Delete item) or Remove (Delete link). It is always in command search. Delete moves its targets to trash and out of their directory's order (MOD-14). A folder, todo, or query goes with everything inside it. A heading goes alone; its section's entries stay and join the preceding section. Deleting is immediate with no confirmation: the feedback says "Deleted …" and offers Undo. Neither command erases permanently; Delete permanently (ORG-09) exists only in the Trash page, which offers neither Remove nor Delete. Remove from favourites, Remove query, and Remove on a link or calendar event of a todo's drawer (VW-12) are list commands after which the item survives. Cut is Delete that also places what it took on the Ori clipboard, except on a query match Remove can take off the page, where Cut does what Remove does (CLP-08). The root, and directories that contain the trash, cannot be deleted. Why: ORI-38, ORI-130, ORI-167, ORI-210, ORI-212, ORI-227.

**ORG-05 Undoing a deletion.** Undo of a Delete or Cut step (UND-05) restores every entry that step deleted, together, each to its original path and position: before its original next sibling if it still exists, otherwise after its original previous sibling, otherwise at the end. If the original path is now occupied or its directory is gone, that entry stays in trash and the message says so; Ori never overwrites to undo. An entry deleted permanently meanwhile cannot be restored, and the message says so. Todo IDs and identities return unchanged, and restored entries are focused when visible. The same position rules apply when Undo reverses a move or reorder and when Restore returns entries (ORG-06). Pasting cut entries with Undo is CLP-08.

**ORG-06 Trash and Restore.** Open trash shows a Trash page listing deleted entries newest first, each with its original path and deletion time, grouped by the deleting command, named Delete for entries deleted by Remove or Delete. It offers Restore (to the original path and position, as ORG-05; an undo step), Reveal original folder, and Delete permanently (ORG-09), on one entry or a selection. Trash entries are not editable, are excluded from search and queries, and open only to preview text. Trash is emptied only by Delete permanently or outside Ori.

**ORG-07 Deleting the opened item.** Deleting the opened item from its header deletes it and navigates to its parent, focused on its former position, replacing the current history entry. Undo restores it without navigating back (UND-10).

**ORG-09 Delete permanently.** Delete permanently erases trash entries, with everything inside them, for good. It is offered only in the Trash page, on entries or a selection; no other route deletes permanently, and the Trash page never offers Delete. The client always first asks for confirmation naming the exact scope (each entry's name and original path, or the count and first names for a larger selection, noting that folders, todos, and queries include everything inside) and saying it cannot be undone. Focus starts on Cancel; Cancel, Escape, and dismissing delete nothing. It is not an undo step, and earlier undo steps needing a deleted entry report it as permanently deleted (UND-07, UND-08). Deleting a trashed symlink or link entry deletes only the link; references to deleted items stay unresolved (LNK-03, TDO-09). A partial failure is reported exactly (ASY-08). Why: ORI-18.

## Client profiles

### TUI

- ORG-09: The confirmation is an overlay.

### Web

- ORG-01: Rename is in the action sheet, or by tapping the page title.
- ORG-04, ORG-09: Delete, Remove where it deletes, and Delete permanently are marked as destructive; the confirmation is a dialog.

### Web desktop

- ORG-01: Clicking the words of the title of a row that has Rename starts Rename in place with the caret where the click landed, under a text cursor. The rest of the row opens it (INT-15). A row with no Rename only takes the row cursor. Right-clicking keeps the full contextual menu, and selection gestures still select. Why: INT-15, ORI-58, ORI-145.

### Web phone

- ORG-01: Tapping a todo, its title text included, opens it; Rename is in its long-press sheet and starts in place. Why: ORI-103.
