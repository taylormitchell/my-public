# Clipboard

This document owns Copy, Cut, Paste, the clipboard's kinds, the plain-text form written to the system clipboard, and external text precedence. The Ori clipboard is not part of the undo history (UND-03).

The Ori clipboard holds an ordered list of items. Each has one kind, decided by what the copied row represents and the command used, never by where the paste happens:

| Kind | Made by | Paste creates |
| --- | --- | --- |
| Entry | Copy on an entry row, a query result row, or the opened item | A duplicate |
| Reference | Copy as link; on a symlink row, the target | A relative symlink for an item, a heading link for a heading (LNK-04) |
| Cut entry | Cut on a row that lives in the page's folder | The entry itself, moved out of trash while it is still there from that Cut; otherwise a duplicate |
| Text line | Copy text, value copies | One text per nonblank line |

## Shared rules

**CLP-02 Copy duplicates what the row represents.** Paste creates a new thing, never a second place for the same thing: every duplicated todo, nested ones included, gets a new todo ID. A query result row represents the matched item, not a placement of it (QRY-12), so Paste duplicates that item whatever the page's layout. Why: ORI-128.

**CLP-05 Plain-text form.** Every copy writes one line per item to the system clipboard, and every client and device writes the same form, so a path copied on any device never names that device's own storage. A query match gives its path through the query, as opening it goes. Why: ORI-203, ORI-228.

**CLP-08 Cut moves.** Cut does what Delete does (ORG-04) and also stores what it took, so nothing is lost until Paste puts it back with its identity intact. A query match that Remove can take off the page is the exception: Cut takes it off the page and stores a reference, so cutting from a query never moves the matched item. Why: ORI-16, ORI-38, ORI-212, ORI-213, ORI-227.

**CLP-09 External text wins when newer.** When the system clipboard holds text that differs from the Ori clipboard's plain-text form, Paste uses the system text, so something copied in another app pastes as expected.
