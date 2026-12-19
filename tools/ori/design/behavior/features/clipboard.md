# Clipboard

This document owns Copy, Copy as link, Copy text, Cut, Paste, Paste as link, value copies, the clipboard's kinds, the plain-text form written to the system clipboard, and external text precedence.

The Ori clipboard holds an ordered list of items in display order (INT-14). Each has one kind, decided by what the copied row represents and the command used, never by where the paste happens:

| Kind | Made by | Paste creates |
| --- | --- | --- |
| Entry | Copy on an entry row, a query result row, or the opened item | A duplicate (CLP-07) |
| Reference | Copy as link | A relative symlink for an item, a heading link for a heading (LNK-04) |
| Cut entry | Cut on a row that lives in the page's folder | The entry itself, moved out of trash while it is still there from that Cut; otherwise a duplicate (CLP-08) |
| Text line | Copy text, value copies, and file line commands | One text per nonblank line |

The clipboard is not part of the undo history (UND-03).

## Shared rules

**CLP-01 One clipboard, replaced by each copy.** Copy, Copy as link, Copy text, Cut, and value copies each replace the Ori clipboard and write the plain-text form to the system clipboard (CLP-05). Delete does not touch it.

**CLP-02 Copy duplicates what the row represents.** Paste creates a duplicate of what Copy stored. An entry row and the opened item's header represent a physical entry: a heading's Copy duplicates the heading, a symlink's Copy makes a new symlink to the same target, a todo's Copy makes a new todo with a new todo ID. A query result row represents the matched item, not a placement of it (QRY-12): Copy stores that item and Paste duplicates it as Copy from its own folder would, whatever the page's layout. A comment has no Copy (COM-05). Copying never changes the copied item. Why: ORI-128.

**CLP-03 Copy as link links on paste.** Copy as link stores references: the item for an item row, the target for a symlink row (never a link to a link), the heading for a heading row. Paste, or Paste as link on copied entries, creates a relative symlink for each item and a heading link for each heading, in order (LNK-04). Paste as link is unavailable for cut entries, because they are in trash.

**CLP-04 Copy text copies what is shown.** Copy text stores the rendered text of its targets, one line per row, in display order; any entry, result, file line, drawer field, or header row can be copied this way. A blank text copies as an empty line. Pasting text creates one text per nonblank line (BLK-13).

**CLP-05 Plain-text form.** Every copy writes one line per item to the system clipboard: an entry, cut entry, or item reference as its repo-relative path (the workspace root as `.`), except a query match, which gives its path through the query, `<query path>/<name>`, as opening it goes (NAV-03), a heading reference as its heading link URI, and text as itself. Every client and device writes the same form, so a path copied on any device never names that device's own storage. Why: ORI-203, ORI-228.

**CLP-06 Paste positions.** Paste below and Paste above place the clipboard's items next to a row; Paste inside places them at the end of a container row's container, or at the end of the page from the header. Paste as link has the same variants. Positions follow PLC-02, and pasted items stay together in clipboard order. On results of an ungrouped query, Paste above and below paste into the query next to the result (QRY-05) and are unavailable on grouped results; Paste inside a container result pastes into it. Paste is unavailable on files, link entries, and when the clipboard is empty. Each Paste is one undo step (UND-04).

**CLP-07 What duplicates are.** A duplicated folder, todo, or query includes everything inside it, and every duplicated todo, nested ones included, gets a new todo ID. A duplicated symlink is a new symlink to the same target, a link entry holds the same URI, a text is a new text with the same text (a blank text stays blank), and a reference is a new symlink or heading link to the same target. Duplicates keep the source's name, numbered when taken (NEW-09), and the feedback names any numbered name. Pasting a container into itself or its descendant is rejected with nothing created.

**CLP-08 Cut moves.** Cut does to its targets what Delete does (ORG-04), at once as one undo step, except as below for query matches. A row that lives in the page's folder goes to trash and is stored as a cut entry. A query match that Remove can take off the page keeps its item where it is: Cut takes it off the page as Remove does and stores a reference to it, so Paste places a link (CLP-03). Any other row, a match with nothing to take away or a child shown under an expanded match or link, goes to trash as Delete takes it and is stored as a cut entry. Cut then Paste is the same Move as a drag (PLC-12). Paste of a cut entry still in trash from that Cut moves it to the paste position with its identity intact (same texts, same todo IDs), rewrites references, and numbers its name if taken (NEW-09). Once it is out of trash, by a Paste, Undo, or Restore, later pastes duplicate it from where it now is. Cut and each Paste are separate undo steps (UND-04):

- Undo after the moving Paste returns the entries to trash in their cut state, so a later Paste moves them again.
- A further Undo reverses the Cut (ORG-05); the clipboard then refers to the restored entries, so Paste duplicates them.
- Redo reapplies the Cut, then the moving Paste.

A source that no longer exists, including a cut entry deleted permanently, is skipped and named. Why: ORI-16, ORI-38, ORI-212, ORI-213, ORI-227.

**CLP-09 External text wins when newer.** When the client can read the system clipboard and its text differs from the plain-text form of the Ori clipboard, Paste uses the system text, one text per nonblank line. Otherwise Paste uses the Ori clipboard.

**CLP-10 Value copies.** Copy URL, Copy link, Copy agent title, and a comment's Copy link (COM-08) copy a single value as text. Copy URL copies a todo's URL, or its only link, and opens the URL chooser when there are several (TDO-08).

**CLP-11 Paste inside editors is text.** Inside a text editor, paste is the platform's native text paste. Entry references are never pasted into text; item links come from Insert item link (BLK-12). Multi-line paste into an empty draft follows BLK-13.

**CLP-12 File lines.** On file line rows, Copy, Cut, and Paste work on lines as text (FIL-04). Pasting entry references into a file is unavailable.

**CLP-13 Selected text copies itself.** Rendered text can be selected and copied as in any document: a file's preview, Show as content, a comment, a decision's context and prose, and their tables (FIL-10). Copy takes the text as it reads, without Markdown's hidden markers. While text is selected, the platform's copy key copies it; with none selected, the key runs Copy on its targets (INT-06).

A paste that partly fails reports which items were created (ASY-08).

## Client profiles

### TUI

- CLP-01: The Ori clipboard is shared among TUI processes for the same user on the same machine.
- CLP-09: The system clipboard is read only where the platform allows.
- CLP-12: File line rows are a TUI surface.

### Web

- CLP-01 to CLP-06, CLP-08: The commands are in action sheets (Copy as and Paste are submenus when they hold more than one variant) and in the selection toolbar's More menu.
- CLP-09: Paste reads the system clipboard when the browser grants access and falls back to the Ori clipboard otherwise.
