# Named files

This document owns named files: previews, the file page, viewers by file type, line commands, the document editor, raw source, line endings, unsupported files, and source editing. Texts are in text-items.md and the editor lifecycle is EDT-10. A named file keeps its exact name and contents and is never converted (MOD-13).

## Shared rules

**FIL-02 Previews.** Expanding a text file shows a read-only preview with line numbers (DIS-08). Previews start collapsed.

**FIL-03 File page.** Opening a text file shows its complete content as a preview and lets the user edit its raw source (VW-07, FIL-05). Enter in the file page never creates entries. Every client can open and edit every text file. Why: ORI-02.

**FIL-04 Line commands.** A file's line rows offer Edit line (Enter commits, splitting the line when the caret is in the middle), Insert line above and below (a blank result is kept, because blank lines are file content), Delete lines, Cut lines (also puts them on the Ori clipboard as text), Copy lines, Paste lines above and below, Move lines up and down, and Shift text right and left (BLK-08). Ranges are contiguous lines of one file. Every line command writes the whole file with its base version, and a conflict keeps any line draft (EDT-08). Line commands are unavailable on files over the edit limit.

**FIL-05 Preview and editor.** A file page opens as a preview, every time: the mode is not remembered. One Edit control in the page's toolbar, or the Edit command's key, switches to the document editor, which edits the whole raw source: it shows unsaved changes, saves on Save and on leaving, and detects conflicts (EDT-08, EDT-10). The same control, now Preview, the same key, or Escape in the editor saves and returns to the preview; a failed save keeps the editor open. When the file changes elsewhere, a clean editor quietly shows the new content and a dirty one marks the file as changed and reports the conflict on the next save. A file with a recovered draft opens in the editor. Files Ori cannot edit (FIL-08) show no Edit.

A Markdown file (`.md`) previews rendered for reading, with typography matching the app. It shows no raw HTML; leading frontmatter appears as a quiet key and value table, or as small raw text when it is not simple pairs; relative links open that path in Ori; `[[path]]` shows as an Ori link; task lists are read-only. Edit opens the raw editor with the caret at the chosen word or the start.

An HTML file (`.html`, `.htm`) previews running as a page, in place of the file's title: its scripts run, files beside it load as from a server, and its requests reach the workspace's services. The Edit key works while the page has focus, and Preview runs the saved file. Other text files preview by their viewer (FIL-11). Why: ORI-02, OD-06, ORI-55, ORI-124, ORI-178, ORI-182.

**FIL-12 Links in an HTML page.** Ori decides where a link or navigation in a running HTML page (FIL-05) goes, so pages use plain links:

- To a workspace path: a relative or absolute path, the file's raw address (`/api/fs/raw/<path>`), or its Ori address (`https://ori.taylors.tech/<path>`, with or without `?app`). It opens that path as an Ori page on the page's Back and Forward history, as following a link in Markdown does; an HTML target runs as its own Ori page and a folder opens as a folder. A link that asks for a new window, or a Cmd or Ctrl click, opens the Ori page in a new tab instead.
- Within the page: an anchor (`#...`), a link to the same file with another query, and a page's own script routing (history changes, links its script handles) stay in the page, so a single-page app keeps its routes.
- Anywhere else (an `https:` or `mailto:` address): it opens outside Ori, in the system browser or a new browser tab.

Other requests a page makes, such as its scripts, pictures, form posts and calls to the workspace's services, load in the page as before. Why: ORI-202.

**FIL-06 Editing is raw source.** Files are edited as raw source, Markdown syntax and frontmatter included, and rendered reading never changes the file. A frontmatter title does not change the row label; named files show their exact name (PRE-03).

**FIL-07 Line endings and final newline.** Saving unchanged text writes nothing. Saving changed text keeps CRLF when the original used CRLF exclusively and uses LF otherwise, and keeps the edited text's final newline, neither adding nor removing one. Line commands preserve both.

**FIL-08 Unsupported files.** A file no viewer shows (FIL-11), and a text file over the edit limit, opens to show its type, size, and a notice saying why Ori cannot show or edit it. It accepts every structural command (rename, move, copy, delete) but has no preview, partial view, or editor, and no download or external open. A media file (FIL-11) has no editor either. Why: ORI-20.

**FIL-11 Viewers by file type.** A file's name decides how its page shows it, the same on every client, from one table of file types:

- Markdown and HTML: rendered and running (FIL-05).
- Source code (such as `.ts`, `.js`, `.py`, `.rs`, `.go`, `.swift`, `.sql`, `.sh`, `.css`, `.yaml`, `.toml`, `.xml`): highlighted for its language, with line numbers.
- Plain text (`.txt`, or no extension): as it reads, wrapped.
- CSV and TSV: a table whose first row is the header; choosing a column sorts by it, again reverses, and a third time restores the file's order.
- JSON: a tree whose objects and arrays fold, with the first two levels open; text that is not valid JSON says why and shows as code.
- Images (png, jpg, gif, webp, avif, svg, bmp, ico, HEIC, HEIF): the picture, scaled to the page's width; where HEIC or HEIF cannot be decoded it shows its type, size and a link to open it.
- PDF: the document, with a link to open it on its own.
- Audio and video: a player.
- Fonts (ttf, otf, woff, woff2): a specimen set in the font.
- Link files: their target (LNK-16, LNK-22).
- Anything else: FIL-08.

Every text viewer keeps Edit (FIL-05), and the editor of a file that is not Markdown highlights the same language, numbers its lines, and finds text in the file. Why: ORI-02.

**FIL-10 Files as content.** In Document, Show as content puts a Markdown file, plain text file, or image in place of its row: Markdown and plain text rendered and editable in place with an inline editor, an image as the picture (LAY-14, LAY-15). Content has no preview mode; activating it edits in place. The file page stays the one route to Save, Preview, and the leave guard. Rendered Markdown also shows tables, read-only task lists, and images. A GFM pipe table renders wherever Ori renders Markdown (a file's preview, Show as content, a comment's body, a decision's context and prose) on every client, found by one rule in `ori-view` (`markdown::split_tables`): a header row, each column's alignment, borders, inline marks and links in its cells, and a table wider than the page scrolls sideways instead of squeezing the page. Why: ORI-207.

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

- FIL-11: The code editor is CodeMirror: Cmd+F or Ctrl+F finds and replaces, Tab indents, and Escape saves and returns to the preview. A PDF shows in the browser's PDF viewer, which shows only its first page on some phone browsers; its Open link shows it whole.

### Web desktop

- FIL-05: A double click on rendered text switches to the raw editor with the caret at the clicked word.

### iOS

- FIL-11: Source is highlighted with the desktop app's highlighter, CSV and TSV show as a table and JSON as a tree; media files show in Quick Look from the phone's copy of the workspace, or from my-server when the phone does not hold the file yet (PA-58).
- FIL-05: The running HTML page fills the space below the navigation bar, as on the web, and reaches the same services at the same paths: its own files come from the phone's copy of the workspace and Ori's operations from Ori on the phone, so a page that reads only those works offline; an app's own API (`/api/<app>/...`) and files whose bytes live elsewhere come from my-server over the tailnet. When my-server can't be reached, a bar above the page says so, with Retry.
- FIL-12: The phone has no tabs, so a link that asks for a new window opens its Ori page as any other link does.
