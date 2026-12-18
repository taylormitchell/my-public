# Decision log

A dated record of Taylor's product decisions and the judgments behind the behavior contracts. Contracts state only current behavior and cite these entries by bare ID (for example "Why: ORI-82."). History, owner quotes, and the reasons for a change live here and in git.

## Reading an entry

- ORI-xx entries are owner decisions and requests, numbered in the order they were recorded. ORI-01 to ORI-33 were the owner's answers to the 2026-10-10 review questions.
- DEC-xx entries are judgments behind contracts: owner decisions carried out with agent-selected details, and judgments the owner adopted with the catalogue. Entries without a specific date were adopted on 2026-10-10 and say "date approximate".
- OD-xx entries are open owner decisions or questions that were later resolved. Open ones are in [open.md](open.md); resolved ones are in their month file with a pointer to the deciding entry.
- Owner quotes are verbatim as recorded. "Agent-selected" lists details an agent chose within an owner decision; they are open to the owner's revision unless noted. "Relayed" means the owner's words were passed on by a coordinator or another session rather than recorded directly.
- The old log issued three numbers twice. The first entry keeps the plain ID and the second has a `b` suffix: ORI-70 (the web shows where a symlinked item lives) and ORI-70b (standard files); DEC-47 (Enter continues the effective type) and DEC-47b (one selection in the TUI); DEC-51 (explicit workspace schema upgrades) and DEC-51b (web drafts stay).

## Adding an entry

1. Append to the file for the current month (`YYYY-MM.md`), at the end, keeping entries in date order. Create the file when the month is new.
2. Use the next unused number in the right series. Never renumber or reuse an ID.
3. Use this format. Leave out the quote when there is none, and leave out Agent-selected and Superseded when empty.

```
## ORI-82 One View control on the desktop top bar

2026-11-07 · Owner-requested · Contracts: LAY-11, WSP-10

> Taylor's exact words, verbatim, as recorded.

Outcome: one to three sentences stating what was decided.

Agent-selected: short list or sentence of the agent-chosen details, only those still meaningful.

Superseded: by ORI-xx, if any (one line saying which part).
```

4. Add a row to the index below. When a new entry changes an older one, add a Superseded line to the older entry and update its Status in the index.
5. Cite the entry from the contracts it governs with a bare ID at the end of the paragraph ("Why: ORI-82."). Do not repeat the history in the contract.
6. An open question goes in [open.md](open.md). When it is decided, move it to the month file with status "resolved by <ID>".

Status values are "current", "superseded by <ID>", "partly superseded by <ID>", "resolved by <ID>", and "open".

## Index

| ID | Date | Title | Status | File |
| --- | --- | --- | --- | --- |
| ORI-36 | 2026-10-09 | Compact, individually expandable drawer fields | current | [2026-10.md](2026-10.md) |
| ORI-37 | 2026-10-09 | Moving past a folder's edge steps out to the parent | current | [2026-10.md](2026-10.md) |
| ORI-01 | 2026-10-10 | Find in view on the web | current | [2026-10.md](2026-10.md) |
| ORI-02 | 2026-10-10 | Raw source editing on the web | current | [2026-10.md](2026-10.md) |
| ORI-03 | 2026-10-10 | Symlinks showing their target's title | current | [2026-10.md](2026-10.md) |
| ORI-04 | 2026-10-10 | Reminders on repeating todos | current | [2026-10.md](2026-10.md) |
| ORI-05 | 2026-10-10 | Whose today counts | current | [2026-10.md](2026-10.md) |
| ORI-06 | 2026-10-10 | Blank spacer blocks | current | [2026-10.md](2026-10.md) |
| ORI-07 | 2026-10-10 | Header commands after opening a symlink | current | [2026-10.md](2026-10.md) |
| ORI-08 | 2026-10-10 | Selection shape on the web | partly superseded by DEC-47b | [2026-10.md](2026-10.md) |
| ORI-09 | 2026-10-10 | What Undo covers | current | [2026-10.md](2026-10.md) |
| ORI-10 | 2026-10-10 | Copy from query results and headings | partly superseded by ORI-128 | [2026-10.md](2026-10.md) |
| ORI-11 | 2026-10-10 | Escape in rename and title fields | current | [2026-10.md](2026-10.md) |
| ORI-12 | 2026-10-10 | Draft recovery in the TUI | current | [2026-10.md](2026-10.md) |
| ORI-13 | 2026-10-10 | Editing upvotes, tags, and checklists | current | [2026-10.md](2026-10.md) |
| ORI-14 | 2026-10-10 | Exact names for folders and notes | current | [2026-10.md](2026-10.md) |
| ORI-15 | 2026-10-10 | Syncing folds and expansions | current | [2026-10.md](2026-10.md) |
| ORI-16 | 2026-10-10 | What Cut does before Paste | current | [2026-10.md](2026-10.md) |
| ORI-17 | 2026-10-10 | Web top bar back button | partly superseded by ORI-21, ORI-59, ORI-95 | [2026-10.md](2026-10.md) |
| ORI-18 | 2026-10-10 | Emptying the trash | current | [2026-10.md](2026-10.md) |
| ORI-19 | 2026-10-10 | Reminder delivery status | current | [2026-10.md](2026-10.md) |
| ORI-20 | 2026-10-10 | Oversized text files | current | [2026-10.md](2026-10.md) |
| ORI-21 | 2026-10-10 | Back button label | superseded by ORI-95 | [2026-10.md](2026-10.md) |
| ORI-22 | 2026-10-10 | Active filter indicator | partly superseded by ORI-82 | [2026-10.md](2026-10.md) |
| ORI-23 | 2026-10-10 | Row menus | current | [2026-10.md](2026-10.md) |
| ORI-24 | 2026-10-10 | Header menu control | partly superseded by ORI-55 | [2026-10.md](2026-10.md) |
| ORI-25 | 2026-10-10 | Layer commands on the web | current | [2026-10.md](2026-10.md) |
| ORI-26 | 2026-10-10 | Selection mode | partly superseded by ORI-55, ORI-152 | [2026-10.md](2026-10.md) |
| ORI-27 | 2026-10-10 | Feedback on the web | current | [2026-10.md](2026-10.md) |
| ORI-28 | 2026-10-10 | Filter chooser | current | [2026-10.md](2026-10.md) |
| ORI-29 | 2026-10-10 | Heading rows | superseded by ORI-39 | [2026-10.md](2026-10.md) |
| ORI-30 | 2026-10-10 | Empty headings | current | [2026-10.md](2026-10.md) |
| ORI-31 | 2026-10-10 | Logs on folders | superseded by ORI-91 | [2026-10.md](2026-10.md) |
| ORI-32 | 2026-10-10 | Query contents and results | partly superseded by ORI-75 | [2026-10.md](2026-10.md) |
| ORI-33 | 2026-10-10 | Ignored paths | current | [2026-10.md](2026-10.md) |
| DEC-01 | 2026-10-10 | Rows represent; identities target | current | [2026-10.md](2026-10.md) |
| DEC-02 | 2026-10-10 | Five separate interaction states | current | [2026-10.md](2026-10.md) |
| DEC-03 | 2026-10-10 | Disclosure belongs to placements and is shared everywhere | current | [2026-10.md](2026-10.md) |
| DEC-04 | 2026-10-10 | One route-preserving Open | current | [2026-10.md](2026-10.md) |
| DEC-05 | 2026-10-10 | Up is containment, Back is history | partly superseded by ORI-21, ORI-59 | [2026-10.md](2026-10.md) |
| DEC-06 | 2026-10-10 | Sections are addressable views in both clients | current | [2026-10.md](2026-10.md) |
| DEC-07 | 2026-10-10 | Back and Up restore focus | current | [2026-10.md](2026-10.md) |
| DEC-08 | 2026-10-10 | Inline editors commit on exit; forms and document editors are explicit | current | [2026-10.md](2026-10.md) |
| DEC-09 | 2026-10-10 | Blank blocks are spacers | current | [2026-10.md](2026-10.md) |
| DEC-10 | 2026-10-10 | Enter at the start of a block inserts above | current | [2026-10.md](2026-10.md) |
| DEC-11 | 2026-10-10 | Renames do not continue | superseded by ORI-34 | [2026-10.md](2026-10.md) |
| DEC-12 | 2026-10-10 | Version checks for all text saves made by Ori | current | [2026-10.md](2026-10.md) |
| DEC-13 | 2026-10-10 | The pending creation pipeline in both clients | current | [2026-10.md](2026-10.md) |
| DEC-14 | 2026-10-10 | Indent is structural; text level is separate | current | [2026-10.md](2026-10.md) |
| DEC-15 | 2026-10-10 | Placements stay where the user sees them | partly superseded by ORI-123 | [2026-10.md](2026-10.md) |
| DEC-16 | 2026-10-10 | Reorder steps past visible siblings and unfolds | current | [2026-10.md](2026-10.md) |
| DEC-17 | 2026-10-10 | Selections are sets of rows in one host, in both clients | partly superseded by DEC-47b | [2026-10.md](2026-10.md) |
| DEC-18 | 2026-10-10 | Exact names for named entries, numbered on collision; titles for typed items | current | [2026-10.md](2026-10.md) |
| DEC-19 | 2026-10-10 | Rename edits the label's source; an opened view's header is the target | current | [2026-10.md](2026-10.md) |
| DEC-20 | 2026-10-10 | Removal is immediate, undoable, and browsable; Cut moves on paste | current | [2026-10.md](2026-10.md) |
| DEC-21 | 2026-10-10 | Copy duplicates what the row represents | partly superseded by ORI-128 | [2026-10.md](2026-10.md) |
| DEC-22 | 2026-10-10 | Results act as their items, are references for copying, and are not placements | partly superseded by ORI-32, DEC-49, ORI-38, ORI-128 | [2026-10.md](2026-10.md) |
| DEC-23 | 2026-10-10 | Queries show their physical contents | current | [2026-10.md](2026-10.md) |
| DEC-24 | 2026-10-10 | Visibility applies uniformly and is editable everywhere | current | [2026-10.md](2026-10.md) |
| DEC-25 | 2026-10-10 | Links follow on Open, with details always available | current | [2026-10.md](2026-10.md) |
| DEC-26 | 2026-10-10 | Unblock means unblocked, and done means Complete | current | [2026-10.md](2026-10.md) |
| DEC-27 | 2026-10-10 | The drawer shows every set field | current | [2026-10.md](2026-10.md) |
| DEC-28 | 2026-10-11 | Quick-add defaults to text everywhere | partly superseded by ORI-79 | [2026-10.md](2026-10.md) |
| DEC-29 | 2026-10-10 | Quick schedules work on selections; repeats are validated when saved | current | [2026-10.md](2026-10.md) |
| DEC-30 | 2026-10-10 | Files edit by line and in an external editor in the TUI, and in one file view on the web | current | [2026-10.md](2026-10.md) |
| DEC-31 | 2026-10-10 | One search panel on the web, separate surfaces in the TUI | current | [2026-10.md](2026-10.md) |
| DEC-32 | 2026-10-10 | Nearby destination suggestions | current | [2026-10.md](2026-10.md) |
| DEC-33 | 2026-10-10 | Glyph and text are separate tap zones on the web | current | [2026-10.md](2026-10.md) |
| DEC-34 | 2026-10-10 | Every command is reachable without gestures or memorized keys | partly superseded by ORI-23 | [2026-10.md](2026-10.md) |
| DEC-35 | 2026-10-10 | Problems are reported, not ignored | current | [2026-10.md](2026-10.md) |
| DEC-36 | 2026-10-10 | A notes destination | current | [2026-10.md](2026-10.md) |
| DEC-37 | 2026-10-10 | Today belongs to the acting client | current | [2026-10.md](2026-10.md) |
| DEC-38 | 2026-10-10 | Full undo and redo history | current | [2026-10.md](2026-10.md) |
| DEC-39 | 2026-10-10 | Reminders advance with repeating schedules | current | [2026-10.md](2026-10.md) |
| DEC-40 | 2026-10-10 | Permanent deletion only from the Trash view | current | [2026-10.md](2026-10.md) |
| DEC-41 | 2026-10-10 | Tags and checklists are retired; tagging moves toward symlinks | current | [2026-10.md](2026-10.md) |
| DEC-42 | 2026-10-10 | Oversized text files show type and size only | current | [2026-10.md](2026-10.md) |
| DEC-43 | 2026-10-10 | Find in view on the web is the browser's | current | [2026-10.md](2026-10.md) |
| DEC-44 | 2026-10-10 | Draft recovery on the web only | current | [2026-10.md](2026-10.md) |
| DEC-45 | 2026-10-10 | Slash menus also work in existing empty blocks | current | [2026-10.md](2026-10.md) |
| DEC-46 | 2026-10-10 | Selection checkboxes are separate from completion | current | [2026-10.md](2026-10.md) |
| OD-02 | 2026-10-10 | Reminder delivery visibility | resolved by ORI-19 | [2026-10.md](2026-10.md) |
| OD-03 | 2026-10-10 | Find in view on the web | resolved by ORI-01 | [2026-10.md](2026-10.md) |
| OD-04 | 2026-10-10 | Source editing boundary | resolved by ORI-02 | [2026-10.md](2026-10.md) |
| OD-06 | 2026-10-10 | Web file view presentation | resolved by ORI-55 | [2026-10.md](2026-10.md) |
| OD-07 | 2026-10-10 | TUI gesture for scattered picks | resolved by DEC-47b | [2026-10.md](2026-10.md) |
| OD-08 | 2026-10-10 | Physical parent on the web page | resolved by ORI-70 | [2026-10.md](2026-10.md) |
| OD-09 | 2026-10-10 | Cut on query results | resolved by ORI-38 | [2026-10.md](2026-10.md) |
| ORI-34 | 2026-10-11 | Same-effective-type Enter continuation | current | [2026-10.md](2026-10.md) |
| DEC-47 | 2026-10-11 | Enter continues the effective type | current | [2026-10.md](2026-10.md) |
| ORI-35 | 2026-10-11 | Title-first session identity labels | partly superseded by ORI-54 | [2026-10.md](2026-10.md) |
| DEC-47b | 2026-10-13 | One selection in the TUI, ended by the cursor | current | [2026-10.md](2026-10.md) |
| DEC-51 | 2026-10-18 | Explicit workspace schema upgrades | current | [2026-10.md](2026-10.md) |
| DEC-52 | 2026-10-18 | Two-date scheduling | current | [2026-10.md](2026-10.md) |
| DEC-48 | 2026-10-18 | One order for query entries and results | current | [2026-10.md](2026-10.md) |
| DEC-49 | 2026-10-18 | Create next to ungrouped query results | partly superseded by ORI-75 | [2026-10.md](2026-10.md) |
| DEC-50 | 2026-10-18 | Heading zoom in queries | current | [2026-10.md](2026-10.md) |
| DEC-51b | 2026-10-18 | Web drafts stay; saving has no text label | partly superseded by ORI-56 | [2026-10.md](2026-10.md) |
| ORI-38 | 2026-10-19 | Removing a reference never removes its target | partly superseded by ORI-130, ORI-210, ORI-209 | [2026-10.md](2026-10.md) |
| ORI-39 | 2026-10-19 | Heading markers show their level and zoom; a trailing chevron folds | current | [2026-10.md](2026-10.md) |
| ORI-40 | 2026-10-19 | Guide lines for expanded contents; text blocks have no glyph column | current | [2026-10.md](2026-10.md) |
| ORI-41 | 2026-10-19 | A todo's URL opens from its row | current | [2026-10.md](2026-10.md) |
| ORI-42 | 2026-10-19 | API placement defaults to the top | current | [2026-10.md](2026-10.md) |
| DEC-53 | 2026-10-19 | The Node CLI build has no OpenCode connection | current | [2026-10.md](2026-10.md) |
| DEC-54 | 2026-10-19 | Sole-writer workspaces skip outside-change catch-up | current | [2026-10.md](2026-10.md) |
| DEC-55 | 2026-10-19 | Exact-path operations do not wait for the index | current | [2026-10.md](2026-10.md) |
| DEC-56 | 2026-10-20 | A folded heading moves with its section | current | [2026-10.md](2026-10.md) |
| ORI-43 | 2026-10-20 | Todo state by shape, with a dimmed title for todos you can't act on yet | current | [2026-10.md](2026-10.md) |
| ORI-44 | 2026-10-20 | A review ask can link to what needs review | current | [2026-10.md](2026-10.md) |
| DEC-57 | 2026-10-21 | Workspace tools validate data and never authorize actions | partly superseded by ORI-146 | [2026-10.md](2026-10.md) |
| ORI-45 | 2026-10-21 | The opened item's title shows its glyph, except for folders | current | [2026-10.md](2026-10.md) |
| ORI-46 | 2026-10-21 | Placement follows the filesystem | current | [2026-10.md](2026-10.md) |
| ORI-47 | 2026-10-23 | Desktop web forms are popovers or dialogs, not bottom sheets | current | [2026-10.md](2026-10.md) |
| DEC-58 | 2026-10-25 | One web page can select a host's Ori service | partly superseded by ORI-82 | [2026-10.md](2026-10.md) |
| DEC-59 | 2026-10-27 | Due today notifications summarize the visible page | current | [2026-10.md](2026-10.md) |
| ORI-48 | 2026-10-28 | Web links can be placed by keyboard and by Alt-drag | current | [2026-10.md](2026-10.md) |
| ORI-49 | 2026-10-29 | A web dialog saves with Cmd+Enter | current | [2026-10.md](2026-10.md) |
| ORI-50 | 2026-10-29 | Session identities are OpenCode app links | current | [2026-10.md](2026-10.md) |
| ORI-51 | 2026-10-30 | Web range anchors must come from an explicit visible interaction | current | [2026-10.md](2026-10.md) |
| ORI-52 | 2026-10-30 | A todo checkbox's context menu contains only statuses | partly superseded by ORI-127 | [2026-10.md](2026-10.md) |
| ORI-53 | 2026-10-30 | Todo title text edits while its margin opens | partly superseded by ORI-58 | [2026-10.md](2026-10.md) |
| ORI-54 | 2026-11-02 | The web Assignee field is a pill or a link, with commands behind its menu | current | [2026-11.md](2026-11.md) |
| ORI-55 | 2026-11-02 | The desktop web client is designed for desktop, not adapted from mobile | current | [2026-11.md](2026-11.md) |
| ORI-56 | 2026-11-03 | An empty web draft is an empty line and stays | current | [2026-11.md](2026-11.md) |
| ORI-57 | 2026-11-03 | Text selection pops out to row selection at its edge | current | [2026-11.md](2026-11.md) |
| ORI-58 | 2026-11-03 | On desktop a row's body edits and its Open control opens | partly superseded by ORI-145, ORI-147 | [2026-11.md](2026-11.md) |
| ORI-59 | 2026-11-03 | Desktop web has no top bar Back button | partly superseded by ORI-186 | [2026-11.md](2026-11.md) |
| ORI-60 | 2026-11-03 | Favourites are a list in the workspace settings, edited from the sidebar | current | [2026-11.md](2026-11.md) |
| ORI-61 | 2026-11-04 | One name and one list for creating and linking | current | [2026-11.md](2026-11.md) |
| ORI-62 | 2026-11-04 | On desktop the session picker is one line per session and text-only drawer fields are edited in place | current | [2026-11.md](2026-11.md) |
| ORI-63 | 2026-11-04 | Web sessions open in the OpenCode app | partly superseded by ORI-64 | [2026-11.md](2026-11.md) |
| ORI-64 | 2026-11-04 | A session link's icon shows the session's state; a todo shows its agent as a badge | partly superseded by ORI-111 | [2026-11.md](2026-11.md) |
| ORI-65 | 2026-11-04 | Layout and item display are two independent settings | current | [2026-11.md](2026-11.md) |
| ORI-66 | 2026-11-04 | One command table; the clients share names and keys | partly superseded by ORI-81, ORI-147 | [2026-11.md](2026-11.md) |
| ORI-67 | 2026-11-04 | The phone is a remote for the day | partly superseded by an unnumbered 2026-11-05 owner reversal, ORI-97, and ORI-130 | [2026-11.md](2026-11.md) |
| ORI-68 | 2026-11-04 | Group by belongs to layouts, and Document has none | partly superseded by ORI-75 | [2026-11.md](2026-11.md) |
| ORI-69 | 2026-11-05 | A bookmarklet clips the current page into Ori | current | [2026-11.md](2026-11.md) |
| ORI-70b | 2026-11-05 | Directories hold standard files, and content is a mode of any file | partly superseded by ORI-125 | [2026-11.md](2026-11.md) |
| ORI-70 | 2026-11-06 | The web shows where a symlinked item really lives | partly superseded by ORI-83 | [2026-11.md](2026-11.md) |
| ORI-71 | 2026-11-06 | A session with a running subagent is working | current | [2026-11.md](2026-11.md) |
| ORI-72 | 2026-11-06 | Quiet row summaries on desktop | partly superseded by ORI-111 | [2026-11.md](2026-11.md) |
| ORI-73 | 2026-11-06 | An idle session running a shell command is watching | partly superseded by ORI-74 | [2026-11.md](2026-11.md) |
| ORI-74 | 2026-11-06 | Agent activity is derived from what the session is running | current | [2026-11.md](2026-11.md) |
| ORI-75 | 2026-11-06 | There is one grouping, and Document has it | current | [2026-11.md](2026-11.md) |
| ORI-76 | 2026-11-06 | The desktop row cursor continues onto the page's fields | partly superseded by ORI-78 | [2026-11.md](2026-11.md) |
| ORI-77 | 2026-11-06 | The web URL's path is the opened item's path | current | [2026-11.md](2026-11.md) |
| ORI-78 | 2026-11-06 | The page title and the filtered row are cursor stops, and Left steps to the title before closing the drawer | current | [2026-11.md](2026-11.md) |
| ORI-79 | 2026-11-07 | A view fills empty fields on what you create in it | current | [2026-11.md](2026-11.md) |
| ORI-80 | 2026-11-07 | Item is the default word, and block goes | current | [2026-11.md](2026-11.md) |
| ORI-81 | 2026-11-07 | Backspace on a web row removes it | current | [2026-11.md](2026-11.md) |
| ORI-82 | 2026-11-07 | One View control on the desktop top bar | partly superseded by ORI-86, ORI-151 | [2026-11.md](2026-11.md) |
| ORI-83 | 2026-11-07 | Collapsed query properties show nothing; the physical parent sits by the location | partly superseded by ORI-84, ORI-148 | [2026-11.md](2026-11.md) |
| ORI-84 | 2026-11-08 | A minimal phone page header | partly superseded by ORI-95 | [2026-11.md](2026-11.md) | [2026-11.md](2026-11.md) |
| ORI-85 | 2026-11-08 | An Active view of recent todo activity with the latest log on each row | partly superseded by ORI-91 | [2026-11.md](2026-11.md) |
| ORI-86 | 2026-11-08 | The desktop sidebar has no workspace tree, and the View control is one icon | current | [2026-11.md](2026-11.md) |
| ORI-87 | 2026-11-09 | Old formats and held migration steps are removed | partly superseded by ORI-93 | [2026-11.md](2026-11.md) |
| ORI-88 | 2026-11-09 | Every phone sheet shows Remove | partly superseded by ORI-167 | [2026-11.md](2026-11.md) |
| ORI-89 | 2026-11-09 | Backspace on an empty item keeps editing the row above | current | [2026-11.md](2026-11.md) |
| ORI-90 | 2026-11-09 | Ori is files and folders, so types share what files and folders can do | current | [2026-11.md](2026-11.md) |
| ORI-91 | 2026-11-09 | Comments replace logs on every directory | current | [2026-11.md](2026-11.md) |
| ORI-92 | 2026-11-09 | Each directory keeps its Ori data in one `.ori/` folder | current | [2026-11.md](2026-11.md) |
| ORI-93 | 2026-11-09 | Schema 3 rolls out as a held step | current | [2026-11.md](2026-11.md) |
| DEC-60 | 2026-11-09 | Comment files, identity, title, and time | current | [2026-11.md](2026-11.md) |
| DEC-61 | 2026-11-09 | The Comments section and comment rows | current | [2026-11.md](2026-11.md) |
| DEC-62 | 2026-11-09 | Adding, editing, and removing comments | partly superseded by ORI-226 | [2026-11.md](2026-11.md) |
| DEC-63 | 2026-11-09 | About, comment addresses, and moves | current | [2026-11.md](2026-11.md) |
| DEC-64 | 2026-11-09 | Comments in queries and activity | partly superseded by ORI-128 | [2026-11.md](2026-11.md) |
| DEC-65 | 2026-11-09 | The schema 3 step | current | [2026-11.md](2026-11.md) |
| DEC-66 | 2026-12-14 | A folder or query lists its contents once per page | current | [2026-12.md](2026-12.md) |
| ORI-94 | 2026-11-09 | Comment authors, undated log documents, and moved files | current | [2026-11.md](2026-11.md) |
| ORI-98 | 2026-11-09 | A subtle Comments section, only when there are comments | current | [2026-11.md](2026-11.md) |
| OD-13 | 2026-11-09 | Comments with no author | resolved by ORI-94 | [2026-11.md](2026-11.md) |
| OD-14 | 2026-11-09 | Comments about a moved file | resolved by ORI-94 | [2026-11.md](2026-11.md) |
| ORI-95 | 2026-11-09 | The phone top bar is a sidebar button and a short location with the link path and the real path | partly superseded by ORI-99 | [2026-11.md](2026-11.md) |
| ORI-96 | 2026-11-09 | A phone opens a query result through the query | partly superseded by ORI-120 | [2026-11.md](2026-11.md) |
| ORI-97 | 2026-11-09 | Phone sheet rows are the same for every type | partly superseded by ORI-100, ORI-103, ORI-130 | [2026-11.md](2026-11.md) |
| ORI-99 | 2026-11-09 | The phone shows the opened item's name alone, and a todo's fields live in the Location sheet | partly superseded by ORI-110 | [2026-11.md](2026-11.md) |
| ORI-100 | 2026-11-09 | An opened item's header menu is its row's sheet from inside | current | [2026-11.md](2026-11.md) |
| ORI-102 | 2026-11-09 | A phone's expanded todo shows no properties | current | [2026-11.md](2026-11.md) |
| ORI-103 | 2026-11-09 | A phone tap opens a todo, and Rename is in the long-press sheet | partly superseded by ORI-130 | [2026-11.md](2026-11.md) |
| ORI-104 | 2026-11-09 | Phone rows show no summary pills | partly superseded by ORI-130 | [2026-11.md](2026-11.md) |
| ORI-105 | 2026-11-09 | The Comments section starts collapsed | current | [2026-11.md](2026-11.md) |
| ORI-106 | 2026-11-09 | Session links in a todo's Links show the live session | current | [2026-11.md](2026-11.md) |
| ORI-107 | 2026-11-09 | On a phone the name opens the actions and an info button opens details and location | partly superseded by ORI-110 | [2026-11.md](2026-11.md) |
| ORI-108 | 2026-11-09 | The phone's sidebar button moves to the bottom bar in Home's place | superseded by ORI-152 | [2026-11.md](2026-11.md) |
| ORI-109 | 2026-11-09 | The web has no tap-to-add area below the last row | current | [2026-11.md](2026-11.md) |
| ORI-110 | 2026-11-09 | The phone top bar is a route line above the item's name | current | [2026-11.md](2026-11.md) |
| ORI-111 | 2026-11-10 | Desktop todo rows never grow on hover and carry fewer pills | partly superseded by ORI-112 | [2026-11.md](2026-11.md) |
| ORI-112 | 2026-11-10 | A hover robot links to a todo's assignee | current | [2026-11.md](2026-11.md) |
| ORI-113 | 2026-11-10 | Completing or closing a todo keeps its assignee | current | [2026-11.md](2026-11.md) |
| ORI-114 | 2026-11-10 | Agent comment authors show their session's title | partly superseded by ORI-156 | [2026-11.md](2026-11.md) |
| ORI-115 | 2026-11-10 | Message an agent from a todo | partly superseded by ORI-130 | [2026-11.md](2026-11.md) |
| ORI-116 | 2026-11-10 | One product page of principles and smells is the only required reading | current | [2026-11.md](2026-11.md) |
| ORI-117 | 2026-11-11 | Five client differences converge | partly superseded by ORI-130 | [2026-11.md](2026-11.md) |
| ORI-118 | 2026-11-11 | This weekend replaces This week | current | [2026-11.md](2026-11.md) |
| ORI-119 | 2026-11-11 | One command registry for both clients, and its follow-ups | current | [2026-11.md](2026-11.md) |
| ORI-120 | 2026-11-11 | Results open through their query everywhere; the TUI queues creations; Link agent session… links | current | [2026-11.md](2026-11.md) |
| ORI-121 | 2026-11-13 | A row's phone action sheet grows to fit instead of scrolling | current | [2026-11.md](2026-11.md) |
| ORI-122 | 2026-11-13 | Later's first step is two days | current | [2026-11.md](2026-11.md) |
| ORI-123 | 2026-11-14 | Add places new items at the top of the view | current | [2026-11.md](2026-11.md) |
| ORI-124 | 2026-11-14 | HTML files open as running web pages | current | [2026-11.md](2026-11.md) |
| ORI-125 | 2026-11-15 | A query decides which items a page includes; the layout decides how they show | partly superseded by ORI-128 | [2026-11.md](2026-11.md) |
| ORI-126 | 2026-11-15 | Batch approval of the open conformance questions | current | [2026-11.md](2026-11.md) |
| ORI-127 | 2026-11-15 | Press and hold on a todo checkbox opens the status chooser | current | [2026-11.md](2026-11.md) |
| ORI-128 | 2026-11-15 | Copy on a query result duplicates the matched item | current | [2026-11.md](2026-11.md) |
| ORI-129 | 2026-11-15 | A query is something any folder can have, not a type | current | [2026-11.md](2026-11.md) |
| ORI-130 | 2026-11-15 | A phone sheet shows only the item's name, and every item has the same rows, Message agent… and Remove included | partly superseded by ORI-167, ORI-210 | [2026-11.md](2026-11.md) |
| ORI-131 | 2026-11-15 | A pending creation looks like the entry it becomes, and swaps for it without a frame between | current | [2026-11.md](2026-11.md) |
| ORI-132 | 2026-11-11 | A todo's menus hold one agent command | current | [2026-11.md](2026-11.md) |
| ORI-133 | 2026-11-11 | Unplaced items lead a query's list | current | [2026-11.md](2026-11.md) |
| ORI-134 | 2026-11-11 | Blocked shows ahead of a review ask, which reads as Your move | current | [2026-11.md](2026-11.md) |
| ORI-135 | 2026-11-11 | An agent's unread reply shows as the owner's move | partly superseded by ORI-143 | [2026-11.md](2026-11.md) |
| ORI-136 | 2026-11-12 | Clients count command use by surface, device-locally | current | [2026-11.md](2026-11.md) |
| ORI-137 | 2026-11-12 | A shorter desktop todo menu | current | [2026-11.md](2026-11.md) |
| ORI-138 | 2026-11-12 | Open means full page; link entries link away | current | [2026-11.md](2026-11.md) |
| ORI-140 | 2026-11-13 | Delete on query results | current | [2026-11.md](2026-11.md) |
| ORI-141 | 2026-11-13 | Dropping into a row on a query page moves own entries and links results | current | [2026-11.md](2026-11.md) |
| ORI-142 | 2026-11-13 | The root can be linked | current | [2026-11.md](2026-11.md) |
| ORI-143 | 2026-11-13 | An agent's unread reply is a standing chip that can be marked read | current | [2026-11.md](2026-11.md) |
| ORI-144 | 2026-11-13 | An agent's click runs its main action and its menu lists every action | current | [2026-11.md](2026-11.md) |
| ORI-145 | 2026-11-13 | On desktop a row's title words edit and the rest of the row opens | current | [2026-11.md](2026-11.md) |
| ORI-146 | 2026-11-15 | Standalone tools are a build, not part of a workspace | current | [2026-11.md](2026-11.md) |
| ORI-147 | 2026-11-15 | Enter opens at the item's own location; `[` and `]` work from the page | current | [2026-11.md](2026-11.md) |
| ORI-148 | 2026-11-15 | A todo's metadata section is the same inline and opened, with Add field last | partly superseded by ORI-149 | [2026-11.md](2026-11.md) |
| ORI-149 | 2026-11-15 | An unset Sort or Group shows no row and is offered under Add field | current | [2026-11.md](2026-11.md) |
| ORI-150 | 2026-11-15 | A hover-only seam under the metadata section opens and closes it, inline and opened | partly superseded by ORI-159 | [2026-11.md](2026-11.md) |
| ORI-151 | 2026-11-15 | The sidebar has no workspace name or backend name; the backend stays in settings | current | [2026-11.md](2026-11.md) |
| ORI-152 | 2026-11-15 | The phone has no bottom bar: the sidebar button joins the top bar and New floats at the bottom right | current | [2026-11.md](2026-11.md) |
| ORI-153 | 2026-11-15 | Opening a view never waits for live session details | current | [2026-11.md](2026-11.md) |
| ORI-154 | 2026-11-16 | Agents can see the views running clients show and open one | current | [2026-11.md](2026-11.md) |
| ORI-155 | 2026-11-17 | Todo titles hold inline links | current | [2026-11.md](2026-11.md) |
| ORI-156 | 2026-11-17 | Todo rows are one line: no comment line, a short review pill, and in progress as a half-filled box | partly superseded by ORI-157 | [2026-11.md](2026-11.md) |
| ORI-157 | 2026-11-17 | The review pill shows on hover when the checkbox shows Your move | current | [2026-11.md](2026-11.md) |
| ORI-158 | 2026-11-17 | Item search finds an item by the links it holds | current | [2026-11.md](2026-11.md) |
| ORI-159 | 2026-11-19 | Each todo's metadata opens and closes on its own | current | [2026-11.md](2026-11.md) |
| ORI-160 | 2026-11-21 | Add to… is a top-level row menu command, and the web row menu drops Open at its location | current | [2026-11.md](2026-11.md) |
| ORI-161 | 2026-11-21 | Item commands work on the opened item's identity line | current | [2026-11.md](2026-11.md) |
| ORI-162 | 2026-11-21 | Add to… places its links at the top of the destination | current | [2026-11.md](2026-11.md) |
| ORI-163 | 2026-11-21 | Drawer fields are rows like children, in every place fields show | current | [2026-11.md](2026-11.md) |
| ORI-164 | 2026-11-22 | Edit on a field row edits the field | current | [2026-11.md](2026-11.md) |
| ORI-165 | 2026-11-22 | The Location row and the add row are cursor stops | current | [2026-11.md](2026-11.md) |
| ORI-166 | 2026-11-22 | Agent commands share the `a` prefix, and Add moves to `n` | current | [2026-11.md](2026-11.md) |
| ORI-167 | 2026-11-25 | Delete is the name for moving to trash; Remove is only for what survives | partly superseded by ORI-210 | [2026-11.md](2026-11.md) |
| ORI-168 | 2026-11-28 | Open agent runs an agent's main action from the keyboard | current | [2026-11.md](2026-11.md) |
| ORI-169 | 2026-11-29 | Every row is an item: text, glyph, label, contents, page, and main area | current | [2026-11.md](2026-11.md) |
| ORI-170 | 2026-11-29 | Row hover controls and chips are named terms | current | [2026-11.md](2026-11.md) |
| ORI-171 | 2026-11-29 | Ori web is the design source of truth, with the workbench's denser desktop | current | [2026-11.md](2026-11.md) |
| ORI-172 | 2026-11-29 | Tabs and split panes on web desktop, behind a design flag | current | [2026-11.md](2026-11.md) |
| ORI-177 | 2026-11-29 | A search pill at the bottom of every phone page jumps anywhere | current | [2026-11.md](2026-11.md) |
| ORI-178 | 2026-11-29 | File pages open as a preview, with Edit in the toolbar and a shortcut | partly superseded by ORI-182 | [2026-11.md](2026-11.md) |
| ORI-179 | 2026-11-29 | Tabs look like Obsidian's: the open tab joins the page | current | [2026-11.md](2026-11.md) |
| ORI-180 | 2026-11-29 | The type menu opens in any empty text, including whitespace-only | current | [2026-11.md](2026-11.md) |
| ORI-181 | 2026-11-29 | h, j, k and l mirror the arrow keys, modifiers included | current | [2026-11.md](2026-11.md) |
| ORI-182 | 2026-11-29 | File editors save on leaving, and the desktop's Markdown preview hides its markers | current | [2026-11.md](2026-11.md) |
| ORI-183 | 2026-11-29 | The workbench's concepts are components, and parity is checked through stories | current | [2026-11.md](2026-11.md) |
| ORI-184 | 2026-11-29 | Phone rows show only the overdue chip of the standing chips | current | [2026-11.md](2026-11.md) |
| ORI-185 | 2026-11-29 | Desktop-only components are absent on phones | current | [2026-11.md](2026-11.md) |
| ORI-186 | 2026-11-29 | Back and Forward buttons return, left of the breadcrumbs on desktop | current | [2026-11.md](2026-11.md) |
| ORI-188 | 2026-12-04 | Dragging a selected row's handle carries the whole selection on every page | current | [2026-12.md](2026-12.md) |
| ORI-191 | 2026-12-05 | Shared links carry the page's metadata as comment lines in the link file | current | [2026-12.md](2026-12.md) |
| ORI-192 | 2026-12-05 | A todo's touched time counts its agents' activity, and views/recent sorts open todos by it | current | [2026-12.md](2026-12.md) |
| ORI-193 | 2026-12-05 | A new or edited link saves on Escape, and the phone's field move control waits | current | [2026-12.md](2026-12.md) |
| ORI-194 | 2026-12-05 | A saved view with a field this engine does not know lists with a notice instead of failing | current | [2026-12.md](2026-12.md) |
| ORI-195 | 2026-12-06 | Every exit keeps an empty draft as a blank text, on every client | current | [2026-12.md](2026-12.md) |
| ORI-196 | 2026-12-06 | Selection edge cases follow Ori web, and the shared state machine matches | current | [2026-12.md](2026-12.md) |
| ORI-198 | 2026-12-09 | The phone says on Home when its copy may be behind, and a stuck sync heals itself | current | [2026-12.md](2026-12.md) |
| ORI-199 | 2026-12-09 | Tabs and location segments offer Copy path | current | [2026-12.md](2026-12.md) |
| ORI-200 | 2026-12-10 | No file is hidden by its name, and Show hidden reveals everything a collection leaves out | current | [2026-12.md](2026-12.md) |
| ORI-201 | 2026-12-10 | Decisions are files that answer back to the agent that asked, and replace review asks | current | [2026-12.md](2026-12.md) |
| ORI-202 | 2026-12-10 | Ori decides where links in an HTML page go | current | [2026-12.md](2026-12.md) |
| ORI-203 | 2026-12-10 | A copied path is repo-relative on every client | current | [2026-12.md](2026-12.md) |
| ORI-204 | 2026-12-11 | A section leaves out the blank texts at its end | current | [2026-12.md](2026-12.md) |
| ORI-205 | 2026-12-12 | Clear schedule is a command | current | [2026-12.md](2026-12.md) |
| ORI-206 | 2026-12-12 | Chips line up in a column at the row's end | current | [2026-12.md](2026-12.md) |
| ORI-207 | 2026-12-12 | Markdown tables render everywhere Markdown does | current | [2026-12.md](2026-12.md) |
| ORI-208 | 2026-12-12 | A draft creates the type it shows; typed Markdown wins | current | [2026-12.md](2026-12.md) |
| ORI-209 | 2026-12-12 | Cut, and so `dd`, works on query results | partly superseded by ORI-212 | [2026-12.md](2026-12.md) |
| ORI-210 | 2026-12-12 | Remove takes a row off its page by undoing why it is there | partly superseded by ORI-212 | [2026-12.md](2026-12.md) |
| ORI-211 | 2026-12-13 | Pull to refresh on the phone runs a sync | current | [2026-12.md](2026-12.md) |
| ORI-212 | 2026-12-13 | Only a row that lives in the page's folder deletes its file; every other row acts like a link | partly superseded by ORI-227 | [2026-12.md](2026-12.md) |
| ORI-213 | 2026-12-13 | Move gives a row the destination's reason to be there and takes away the source's | current | [2026-12.md](2026-12.md) |
| ORI-215 | 2026-12-14 | A draft shows its type's glyph at once, except a heading | current | [2026-12.md](2026-12.md) |
| ORI-216 | 2026-12-14 | Open to the Right opens a row in the pane to the right, reusing it or splitting one off | current | [2026-12.md](2026-12.md) |
| ORI-217 | 2026-12-14 | New items keep their draft, and one item is one continuous row on screen | current | [2026-12.md](2026-12.md) |
| ORI-218 | 2026-12-14 | Plugins, starting with link providers | current | [2026-12.md](2026-12.md) |
| ORI-219 | 2026-12-14 | The whole OpenCode integration is a plugin, and plugins can write and react | current | [2026-12.md](2026-12.md) |
| ORI-220 | 2026-12-15 | Link providers can draw a mark in a todo's checkbox | current | [2026-12.md](2026-12.md) |
| ORI-221 | 2026-12-15 | Plugin commands can share a submenu | current | [2026-12.md](2026-12.md) |
| ORI-222 | 2026-12-15 | An unread update is a dot, and display and plugin settings are forms | current | [2026-12.md](2026-12.md) |
| ORI-223 | 2026-12-15 | Blocked outranks a link provider's state on the checkbox | current | [2026-12.md](2026-12.md) |
| ORI-224 | 2026-12-16 | Kanban shows a page's headings as columns | partly superseded by ORI-225 | [2026-12.md](2026-12.md) |
| ORI-225 | 2026-12-16 | Kanban's columns come from Group by, and Heading is a Group by option | current | [2026-12.md](2026-12.md) |
| ORI-226 | 2026-12-18 | Add comment is a quick note box | current | [2026-12.md](2026-12.md) |
| ORI-227 | 2026-12-18 | Delete works on every row, and dd cuts where Remove has nothing to take away | current | [2026-12.md](2026-12.md) |
| OD-01 | 2026-10-10 | Upvote editing | resolved by ORI-126 | [2026-10.md](2026-10.md) |
| OD-05 | 2026-10-10 | Metadata, link file, and settings source on the web | resolved by ORI-126 | [2026-10.md](2026-10.md) |
| OD-10 | 2026-10-10 | Name collisions on moves | resolved by ORI-126 | [2026-10.md](2026-10.md) |
| OD-11 | 2026-10-11 | Ordinary link continuation | resolved by ORI-126 | [2026-10.md](2026-10.md) |
| OD-12 | 2026-11-04 | Group by in the TUI | open | [open.md](open.md) |
| OD-15 | 2026-11-11 | Message agent and Start agent across clients | open | [open.md](open.md) |
| OD-20 | 2026-11-14 | Insert below and above in an empty view | resolved by ORI-126 | [2026-11.md](2026-11.md) |
| OD-21 | 2026-11-14 | Undo steps for a todo made with Enter continuation | resolved by ORI-126 | [2026-11.md](2026-11.md) |
| OD-22 | 2026-11-14 | Text item and heading results: file rows or rendered text | resolved by ORI-125 | [2026-11.md](2026-11.md) |
| OD-23 | 2026-11-15 | Copy on a text item's query result: unavailable or a link to the file | resolved by ORI-125 | [2026-11.md](2026-11.md) |
| OD-25 | 2026-11-15 | Splitting a text item at a space keeps the space | resolved by ORI-126 | [2026-11.md](2026-11.md) |
| OD-26 | 2026-11-15 | Multi-line text items offer no text commands | resolved by ORI-125 | [2026-11.md](2026-11.md) |
| OD-27 | 2026-11-15 | Turn into heading levels 1 to 3 | resolved by ORI-126 | [2026-11.md](2026-11.md) |
| OD-28 | 2026-11-15 | Expand all on a symlink to an ancestor: does the feedback say it stopped early | resolved by ORI-126 | [2026-11.md](2026-11.md) |
| OD-29 | 2026-11-15 | What an empty opened folder shows | resolved by ORI-126 | [2026-11.md](2026-11.md) |
| OD-31 | 2026-11-15 | Markdown links holding an ori: address | resolved by ORI-126 | [2026-11.md](2026-11.md) |
| OD-35 | 2026-11-15 | Where a folder or file opened through a symlink shows where it lives | open | [open.md](open.md) |
| OD-24 | 2026-11-15 | Show details and the link details view are not built | open | [open.md](open.md) |
| OD-16 | 2026-11-11 | Replied for subagents and after a viewed hand-back | open | [open.md](open.md) |
| OD-17 | 2026-11-13 | Agent actions in the TUI | open | [open.md](open.md) |
| OD-30 | 2026-11-15 | A folded heading moved below a shallower folded heading | resolved by ORI-126 | [2026-11.md](2026-11.md) |
| OD-32 | 2026-11-16 | Completing a repeating todo: a completion beat or no prediction | resolved by ORI-126 | [2026-11.md](2026-11.md) |
| OD-33 | 2026-11-16 | How the TUI shows a todo's newest comment title in an activity view | resolved by ORI-156 | [2026-11.md](2026-11.md) |
| OD-34 | 2026-11-15 | Whether the TUI pending row drops its waiting and saving markers | resolved by ORI-131 | [2026-11.md](2026-11.md) |
