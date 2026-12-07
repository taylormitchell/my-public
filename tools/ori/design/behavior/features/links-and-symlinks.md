# Links and symlinks

This document owns symlink entries and link entries: how commands split between a link and its target, how links display and open, how they are created, heading and URL links, remote and database links, unavailable targets, and link-related moves.

A symlink places a workspace item and a link entry places a URI. Both are ordinary entries with their own placement, so they can be ordered, moved, and removed while their targets stay put. A symlink's identity is its own path, with its target stored relative to its directory. A link entry's URI is its durable content; live details such as heading text and session title are fetched and never stored (MOD-11).

## Shared rules

**LNK-01 Which commands act on the link and which on the target.** Commands about placement act on the link: Move up and down, Indent and Outdent, Move to…, Delete (named Remove link), Cut, Copy, and Rename except for titled targets, whose title Rename edits (ORG-02). Commands about content act on the target: Open, Expand, Add inside and Paste inside, Complete, status, schedule, reminder, every other todo or query field, Edit text of a target file, and Edit source. This holds on symlink rows wherever they appear. The header of a page opened through a symlink represents the target, so all its commands, Rename, Move to…, and Delete included, act on the target, and only Up returns to the link's directory (VW-09).

**LNK-02 Display.** A symlink row shows its target's glyph and a trailing link chip whose look PRE-04 owns. Activating the chip runs Reveal target in folder and never opens the row or starts a selection or drag. The label follows PRE-03: the target's title for a todo target, otherwise the symlink's own name. A link entry shows a link glyph and its live label, falling back to its filename; a session link's glyph shows the session state (AGT-02). The label never comes from the link file's metadata (LNK-12). Why: ORI-70, ORI-191.

**LNK-03 Unavailable targets.** A symlink whose target is missing or outside the workspace, a heading link whose heading is gone or no longer a heading, and a session link whose server is unreachable or whose session is missing show as unavailable rather than hidden. Opening one reports why and offers Show details. Every placement command still works on it.

**LNK-04 Creating links.** Six routes create links, with relative symlink targets and system-derived names (NEW-09):

| Route | Effect |
| --- | --- |
| Link to item | At an insertion point, choose any item with the item chooser; a symlink to it is created there. |
| Paste as link, or Paste after Copy as link | A symlink for each referenced item and a heading link for each referenced heading, at the paste position (CLP-03). |
| Add to… | Choose a destination container; a symlink to each target is placed at its top. Linking a symlink links its target, never a link to a link. Why: ORI-162. |
| Move and leave link… | Choose a destination container; the targets move there and a symlink to each is left at its original position; if some links cannot be created, the message names the missing ones. |
| Link drag | Dragging a linkable row in link mode creates a link at the drop gap, as Paste as link would, and the row stays. A selection links every linkable row in display order. Switching between moving and linking during the drag changes what the drop does; rows that cannot move, such as query results, can still be dragged to link. |
| Dropping a query result into a container | On a query page, dragging a result into a row that holds children appends a link to its item there, without link mode, and the result stays in the query. Own entries dragged with it move instead (QRY-07). |

The root links like any folder: the item chooser finds it by the workspace's name, and a new link to it is named after the workspace's folder. A text links like the file it is. Why: ORI-48, ORI-61, ORI-141, ORI-142.

**LNK-05 Opening a symlink.** Opening a symlink opens its target with a route alias (NAV-03), so Up returns to the link's directory and Reveal target in folder opens the target's physical parent (NAV-06).

**LNK-06 Opening a link entry follows it.** A heading link opens its section page with a physical route (LNK-07); an `http` or `https` URL opens externally (LNK-08); a session link opens the session (AGT-06); a comment's address opens the comment (COM-13); any other URI shows its details page. Show details always opens the link details page (VW-08).

**LNK-07 Heading links.** A heading link identifies a heading by its directory and item path, never by its text, and is labeled with the heading's current rendered text. Renaming or moving the heading or its directory rewrites the link. If the heading is gone or no longer a heading, the link keeps its URI, shows as unavailable with its filename, and opening it reports that. Heading links are created only by pasting a heading reference (CLP-02, CLP-03).

**LNK-08 URL links.** An `http` or `https` link entry opens in a browser; where the client cannot, it copies the URL and says so. Other schemes are never opened automatically.

**LNK-09 Deletion never follows links.** Remove link removes only the link, which goes to trash (ORG-04). Deleting a target leaves its symlinks unavailable (LNK-03). Moving or renaming a target rewrites its symlinks and heading links (MOD-12).

**LNK-10 Links and expansion.** Expanding a symlink reveals its target's contents. A symlink to one of its own ancestors can be expanded once by hand, but layer and subtree expansion never expand it again (DIS-06). A link entry with metadata (LNK-12) can be expanded and shows each key as a detail row labelled with the key (`canonical` reads Canonical URL), in file order, with a row for each further nonblank line of a value; a session link shows its session's details first. A link to the root is treated as an entry by indexing, search, and queries, which never descend through it; a query matches it by its target, the root, which is never a result. Why: ORI-142.

**LNK-11 Clipping a page from the browser.** A bookmarklet saves the page it is on to a chosen directory, such as `todo/today`, as a URL link entry at the top of that directory, named after the page title (or the site's host), and opening it follows LNK-08. A small window opens and closes itself once the link is saved, or stays open with the reason. Each clip is one undo step. Why: ORI-69.

**LNK-12 Link files.** A link entry is a `.uri` file holding one URI (`text/uri-list`): the URI line first, then optional metadata as `# key: value` comments, such as `title`, `description`, `selection`, `note` and `shared`. A value of several lines is one comment per line with the same key, in order. Only a line's first character makes it a comment, so a value may hold `#` and `:`. A file of only the URI, comments before the URI, blank lines and CRLF all read the same way, and other comments are ignored. Moves, renames and rewrites keep every comment. A link's label stays in its filename; `# title` is the page's own title, shown with the other metadata (LNK-10). The format's details are in ARCHITECTURE.md. Why: ORI-70, ORI-191.

**LNK-16 Remote links.** A link entry whose URI is `dropbox:` plus a Dropbox path stands for that file. It shows as the file, under its filename without `.uri`, with a cloud glyph as the only sign the bytes live elsewhere. Opening it shows the content as the page (image, audio, video, PDF, or read-only text) with nothing about Dropbox or the link above it; a PDF or other file carries an Open link to the original, and an image opens it when clicked. The page's menu has Edit link…, which opens the link's own text, and Preview returns to the file. Rename shows the file's name, and committing renames the link file to that name plus `.uri` without changing the link's text or the Dropbox file. A remote image shows inline wherever an image file would. A remote file is never edited in place, and a changed file is added again (LNK-17). Removing the link leaves the Dropbox file (LNK-09). A file no longer in Dropbox is reported when opened. A database link (LNK-19) is a remote link too, and its page shows the database (LNK-22).

**LNK-17 Adding files.** Adding a file to a folder from outside Ori, by drop, picker, `ori add`, or script, puts it in the folder. Every file except a database becomes an ordinary file under the given name, whatever its type or size: the workspace holds files of any size, and Tide carries them (a client may leave large ones in the bucket until they are fetched). A SQLite database becomes a database link (LNK-20). Nothing is overwritten: a taken name gets a numeric suffix before the extension, as in `photo (2).png`. An empty name, a name with a slash, or a missing folder is rejected. Adding editable text is one undo step, and Undo removes only what Ori created. Adding any other file is not undoable, since the engine records no step for bytes: remove it like any file, and Trash holds it. Why: ORI-197.

**LNK-19 Database links.** A link entry whose URI is `sqlite://<host>/<path>` stands for a SQLite database on one of Taylor's hosts (`tools/infra/hosts.yml`). Like any remote link (LNK-16) it shows as the database under its filename without `.uri`, with a cloud glyph. A database is read and written only by running SQL on it (LNK-22), never downloaded, and every linked database is writable. Removing the link never removes the database (LNK-09). A database that is gone, or a host that cannot be reached, is reported when it is opened or queried.

**LNK-20 Adding, creating, and linking databases.** A SQLite database added to a folder (LNK-17), or a new empty one created from a name alone, is stored in Ori's database home on my-server at the folder's workspace path, whichever machine does it, and the folder gets a database link named after it plus `.uri`. The person adding never chooses where it lives, and a taken name gets a numeric suffix. Undo removes only the link, never the database. A link to something that already lives elsewhere, such as an app's database, a Dropbox file, or a URL, is created from its URI and a name defaulting to the last part of its path, is placed at the top of the folder, and its target is not checked.

**LNK-22 The database page.** Opening a database link shows its tables with their row counts, the first 100 rows of the chosen table, and a place to run SQL. Any statement runs, reads and writes alike, and a write takes effect at once and is not an undo step. Running shows the resulting rows, the number of rows changed, or the error with its message, and the table list and chosen table then show the database as it now is. A cell too long to show is cut short and shows whole on demand.

## Client profiles

### TUI

- LNK-04: Link to item, Add to…, and Move and leave link… are in the command bar, and Link to item is in the draft type menu.
- LNK-04, QRY-07: Dropping a query result into a container needs no Alt. The drag preview names the drop: "Link into <title>", or "Move N, link M into <title>" when own entries move with it. Why: ORI-141.
- LNK-08: With no browser available, the URL is copied and the TUI says so.
- LNK-10: A link's metadata rows are dim detail lines under the expanded row and take no cursor.

### Web

- LNK-04: Link to item is in the type menu for new drafts and empty texts (Enter on a line, `/link`, a search, and Enter place a link by keyboard), in the row menu's Insert submenu as Link to item above… and below…, and in command search, which places the link below the row cursor or the row being edited, else at the top of the page. Add to…, Move and leave link…, and Paste as link are in action sheets. Why: ORI-61.
- LNK-04: Link drag is Alt+drag; pressing or releasing Alt during the drag switches between moving and linking. Why: ORI-48.
- LNK-17: Files dragged in from the computer are added to the open folder or a folder row dropped on; only drags carrying files count. The page shows a drop outline reading "Drop to add to" the destination, and files upload in drop order with a notice naming the current file and how many wait. A failed upload reports its error and the rest still go. A dropped folder is reported and skipped, and a drop on a page that lists no entries, such as Trash, adds nothing. Add file in the sidebar, and Add file… in the open folder's menu and command search, opens the system file picker.
- LNK-20: New database in the sidebar, and New database… in the open folder's menu and command search, asks for a name and creates the database in the open folder.
- LNK-22: Tables are tabs with row counts, the rows show in a grid that scrolls sideways, and a SQL box has Run (Cmd or Ctrl+Enter also runs it). A cell shows its whole value on click, tap, or hover.

### iOS

- LNK-17, LNK-20: Ori is in the system share sheet (PA-56). Sharing a link, text, or files from another app opens Save to Ori, which shows what is shared, an optional title and note, and the folder, which starts at the notes destination (WSP-02). The folder picker lists the notes and default destinations, recent and favourite folders, and every folder by search. A link becomes a link entry named by its title, which comes from the page when the app gives none, or else the last part of its path. Its file keeps the page's title, the note, when it was shared, and what else is known (LNK-12): from Safari, the description, the text selected when sharing, author, published date, canonical URL and image; from other apps, the title they or the page give. Why: ORI-191. Text becomes a text, with the title as its heading and the note after it. Files are added as LNK-17 adds them, each under its name, or under the title when one file is shared, with the note as a text after them. Each lands at the top of the folder. Save confirms with the folder's name and offers Open in Ori, which opens the folder, and Done. A saved share reaches the folder when Ori next opens, comes to the front, or refreshes in the background; a photo or other file that is not editable text waits until my-pc can be reached, and Ori then says what it added. Such a file is written into the workspace on my-pc, so the phone shows it only if it is under the replica's download limit (5 MiB) and otherwise not until it is fetched, which the phone cannot do yet.
