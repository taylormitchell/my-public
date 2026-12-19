# Editing, drafts, and saving

This document owns the lifecycle of every editor: kinds, commits, discarding, empty text, pending creations, version checks, and interaction with navigation, refresh, and other commands. Enter, splits, and Backspace in texts are owned by [text-items.md](../features/text-items.md). Editing never loses typed text or silently overwrites newer content, and the same field edits the same way wherever it appears.

## Editor kinds

Every place that accepts text is one of these kinds, which decides what Escape does.

| Kind | Instances | Commits | Escape |
| --- | --- | --- | --- |
| Inline editor | Text; creation drafts; names and titles, however started; drawer text fields (description, next action, URL, links, review ask, and the blocked reason where edited in place, ORI-62); a comment's title and body (COM-07); query fields; file lines | On exit (EDT-04) | Saves and exits |
| Document editor | A named file's whole-source editor | On Save and on leaving (EDT-10) | Saves and returns to the file's preview |
| Form | Schedule, reminder, blocked (including its reason, except where edited in place), Add comment, and the facet chooser | Save or a quick choice (CMD-05) | Dismisses without applying |

Edit source is not an Ori editor: an external program writes the file, so Ori neither version-checks those saves nor records undo steps (WSP-05).

## Shared rules

**EDT-01 One active editor.** At most one inline editor accepts input at a time, though earlier creations may still be pending (EDT-09).

**EDT-03 What the editor shows.** An inline editor shows raw text: heading markers, list prefixes, and `[[path]]` link syntax are visible and editable. Names show the full name with any extension.

**EDT-04 Inline editors commit on exit.** An inline editor commits its draft when the user leaves it by any route: Enter, Escape, tapping or clicking elsewhere, navigating, starting another editor, or invoking a command on another target. Escape never cancels an inline editor, renames and titles included, and no exit changes what a creation draft creates: it commits as the type it shows (NEW-06). Where a client offers Discard changes, it restores the base text without writing. Opening something that serves the editor (the slash menu, the item link chooser, the editor's commands) is not exit. Each commit that writes is one undo step (UND-04). From the moment an editor commits, its row and every other row showing the same item show the committed text until the saved text arrives, never the earlier text in between; in a sorted list the item takes its new place when the save lands. Why: ORI-11, DEC-51b, ORI-208, ORI-217.

**EDT-05 Unchanged commits write nothing.** Committing a draft equal to its base writes nothing and records no undo step.

**EDT-06 Empty text.** Blank texts are content and persist; outside Document an empty creation draft creates nothing, because blank texts do not show there (LAY-10). Otherwise:

- An existing text committed empty stays in place as a blank text, whatever the exit. Nothing goes to trash; removing it takes Backspace on its empty editor (BLK-05) or Delete.
- A text creation draft holding any typed text, even whitespace, commits on any exit.
- An empty text creation draft becomes a blank text on any exit.
- A continuation draft that Enter started is a draft like any other: left on any exit it becomes a blank text, even when nothing was typed. The bullet Ori gives a list's continuation is not typed text, so leaving one with only that bullet makes a blank text, not a `- ` line.
- A heading, todo, folder, file, Markdown note, or query draft with empty text cannot be submitted, because those types need a label, title, or name. Enter in an empty todo draft turns it into an empty text draft, and Enter in that commits a blank text, so Enter, Enter, Escape after a todo leaves a blank line. Leaving one by any other route keeps the line as a blank text, with no checkbox or other type; typing `[] ` or `> ` or using the slash menu on it replaces it, and leaving that empty returns the blank text.
- A blank line inserted into a named file is file content (FIL-04).
- Committing an empty name or title is rejected: the editor stays open with a message.
- Committing an empty drawer text field clears it.

Why: ORI-06, DEC-09, DEC-51b, ORI-56, ORI-126, ORI-195, ORI-229.

**EDT-07 Commit failure keeps the draft.** If a commit fails, the editor stays open with its draft and an error, and whatever triggered the exit does not proceed. The user can retry, copy the draft, or use Discard changes where offered.

**EDT-08 Version checks and conflicts.** Every text save by an Ori editor carries its base version. If the stored content changed since the editor started, the save is not applied and the editor shows a conflict offering Reload (show the stored text), Replace with mine, and Copy my text; newer content is never overwritten without that explicit choice. Metadata edits update only their own field, so concurrent changes to different fields of one item both survive. Undo and Redo get the same protection (UND-07).

**EDT-09 Pending creations.** Committing a creation draft with Enter starts its continuation draft immediately while the first creation is still being saved. The submitted text shows in place as a pending row that looks exactly like the entry it becomes, with no dimming and no waiting or saving text. The entry replaces the pending row in the frame it first shows, never beside it and never after a gap, and no row around it moves. Creations submitted in quick succession are created in order, each continuation placed after its predecessor's entry. From its first key the draft, its pending row and the entry are one row: it keeps its place, its glyph and its text, and drafts after it keep following it while it saves. If a creation fails, its pending row shows the failure with Retry, its text is preserved, later dependent creations wait, and Retry never creates a duplicate. An operation is never reported as saved before it succeeds, and records its undo step only then. Why: ORI-131, ORI-217.

**EDT-10 Document editors save on Save and on leaving.** A document editor edits a whole file's raw source, including Markdown and frontmatter; Enter inserts a newline. Save writes the whole draft with the version check (EDT-08). Leaving the editor by any route (back to the file's preview, Escape, navigating, or closing the window) saves it the same way; when that save fails, such as on a conflict, the editor stays with its draft and the conflict's choices, and the exit does not proceed (EDT-07). A recovered draft not yet taken back asks Save, Discard, or Stay before leaving. Why: ORI-182.

**EDT-11 Refresh never touches drafts.** Background refresh never replaces the draft, moves the caret, conceals the edited row, or retargets the editor. If the edited item changes elsewhere, the editor shows that and the version check decides at save time. If it disappears, the editor keeps the draft and offers Copy my text, and Discard changes where offered; saving is unavailable.

**EDT-12 Commands interrupt editing in order.** When a command on another target interrupts an inline editor, the client captures the command's target, commits the editor, then revalidates the target before running (INT-10); if the commit changed eligibility, such as turning a heading into a text, the command reports that it no longer applies. Undo and Redo follow the same order (UND-09).

**EDT-13 Caret placement.** Starting to edit by tapping or clicking text places the caret where the pointer landed. Starting by key places it at the end; a continuation that carries split text places it at its start.

**EDT-15 Editor edges.** Where arrow keys carry editing across row edges, the move commits the current editor, keeps the caret's horizontal position where the text allows, and ends editing with the cursor on the neighbouring row when it has no text to edit. Why: ORI-55, ORI-57.

## Client profiles

### TUI

- EDT-04: An editor owns text keys until it exits; Escape exits and commits; the editor's commands (Discard changes, Insert line break, Insert item link, Change draft type) open from the command bar.
- EDT-06: Discard changes after a rejected empty name or title restores the previous value.
- EDT-07, EDT-11: Discard changes is available for a failed commit and an edited item that disappeared.
- EDT-09: Enter on a failed pending row retries it, and the command bar offers Discard creation on it, or Discard replacement for a staged replacement, which keeps the blank text (NEW-05).

### Web

- EDT-04, DEC-51b, PA-32: There is no discard control for inline editors, creation drafts, or recovered text; edits commit on exit. An accessory bar above the software keyboard offers Insert line break and Insert item link. Dismissing the software keyboard alone is not exit. The browser's text undo works inside a field without touching the undo history (UND-09).
- EDT-10: Document editors keep Discard.

### Web desktop

- EDT-04, ORI-62: The blocked reason is edited in place in its drawer row as an inline editor.
- EDT-15, ORI-57: In a text editor, creation draft, or todo title editor, Up with the caret on the first visual line, or Down on the last, with no text selected, moves editing to the previous or next text or todo row. When the neighbouring row has no text to edit (a folder, query, file, or link), editing ends and the cursor lands on it.
- EDT-15: Escape saves and selects the edited row, which also holds the cursor (INT-04, INT-05, ORI-176). Tab and Shift+Tab indent and outdent the edited row, and the move shortcuts move it; the editor commits, then resumes on the moved row at the same caret (PLC-03, PLC-05). Cmd or Ctrl+Enter in a todo title toggles completion without leaving the editor.
- EDT-15, ORI-57: Shift+Up or Shift+Down extends the text selection to the start or end of the text; once at that edge, or with all the text selected, the next press commits the editor and selects the whole row, and further presses extend the row selection (INT-05). With all the text selected, Cmd or Ctrl+A does the same, and again selects every row.
