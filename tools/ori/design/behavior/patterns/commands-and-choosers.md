# Commands, menus, choosers, and forms

This document owns command naming, contextual menus, choosers, forms, command search, help, and the confirmation policy. Targets and availability are owned by [interaction-model.md](../foundations/interaction-model.md); what each command does is owned by the contract the catalogue names. `src/client/commands.ts` owns every command's name and keys.

## Shared rules

**CMD-01 One name, one meaning.** Each command has one canonical name, target type, and effect. Labels may add the target ("Move 3 entries to…") but never rename the command, and a different effect is a different command.

**CMD-02 Contextual menus.** Each client offers one menu of the commands available for the current action target: a focused row, a selection, or the opened item (through its header). It lists only available commands with key hints, in catalogue order; families (Copy as, Paste, Insert, Arrange, Link, Turn into, Expand by layer) may be submenus, and Delete is last. The opened item's header menu lists its own commands and Undo and Redo, then Delete, then two closing submenus: View (filter, hidden items, expand and collapse, save view as query) and Workspace (migrations, hidden-items configuration, settings, trash, help); the root's header menu lists those directly. A menu may omit a command that has a home closer to what it changes, such as a todo's agent commands on its Assignee field, so long as command search and the command's key still reach it. A long menu scrolls. Escape or an outside click closes a menu and returns focus to its opener; a form or chooser opened from a menu item replaces the menu in place. Why: ORI-23, ORI-47, ORI-67, ORI-132.

**CMD-03 Parity of reach.** Every command is reachable in every client unless [platform-adaptations.md](../platform-adaptations.md) records it as a local capability or platform-specific mechanism. A missing route elsewhere is a gap.

**CMD-04 Choosers.** A chooser is a palette for picking one value. It opens with its target captured (INT-09), shows suggestions before typing, filters as the user types, ignores responses from earlier queries, shows loading and empty states distinctly, applies on choice, and closes without mutation on dismissal. Focus returns to the control that opened it.

| Chooser | Values | Used by | Before typing |
| --- | --- | --- | --- |
| Destination | Containers, excluding the targets, their descendants, and a parent that already holds every target | Move to…, Add to…, Move and leave link… | The current page, containers visible in it, its route ancestors, the root |
| Item | Any item; the root, found by the workspace's name, only for Link to item (ORI-142) | Link to item, Insert item link | Recently opened items and items visible in the page |
| Blocker | Todos other than the target | Blocked… | Todos visible in the page and siblings of the target |
| Link result | What link providers that can search find (those that can also send, for Assign agent…), such as recent agent sessions or open pull requests, one line each: a state dot, the title, and where it lives (AGT-03) | Assign agent…, Link from… | Results that are working or need you, then the most recent |
| Status | ready, backlog, done, closed | Set status… | All, current marked |
| URL | A todo's URL and links | Copy URL when more than one exists; Open URL only for a single web URL | All |
| Inline link | The links inside one text | Follow item link when a text has more than one | All |

**CMD-05 Forms.** A form edits a structured value (schedule, reminder, blocked, a new comment, or an expression through the facet chooser). It opens with current values, validates as the user edits, applies only on Save (or a quick choice such as Today), stays open with field errors when validation fails, offers Clear when the value can be removed, and discards edits when dismissed. Escape dismisses a form. A text field inside a form, such as the blocked reason, is part of the form (TDO-09). Forms are the one place Escape does not save; every other text field is an inline editor that saves on Escape ([editing.md](editing.md) EDT-04). A saved form is one undo step (UND-04).

**CMD-06 Command search.** Command search is the palette used to find available commands by name for the current target; running a result closes the search and runs it. It also accepts typed forms in every client: `Query EXPRESSION` creates an untitled query, `Create query TITLE | EXPRESSION` a titled one, `Save query TITLE` saves the current view as a query, and `Expand N` shows N layers.

**CMD-07 Help.** Each client describes its own mechanisms in a reference generated from the command table, which every client also reads for labels, key hints, and key handling, so help cannot drift from real bindings. Help is read-only.

**CMD-08 Confirmations only for irreversible actions.** Ori does not ask "Are you sure?" before recoverable commands: every content change can be undone ([undo-history.md](undo-history.md)), and Delete is recoverable from trash. Outward-effect commands such as starting an agent are confirmed by the chooser choice itself. Delete permanently, the one irreversible command, always asks for explicit confirmation that names its scope (ORG-09). A multi-key sequence is a binding, not a confirmation.

**CMD-09 Unavailable commands explain themselves.** Invoking an unavailable command by key or typed search gives a short reason ("Indent needs a folder or todo directly above") instead of silence or an action on a different target.

## Command catalogue

Each command is owned by the contract in parentheses. Keys are shared unless the environment a client runs in owns the key, in which case the client that can bind it does (PA-41, ORI-66).

- Navigation and page: Open (NAV-02); Zoom into section (NAV-07); Up (NAV-04); Back, Forward (NAV-05); Reveal in folder, Reveal target in folder (NAV-06); Go to workspace root, todos, saved views, notes (NAV-13); Follow item link (BLK-12); Show details (LNK-06); Refresh (ASY-03); Refresh index (ASY-06); Run migrations (MIG-01); Help (CMD-07); Quit (WSP-07).
- Disclosure and layout: Expand, Collapse, Toggle (DIS-01); Fold section, Unfold section (DIS-03); Expand subtree, Collapse subtree (DIS-04); Expand next layer, Collapse deepest layer, Expand all, Collapse all, Show N layers (DIS-06, DIS-14); View as Document, List, Cards, Icons (LAY-11, PA-39); Group by None, Attention, Agent, Status, Type, Parent, As saved (LAY-19); Show as content, Show as file, Show Markdown as content or files here (LAY-17); Show more lines (DIS-08); Open drawer, Close drawer (DIS-09); Show filtered, Hide filtered (VIS-04).
- Focus, selection, and search: Move focus (INT-04); Extend selection, Select row, Deselect row, Select all rows of a host, Clear selection (INT-05); Select section (BLK-09); Find in page (VIS-07); Item search (VIS-08); Command search (CMD-06).
- Creation: Add, Insert below, Insert above, Add inside, Add to section (NEW-02); New text, heading, todo, folder, file, Markdown note, folder with a query (NEW-03); Change draft type (NEW-05); Link to item… (LNK-04); Link from… (AGT-07); Quick note (NEW-10); Create query (QRY-09).
- Editing: Edit text (BLK-02); Rename (ORG-01); Edit field, Clear field (TDO-05, QRY-03, QRY-04); Insert line break, Insert item link (BLK-04, BLK-12); Discard changes (EDT-04); Save (EDT-10); Edit source (WSP-05); Turn into text, heading, todo (BLK-07); Shift text right, left (BLK-08).
- Organizing and clipboard: Move up, Move down (PLC-03); Indent, Outdent (PLC-05); Move to… (PLC-04); Move and leave link…, Add to… (LNK-04); Remove, Delete (ORG-04); Remove (drawer link and calendar event rows) and Clear (drawer fields), which take only the value out (VW-12); Add to favourites, Remove from favourites (WSP-04); Cut (CLP-08); Undo, Redo (UND-05); Open trash, Restore, Reveal original folder (ORG-06); Delete permanently (ORG-09); Copy, Copy text, Copy as link (CLP-02 to CLP-04); Paste below, above, inside, Paste as link (CLP-06).
- Todos, agents, and queries: Complete, Reopen (TDO-03); Set status… (TDO-04); Today, Tomorrow, This weekend, Next week, Later (SCH-02); Schedule… (SCH-03); Clear schedule (SCH-13); Reminder… (SCH-05); Block time…, Link event… (SCH-10); Blocked…, Unblock (TDO-09); Edit description, next action, URL, links, review ask (TDO-06 to TDO-10); Open URL, Copy URL (TDO-08); Add comment…, Copy link on a comment (COM-06, COM-08); Assign agent…, Start agent…, Clear assignee (AGT-03 to AGT-05); Open link, Link details… and Copy link (AGT-06); Mark reply read (AGT-12); Open agent, Open in OpenCode, Copy link on an agent (AGT-13); Add query…, Remove query (QRY-16, QRY-17); Edit expression, Edit filters…, Add sort, Add group, Clear manual order (QRY-03 to QRY-05); Save view as query… (VIS-06).
- Visibility and settings: Show hidden items, Hide hidden items (VIS-02); Filter…, Clear filter, Configure hidden items… (VIS-05); Workspace settings (WSP-04); Edit settings file (WSP-05).

## Lifecycle and interruptions

Opening a menu, chooser, or form does not change focus, selection, or disclosure. A background refresh does not close or retarget it. If its target disappears while it is open, applying it reports the problem (INT-10). A second surface replaces the first only when the first is a menu; a form or chooser must be closed or completed first, except that a chooser opened from inside a form (such as choosing a blocker) returns to the form with its other edits intact. A chooser whose search fails shows the error in place and lets the user retry or dismiss; a form whose save fails stays open with its values and the error.

## Client profiles

### TUI

- CMD-02, CMD-06: The command bar is the contextual menu and the command search. It lists the available commands for the focused row or selection with key hints, and stays open for commands that need more input. The opened item's menu is reached through its header rows or the command bar. Right-clicking a row, where the terminal reports it, moves the cursor there and opens the command bar on it, keeping a selection the row belongs to (PA-02, ORI-66).
- CMD-06, VIS-08: Item search and command search are separate surfaces. While editing, command search opens the editor's commands, including Discard changes (EDT-04).
- CMD-03: Terminals reserve or cannot report some keys, so a few commands (Redo, page keys, line break, Quit) use different keys than elsewhere. Commands with no default key are reached from the command bar alone.
- INT-05, DEC-47b: Select row and Deselect row are not offered; the TUI selects runs only. Escape clears a selection.
- INT-04, DIS-01: Expand on an already expanded row moves to its first child; Collapse on a row that cannot collapse moves to the parent row without collapsing it.
- NAV-06: Reveal in folder on a top-level row, which would not change the page, reveals the opened item.
- NAV-05, ORI-81: Backspace goes Back (the web client uses it to remove a row).
- DIS-08, DIS-09, VIS-04: Activating a show-more row, the identity line, or a filtered row runs Show more lines, Open drawer or Close drawer, and Show filtered.
- NEW-03, NEW-05, BLK-12: The New commands insert below the row cursor, or at the top of the page with none. Change draft type opens with `/` at the start of an empty draft; Insert item link is typing `@` or Ctrl+P while editing.
- ORG-04, ORI-210: The Delete key is Remove and `D` is Delete, since a terminal cannot report Cmd+Backspace; `dd` stays Cut.
- LAY-11, LAY-19, PA-39, OD-12: View as switches between Document and List only; Group by is not offered yet.
- EDT-10, WSP-05, PA-24 to PA-26: Save is not applicable (line commands save each edit). Edit source and Edit settings file are local capabilities.
- WSP-04, ORI-66: Workspace settings and the favourites commands are not offered; Edit settings file reaches the same settings, and there is no sidebar.

### Web

Row menu means the row's action sheet on a phone and its compact menu on desktop. Keys act on the cursor row only: never while typing, and never inside a sheet, form, or dialog (PA-41).

- CMD-02, DEC-34, ORI-23: A row's menu opens by long-press, right-click, or the context-menu key or Shift+F10 on a focused row; rows have no per-row menu control. The opened item's menu is the header menu, and a selection's is the selection toolbar. Every command is also in the header menu or the search panel. Menus lead with target-specific quick actions and may fold less-used commands under More.
- CMD-05, ORI-49: Cmd+Enter or Ctrl+Enter runs a dialog's Save or Apply, including while typing in its text fields, with the button's validation and disabled state. Ordinary Enter keeps the field's behavior.
- CMD-06: The search panel is the command search. It also lists the current target's contextual commands, flattened (a submenu's child reads "Copy as: Copy text"), with the same availability and hints as that target's menu, plus the target's commands the menus leave out. The target is read when the search opens: the selected rows, else the row being edited, else the cursor row, else the open page. Page commands follow in a `Page: TITLE` section and are listed first only when no row is the target. Matches on a label's start come first, above Items. A form opened from a result opens centered.
- CMD-07: Help lists gestures, hardware keyboard shortcuts, and the keys only an editor has.
- CMD-03, PA-21, PA-24 to PA-26: Browsers reserve some keys, so Redo, Complete, and line break differ from the TUI, and Item search shares its key with Command search (ORI-66). Quit is not applicable; Find in page is the browser's; Edit settings file and Edit source are not offered (files are edited in the file page, FIL-05).
- INT-07, INT-15, ORI-147: `.` or Alt+Enter on the cursor row opens it where it is. Enter opens it at its location, a todo included; on a text or a Markdown or text file shown as content it edits. Rename is `i`, `r`, or F2.
- ORG-04, ORI-81, ORI-210: Backspace or Delete on the cursor row or its selection removes it, with no label first; the feedback names what happened. Cmd+Backspace deletes it.
- PLC-05, INT-04, EDT-15: Tab on the cursor row enters the list or leaves it when the row cannot indent. While editing, Tab indents and the editor follows the row; Up on an editor's first line and Down on its last move editing to the neighbouring row.
- Reached from, where it is not a plain row-menu or search-panel entry:
  - Back, Forward: browser back and forward, swipe-back, and on desktop the toolbar's Back and Forward buttons (ORI-186). Up: the route levels in the location (NAV-04).
  - Disclosure commands (DIS-01 to DIS-06): the disclosure control, row menu, header menu; Expand by layer is a header-menu submenu with Show 1 to 9 layers (ORI-25).
  - Open drawer, Close drawer (DIS-09): the identity line's disclosure.
  - Extend selection, Select row, Deselect row (INT-05): Select in the row menu starts selection mode, then tapping adds or removes rows, and Select through here adds a run; Done in the selection toolbar clears.
  - Add (NEW-02): the New button. Discard changes (EDT-04): no route, since Escape saves. Save (EDT-10): the Save button.
  - Move up, Move down, Indent, Outdent, Shift text (PLC-03, PLC-05, BLK-08): drag (sideways for indent and outdent); on web desktop also the row menu's Arrange submenu (PA-07).
  - Complete, Set status…, Schedule…, Reminder…, Blocked… (TDO-03, TDO-04, SCH-03, SCH-05, TDO-09): their field or checkbox, the row menu, and the selection toolbar for the first three.
  - Assign agent…, Clear assignee (AGT-03, AGT-05): the Assignee field and its menu, and the search panel; not the row or header menus (CMD-02, ORI-132). Message assignee… (AGT-11) is in the row and header menus of an item whose provider can send. Mark read (AGT-12) follows it while an update is unread. Open link, Link details… (VW-08), Copy link (AGT-13): the agent's actions menu on the Assignee field and the hover robot, main action first (ORI-144). Start agent… (AGT-04) and the other plugin commands that apply are listed after the item's own commands in menus and in command search.
  - Add to favourites (WSP-04): the row menu, a tile on folders; Configure hidden items… and Workspace settings: the settings page.

### Web desktop

- CMD-02, ORI-47, ORI-55: Menus are compact desktop menus, not bottom sheets: icons, no title line, separators between groups, and current values or key hints right-aligned in dim text (ORI-66). Families and the More group open as flyouts. A right-click opens the menu at the pointer; a keyboard-opened menu appears below the focused row; the header menu opens below its ellipsis. A click on the row's drag handle also opens the row menu (PA-02).
- CMD-02, ORI-137, ORI-143: A todo's row menu is Message assignee… while it has an assignee, Mark read while an update is unread, Schedule, and Blocked…; then Open, Rename, Move to…, Add to…, Copy, and Select; then the plugin commands that apply, such as Start agent…; then More; then Remove, and Delete beside it where it differs (ORG-04). Open at its location is not in the menu. Schedule is a submenu with Today, Tomorrow, Later, This weekend, Next week, Schedule…, Clear schedule while the todo has a schedule, Reminder…, Block time…, and Link event…. More starts with Complete, Set status…, Cut, Expand or Collapse, and Add inside; every row's menu keeps Cut, Expand or Collapse, and Add inside there. The todo's header menu has the same Message assignee…, Mark read, Schedule, and Blocked…, with Complete and Set status… beside Rename.
- CMD-02, CMD-04, CMD-05: A form or chooser opened from a menu item appears as a popover where the menu was. One opened from a visible control, such as a drawer field, is a popover anchored to it; with no known position it is a centered dialog. Full-screen choosers are larger centered dialogs.
- CMD-05, TDO-09, ORI-62: In the drawer, the blocked reason is an inline editor in the Blocked row and the blocker is chosen from the row at once.
- CMD-06: The search panel is a centered palette near the top of a dimmed page. With an empty field it lists up to eight recently opened items, then Commands. Ctrl+K or Cmd+K opens and closes it from anywhere, including while editing (the editor commits first, so nothing is lost). `:` on the cursor row opens it too.
- NAV-02, INT-15, ORI-138, ORI-145: Hovering a row shows an Open control (diagonal expand arrows) that opens the item as a full page. A link entry that leaves Ori has no Open control; hovering it shows the link-away chip, which opens the target. Clicking an entry's title words renames it and clicking the rest of the row opens it; clicking anywhere on a text edits it.
- LAY-11, LAY-19, VIS-05, ORI-173: View as and Group by are submenus of the header menu, each choice marked with a check when it is in effect and the submenu row naming it; Filter… and Clear filter are in its View submenu. The top bar has no separate View control.
- ORG-04, ORI-81: Backspace or Delete on a drawer field clears it.
- WSP-04, ORI-60: The sidebar's Favourites rows offer Remove from favourites (see NAV-13 for the sidebar).
- INT-05, PA-03: A selection shows a tint band and a floating pill instead of the selection toolbar.

### Web phone

- CMD-02, ORI-67, ORI-130: A row's action sheet answers what to do with this row right now. It never scrolls and ends where the thumb is: a grabber, a header with the item's name on one line and a More button, up to five rows and Remove, then up to four tiles. `src/web/lib/phone-menu.ts` names what each target shows; every other command of the menu lands under More.
- CMD-02, ORI-97, ORI-103, ORI-130: The rows are the same whatever the type: Select, Rename, Copy, and Move to…, then Remove with the label naming its effect, in the danger color when it deletes, and Delete under it where it differs (ORG-04). A text's and a heading's Rename is Rename file (BLK-02). Copy puts the row's workspace path on the clipboard, the symlink's own path for a symlink (CLP-05). Types differ in their tiles.
- CMD-02, ORI-67: An open todo's tiles are Today, Tomorrow, Later, and Schedule…, in that order, with the current date's tile shown as chosen and doing nothing; Complete is the checkbox and under More. A done todo's tiles are Reopen and Schedule…. A text's tiles are Edit text, Turn into todo, and Copy text. A heading's are Edit text, Fold section, Zoom into section, and Add to section. A folder's are Open, Add inside, and Add to favourites. A file's are Open, Show as content or Show as file, and Copy text (not for an image). A session link's tile is Open, and a link's are Open and Reveal target in folder. A comment row keeps its own menu (COM-05). Every sheet whose target can be removed ends its rows with Remove (ORI-88, ORI-210).
- CMD-02, ORI-67: More, a button or a drag up on the grabber, opens a near-full-height sheet of the target's other commands by group, Open first, with a search field left unfocused so the keyboard waits. Other destructive commands stay pinned at its bottom.
- CMD-02, ORI-67, ORI-99, ORI-100, ORI-130: An opened item's header menu is its row's sheet from inside. Its rows are its row's less Select: Rename (the page shows no title to tap), Copy, and Move to…, then Remove, which deletes the opened item (ORG-07). Its tiles are its row's less Open and Show as content or file, led by Edit filters… on a page with a query, then, while there is room, Undo, View as, and Group by. Complete is the location's completion control. The root has Open trash, Workspace settings, View as, Group by, and Undo. Undo shows only when there is a step to undo. Everything else, including Redo, Run migrations, Configure hidden items…, and Help, is under More. Edit expression and the other query field edits are in the header menu (PA-45).
- CMD-02, INT-05, ORI-26: While rows are selected, the selection toolbar rises from the bottom and the New button hides. It shows the count and Done, up to four labeled commands (for todos Complete and Schedule, which opens the schedule form for every selected todo; otherwise Copy; then Move and Delete), and More. A todo selection offers Schedule… and Set status… for all, and its schedule form omits the single-todo reminder.
- CMD-04, CMD-05, ORI-67: A sheet opens with focus on itself, so the keyboard waits for a tap, and dragging its grabber or title down closes it. Choosers that need a search field fill the screen with the field pinned at the top so results never hide behind the keyboard; short forms and fixed lists are bottom sheets above it.
- CMD-06, ORI-67, ORI-177: The search panel fills the screen over the frosted page, with its field and a close button at the bottom, just above the keyboard, and results growing up from them. A search opened by touch sets no row cursor, so with an empty field it lists the favourites, the page's first three commands, and recent items as a strip nearest the field; row and global commands wait for typing.
- NAV-02, ORG-01, ORI-103: Tapping an item opens it, a todo's title included; Rename is in the long-press sheet. Tapping a text edits it, a heading's text zooms into its section, and an inline link follows it.
- DIS-02: Tapping a file or link type icon expands it where DIS-02 allows, otherwise opens it.
- PLC-03, PLC-04, PLC-05: Hold and drag moves, indents, or outdents a row to its drop placement, including Move to… as a drag placement.
