# Texts, headings, and sections

This document owns directory prose: display, composition with Enter, line breaks, Backspace, conversions, text level, heading commands, and inline item links. Editors are EDT-03 and EDT-04, sections MOD-08 and MOD-09, and section pages NAV-07 and NAV-08.

A text is its own Markdown file with stable identity, and its raw text decides whether it is a heading. List prefixes are plain text and do not make a text a todo. A Markdown file reads as a text only in content mode (ORI-70b).

## Shared rules

**BLK-01 Display.** Texts show their rendered text: literal text with line breaks, inline item links as labeled references (PRE-03), and list prefixes as typed. Headings show their label in a level-specific style (PRE-06). A blank text, empty or whitespace only, is a spacer: it shows as a blank row (PRE-05), persists, accepts every text command, and never starts or ends a section (MOD-07). Content of more than one line shows as rendered Markdown (LAY-14). Why: ORI-06.

**BLK-02 Edit text.** Activating a text row, or Edit text, starts its inline editor on raw text, with heading markers, list prefixes, and `[[path]]` editable (EDT-03). Typing a heading marker shows heading styling provisionally; recognition is final on commit. Typing `/` in an empty text's editor opens the type menu (NEW-05).

**BLK-03 Enter composes.** In the editor of one line of Markdown content and in a text creation draft, Enter commits and continues, depending on the caret (a selection is deleted first). In content of more than one line it inserts a line break (LAY-15).

| Caret | Result |
| --- | --- |
| At the end | Commit; start a continuation draft below, repeating the last line's bullet and indentation if it is a bullet item. |
| At the start of nonempty text, or inside a leading heading marker or list prefix | Commit unchanged; start an empty draft above and edit there. |
| In the middle | Split: the text keeps the part before the caret and its identity; a continuation draft below receives the rest, repeating any heading, task, bullet, or quote prefix the caret is after. Whitespace at the cut is trimmed. Editing continues at the start of the moved text. |
| In empty or whitespace-only text | Commit it as a blank text (EDT-06) and start an empty continuation below, so repeated Enter leaves a run of spacers. |
| In text that is only a list prefix | No continuation: the prefix is removed and the editor stays, ending the list. |

Enter in an empty heading, todo, folder, file, note, or query creation draft creates nothing and leaves the draft open, because those types need a label, title, or name (EDT-06). Other continuations follow NEW-04. A heading's effective type is text, so its marker follows this table. File lines remain file content (FIL-04). Why: ORI-06, DEC-09, DEC-47, ORI-126.

**BLK-04 Line breaks.** Insert line break adds a literal line break inside the same text. A text with more than one line is still a text (MOD-08) and shows and edits as multi-line content (LAY-14, LAY-15). Line breaks never create neighboring texts; only Enter (BLK-03) and multi-line paste (BLK-13) do.

**BLK-05 Backspace on empty.** Backspace in an empty text creation draft discards it without creating a blank text and continues editing the row above at its end, if that row is a text, a heading, or an item with an editable title; otherwise focus moves to that row. Backspace in an existing text whose text is empty removes it recoverably (ORG-04) as one undo step and continues the same way; this is how a spacer is removed while typing. In whitespace-only text, the first Backspace deletes the whitespace like any text, and deleting the last character never removes anything. Editing moves up at once so the keyboard stays open; a failed removal leaves the text and shows the error. Backspace in an empty todo, folder, file, note, or query creation draft turns it back into a text draft and restores any prefix that converted it (NEW-06). Why: ORI-89, ORI-117.

**BLK-06 No merge.** Backspace at the start of nonempty text, and Delete at the end, edit only that text. Ori never merges neighboring texts, since a merge would destroy one text's identity; users join texts by cutting and pasting text.

**BLK-07 Turn into.** Turn into text removes a heading's marker. Turn into heading sets a single-line text's marker to level 1, replacing any marker; levels 2 to 6 come from typing markers or Shift text (BLK-08). On a blank text it makes an empty heading (MOD-08). Turn into todo replaces each selected text with a new todo at the same position, titled by the text with heading markers, bullets, and task markers removed; `[x]` becomes a completed todo, and blank texts are skipped and counted. The old text goes to trash, the page fills the todo's empty fields and moves it to its destination when it fits (QRY-13, QRY-14), and one Undo reverses the whole conversion (UND-06). Multi-line texts offer none of these commands (CMD-02). Why: ORI-30, ORI-125, ORI-126.

**BLK-08 Shift text.** Shift text right raises the text level of each line of each target: plain text gains a bullet, a bullet gains two spaces of indentation, a heading goes one level deeper up to level 6. Shift text left reverses it, down to plain text. Targets are texts and selected lines in a text editor. Lines that cannot change, blank ones included, are left alone and counted. It never moves an entry; structural nesting is Indent (PLC-05). Why: DEC-14.

**BLK-09 Heading commands.** A heading row offers Edit text, Fold section or Unfold section, Zoom into section, Add to section, Select section, Copy, Copy as link, Move up, Move down, Indent, Outdent, Move to…, Rename file, Show as file, Delete, Cut, Turn into text, and Shift text. Structural commands act on the heading alone, except that move commands on a folded heading carry the section it conceals (PLC-11). Select section unfolds the heading and selects it with every row of its section as a run. Copy duplicates the heading; Copy as link creates a heading link (CLP-02, CLP-03).

**BLK-10 The section page's heading.** In a section page, the identity line is the heading itself: Edit text edits its raw text in place and the page follows the result (NAV-08). Add places the new entry directly below the heading (PLC-02). Why: ORI-126.

**BLK-12 Inline item links.** `[[path]]` in text is a reference to the item at that exact path, rendered with the target's glyph and label, or as unresolved when the path does not resolve. Follow item link opens the target with a physical route; with several links in a text, the inline link chooser picks one. Insert item link (typing `@` or the editor command) opens the item chooser and inserts `[[path]]` at the caret; dismissing it leaves a literal `@`. Moving or renaming the target rewrites the link (MOD-12). Links render in headings and in a heading's label elsewhere.

**BLK-13 Multi-line paste.** Pasting text with line breaks into an empty text creation draft creates one text per nonblank line, in order, at the draft's insertion point. Blank lines separate paragraphs and never become blank texts (CLP-07 copies spacers).

**BLK-14 Texts as files.** Show as file gives a text or heading a file row in Document, and Show as content returns it (LAY-16). A text also offers Rename file, Open, and Copy as link like any file.

## Client profiles

### TUI

- BLK-08: Shift text also targets file lines.
- BLK-03, EDT-06: Leaving the last empty continuation with any exit other than Escape or Enter abandons it.

### Web

- BLK-03, EDT-06: Leaving the last empty continuation commits it as a blank text.
- BLK-07, BLK-08, BLK-09: Turn into, Shift text, and the heading commands are in the action sheet.
- BLK-12: Typing `@` after whitespace or at the start of the text, or `[[`, opens an inline picker in the editor, which stays uncommitted meanwhile. The typed text filters the item search, showing each match's glyph, label, and dim path. Choosing replaces the trigger and query with `[[path]]` (a symlink inserts its target's path). Escape, or moving the caret out of the query, dismisses it and leaves the typed text. Todo title editors behave the same (TDO-17).
- BLK-12: An unreadable target shows its last path segment dim with a dashed underline and a "Missing" tooltip. Clicking, tapping, or pressing Enter on a link opens the target.

### Web desktop

- BLK-12: The inline picker is anchored under the caret. Cmd or Ctrl+click and middle-click on a link open the target in a new tab.

### Web phone

- BLK-12: The inline picker is a compact list above the editor.
