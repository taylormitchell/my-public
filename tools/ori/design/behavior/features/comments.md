# Comments

Owns comments on directories: the Comments section, comment rows and page, About, links, and queries.

## State

A comment is a dated note on one directory, stored as one file in its `.ori/comments/` folder ([model.md](../foundations/model.md) MOD-19). It is an item with a path but never an entry: it has no place in the directory's order, never appears among its rows, and is not listed by item search. Its file name never changes, including when the comment is edited or its directory moves. Fields: author (an agent's session identity; none for the owner and for Ori's own comments), time, an optional one-line summary, a Markdown body, an optional tag (`decision` is the one offered), and an optional About (COM-10). At least one of summary and body has text, and fields Ori does not know survive edits. Why: ORI-91, DEC-60.

## Shared rules

**COM-01 Comments on any directory.** A folder, a todo, a query, and the root can have comments. A comment about a child is a comment on the directory with About naming the child (COM-10). Files have none of their own. Why: ORI-91, DEC-60.

**COM-02 No open or resolved state.** A comment is never completed, resolved, or closed. Work that needs doing is a todo or a review ask ([todos.md](todos.md) TDO-10). A directory's comments form one thread: an agent treats a comment from Taylor that is newer than its own latest comment there as unhandled, and replying with a comment handles it ([agents.md](agents.md) AGT-08). Why: ORI-91.

**COM-03 Title, author, and order.** A comment's title is its summary, else the first nonblank line of its body without Markdown markers. Its author shows as [agents.md](agents.md) AGT-09 specifies. Comments order newest first. Why: ORI-91, DEC-60.

**COM-04 The Comments section.** A directory page with comments ends with a Comments section, after its last entry and filtered row ([opened-views.md](opened-views.md) VW-02). Its heading is a small dim label with a speech-bubble glyph, and folds the section. The section starts folded, showing the comment count beside the heading; unfolding is remembered for that page and shared ([state-and-persistence.md](../foundations/state-and-persistence.md) ST-05). An open section shows an Add a comment row (COM-06), the three newest comments, and a "Show N older" row that reveals the rest for the session ([state-and-persistence.md](../foundations/state-and-persistence.md) ST-06). A directory with no comments shows no section; its first comment comes from Add comment… (COM-06). The section is its own host ([interaction-model.md](../foundations/interaction-model.md) INT-02). The workspace `hidden` and `filter` expressions never touch comments, and a page has no comment filter. A section page, an inline expansion, and a file page show no Comments section. Why: ORI-91, DEC-61, ORI-98, ORI-105.

**COM-05 Comment rows.** A comment row shows a speech-bubble glyph, the title on one line, a chip for its tag and a `↳` chip naming what it is about (COM-10) when it has them, a dim line with author and time, and an Open control. Activation opens the comment (COM-07). Rows focus and select like item rows. A comment row offers Open, Copy link (COM-08), and Delete (COM-09); placement commands, Cut, Paste, and drag are unavailable on it, with that reason ([commands-and-choosers.md](../patterns/commands-and-choosers.md) CMD-09). Why: ORI-91, DEC-61.

**COM-06 Add a comment.** Add comment… opens a small form ([commands-and-choosers.md](../patterns/commands-and-choosers.md) CMD-05) whose one field is focused and holds the comment's text, which becomes its body; its title comes from the body (COM-03). Its heading names what the comment is on: the entry it is about, otherwise the directory. Enter adds the comment and Shift+Enter starts a new line; Add is refused while the field is empty. The form sets no summary or tag. On a directory row, the opened directory, or its Add a comment row, it comments on that directory. On any other entry row it comments on the entry's directory with About set to that entry; About is never chosen in the form. On a symlink row it acts on the target ([links-and-symlinks.md](links-and-symlinks.md) LNK-01). A user-added comment has no author. The new comment is first in its section, and adding it is one undo step ([undo-history.md](../patterns/undo-history.md) UND-02). Adding a comment to a todo moves its activity ([queries.md](queries.md) QRY-15). Why: ORI-91, DEC-62, ORI-226.

**COM-07 The comment page.** Opening a comment shows its own page ([navigation.md](../patterns/navigation.md) NAV-09): the speech-bubble glyph and title, then Author, When, About (which opens the child it names), and Tag, then the rendered body. The title and body are edited with inline editors ([editing.md](../patterns/editing.md) EDT-04); committing the title writes the summary, and each commit is one undo step. Tag and About are read-only here. The page's commands are Copy link and Delete; Up returns to the directory. It has no drawer, entries, or Comments section. Why: ORI-91, DEC-62.

**COM-08 Copy link.** A comment's address is an `ori:` URI in the heading link form ([links-and-symlinks.md](links-and-symlinks.md) LNK-07): its directory's path with the comment's path as the fragment. Copy link copies it as a value ([clipboard.md](clipboard.md) CLP-10). Moving or renaming the directory rewrites it wherever references are rewritten ([model.md](../foundations/model.md) MOD-12). Why: ORI-91, DEC-63.

**COM-09 Delete.** Remove or Delete on a comment row or page moves the comment to trash at once with Undo ([organizing-entries.md](organizing-entries.md) ORG-04). Undo or Restore returns it with the same file name, in its place by time. Deleting the opened comment leaves its page for its directory ([organizing-entries.md](organizing-entries.md) ORG-07). Deleting a selection is one step. Why: ORI-91, DEC-62.

**COM-10 About.** About names one child entry of the comment's directory by its exact name, which must exist when the comment is added. Its chip shows `↳` and the child's label: a todo's or query's title, otherwise its name. Activating About on the comment page opens the child. Renaming the child rewrites About as one step with the rename. When the child is moved elsewhere, removed, or deleted, the comment stays, About keeps the old name, and the chip shows it as plain text that opens nothing; About resolves again if an entry with that name returns. Why: ORI-91, DEC-63, ORI-94.

**COM-11 Comments move with their directory.** Moving, renaming, copying, removing, and restoring a directory carries its comments ([model.md](../foundations/model.md) MOD-19). A copy keeps the file names. Comment links follow the move (COM-08, COM-13). Why: ORI-91, DEC-63.

**COM-12 Comments in queries.** `type:comment` matches comments, and `author:`, `tag:`, `about:`, and `path:` narrow them; they sort and group by time like `createdAt` ([queries.md](queries.md) QRY-01, QRY-04). A query returns comments only when it has a positive `type:comment` predicate, and `hidden` and `filter` never drop them. A comment result is a comment row whose dim line adds "in" and its directory: a todo's or query's title, otherwise its path. It offers Open and Copy link; Copy and Delete are unavailable ([queries.md](queries.md) QRY-07, QRY-12). A todo still appears once in an activity page, its newest comment moving its activity ([queries.md](queries.md) QRY-15). Why: ORI-91, DEC-64, ORI-156.

**COM-13 Comment links.** A link entry holding a comment's address and a symlink to a comment file both show as a comment row with the comment's live title and a link marker, and open the comment ([links-and-symlinks.md](links-and-symlinks.md) LNK-06). Placement commands act on the link, never the comment ([links-and-symlinks.md](links-and-symlinks.md) LNK-01). A link to a missing comment shows as unavailable ([links-and-symlinks.md](links-and-symlinks.md) LNK-03). Why: ORI-91, DEC-63.

A comment file whose frontmatter cannot be read shows as a comment titled by its file name, with the problem as its dim line.

## Client profiles

### TUI

COM-04: The heading, Add a comment row, comment rows, and "Show N older" row are cursor rows after the page's last row; activating the heading folds or unfolds.

COM-06: The form still has Summary, Body, Tag, and About fields, since the TUI is paused.

### Web

COM-05: The Open control is a trailing `›`. An agent author is set in the agent color.

COM-07, AGT-09: A session author on the comment page is a pill holding its title, opening the session's URI.

### Web desktop

COM-06: The form is a popover where the menu was, or anchored to the Add a comment row.

### Web phone

COM-06: The form is a bottom sheet. Enter in its field starts a new line, since a phone keyboard has no Shift+Enter; Add adds the comment.
