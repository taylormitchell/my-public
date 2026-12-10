# Named files

This document owns named files: previews, the file page, line commands, the document editor, raw source, line endings, unsupported files, and source editing. Texts are in text-items.md and the editor lifecycle is EDT-10. A named file keeps its exact name and contents and is never converted (MOD-13).

## Shared rules

**FIL-02 Previews.** Expanding a text file shows a read-only preview with line numbers (DIS-08). Previews start collapsed.

**FIL-03 File page.** Opening a text file shows its complete content as a preview and lets the user edit its raw source (VW-07, FIL-05). Enter in the file page never creates entries. Every client can open and edit every text file. Why: ORI-02.

**FIL-04 Line commands.** A file's line rows offer Edit line (Enter commits, splitting the line when the caret is in the middle), Insert line above and below (a blank result is kept, because blank lines are file content), Delete lines, Cut lines (also puts them on the Ori clipboard as text), Copy lines, Paste lines above and below, Move lines up and down, and Shift text right and left (BLK-08). Ranges are contiguous lines of one file. Every line command writes the whole file with its base version, and a conflict keeps any line draft (EDT-08). Line commands are unavailable on files over the edit limit.

**FIL-05 Preview and editor.** A file page opens as a preview, every time: the mode is not remembered. One Edit control in the page's toolbar, or the Edit command's key, switches to the document editor, which edits the whole raw source: it shows unsaved changes, saves on Save and on leaving, and detects conflicts (EDT-08, EDT-10). The same control, now Preview, the same key, or Escape in the editor saves and returns to the preview; a failed save keeps the editor open. When the file changes elsewhere, a clean editor quietly shows the new content and a dirty one marks the file as changed and reports the conflict on the next save. A file with a recovered draft opens in the editor. Files Ori cannot edit (FIL-08) show no Edit.

A Markdown file (`.md`) previews rendered for reading, with typography matching the app. It shows no raw HTML; leading frontmatter appears as a quiet key and value table, or as small raw text when it is not simple pairs; relative links open that path in Ori; `[[path]]` shows as an Ori link; task lists are read-only. Edit opens the raw editor with the caret at the chosen word or the start.

An HTML file (`.html`, `.htm`) previews running as a page, in place of the file's title: its scripts run, files beside it load as from a server, and its requests reach the workspace's services. The Edit key works while the page has focus, and Preview runs the saved file. Other text files preview as their text, wrapped. Why: ORI-02, OD-06, ORI-55, ORI-124, ORI-178, ORI-182.

**FIL-06 Editing is raw source.** Files are edited as raw source, Markdown syntax and frontmatter included, and rendered reading never changes the file. A frontmatter title does not change the row label; named files show their exact name (PRE-03).

**FIL-07 Line endings and final newline.** Saving unchanged text writes nothing. Saving changed text keeps CRLF when the original used CRLF exclusively and uses LF otherwise, and keeps the edited text's final newline, neither adding nor removing one. Line commands preserve both.

**FIL-08 Unsupported files.** An image file (png, jpg, gif, webp, avif, svg, bmp, ico) opens as the picture, scaled to the page's width; a HEIC or HEIF file is sent as it is, so it shows where the browser decodes it and otherwise shows its type, size and a link to open it. Other binary files and text files over the edit limit open to show their type, size, and a notice saying why Ori cannot show or edit them. They accept every structural command (rename, move, copy, delete) but have no preview, partial view, or editor, and no download or external open. Why: ORI-20.

**FIL-10 Files as content.** In Document, Show as content puts a Markdown file, plain text file, or image in place of its row: Markdown and plain text rendered and editable in place with an inline editor, an image as the picture (LAY-14, LAY-15). Content has no preview mode; activating it edits in place. The file page stays the one route to Save, Preview, and the leave guard. Rendered Markdown also shows tables, read-only task lists, and images.

**FIL-09 Source editing for files.** Where both are offered, a file can be edited by its line commands (FIL-04) or by Edit source, which opens it in the user's external editor (WSP-05). The external editor writes the file directly, outside version checks and undo history; when it exits, Ori reloads the file and every page showing it. Raw editing of metadata, link files, and settings has no route on a client without local capabilities (PA-26). Why: ORI-02, DEC-30, ORI-126.

## Client profiles

PA-11 records why the two clients differ.

### TUI

- FIL-02, FIL-04: Preview lines are line rows that accept the line commands, and opening a text file shows numbered line rows, because the TUI edits files by line.
- FIL-06: Files, HTML included, show as raw line rows (PA-48).
- FIL-09: The TUI offers both line commands and Edit source.

### Web

- FIL-02: Tapping a preview line opens the file page at that line, ready to edit.
- FIL-03, FIL-05: The file page is the one route to open and edit a file; it saves on Save, Ctrl+S, or Cmd+S.
- FIL-05: Edit and Preview sit at the right of the top bar for every file type, with the key in their tooltip. In the preview, e or Enter also opens the editor. A link to a remote file has no Edit control there; Edit link… in the page menu opens its text, and Preview sits beside the link in the editor.
- FIL-05: The running HTML page fills the space below the top bar edge to edge. It shares Ori's origin, so it can call the workspace's services as Ori does.

### Web desktop

- FIL-05: A double click on rendered text switches to the raw editor with the caret at the clicked word.

### iOS

- FIL-05: The running HTML page fills the space below the navigation bar, as on the web, and reaches the same services at the same paths: its own files come from the phone's copy of the workspace and Ori's operations from Ori on the phone, so a page that reads only those works offline; an app's own API (`/api/<app>/...`) and files whose bytes live elsewhere come from my-server over the tailnet. When my-server can't be reached, a bar above the page says so, with Retry.
