# Todos

This document owns todos: states and display priority, completion, status, the metadata drawer fields and how each is edited, blocked state, review asks, upvotes, and retired fields. Comments belong to comments.md.

A todo is a typed directory (MOD-10) with a title, a status (ready by default), a todo ID, and optional fields.

## Shared rules

**TDO-01 Statuses.** A todo's stored status is ready, active, backlog, done, or closed. Active is shown as In progress. Done means completed; closed means finished without being done. Review, blocked, and scheduled are derived from the review ask, blocked field, and schedule.

**TDO-02 Display state and priority.** A todo's glyph shows one state, answering whose move it is. It is chosen in this order: done or closed; an assigned agent's state when its session is available and it needs permission, has a question, or is working, watching, or failed (AGT-02); blocked; a link provider's state for its URL (LNK-23); a review ask, shown as Your move; scheduled for a future date; then status (ready, in progress, backlog). Needs permission, has a question, and a review ask mean it is the owner's move; working, watching, and blocked mean it is not. An unread reply is not a state: the glyph shows the state the agent returns to once read, and the reply chip says it is the owner's move (AGT-02). Each state has a distinct glyph shape (PRE-02). Blocked, scheduled, and backlog titles are dimmed unless an agent's state shows. The details that explain a state are chips (PRE-04). Why: ORI-43, ORI-64, ORI-111, ORI-134, ORI-135, ORI-143, ORI-157, ORI-223.

**TDO-03 Complete and Reopen.** Complete marks a todo done, records when, clears its reminder and review ask, and keeps its assignee (AGT-01). A schedule without a repeat is kept, and a done todo is never overdue (SCH-01). A todo with a repeating schedule is not marked done: its schedule advances to the next occurrence after today (SCH-04), its reminder advances with it (SCH-09), it stays open, and its review ask and assignee are cleared. Reopen sets the status to ready and keeps the assignee; Undo, by contrast, restores everything the completion changed (UND-06). On a selection the command is Reopen when every todo is done or closed, otherwise Complete. Feedback names the todos, says when a repeating todo advanced and to what date, and offers Undo. Why: ORI-04, ORI-113.

**TDO-04 Set status.** The status chooser offers ready, in progress, backlog, done, and closed, for one or more todos. Done is exactly Complete for each, including advancing a repeat. Closed ends each without advancing any repeat, clearing what completing a non-repeating todo clears. Ready, in progress, or backlog on a done or closed todo reopens it with that status. A multi-todo update is one undo step.

**TDO-05 Drawer fields.** The drawer shows every field that has a value, in the item's field order, and each field is edited one way in every client. Each field, and each link or calendar event in a list field, is a row of the row cursor where a client has one (VW-12):

| Field | Shown as | Edited by |
| --- | --- | --- |
| Status | Status name | Status chooser (TDO-04) |
| Schedule | Relative date, repeat, note | Schedule form (SCH-02) |
| Reminder | Local date and time | Reminder form |
| Calendar | One row per linked event | Block time… and Link event… (SCH-10) |
| Description | One-line preview; wrapped when expanded (DIS-12) | Inline text (TDO-06) |
| Next action | Text | Inline text (TDO-07) |
| URL | Short form, such as "PR #123", as a link | Edit URL; Copy URL (TDO-08) |
| Links | One-line preview of short forms, each a link; expanded, one row per link (DIS-12) | Inline list, one link per line; expanded rows edit, add, remove, and move a link (TDO-08) |
| Blocked | Reason and blocker todo | Blocked form (TDO-09) |
| Review ask | Text | Inline text (TDO-10) |
| Assignee | Live session title and activity | Session and agent choosers (AGT-03) |
| Upvotes | Count | Read-only (TDO-12) |

A todo with a query then shows its query's fields (QRY-02, QRY-04). Why: ORI-163.

An item can store its own field order (MOD-19). Fields it names come first, in that order; the rest follow in the order above. The Location row of a todo shown away from where it lives (DIS-13) is a field named `location`, first unless the order names it. Move up, Move down, dragging a field within its block, and Add field write the order, each as one undo step (UND-02). Why: ORI-163, ORI-165.

Add field… offers the fields the item has no value for; Agent only where agent servers are configured. Choosing one places it, writes the order, and opens its editor as clicking an empty field would: in place for Description, Next action, URL, Links, Blocker, Review ask, and Agent, and a form or chooser for Schedule, Reminder, Sort, and Group. On a field row it places the field below it; Add field above and below, `O` and `o`, place it on that side; on the title line it goes after the last field. Why: ORI-163.

An inline-expanded todo shows the same rows compactly, edited the same way (DIS-13). A field row's commands include Edit and, where meaningful, Clear and Copy. Clear copies the removed value; on a link row it removes only that link, and clearing a blocked reason or blocker keeps the other half. Why: ORI-36, ORI-55.

**TDO-06 Description.** The description is a short summary, edited inline (EDT-04). Committing it empty clears it. Longer prose belongs in a `README.md` inside the todo.

**TDO-07 Next action.** The next action is one line describing the next concrete step. It is edited inline and sent in the handoff when an agent is started (AGT-04).

**TDO-08 URL and links.** The URL is the todo's primary external page; links are supporting references. Clicking the link chip (PRE-04) or the URL in the drawer runs Open URL (LNK-08). Copy URL copies the URL, or the only link when there is no URL, or opens the URL chooser when there are several links (CLP-10). Editing links edits the whole list as lines; blank lines are dropped. Each expanded link row opens its link and offers Edit, Copy, Remove (only that link), Insert above and Insert below (a new link beside it, added only when its text is not empty), and Move up and Move down. Each is one undo step. A calendar event row takes only Open, Copy, and Remove (VW-12). A link a provider recognises shows the provider's live title and state like the assignee (AGT-02, LNK-23), falling back to its short form when unavailable. Why: ORI-41, ORI-106, ORI-163.

**TDO-09 Blocked.** Blocked means nobody can move the todo forward until someone or something other than the owner acts, such as CI, a deploy, or another person's review; what the owner should do is a review ask (TDO-10). A todo is blocked when it has a blocked reason, or a blocker todo whose status is not done or closed. The Blocked form edits the reason and blocker together; the blocker is stored by todo ID. Blocked… is available on a single todo even when unset, and opens the form with its current values. A todo cannot block itself. Unblock clears both reason and blocker. A completed blocker stops blocking without any change to the todo; a blocker that no longer exists shows as unavailable and does not block. Why: ORI-62, ORI-134.

**TDO-10 Review ask.** A review ask says it is the owner's move: one line saying what Taylor should do next, such as accepting finished work, answering a question, or approving a push. Setting it shows the todo as Your move (TDO-02). Completing the todo accepts the work and clears the ask. An ask may name what to open as an `http` or `https` URL or an OpenCode session link, which the review chip opens (PRE-04), and editing the ask's text keeps the link. Agents usually set it (AGT-08). Why: ORI-44, ORI-134.

**TDO-12 Upvotes.** Upvotes are maintained by the ranking script and agents. The drawer shows the count when above zero, read-only. Why: ORI-126.

**TDO-13 Nesting.** Subtodos are independent: completing a parent never completes its children, and a child's state never changes its parent's.

**TDO-14 One todo, many appearances.** A todo shown in a query result, through a symlink, or in an inline item link offers the same commands with the same effects as in its own directory (INT-11). Duplicating gives it and its nested todos new todo IDs (CLP-07).

**TDO-15 Retired tags and checklists.** Tags and checklist items are retired. No client shows, edits, sorts, groups, filters, or searches by them, and headless surfaces stop advertising them (WSP-08). Stored values are legacy fields: Ori never deletes or rewrites them, and they stay reachable only through raw source. Why: ORI-13, DEC-41.

## Context variants

**TDO-16 Ownership.** A todo may have a free-form owner string or none. Ownership persists across completion and is separate from the session assignee. Queries match an owner or its presence and absence (QRY-01).

**TDO-17 Links in titles.** A todo's title holds inline links: `[[path]]`, Markdown links to a workspace path, an `ori:` address, or an external address. Every appearance shows each link as its label, followed on activation (BLK-12); the editor shows the raw title. The folder name is slugged from the title's plain text, and search and queries match the link text. Moving or renaming a link's target rewrites the link (MOD-12). Why: ORI-155.

In a query grouped by status, a todo with a review ask appears under Your move even though its stored status is ready or backlog.

## Client profiles

### TUI

- TDO-03, TDO-04: Complete is `x` and the status chooser is `s`.
- TDO-05: Drawer fields are edited by focusing them and pressing Enter; other todo commands work from the title line (VW-12).
- TDO-12, TDO-15: Edit source can change upvotes and reach legacy tags and checklist items; the web has no counterpart (PA-26).

### Web

- TDO-02: The checkbox carries the display state as its shape: ready a plain box, backlog dashed, Your move a dot, in progress half-filled, blocked a slash, scheduled a clock, done a filled box with a check, closed a filled box with an ×, all in the text color. An assigned agent's state, where it wins, is a mark inside a plain box in the agent's color (AGT-02). Why: ORI-43, ORI-64, ORI-111, ORI-134, ORI-156.
- TDO-03, TDO-04: Complete and Reopen are on the checkbox.
- TDO-05: Fields are edited by tapping them in the header, and each has a remove control that clears it. Add field… is in the header menu and in More on a todo row. Agent commands appear only when agent servers are configured or the todo has an assignee. A field's own commands are in its right-click menu on desktop (VW-12, ORI-163).
- TDO-08: A workspace-path link opens in Ori and a web link in a new tab. Why: ORI-41, ORI-106.
- TDO-10: The review chip opens the named page, or the session's web interface, in a new tab. Why: ORI-44.

### Web desktop

- TDO-04: Right-clicking the checkbox opens only the status chooser, targeting that todo even when other rows are selected. Why: ORI-52.
- TDO-05 to TDO-10: Every text-only drawer field is edited inline in its row. Row menus and search list the URL, comment, and agent commands, not the field editors. Why: ORI-66.
- TDO-05, TDO-09: The Blocked row is edited in place: the reason is an inline field, and clearing it while there is no blocker clears Blocked. The blocker control in the same row opens the blocker chooser and applies at once as its own undo step, with No blocker to remove it. Blocked… from a menu focuses that row when on screen and opens the form otherwise. Why: ORI-62.

### Web phone

- TDO-04: Pressing and holding the checkbox opens only the status chooser, targeting that todo even when other rows are selected. Why: ORI-127.
- TDO-05, TDO-09: Blocked is edited with the Blocked form.
- TDO-05: The details sheet ends with a + Add field chip. A phone shows a todo's stored order and does not reorder it (PA-50). Why: ORI-163.
