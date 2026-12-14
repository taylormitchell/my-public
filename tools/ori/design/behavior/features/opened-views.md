# Opened pages and row anatomy

This document owns what each kind of page shows, the header anatomy, the commands on the opened item, and the row anatomy and activation table that [interaction-model.md](../foundations/interaction-model.md) INT-07 refers to.

## Shared rules

**VW-01 Header anatomy.** A page has, in order: the location (the route, with route aliases and section scopes marked), the identity line (the opened item's glyph and label, with its completion control for a todo and its drawer disclosure for a typed item; a folder shows its label alone), the metadata drawer when the item is a todo or has a query and the drawer is open, and the contents. The drawer's open state is one shared preference ([state-and-persistence.md](../foundations/state-and-persistence.md) ST-04, ST-05). The location and identity line are targets for the opened item's commands (VW-10). Why: ORI-45.

**VW-02 Directory page.** A folder's contents are its entries in directory order, rendered by kind (VW-11), then its filtered row when entries are filtered. Every directory page, a folder's, a todo's, a query's or the root's, ends with its Comments section ([comments.md](comments.md) COM-04). An empty folder shows only a dim "Add an item" row that starts its first entry, with no "Empty" text ([presentation-and-accessibility.md](../patterns/presentation-and-accessibility.md) PRE-07, [disclosure.md](../patterns/disclosure.md) DIS-13). A directory larger than the read limit shows the entries it could read and a notice that the rest are not shown; commands that need the full order are unavailable there with that reason. Why: ORI-126.

**VW-03 Root page.** The root is a directory page whose identity line shows the workspace's name. It cannot be renamed, moved, deleted or copied, and Up is unavailable from it.

**VW-04 Section page.** A section page's identity line is the heading: its level marker and rendered text. Its commands are Edit text, Add to section, Copy as link and Up. Its contents are the heading's section, with nested headings' own folds; the header heading cannot be folded there. The location shows the directory followed by each section scope. Why: ORI-45.

**VW-05 Todo page.** A todo's identity line shows its state glyph and title. The drawer shows its fields ([todos.md](todos.md) TDO-05). The contents are its entries, then its Comments section.

**VW-06 Page with a query.** A folder or todo with a query shows the query's fields in its drawer after the todo's own ([queries.md](queries.md) QRY-02). Its contents are one list of the folder's physical entries and its matching items, each result marked as a result and showing its item's parent ([presentation-and-accessibility.md](../patterns/presentation-and-accessibility.md) PRE-04), ordered as [queries.md](queries.md) QRY-05 specifies and grouped as [layouts.md](layouts.md) LAY-22 specifies. Index notices appear above the results ([async-and-recovery.md](../patterns/async-and-recovery.md) ASY-06).

**VW-07 File page.** A text file's page shows its complete content and lets the user edit its raw source ([files.md](files.md) FIL-03 to FIL-05). A binary file, and a text file over the edit limit, shows only its type and size with a notice saying why Ori cannot preview or edit it ([files.md](files.md) FIL-08). Why: ORI-20, OD-06.

**VW-08 Link details page.** Opening a link entry follows it ([links-and-symlinks.md](links-and-symlinks.md) LNK-06), so its details page appears only through Show details or when following is impossible. It shows the stored URI, the details its provider gives, one row each: title, state and state label, description, every badge, every action with its URL, where it opens, where it lives, the last update, and the last error, and the availability. Link details… opens it as a sheet or chooser from any link or assigned todo.

**VW-09 Arriving through a symlink.** Opening a symlink shows its target's page. The location shows the route alias and the identity line is the target's. Every header command acts on the target, with labels that name it ("Delete Plan the trip"). Up returns to the link's directory ([navigation.md](../patterns/navigation.md) NAV-04) and Reveal in folder opens the target's physical parent (NAV-06). To act on the link itself, the user goes Up and uses its row ([links-and-symlinks.md](links-and-symlinks.md) LNK-01). Why: ORI-07.

**VW-10 Opened item commands.** The opened item offers, where eligible: Rename, Move to…, Delete, Copy, Copy as link, Add to…, Move and leave link…, Reveal in folder, Add, Paste inside, Open drawer, Close drawer, and its type's own commands. Removing it leaves the page as [organizing-entries.md](organizing-entries.md) ORG-07 specifies. The root offers only Add, Paste inside, Copy as link, Add to… and page commands. Why: ORI-142.

**VW-11 Row anatomy and activation.** Each kind of row has the same anatomy and primary command everywhere:

| Row | Leading glyph | Label | Activation | Disclosure |
| --- | --- | --- | --- | --- |
| Folder | Open or closed folder shape | Name | Open | Entries |
| Todo | State glyph, which is its completion control | Title (ORG-01) | Open (INT-15) | Fields, then entries |
| Query | Query shape | Title | Open | Contents, then results |
| Text file | File shape | Name | Open | Preview |
| Binary file | File shape | Name | Open (type and size) | None |
| Text | None | Rendered text; an empty row for a blank text | Edit text, with Open on its Open control | None |
| Heading | Level marker that zooms into the section | Rendered text, with `⋯` when folded | Edit text | Section fold |
| Symlink | Target's glyph plus a link marker | PRE-03 | Open the target through a route alias | The target's |
| Unavailable symlink | Link shape marked unavailable | Name | Reports the target is unavailable; Show details | None |
| Heading link | Link shape | Live heading text | Open the section page | None |
| Session link | Link shape with session state | Live session title | Open the session ([agents.md](agents.md) AGT-06) | Live summary |
| URL link | Link shape | Filename | Open the URL externally | None |
| Unknown link | Link shape | Filename | Show details | None |
| Error entry | Error shape | Name and problem | Show the error | None |
| Comment | Speech bubble | Title, with tag and About chips and an author and time line ([comments.md](comments.md) COM-05) | Open the comment page (COM-07) | None |
| Link or symlink to a comment | Speech bubble plus a link marker | The comment's live title (COM-13) | Open the comment page | None |

A heading's Open control zooms into its section like its level marker. UI-only rows have the activations in INT-07 and the wording in [presentation-and-accessibility.md](../patterns/presentation-and-accessibility.md) PRE-07. Why: ORI-39, ORI-58.

**VW-12 Header rows.** Where a client has a row cursor, these are rows of it: the identity line, the fields of the open drawer, and the fields of an expanded todo's properties block, in place under the todo's row (DIS-13). A field row is one field, and a list field such as Links or Calendar has a row for each item. A todo shown away from where it lives has a Location row among its fields. The dim "Add a sub-item" or "Add an item" row of an empty container is a stop, and Enter, Space or Insert below on it starts the entry. The filtered row is a stop at the end of the page's rows; activating it reveals or hides what it holds, and it takes no selection or reorder. Opening a page focuses the first contents row; moving up from it reaches the bottom-most field, then the fields above, then the identity line, and moving down from the last field returns to the first contents row. A field row is never an entry: it takes no selection and no placement among entries, and cannot be dragged out of its block. Why: ORI-76, ORI-78, ORI-163, ORI-165.

A field row takes only the field's own commands, by key, by right-click menu and from command search under Actions on the field (INT-06, ORI-163):

- Edit changes the field as activating its value does. Upvotes and Manual order are read-only and say so. Why: ORI-164.
- Clear empties the field. Status, Upvotes, a query's Expression, Manual order and Filters say they cannot be cleared; a query's Sort and Group clear. Cut clears and copies the value; Copy copies it as plain text.
- Expand and Collapse open a field that has contents to disclose, Links as one row per link or any cut-off text in full (DIS-12).
- A link row takes Open, Edit, Copy and Remove, which removes only that link; an empty or unchanged edit leaves it as it is. Insert above and below on an expanded link row start an editor for a new link beside it; committing it empty adds nothing. A calendar event row takes Open, Copy and Remove only, since events are ordered by time.
- Add field above, Add field below and Add field… open the chooser of fields with no value, place the chosen one, and open its editor; with every field set they say there is nothing to add (TDO-05, TDO-08).
- Move up and Move down swap with the neighbouring field (or link, rewriting the todo's links) as one undo step, stored in the item's field order so every client shows it; the cursor follows, and the ends say so (TDO-05, TDO-08).
- Location's Open goes to the item's physical parent folder with the cursor on the item, as Reveal in folder does, and Copy copies that folder's workspace path. Location moves like any field and is stored in the field order as `location`, first when the order does not name it. Clear, Delete, Cut and Edit say Location can't be removed and that Move to… on the title line moves the item. Why: ORI-165.
- The item's own commands, such as Move to, Add to, Complete, Status, schedule commands and Message agent, are unavailable on a field row and say they work on the title line. Back, Up, Help, Undo, Redo and the page commands work as on any row.

The identity line stands for the opened item as its row stands for it in its parent: every command that acts on an item from its row acts on the opened item from the identity line, with the same names, keys and outcomes (INT-06). Rename edits the title and Delete removes the opened item (ORG-07). Commands that place an item among siblings (Move up, Move down, Indent, Outdent, Shift text) are unavailable there and say so. Paste above and Paste below put the clipboard at the end of the opened item. It also opens and closes the drawer. Why: ORI-161.

## Client profiles

### TUI

VW-01: The location is one line that includes the opened item's name; a plain folder may omit a separate identity line.

VW-07: A text file shows as numbered line rows with line commands, and Edit source is offered (FIL-03 to FIL-05).

VW-12: The location, identity line and drawer fields are focusable rows above the contents. Delete clears a field. A blocked reason and its blocker are two lines of one Blocked field. A link row's Open opens the link where a browser is reachable and copies its address otherwise. Link edits take the link's text in a one-line input. After the drawer closes, the cursor stays on the title. A query's Left on a property row selects the title.

### Web

VW-01: The location is in the top bar with tappable route segments ([navigation.md](../patterns/navigation.md) client profiles). A header menu offers the opened item's commands, including Reveal in folder.

VW-05: A todo's state glyph is its completion checkbox.

VW-07: One file page with a document editor opens Markdown rendered with an Edit control, and other text files in the raw editor (OD-06).

VW-11: A todo's title edits directly on the row (ORG-01).

### Web desktop

VW-01: A left sidebar is the persistent navigation. The opened item's title is the page heading, and clicking it renames.

VW-11: Open is a click on the row anywhere but its title's words and controls, its hover Open control, or its icon; clicking the title's words edits it (INT-15, ORI-58, ORI-145). A text's row edits wherever it is clicked. A heading's fold is in the left gutter (PA-04).

VW-12: The page title and drawer fields are rows of the same keyboard cursor as the contents; the top bar's location is not, and a section page has no title stop. The title, a field, the filtered row and the "Add an item" row are never selected. Left on a field that is not open moves to the title, so closing the shared drawer takes a deliberate second press (DIS-12, ORI-78). Left on the title closes the drawer and moves to the first contents row; Right or Enter on it opens the drawer, then moves to the top field. After a field clears, the cursor moves to the next field, then the previous one, then the first contents row. A field in an expanded todo's block is a stop between the todo's row and its entries, and Left on one that is not open collapses that todo. A right-click on a field or the title opens its menu with the keys that run its commands, and a control with a menu of its own, such as the assignee, opens that menu instead (ORI-161, ORI-163). Field and link rows have a hover gutter with a + that adds below (Alt-click adds above) and a handle that opens the row's menu on a click and moves the row when dragged; calendar event rows have none. A field drops only among its own item's fields and a link only among its own list's links, each as one undo step; a drop anywhere else does nothing, and entries cannot be dropped among fields (TDO-05, TDO-08, PLC-06, INT-15, ORI-163).

### Web phone

VW-01: The top bar's leading button opens the sidebar, which offers Search, and a floating New button sits at the bottom right (ORI-152). The top bar's second line names the opened item and holds a todo's completion control, so no page shows an identity line or section heading. The name opens the header menu, a todo's info button opens its fields in a details sheet, and the route line above opens the Location sheet. Rename or Edit text from the header menu shows the field in the heading's place (ORI-95, ORI-99, ORI-107, ORI-110).

VW-11: Tapping a todo opens it, title included, and Rename is in its long-press sheet (INT-15, ORI-103). A heading's fold is a trailing disclosure.

VW-12: There is no row cursor, so this contract does not apply.

## Failure and recovery

If the opened item disappears, the page follows [navigation.md](../patterns/navigation.md) NAV-11. If its contents fail to load, the page shows an error with Retry in the contents area and keeps the header usable.
