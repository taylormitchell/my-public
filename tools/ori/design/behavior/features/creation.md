# Creating entries

This document owns creation: types, drafts, and quick notes. Positions are the draft lifecycle EDT-06, and Enter composition BLK-03.

## Shared rules

**NEW-01 Nothing exists until commit.** A creation draft creates no file, directory, or order entry until it is committed, so abandoning it leaves no trace. From its first key to its saved entry a new item is one row that keeps its place, glyph and text. Why: ORI-217.

**NEW-02 Entry points.** Creation starts from many places, but Add's key works wherever the page has focus, such as after a click on empty space, a page header or a control, and does nothing inside a text field, a dialog, or the sidebar. Creation is unavailable inside a file, a link entry, or a symlink to a non-container.

**NEW-03 Types.** A draft can become any of these types:

| Type | Result |
| --- | --- |
| Text | A Markdown file in content mode, or a blank text when committed empty |
| Heading 1, 2, or 3 | A heading, a Markdown file in content mode |
| Todo | A todo directory with status ready, titled in metadata |
| Folder | A plain directory |
| File | An empty named file |
| Markdown note | An empty `.md` file |
| Query | A plain folder with an empty query expression, opened with the expression field ready |
| Link to item | A symlink to a chosen item (LNK-04) |
| Link from… | A link to a thing a provider finds, such as an agent session or a pull request |

Todos are titled and the directory name is derived from the title; every other type is named, and the typed name is the exact filesystem name. Why: ORI-215.

**NEW-04 Default type and continuation.** Add and Insert start a Text draft everywhere, except on a page whose query names a creatable type, where they start a draft of that type (QRY-13). Enter saves the item and starts a sibling draft of the same type, so a list is typed without leaving the keyboard, and a continuation draft is a draft like any other: left on any exit it stays as a blank text. Why: DEC-28, ORI-34, DEC-47, ORI-55, ORI-79, ORI-117, ORI-126, ORI-129.

**NEW-05 Changing type.** Typing `/` at the start of an empty text opens the type menu, so the type changes without leaving the line, and choosing never touches the filesystem by itself. A draft is what it shows: typing `[] ` or `> `, or Markdown such as a heading marker, changes its type at once, and no exit changes it later; a heading draft draws its marker in the glyph slot, where a saved heading draws it, and its field holds only the title, so nothing moves when it saves; on an existing empty text the original is removed only when the replacement commits. Why: DEC-45, ORI-61, ORI-180, ORI-208, ORI-238.

**NEW-08 Collisions.** A name that is already taken is never refused: Ori creates the entry under the first free numbered name (`assets-2`, `plan-2.md`), overwrites and renames nothing, and says so in the feedback. Why: ORI-14, DEC-18.

**NEW-10 Quick note.** Quick note, a global command, creates an empty Markdown note named with the current date and time in the notes destination (WSP-02) and opens it ready for editing, so capture never asks where.
