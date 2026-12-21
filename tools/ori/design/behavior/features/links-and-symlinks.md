# Links and symlinks

This document owns symlink entries and link entries. A symlink places a workspace item and a link entry places a URI. Both are ordinary entries with their own placement, so they can be ordered, moved and removed while their targets stay put. A link entry's URI is its durable content; live details such as heading text and session title are fetched and never stored (MOD-11).

## Shared rules

**LNK-01 Which commands act on the link and which on the target.** Commands about placement act on the link and commands about content act on the target. The header of a page opened through a symlink represents the target, so all its commands act on the target and only Up returns to the link's directory. Why: ORI-07.

**LNK-03 Unavailable targets.** A link whose target is missing shows as unavailable instead of hiding, and every placement command still works on it, so it can be moved or removed.

**LNK-04 Creating links.** Linking a symlink links its target, never a link to a link. Dragging a query result into a container links it without link mode, since the result's place belongs to the query. Why: ORI-48, ORI-61, ORI-141, ORI-142, ORI-162.

**LNK-08 URL links.** Only `http` and `https` link entries open automatically; any other scheme shows its details.

**LNK-12 Link files.** A link's label stays in its filename. The file's `# title` is the page's own title, so renaming a link never rewrites its content. Why: ORI-70, ORI-191.

**LNK-16 Remote links.** A link entry whose URI is `dropbox:` plus a path stands for that file: it shows as the file under its filename with a cloud glyph as the only sign the bytes live elsewhere. It is read-only and never edited in place; removing the link leaves the Dropbox file.

**LNK-19 Database links.** A link entry whose URI is `sqlite://<host>/<path>` stands for a SQLite database, read and written only by running SQL on it, never downloaded. A database added or created in a folder lives in Ori's database home on my-server whichever machine adds it, so the person adding never chooses where; Undo removes only the link.

**LNK-22 The database page.** A database page writes every change at once and none is an Ori undo step; Undo on the page reverses the page's own changes while it stays open. The SQL box runs any statement, reads and writes alike.

**LNK-23 Link providers.** Ori itself knows no provider: a plugin recognises links by their URI and supplies live details such as title, state, badges and actions. Details never delay a page: the last known show at once and refresh while the row is shown. Why: ORI-218, ORI-219, ORI-220, ORI-223.

**LNK-24 One look for every symlink.** A symlink looks like its target plus the alias mark, whatever the target is: a folder link draws a folder glyph, a file link its file's glyph, a todo link its checkbox, never a glyph of its own for links. The alias mark sits at the glyph's corner: Finder's alias arrow on a symlink, a small magnifier on a query result. A link file (a bookmark or URL) is a real file and keeps its own look. Where the target lives is shown one way for every kind, its Location field: in the properties of an expanded symlink, and in the drawer of the page opened through it, which is open by default like a todo's. Its value opens the item at its real path in Ori, never in Finder, and no chip on the row repeats it. The mark says what a row is to its parent, so it is never inherited: what an expanded row of any kind, a symlink or a result as much as a plain folder or todo, shows beneath it are its real children and draw as plain children, with no mark. A row wears one only when it is itself a symlink in its parent folder or a result of a query it is listed under. The mark predicts what Delete and Cut do to the row itself (ORG-04, CLP-08): they act on the link, or on the matched item. A child under an expanded symlink or result is refused by path (ORI-212) with feedback, which a missing mark does not predict. Why: ORI-212, ORI-227, ORI-236, ORI-240.
