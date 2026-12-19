# Editing, drafts, and saving

This document owns the intent of every editor: commits, discarding, empty text, and version checks. Editing never loses typed text or silently overwrites newer content, and the same field edits the same way wherever it appears. Pending creations, drafts, and their frames are decided by `View::compose` and held by its tests and the property suite.

## Editor kinds

Every place that accepts text is one of these kinds, which decides what Escape does.

| Kind | Instances | Commits | Escape |
| --- | --- | --- | --- |
| Inline editor | Text; creation drafts; names and titles; drawer text fields; a comment's title and body; query fields; file lines | On exit (EDT-04) | Saves and exits |
| Document editor | A named file's whole-source editor | On Save and on leaving (EDT-10) | Saves and returns to the file's preview |
| Form | Schedule, reminder, blocked, Add comment, and the facet chooser | Save or a quick choice (CMD-05) | Dismisses without applying |

Edit source is not an Ori editor: an external program writes the file, so Ori neither version-checks those saves nor records undo steps (WSP-05).

## Shared rules

**EDT-04 Inline editors commit on exit.** Leaving an inline editor by any route saves it; Escape never cancels, so no exit loses what was typed and none changes what a creation draft creates. Opening something that serves the editor, such as the slash menu, is not exit. Why: ORI-11, DEC-51b, ORI-208, ORI-217.

**EDT-06 Empty text.** Blank texts are content and persist, so an empty line stays a line when the user blurs or presses Escape, as in any document, a continuation draft that Enter started included. Types that need a label, title, or name cannot be submitted empty. Why: ORI-06, DEC-09, DEC-51b, ORI-56, ORI-126, ORI-195, ORI-229.

**EDT-07 Commit failure keeps the draft.** If a commit fails, the editor stays open with its draft and an error, and whatever triggered the exit does not proceed.

**EDT-08 Version checks and conflicts.** A text save carries its base version. If the stored content changed since the editor started, the save is not applied and the editor offers Reload, Replace with mine, and Copy my text, so newer content is never overwritten without that explicit choice. Undo and Redo get the same protection (UND-07).

**EDT-10 Document editors save on Save and on leaving.** A document editor edits a whole file's raw source, and leaving it by any route saves it the same way; if that save fails, the editor stays with its draft. Why: ORI-182.

**EDT-11 Refresh never touches drafts.** Background refresh never replaces a draft, moves the caret, or retargets the editor; if the edited item changes elsewhere, the version check decides at save time, and if it disappears, the editor keeps the draft and offers Copy my text.
