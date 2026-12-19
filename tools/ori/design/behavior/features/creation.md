# Creating entries

This document owns creation: entry points, types, draft types, typed prefixes, naming and collisions, and quick notes. Positions are PLC-02, the draft lifecycle EDT-06, and Enter composition BLK-03.

## Shared rules

**NEW-01 Nothing exists until commit.** A creation draft has an insertion point and a type, and creates no file, directory, or order entry until it is committed. Abandoning it leaves no trace. An empty draft left by any route becomes a blank text (EDT-06). Each committed creation is one undo step (UND-04). From its first key to its saved entry a new item is one row, which keeps its place, glyph and text (EDT-09). Why: ORI-217.

**NEW-02 Entry points.** Creation starts from Add, Insert above or below a row, Add inside a container row, Add to section on a heading, an Enter continuation, multi-line paste into an empty draft, or a New command in command search. Add's key, N, works wherever the page has focus, such as after a click on empty space, a page header or a control, and does nothing inside a text field, a dialog, or the sidebar. Each places its draft at the insertion point (PLC-02), revealing it if folded or collapsed. Creation is unavailable inside a file, a link entry, or a symlink to a non-container; through a symlink to a container, or inside an inline expansion, it creates in that container. Insert above or below a query result creates in the query directory and shows in its group when the page is grouped (LAY-24); Add inside a container result creates in that container (QRY-07). The page fills the new item's empty fields, and a todo that fits the query is created as a result in the Todos destination (QRY-13, QRY-14).

**NEW-03 Types.** A draft can become any of these types:

| Type | Result | Name or title |
| --- | --- | --- |
| Text | A Markdown file in content mode, or a blank text when committed empty | Its text |
| Heading 1, 2, or 3 | A heading, a Markdown file in content mode | Its text after the marker |
| Todo | A todo directory with status ready | Title, stored in metadata |
| Folder | A plain directory | Exact name as typed |
| File | An empty named file | Exact name as typed, including extension |
| Markdown note | An empty `.md` file | Exact name as typed, `.md` added when no extension is given |
| Query | A plain folder with an empty query expression, opened with the expression field ready | Exact name as typed |
| Link to item | A symlink to a chosen item (LNK-04) | Derived from the target |
| Link from… | A link to a thing a provider finds, such as an agent session or a pull request (AGT-07) | Derived from the thing |

A draft shows the glyph of its type from the moment it appears, by any creation path: a Todo's status box, and the Folder, File, Markdown, Query and link icons. A Text draft has none, as a text row has none, and a Heading draft has none either, only the heading's style, in the blank column a heading's marker takes. Why: ORI-215.

**NEW-04 Default type and continuation.** Add, Insert above or below, Add inside, and Add to section start a Text draft in every container, including todos, except on a page whose query's `type:` predicate names a creatable type (todo or folder), where they and an Enter continuation start a draft of that type (QRY-13). A draft that starts with text, such as a heading or list continuation, and every continuation of a text, is text (BLK-03). Backspace on an empty draft makes it a text draft, which stays in the page as an own entry.

Enter while creating an item or editing its name or title saves it and starts a sibling draft directly below with the same effective type (MOD-03). At the end of an expanded todo's title with visible children, the draft is the todo's first child; with the caret at the start of a nonempty todo title, it goes directly above, as for texts. A symlink continues as its target's type, placed below the symlink. Enter in an empty todo draft turns it into a text draft, and Enter in an empty text draft creates a blank text, so a blank line between two todos takes Enter, Enter, Escape (EDT-06). A continuation left untouched leaves nothing. Ordinary link entries and unresolved symlinks start no continuation. Metadata field editors and file lines start no drafts. Enter from a query result row starts the draft exactly as Insert below does on that row. Escape and other exits save without continuing, and a failed save starts none. Why: DEC-28, ORI-34, DEC-47, ORI-55, ORI-79, ORI-117, ORI-126, ORI-129.

**NEW-05 Changing type with the type menu.** Typing `/` at the start of an empty text, a draft or an existing text, opens the type menu below that row; empty means nothing or only whitespace, and the menu stays while what follows the `/` up to the caret has no space and only whitespace is after the caret (`ori-view`'s `slash-query`); Change draft type offers the same choices at any time while drafting. Typing filters by the start of any word in a label, Enter chooses the first option, and Escape closes the menu and leaves a literal `/`. Other nonempty text does not trigger it. The one list is Text, Heading, Todo, Folder, File, Markdown, Query, Link to item, Link from…. Choosing keeps the typed text (minus the filter) and the insertion point, and never touches the filesystem by itself. On an existing empty text, Text or a heading edits the same text; another type stages a replacement at its position, and the original text is removed recoverably in the same undo step only when the replacement commits. Dismissing or discarding the replacement leaves the original. Command search offers the same types as New commands (New text, New heading, and so on, plus Link to item… and Link to session…), creating below the row cursor or the row being edited, else at the top of the page; the link commands open their chooser and commit the link there. Types needing a name or title follow EDT-06 and NEW-08. Why: DEC-45, ORI-61, ORI-180.

**NEW-06 Typed prefixes.** Typing `[] ` or `[ ] ` at the start of an empty text draft turns it into a Todo draft, and `> ` into a Folder draft, removing the prefix from the text. Backspace on the empty converted draft turns it back into a text draft with the prefix restored as literal text. A Todo draft is filled by the page on commit (QRY-13), which is how a todo that fits is made on a page where Text is the default. Markdown typed at the start of a Todo, Folder or Query draft that no typed prefix made, a heading marker (`#` to `######` then a space) or a bullet (`- `, `* `, `+ `), makes it a text draft with that text: on a todo query such as Today, `## test` shows as a heading while drafting and creates a heading, an own entry of the page (QRY-14). A draft is what it shows, and no exit changes its type (EDT-04). Why: ORI-208.

**NEW-07 Names follow the type.** Todos are titled: the user types a title and Ori derives the directory name (NEW-09). Folders, queries, files, and Markdown notes are named: the typed name is the exact filesystem name, spelling, case, spaces, and extension kept.

**NEW-08 Name validation and collisions.** An exact name must be nonempty, a single path segment, not `.` or `..`, and not `.ori`; an invalid name is rejected with the editor kept open. A valid name already taken in the container is not rejected: Ori creates the entry under the numbered name (NEW-09), overwrites and renames nothing, and reports the actual name in the feedback ("Created assets-2, because assets exists") and on the new row. Renaming follows the same rule (ORG-01). A name differing from the entry's own only in letter case is not a collision. Why: ORI-14, DEC-18.

**NEW-09 Numbered names.** Whenever Ori must name an entry with a name already taken in its container, it uses the first free name formed by adding `-2`, `-3`, and so on before any extension: `assets-2`, `plan-2.md`, `Trip Ideas-2`. This one rule covers typed names, renames, and every derived name: a todo's directory from its title, a symlink from its target, a session or heading link file, a text from its first words or `untitled.md` (MOD-07), a quick note, and a duplicate or paste (CLP-07, CLP-08). The feedback reports any added number. Why: ORI-14, DEC-18.

**NEW-10 Quick note.** Quick note, a global command, creates an empty Markdown note named with the current local date and time in the notes destination (WSP-02) and opens it ready for editing.

**NEW-11 After creation.** A committed creation keeps focus on the new entry or continues into its continuation draft. A created query opens with its expression field ready. Creating into a collapsed container expands it (DIS-10).

## Client profiles

### TUI

- NEW-01, NEW-05: An empty text draft becomes a blank text only on an explicit Escape or Enter; any other exit abandons it.
- NEW-01: The editor offers Discard for a draft, and a failed creation may offer it.

### Web

- NEW-02: Insert above, Insert below, Add inside, and Add to section are in the action sheets, and the search panel has a New command for each type.
- NEW-05, NEW-06: The type menu and the typed prefixes work in an empty draft and in an existing blank text. Enter or a tap chooses the first or tapped option.

### Web desktop

- NEW-02: The sidebar's New item row starts a draft (ORI-171).
- NEW-01, NEW-02: The Add control in a row's gutter starts a draft below the row, or above it with Alt: a todo draft below a todo row, matching Enter at the end of a todo, and a text draft below any other row. Hovering below the last row of a page with rows shows a dim "+ Add a text" line. Why: ORI-55.

### Web phone

- NEW-02: New item, beside the search pill in the bottom bar, starts a draft at the top of the page and is hidden where nothing can be added. The space below the last row is inert.
