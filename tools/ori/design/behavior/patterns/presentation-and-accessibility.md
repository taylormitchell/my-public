# Presentation and accessibility

This document owns the shared presentation rules that carry meaning: glyphs, labels, chips, text wrapping, headings, placeholders, and accessibility. Nothing that matters may depend on color alone, hover, a gesture, or a memorized key.

## Shared rules

**PRE-01 One leading glyph.** Every item row shows exactly one leading glyph that conveys its type and, for todos, its state. Folders show an open or closed disclosure shape, files and links their own shape, and todos their state glyph (TDO-02). A symlink shows its target's glyph plus its symlink chip (PRE-04). Texts show no glyph and no empty glyph column (ORI-40); headings show a level marker in the glyph position.

**PRE-02 Meaning never by color alone.** Every state color conveys is also conveyed by glyph shape, text, or an accessible label.

**PRE-03 Labels.** A row's label follows one rule in every client. Todos show their title, falling back to the directory name. Folders and named files show their exact name, extension included. A symlink to a todo shows its target's title; any other symlink shows its own name. A heading link shows the live heading text, a session link the live session title (AGT labels), and other link entries their filename; each falls back to the filename when live details are unavailable. Texts show their rendered text. An inline item link shows its target's glyph and label, or its last path segment when it does not resolve. Why: ORI-03, ORI-129.

**PRE-04 Chips.** This contract owns every chip (glossary: Chip). In a column at the row's end, a row shows:

- schedule: the relative date with a repeat marker, red when overdue;
- blocked: the reason or the todo it waits on;
- reply: something new from the item's link or assignee that the owner has not seen, such as an agent's reply (AGT-02), drawn as the display settings say (MOD-15): a dot by default, the word Unread, or nothing; hovering it names what is new;
- review: the review ask, which opens what it names (TDO-10);
- agent: a link to the assignee, with no state (AGT-13);
- error;
- link: a URL or remote target, which opens on click (TDO-08), left off a todo with an assignee when the display settings say so;
- symlink: where the target lives;
- parent: a query result's home.

A todo's reminder and calendar events are never chips. Standing chips always show: an error, a reply, an overdue schedule, and a review ask unless the checkbox already shows Your move, where the ask is quiet. Every other chip is quiet: with a pointer it shows only while the row is hovered, left of the standing chips, floating over the end of the label, so hovering never adds a line or moves anything on the row. The display settings (MOD-15) can make any kind of chip, or one link provider's status chips, standing, quiet, or hidden in every client. The chips and the Open control line up at the row's end whatever the label's length, and a long label truncates before them, never wrapping under them. Why: ORI-72, ORI-104, ORI-111, ORI-112, ORI-143, ORI-157, ORI-170, ORI-206, ORI-222.

**PRE-05 Prose wraps.** Text wraps to the available width and is never silently cut off. A drawer field starts as a one-line preview ending in an ellipsis when cut, and wraps in full when expanded (DIS-12). A blank text shows as an empty row at least one line high, so it can be focused, selected, and dragged like any text. Why: ORI-36.

**PRE-06 Headings are distinguishable by level.** Headings differ from text rows and from each other by level, using whatever the client can vary, and a folded heading shows a folded marker. Why: ORI-29, ORI-39.

**PRE-07 Placeholders are not entries.** An empty container shows no "Empty" text; an expanded one shows a dim "Add a sub-item" (todos) or "Add an item" row that starts a first entry (DIS-13). Empty-file, loading, error, filtered, group heading, and show-more rows are distinct from entries and accept no entry commands; their wording is plain ("Empty file", "Loading…", "Could not load: reason. Retry", "3 filtered", "Show 10 more lines"). Why: ORI-55.

**PRE-08 Accessibility semantics.** Every action, disclosure, and editor exposes a role, name, and state: completion a checked state, disclosures an expanded state, editors a label, selected rows a selected state, headings their level, and blank texts the name "Blank text". A focused row opens its action menu from the keyboard, and every row command is reachable from outside the row. Status and failure messages are announced. Motion respects the reduced-motion preference.

**PRE-09 Contents are a list, not a tree widget.** Contents are a document-like list with nested indentation. Clients claim no tree role; depth shows by indentation, a faint guide line under each expanded ancestor's glyph, and disclosure labels ("Collapse assets"). Why: ORI-40.

**PRE-11 Location and identity.** The location shows the route the user took, never the physical path in its place, with route aliases and section scopes marked ("notes > trip", "notes # Overview # Decisions"). On narrow widths it elides middle levels and keeps the opened item's label. Why: ORI-17.

## Client profiles

### TUI

- PRE-01, PRE-02: Icon themes (plain Unicode, Nerd Font) change shapes but not meaning, and a folder's trailing `/` marks it in monochrome.
- PRE-04: Chips show as one line of dim text, cut to the width.

### Web

- PRE-01: A heading's level marker zooms into its section, and a heading folds with a trailing disclosure (ORI-39).
- PRE-02: Saving shows only as dimmed text and disabled controls, with no Saving label (DEC-51b, PA-32).
- PRE-06: Heading rows use typographic scale and one `#` per level; a folded heading shows an accent marker, a `⋯` after the text, and a closed trailing disclosure. Why: ORI-29, ORI-39.
- PRE-08: A focused row opens its action sheet with the context-menu key or Shift+F10, and every row command is in the header menu or search panel. Failures are announced assertively and other messages politely.

### Web desktop

- PRE-03, ORI-171: The desktop is dense but not cramped: 14 px text, rows 27 px high, a 208 px sidebar, a 24 px title and a 40 px top bar. The page is a centred column with text up to 720 px and the gutter in its left margin; a narrow pane keeps the gutter and a small right margin. Feedback is a toast, never a status bar.
- PRE-04: A todo shown through a symlink or as a query result has no symlink or parent chip (PA-47). Other symlinks and results keep their parent as a quiet chip. Why: ORI-111, ORI-112, ORI-157.

### Web phone

- PRE-04, PA-53: Of the standing chips, a row shows only an overdue schedule and an agent's unread reply, in List, Document, and Cards alike. The long-press sheet shows only the item's name. Why: ORI-104, ORI-117, ORI-130, ORI-143, ORI-184.
- PRE-03: Titles clamp to two lines, except in List, which keeps one. Why: ORI-67.
- PRE-11: The location is a dim one-line route above the opened item's name, keeping the root and the two nearest levels; its Location sheet lists every level. Why: ORI-67, ORI-95, ORI-99, ORI-110.
