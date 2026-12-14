# Expansion and folding

This document owns revealing contents inline: what each row reveals, folds, collapse, layer commands, previews, the metadata drawer disclosure, and automatic reveals. Revealing is never navigation and never changes content. Disclosure is shared view state, saved in the workspace and seen by every device and client, and is not an undo step (UND-03; persistence is ST-05). Why: ORI-15.

## Shared rules

**DIS-01 Expand is not Open.** Expanding reveals an entry's contents beneath its row. It does not navigate, add history, change content, move focus, or start editing. Expanding an already expanded row does nothing; collapsing reverses it.

**DIS-02 What each row reveals.** Every client reveals the same contents for the same kind of row:

| Row | Expanded contents |
| --- | --- |
| Folder | Its entries in directory order, with its own filtered row; with a query, its entries and results as one list in the page's order (QRY-05) |
| Todo | The same metadata rows as its drawer, as a compact properties block (DIS-13), then its entries, or an "Add a sub-item" row when it has none; with a query, as for a folder |
| Text file | A read-only preview of its first lines with line numbers, then a show-more row if more remain |
| Session link | Its live summary: state and activity, server, session, working directory |
| Symlink | Whatever its target reveals |
| Heading | Its section (DIS-03) |
| Text (including a blank text), binary file, text file over the edit limit, heading link, URL link | Nothing; no disclosure control |

A container with no visible entries shows no "Empty" text, but a todo shows an "Add a sub-item" row and any other container an "Add an item" row (DIS-13). A folder or query lists its contents once per page: a second expanded row that would list the same contents, as a symlink and its target both expanded, or a container already open above it in the same chain, shows an "Already shown above" row instead, so every row on a page has one identity. Why: DEC-66.

**DIS-03 Heading folds.** Folding a heading conceals every row of its section, including expanded descendants, without changing anything. Headings start unfolded, and a heading with an empty section has no fold control. Folds and expansions are independent: unfolding restores each row's own expansion. A section page's header heading cannot be folded there.

**DIS-04 Collapse remembers.** Collapsing or folding keeps the disclosure state of everything inside. Collapse subtree collapses a container and forgets the state inside it; Expand subtree expands every container beneath one, bounded as in DIS-06.

**DIS-05 Collapse rescues focus.** If a collapse or fold hides the focused row, focus moves to the row that was collapsed or folded; otherwise focus does not move.

**DIS-06 Layer commands.** Every client offers page-wide commands: Expand next layer (every visible collapsed container), Collapse deepest layer, Expand all, Collapse all, and Show N layers (exactly N levels expanded). They act on folders and todos only, leaving files, queries, links, and heading folds as they are. Expanding stops at a bounded depth and row count, and the feedback says so. A container already open higher in the same chain, as through a symlink to an ancestor, is never expanded again, without mention. Why: ORI-25, ORI-126.

**DIS-07 Loading and failure.** Loading feedback appears beneath the row being expanded and is never shown as emptiness. A failed expansion shows an error row beneath its parent with Retry and leaves other expansions alone.

**DIS-08 Previews.** A text file preview shows the first 30 lines. A show-more row reports how many remain and reveals them in place; this reveal is session state, not shared. An empty file previews as "Empty file". A binary or oversized file has no preview (FIL-08).

**DIS-09 Drawer disclosure.** The opened item's metadata drawer opens and closes from its identity line. Collapse on the identity line closes it, and Collapse on a drawer field that is not open steps up to it (DIS-12). The choice belongs to the item and is shared: closing one todo's metadata leaves every other todo's as it was. When closed, the identity line shows a compact summary of the most important set fields. Why: ORI-55, ORI-78, ORI-83, ORI-150, ORI-159.

**DIS-12 Drawer field disclosure.** Each drawer field starts collapsed as a one-line preview, ending in an ellipsis when cut (PRE-05). Expanding a field wraps its full text; expanding Links shows one nested row per link, which add, rename, remove, and move links (TDO-08). Collapsing a field, or from one of its link rows, returns it to the preview. Collapse on a field that is not open steps to the identity line, and Collapse on the identity line closes the drawer, so closing it takes a deliberate second press. A collapsed field in an inline properties block collapses its containing todo. Field disclosure lasts for the client session and is not shared; a drawer and a properties block each keep their own. Why: ORI-36, ORI-78, ORI-163.

**DIS-13 Inline properties and first entry.** An expanded todo shows a compact properties block at its children's depth, above its entries. It holds the same rows in the same order as the opened todo's drawer (TDO-05), edited the same way. Each field and list item is a stop of the row cursor where a client has one (VW-12). The block follows its todo's drawer choice (DIS-09), so closing a todo's metadata closes it everywhere that todo shows; an expansion never shows the container's comments (COM-04). A todo shown away from where it lives, through a symlink or as a query result, and an opened todo whose route crossed a symlink, start with a Location row naming where they live. A container with no entries shows a dim "Add a sub-item" or "Add an item" row below its properties; activating it starts a new entry inside, as Add inside does. Why: ORI-55, ORI-58, ORI-148, ORI-150, ORI-159, ORI-163, ORI-165.

**DIS-10 Automatic reveal.** When a mutation made in this client places an entry inside folded or collapsed content, the client unfolds the enclosing headings and expands the receiving container so the entry stays visible and focused: reorders, indents, drops, pastes, new drafts and editors, and entries returned by Undo or Redo (PLC-11, UND-10). These are ordinary shared disclosure changes. A change made by another client never causes an automatic reveal here (ST-14).

**DIS-14 Disclosure belongs to Document.** Layouts other than Document show nothing inline, offer no disclosure control or command, and change no disclosure (LAY-06).

**DIS-11 Folded content still counts.** Folding and collapsing change only what is shown. Section membership, directory order, filtered counts, and command eligibility use the full data (MOD-09).

## Client profiles

### TUI

- DIS-05: Collapse on a row that is not itself expanded collapses its nearest enclosing expanded container or unfolded heading in the page and focuses it; it never navigates to a parent page.
- DIS-07: Collapsing and expanding the error row retries.
- DIS-13: Enter, Space, or `o` on the "Add a sub-item" or "Add an item" row starts the new entry in its place. Location reads as the directories the item lives in, outermost first and by title, joined with slashes.

### Web

- DIS-02: A row's leading disclosure control toggles expansion for folders, previewable files, and session links, and a heading's trailing disclosure toggles its fold (ORI-39). A todo's leading glyph is its completion control, so todo rows with fields or entries show a trailing disclosure control instead.
- DIS-09: The query properties of a folder start collapsed each time it is opened, showing nothing under the title until the seam opens them; the choice lasts only for the open page and does not change the workspace preference (ORI-83, ORI-150).

### Web desktop

- DIS-12, ORI-148, ORI-163: The same keys act on a field's cursor row, in the drawer and in an expanded todo's block alike (VW-12). A field's chevron sits at the end of its preview's line and shows only when the text is cut off or the field is open.
- DIS-13, ORI-148, ORI-149, ORI-163: The properties block and the opened todo's drawer are one list of rows: Location, then Status and each field that has a value in the todo's field order (TDO-05), including Sort, Group, and a query's expression, order, and filters (QRY-02, QRY-04). Status always shows. An unset Sort or Group shows no row and is offered by Add field… with the other unset fields.
- DIS-13, ORI-111, ORI-148: Location shows the directories the todo lives in, outermost first and by title, with outer levels cut first so its parent stays readable. Clicking it reveals the todo in its own directory (NAV-06). In an expansion it replaces the parent chip the row would otherwise carry (PRE-04).
- DIS-09, DIS-13, ORI-150: A seam on the bottom edge of the metadata section, in the opened page and in an expanded todo's block alike, replaces the chevron on the title row. It is invisible and adds no height until hovered or focused, when it shows a thin divider with a centred chevron; click, Enter, or Space opens or closes the section. Closed, the seam stays under the title or todo row, and an expanded todo's entries stay visible.
- DIS-02, DIS-03, ORI-55: A todo's and a heading's disclosure sits in the left gutter immediately before the glyph, rotates when open, and shows only on row hover, in the dim text color.

### Web phone

- DIS-02, ORI-67: A todo's trailing disclosure shows only for a todo with children or one already expanded; Expand under More reaches it for the rest.
- DIS-09, ORI-99, ORI-107, ORI-110: The opened todo's drawer fields are in a details sheet, opened by the info button at the end of its name, and show there whatever the todo's drawer choice.
- DIS-13, ORI-102: An expanded todo shows no properties block, only its entries or its "Add a sub-item" row; its fields are in its details sheet once opened.
