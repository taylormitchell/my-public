# Texts, headings, and sections

This document owns the intent behind directory prose: how texts compose with Enter and Backspace, and what a blank text is. Editors are EDT-04, sections MOD-09.

A text is its own Markdown file with stable identity, and its raw text decides whether it is a heading. List prefixes are plain text and do not make a text a todo.

## Shared rules

**BLK-01 Display.** A blank text, empty or whitespace only, is a spacer: it shows as a blank row, persists, accepts every text command, and never starts or ends a section. Why: ORI-06.

**BLK-03 Enter composes.** Enter in a line of Markdown commits and continues as a document editor would: at the end it starts a continuation below, in the middle it splits the text and the part before the caret keeps its identity. Enter in an empty draft of a type that needs a label, title or name creates nothing and leaves the draft open. Why: ORI-06, DEC-09, DEC-47, ORI-126.

**BLK-05 Backspace on empty.** Backspace in an empty text discards or removes it recoverably and continues editing the row above, so a spacer is removed while typing and the keyboard stays open. Why: ORI-89, ORI-117.

**BLK-06 No merge.** Backspace at the start of nonempty text edits only that text. Ori never merges neighboring texts, since a merge would destroy one text's identity; users join texts by cutting and pasting text.

**BLK-12 Inline item links.** `[[path]]` in text is a reference to the item at that exact path, shown with the target's glyph and label. Moving or renaming the target rewrites the link.

**BLK-13 Multi-line paste.** Pasting several lines into an empty text draft creates one text per nonblank line. Blank lines separate paragraphs and never become blank texts.
