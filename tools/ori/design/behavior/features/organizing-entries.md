# Organizing entries

This document owns renaming, deleting, undoing a deletion, and permanent deletion. Renames and moves rewrite references, deletion moves entries to trash (MOD-14), and every rename, structural change, delete, and restore is an undo step.

## Shared rules

**ORG-01 Rename.** Rename edits whatever labels the row: a todo's or query's title with its path unchanged, otherwise the exact filesystem name as typed, so on a symlink to a todo it renames the todo and leaves the link alone. A taken name is numbered, never refused (NEW-08), and references are rewritten or the rename rolls back. Why: ORI-03, ORI-14, ORI-53.

**ORG-04 Remove and Delete.** Remove takes a row off its page by undoing the reason it is there: a link is deleted, an item that lives in the page's folder is deleted, and a query match loses the fact the query selects it by. It never deletes or moves a row that lives elsewhere, where Delete is how the item itself is deleted, and neither erases permanently or asks first, because Undo is the safety (ORG-05). Why: ORI-38, ORI-130, ORI-167, ORI-210, ORI-212, ORI-227.

**ORG-05 Undoing a deletion.** Undo puts deleted entries back at their original place but never overwrites: an entry whose path is now taken stays in trash and the message says so.

**ORG-09 Delete permanently.** Delete permanently exists only in the Trash page and always asks first, naming the exact scope and saying it cannot be undone, with focus on Cancel. It is not an undo step, and earlier undo steps needing a deleted entry report it as permanently deleted (UND-07, UND-08). Why: ORI-18.
