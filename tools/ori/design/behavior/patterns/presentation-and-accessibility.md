# Presentation and accessibility

This document owns the presentation rules that carry meaning. Nothing that matters may depend on color alone, hover, a gesture, or a memorized key.

## Shared rules

**PRE-02 Meaning never by color alone.** Every state a color conveys is also conveyed by glyph shape, text, or an accessible label.

**PRE-04 Chips.** A chip is a quiet fact about a row. Standing chips, which always show, are for what needs the user: an error, a reply, an overdue schedule, and a review ask. Every other chip shows only while the row is hovered, floating over the end of the title, so hovering never adds a line or moves anything: a title that fits one line stays on one line, and a title that wraps keeps its lines, with the chips covering the end of it instead of squeezing it. A chip for the todo a row waits on reads "Waiting on" and that todo's title, so it says what it is without a tooltip. A todo's reminder and calendar events are never chips. The display settings can make any chip standing, quiet, or hidden in every client. Why: ORI-72, ORI-104, ORI-111, ORI-112, ORI-143, ORI-157, ORI-170, ORI-206, ORI-222, ORI-241.

**PRE-05 Prose wraps.** Text wraps to the available width and is never silently cut off. A blank text shows as an empty row at least one line high, so it can be focused, selected, and dragged like any text. Why: ORI-36.

**PRE-07 Placeholders are not entries.** An empty container shows no "Empty" text. Placeholder rows (empty file, loading, error, filtered, group heading, show more) are visibly distinct from entries and accept no entry commands. Why: ORI-55.

**PRE-08 Accessibility semantics.** Every action, disclosure, and editor exposes a role, name, and state, and every row command is reachable from outside the row. Status and failure messages are announced, and motion respects the reduced-motion preference.

**PRE-09 Contents are a list, not a tree widget.** Clients claim no tree role; depth shows by indentation and disclosure labels. Why: ORI-40.

**PRE-11 Location and identity.** The location shows the route the user took, never the physical path in its place, with route aliases and section scopes marked. Why: ORI-17.
