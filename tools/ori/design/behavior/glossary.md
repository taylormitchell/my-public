# Glossary

Owns the terms every document uses; each word means exactly this. Terms that matter inside one feature are defined in that feature's document.

## Workspace and storage

| Term | Meaning |
| --- | --- |
| Workspace | The directory tree Ori shows and edits; its root is the item with the empty path. |
| Path | An exact workspace-relative path with no leading slash, extension included; never shortened or inferred from titles. |
| Item | Anything Ori can resolve at a path, the root included. Every row in the main area that represents something is an item; whether it is placed there or matched by a query is a detail of the item. |
| Entry | A direct child of a container: a file, directory, or symlink placed in it. The root is not an entry. |
| Container | A directory that accepts entries: a folder or a todo. |
| Folder | A directory that is not a todo, with or without a query. Its label is its name. |
| Titled item | An item whose label is a title in its metadata, not its name: a todo. |
| Item type | What an item is to the user: todo, folder, text, file, decision, link, or symlink; "type" alone means this. Storage classifies differently (MOD-03); rules about storage say storage classification. |
| Text | A type at the UI level: a Markdown file in content mode, prose among the other items, with no glyph. A heading is a text. Storage classification: named file (MOD-07). Why: ORI-169. |
| Blank text | A text whose content is empty or whitespace only, kept as a spacer. Why: ORI-06. |
| Named file | A file shown by its exact filename; text files can be previewed and edited, binary ones and ones over the edit limit cannot. Its type is file. |
| Content mode | A Markdown file shown in Document as its content; the other mode is file. Set per directory with per-item overrides, stored in the parent's `.ori/meta.json` and undoable (LAY-12). Also called item display. |
| Link entry | A `.uri` file holding a URI (LNK-12). |
| Decision | A `.decision.md` file asking Taylor one or more questions, each with options, the first recommended; open, answered, or withdrawn. Its answer is sent to the session that asked (DCN-04). Not a `decision`-tagged comment, which records a decision worth keeping. Why: ORI-201. |
| Symlink entry | A filesystem symlink placed in a directory; it is the entry and what it points to is its target. Its type is symlink. |
| Target type | A symlink's target's item type through any chain of symlinks; none if the target is missing, outside the workspace, or in a cycle. |
| Effective type | A rule's view of an item: its target type for a symlink, its item type otherwise. Never changes what placement commands act on (MOD-11). |
| Label | What an item shows inline: a todo's title, a folder's or file's name, a text's content (a heading's without its `#`), a link's title or target; cut to one line in breadcrumbs, tabs, and link pills. Why: ORI-169. |
| Glyph | An item's optional leading mark by type and state: a todo's checkbox, whose shape shows its status (TDO-02) or, while an assigned agent works, watches, needs permission, has a question, or failed, that state in a plain box in the agent's colour (AGT-02); folder, file, and link icons. A text has none. A glyph that is a control does one thing (INT-15): the checkbox completes or reopens the todo even showing an agent's state. Why: ORI-169, ORI-170. |
| Query | A folder's optional source of results, an expression with a manual result order, in its metadata. A todo can have one too. Not an item type. Why: ORI-129. |
| Storage metadata | Ori's own files in each directory's `.ori/` and the root's settings, schema version, shared view state, trash, cache, and saved views. Never an entry or row. |
| Trash | `.ori/trash`, where deleted entries wait to be restored or deleted permanently. |
| Delete | Deletes the file or folder a row is, on every row, to trash with Undo; never erases. On a link it deletes only the link; on a query result it deletes the matched item (ORG-04). Why: ORI-167, ORI-210, ORI-227. |
| Remove | Takes a row off its page by undoing the reason it is there: deletes a link or an item that lives there, or takes from a query match the fact the query selects it by (ORG-04, QRY-13). Its label names the effect, such as Remove (Later). Remove from favourites, Remove query, and Remove on a drawer's link or calendar event take an entry out of a list. Why: ORI-210. |
| Delete permanently | The only command that erases content: it removes chosen trash entries after confirmation, with no undo. Why: ORI-18. |
| Legacy field | A stored field of a retired feature, such as tags: preserved untouched, never shown or edited. Why: ORI-13. |

## Identity and placement

| Term | Meaning |
| --- | --- |
| Placement | Where an entry sits: its containing directory and position in that directory's order. A symlink and its target have different placements. |
| Physical parent | The directory that actually contains an item, whatever route the user took. |
| Placement intent | A request to put entries above or below an anchor sibling, or at a container's end, relative to the directory's single order. |
| Captured target | What a command remembers when invoked: path and kind, plus todo ID or field name where relevant. |
| Reference | A durable pointer to a path in workspace content: links, inline item links, query path predicates, manual result order, symlink targets, heading link URIs, comment addresses and About, destination settings. |
| Numbered name | The name used when the intended one is taken: `-2`, `-3`, and so on before any extension. Why: ORI-14. |

## Text and structure

| Term | Meaning |
| --- | --- |
| Raw text | A text's or file's stored content; its display form, rendered text, is a text's label: markers hidden, inline item links shown as their target's label. |
| Heading | A text that is one line of one to six `#` characters, optionally followed by whitespace and a label; the count is its level. Why: ORI-30. |
| Section | A heading plus the following entries up to the next heading of equal or lower level; a presentation interval, not a container. |

## Comments

| Term | Meaning |
| --- | --- |
| Comment | A dated note on a directory, one file in `.ori/comments/`; an item but not an entry. |
| Comments section | The foldable section at the end of a directory page listing its comments, newest first (COM-04). |
| About | A comment's optional naming of one child entry by exact name (COM-10). |

## Pages and navigation

| Term | Meaning |
| --- | --- |
| Page | The opened item's header (location, identity line, metadata drawer) plus its contents; what one tab shows. Kinds: directory, section, file, comment, and link details page; a saved view opens as a page like any folder. "View" now means only a saved view or View as. Why: ORI-169. |
| Main area | The window region beside the sidebar that holds the panes; each tab in a pane shows one page. Why: ORI-169. |
| Section page | A directory page narrowed to one heading's section. |
| Route | The path the user took to a page; it differs from the physical path after entering through a symlink (a route alias) or from a section page. |
| Location | The breadcrumb or location line showing the route, never the physical path instead. Why: ORI-17. |
| Identity line | The opened item's glyph, where its type has one, and its label at the top of its page. |
| Metadata drawer | The opened typed item's field rows between its identity line and its contents. |
| Contents | What an item holds: entries (and query results) for a folder or todo, a preview for a file, details for a link; shown under the row when expanded and as the page body when opened. Why: ORI-169. |
| Preview | A file shown read-only: its first lines under its row when expanded, with a show-more row, and the whole file on its page (Markdown rendered, HTML running, text as it reads) until Edit opens the document editor. Why: ORI-178. |
| Layout | How a container's entries are arranged: Document, List, Cards, Icons, or Kanban; one per client installation per device, never in the workspace. |
| Grouping | How a page's rows are grouped by Group by: None, Attention, Agent, Status, Type, or Parent; one choice per page per device (LAY-19). Why: ORI-75. |
| History | The session's navigation history, walked by Back and Forward; unrelated to undo history. |

## Rows

| Term | Meaning |
| --- | --- |
| Row | One presented line in a page; it represents something and is never an identity. |
| Group heading | A label over a group of rows, by a query's group field or the page's Group by. It is presentation, not an entry. |
| Host | The collection a row belongs to: a directory listing, a section interval, a listing's one list of own entries and results, a Comments section, or an opened item's header. Rows of different hosts never form one selection. |
| Result row | An item's row when a folder's query matched it: not an entry or a placement. Copy duplicates the item as in its own folder. Why: ORI-128. |
| UI-only row | A row that represents no item: a draft, pending creation, filtered row, loading or error row, group heading, show-more control, index notice, or the Comments section's heading and Add a comment row. |
| Chip | A small pill in the column at a row's end showing state: schedule (red when overdue), blocked, reply (an unread update, a dot by default), review, agent, error, link, symlink, or parent. Standing chips (error, reply, review ask, overdue schedule) always show; the rest are quiet and, on a desktop row, show on hover beside the Open control. A chip may act but is never the Open control. Why: ORI-170, ORI-206. |
| Alias mark | The small mark at the lower-left corner of a row's glyph that says the row is itself a symlink (Finder's alias arrow) or a query result (a magnifier). The glyph under it is the target's own. It says what the row is to its parent and is never inherited, so a row that lives in the folder, and a real child shown under an expanded row of any kind, has none. It is drawn from the screen tree's `alias` variant on the item. Why: ORI-236, ORI-240. |
| Open control | The "Open" pill at a desktop row's right end, after its chips, shown on hover and keeping its place while hidden; it opens the item (INT-15). Touch has none: a tap anywhere on the row but its controls opens. Why: ORI-170, ORI-206, ORI-246. |
| Gutter | The hover margin left of a desktop row, holding its Add control, drag handle, and a todo's or heading's disclosure. Why: ORI-170. |
| Add control | The gutter's "+": starts a draft below the row, or above with Alt. Touch uses the + button or the row menu. Why: ORI-170. |
| Drag handle | The gutter's grip: drag to move the row, click for the row menu (PLC-06, CMD-02). Touch presses and holds the row. Why: ORI-170. |
| Disclosure | The control that expands or collapses a row's contents or folds a heading's section (DIS-01); on a desktop row it sits in the gutter, and on a touch row at the right end, only where there are children to show. Why: ORI-170, ORI-246. |
| Fit | Whether an item created or converted in a page matches its query; a fitting item is a result, otherwise it stays an own entry (QRY-14). |

## Interaction state

| Term | Meaning |
| --- | --- |
| Focus | Where keyboard input goes: the row cursor in the TUI, DOM focus on the web. |
| Selection | One or more selectable rows of one host, the target of multi-target commands; a run has no unselected visible row of its host between its first and last, any other is scattered. Focus alone is not one. Why: ORI-08, DEC-47b. |
| Action target | What a command acts on: the selection if any, otherwise the focused row (TUI) or the row whose control was used (web). |
| Activation | A row's primary action, such as Open for an item or Edit text for a text. |
| Expansion | Revealing an item's contents inline beneath its row without changing the page. |
| Fold | Concealing a heading's section inline; headings are unfolded by default. |
| Inline editor | An editor that replaces a row or field in place and commits when the user leaves it, Escape included. Why: ORI-11. |
| Document editor | An Ori editor for a whole file's raw source (the web file page); saves only on explicit Save. The TUI's external editor is not one. |
| Form | A dialog or sheet editing a structured value, such as a schedule; applies only on Save or choice, and Escape dismisses it. |
| Draft | An editor's unsaved text; a creation draft has no entry yet. |

## Visibility

| Term | Meaning |
| --- | --- |
| Ignored | Excluded by workspace ignore rules before anything is read or indexed; invisible everywhere. |
| Hidden | Excluded from pages by the `hidden` expression; Show hidden reveals them for the session. |
| Filtered | Folded behind a per-collection "N filtered" row by the `filter` expression; revealing is a session choice. |
| Filtered row | The UI-only row reporting how many entries are filtered and revealing them in place. |

## Derived and live state

| Term | Meaning |
| --- | --- |
| Shared view state | Durable state about presentation: expansions, heading folds, and each item's drawer choice (disclosure state). Never undoable. Why: ORI-15. |
| Derived state | State rebuilt from durable state: the index, hydrated details, client caches; never authoritative. |
| Activity time | A todo's `activityAt`: the latest of its creation, completion, last change to its metadata, and newest comment; changes to the todo itself only (QRY-15). |
| Touched time | A todo's `touchedAt`: the later of its activity time and the last activity of the agent session it is assigned to; "last touched" means this (QRY-15). Why: ORI-192. |
| Opened time | Any item's `openedAt`: when the user last opened its page in an Ori client, on any device. What agents read or write never moves it (QRY-19). Why: ORI-247. |

## Clients and commands

| Term | Meaning |
| --- | --- |
| TUI | The keyboard-first terminal client, running Ori in-process on a machine that holds the workspace. |
| Web client | The touch-first, modeless browser client, talking to a remote Ori service with no local filesystem access. |
| Headless surface | The CLI, SDK, scripts, agent tools, and scheduled jobs: same domain semantics, not interactive clients. |
| Command | A named semantic action with a defined target and effect; [commands-and-choosers.md](patterns/commands-and-choosers.md) owns the names. |
| Contextual menu | The commands for the current target: the TUI command bar and the web action sheet. |
| Palette | A floating, modal text input with a list of options beneath it: type to filter, pick one. One UI with several uses: item search, command search, and choosers. Why: ORI-175. |
| Search pill | The search field at the bottom of every phone page, beside New item; a tap opens the palette just above the thumb. Why: ORI-177. |
| Command search | The palette used to search the commands available for the current target by name, and run one. |
| Item search | The palette used to search the workspace for an item to open or choose. |
| Chooser | The palette used to choose one value: an item, destination, session, agent, status, URL, or link. |
| Find in page | Searching the text of the current page: Ori's own find in the TUI, the browser's on the web. Why: ORI-01, PA-21. |
| Ori clipboard | The device-local clipboard used by Copy, Cut, and Paste (clipboard.md). |
