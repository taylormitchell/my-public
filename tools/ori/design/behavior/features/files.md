# Named files

This document owns named files: the file page, previews and the document editor, viewers by file type, and source editing. Texts are in text-items.md and the editor lifecycle is EDT-10. A named file keeps its exact name and contents and is never converted.

## Shared rules

**FIL-05 Preview and editor.** A file page opens as a preview every time, never remembering the mode, and one Edit control switches to the document editor for the whole raw source (EDT-10). A Markdown file previews rendered for reading and an HTML file previews running as a page, with its neighbouring files and the workspace's services reachable as from a server. A page that edits its own file keeps running as the file changes, so typing in it is never interrupted. Why: ORI-02, OD-06, ORI-55, ORI-124, ORI-178, ORI-182.

**FIL-12 Links in an HTML page.** Ori decides where a link in a running HTML page goes, so pages use plain links: workspace paths open as Ori pages on the page's history, links within the page stay in it, and anything else opens outside Ori. Why: ORI-202.

**FIL-13 A page without Ori around it.** An address with `?bare` shows only the page's contents, with Edit or Preview for a file that has both, so another app can show it inside its own bars. The window stays that way while it follows links, and a plain window never resumes at it. Why: ORI-249.

**FIL-06 Editing is raw source.** Files are edited as raw source, so rendered reading never changes the file, and a frontmatter title never changes the row label; named files show their exact name.

**FIL-07 Saving changes only what was edited.** Saving unchanged text writes nothing, and a save keeps the file's line endings and its final newline.

**FIL-08 Unsupported files.** A file no viewer shows, or a text file over the edit limit, shows its type, size, and why Ori cannot show or edit it, yet accepts every structural command (rename, move, copy, delete). Why: ORI-20.

**FIL-09 Source editing for files.** Edit source opens a file in the user's external editor, which writes the file directly outside version checks and undo history; when it exits, Ori reloads the file and every page showing it. Why: ORI-02, DEC-30, ORI-126.
