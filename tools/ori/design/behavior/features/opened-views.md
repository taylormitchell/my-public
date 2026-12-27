# Opened pages and row anatomy

This document owns the intent behind what each kind of page shows and what activating each kind of row does. A page's parts are the location, the identity line, the metadata drawer and the contents; `core/ori-view` composes them.

## Shared rules

**VW-02 Directory page.** Every directory page, a folder's, a todo's, a query's or the root's, ends with its Comments section. An empty folder shows only a dim "Add an item" row that starts its first entry, with no "Empty" text. Why: ORI-126.

**VW-11 Row anatomy and activation.** Each kind of row has the same primary command everywhere:

| Row | Activation |
| --- | --- |
| Folder, todo, query, text file | Open (with a pointer a title's words edit instead, INT-15) |
| Binary file | Open, showing type and size |
| Text | Edit text, with Open on its Open control; by touch, open |
| Heading | Edit text; its level marker zooms into the section; by touch, zoom into the section |
| Symlink | Open the target through a route alias |
| Unavailable symlink | Report that the target is unavailable, with Show details |
| Heading link | Open the section page |
| Session link | Open the session |
| URL link | Open the URL externally |
| Unknown link | Show details |
| Error entry | Show the error |
| Comment, or a link to one | Open the comment page |

Why: ORI-39, ORI-58, ORI-246.

**VW-12 Header rows.** The identity line and the drawer's field rows are rows of the same cursor as the contents, but a field row is never an entry: it takes no selection and no placement among entries, and cannot be dragged out of its block. A field row takes only the field's own commands; the item's own commands are unavailable there and say they work on the title line. The identity line stands for the opened item as its row stands for it in its parent: every command that acts on an item from its row acts on the opened item from the identity line, with the same names, keys and outcomes, except those that place an item among siblings. Why: ORI-76, ORI-78, ORI-161, ORI-163, ORI-164, ORI-165.
