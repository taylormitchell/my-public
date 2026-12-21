# Expansion and folding

This document owns the intent of revealing contents inline. Revealing is never navigation and never changes content. Disclosure is shared view state, saved in the workspace and seen by every device and client, and is not an undo step (UND-03; persistence is ST-05). What each row reveals, folds, layer commands, and previews are decided by `core/ori-view` and held by its tests. Why: ORI-15.

## Shared rules

**DIS-01 Expand is not Open.** Expanding reveals an entry's contents beneath its row. It does not navigate, add history, change content, move focus, or start editing.

**DIS-09 Drawer disclosure.** The opened item's metadata drawer opens and closes from its identity line. The choice belongs to the item and is shared, so closing one todo's metadata leaves every other todo's as it was. Why: ORI-55, ORI-78, ORI-83, ORI-150, ORI-159.

**DIS-10 Automatic reveal.** When this client places an entry inside folded or collapsed content, it unfolds and expands what is needed so the entry stays visible and focused. A change made by another client never causes an automatic reveal here.

**DIS-12 Drawer field disclosure.** Each drawer field starts collapsed as a one-line preview, and closing the drawer takes a deliberate second press. A chevron opens a row with more than fits in place and closes it again: a long value (Description, Next action, Review ask, Location) opens to its full text, and a list (Links) opens to one row per item. Field disclosure lasts for the client session and is not shared. Why: ORI-36, ORI-78, ORI-163, ORI-232.

**DIS-13 Inline properties and first entry.** An expanded todo shows the same rows in the same order as the opened todo's drawer, edited the same way, but keeps them hidden, behind the same seam that opens them, until the user opens or closes that todo's metadata. From then on the section follows that choice everywhere the todo shows, so opening or closing a todo's metadata opens or closes it in its page's drawer and under its expanded row, and a todo with no choice has its drawer open and its expanded row's section hidden. A container with no entries shows a dim "Add a sub-item" or "Add an item" row that starts a new entry inside. Why: ORI-55, ORI-58, ORI-148, ORI-150, ORI-159, ORI-163, ORI-165, ORI-245.
