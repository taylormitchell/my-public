# Saved queries

This document owns saved queries: the query page, editing expressions, sort and group, manual result order, what commands do on results, creating queries, and how a page fills the fields of what is created in it. The query language is in [docs/QUERIES.md](../../../docs/QUERIES.md).

## Shared rules

**QRY-01 What a query matches.** A query is an optional source of a folder's listing ([model.md](../foundations/model.md) MOD-10): an expression, an optional sort, an optional group and an optional manual result order, stored beside the folder's physical entries. The expression is a list of predicates that must all match, over stored and derived fields. Comments match only a query that asks for them with `type:comment` ([comments.md](comments.md) COM-12). Live agent state is not matchable. Symlinked items match by their target and appear once. Date predicates use the requesting client's local date ([scheduling-and-reminders.md](scheduling-and-reminders.md) SCH-01).

**QRY-02 The drawer of a folder or todo page.** A page with a query shows Expression, Sort and Group, and Manual order when set, with how many results it orders. A page without a query shows Sort and Group when saved (QRY-04). An unset Sort or Group has no row; Add field… offers it (ORI-149, ORI-163). A todo shows its todo fields first and then these, in one drawer ([todos.md](todos.md) TDO-05). The contents list the folder's own entries with its matches ([opened-views.md](opened-views.md) VW-06). Results follow the workspace hidden and filter rules ([search-and-visibility.md](search-and-visibility.md) VIS-01).

**QRY-03 Editing the expression.** Edit expression edits it as inline text ([editing.md](../patterns/editing.md) EDT-04), and Add query… (QRY-16) opens the same editor. A malformed predicate is rejected on commit with the editor kept open and the bad token named. Edit filters… opens the facet chooser seeded with the current expression: status and type values, boolean flags and common date predicates, each with its count among this query's results, cycling off, is, is not, plus validated custom predicates. Save writes the expression and refreshes the results; Dismiss changes nothing.

**QRY-04 Sort and group.** Any folder or todo can save a sort and a group for its listing, with or without a query; Add query… and Remove query leave them as they are. Sort names one field, with a leading `-` for descending; items without it sort last. It orders the entries no manual order places (QRY-05). Group names one field and is the saved default for Group by; grouping by creation time groups by local day. Both are edited inline; Add sort and Add group create them; committing one empty removes it. A Group by choice on this device overrides the saved group while set ([layouts.md](layouts.md) LAY-19 to LAY-21): As saved clears the choice, and the saved group never changes. A saved `status`, `type` or `parent` is the same grouping as Group by's of that name; any other field groups by its value, and groups follow the saved sort when it sorts on the same field, then order of first appearance, with no value last. Why: ORI-75.

**QRY-05 One list and manual order.** A query shows its own entries and its results as one list, grouped or not, and one order owns each placed item's position. Anything without a place comes first: own entries in the saved sort or else directory order, then results by the sort. Moving a result or own entry, or inserting or pasting next to a result, records the current combined arrangement with the moved or added entries in their new place. Placed items follow in their recorded order, so a newly matching item shows at the top, and so does one whose slot is removed. Unknown, missing and nonmatching slots are ignored, an own entry that also matches appears once as an entry, and reads never rewrite the order. Hidden and filtered entries keep their placements. Clear manual order removes result placements and keeps the own entries' order, so the unplaced results show above them. Manual order follows renames and moves ([model.md](../foundations/model.md) MOD-12). In a grouped page a move is confined to one group, and a drag to another group writes that group's value ([layouts.md](layouts.md) LAY-23). Dropping a row into a container row is not a reorder (QRY-07). Why: ORI-32, ORI-75, ORI-133, ORI-141.

**QRY-06 Group headings.** Group headings are labels, not entries: they cannot be focused for commands, selected, moved or dropped onto. A result without the grouped field appears under "(none)", always last; an own entry without it stays with the row before it ([layouts.md](layouts.md) LAY-22, LAY-24). Grouping by status shows todos with a review ask under Your move ([todos.md](todos.md) TDO-10). Why: ORI-134.

**QRY-07 Commands on results.** A result row offers the same commands as its item anywhere else, with the same effects and eligibility ([interaction-model.md](../foundations/interaction-model.md) INT-11). Open goes through the query ([navigation.md](../patterns/navigation.md) NAV-03), and its disclosure follows its item's kind ([opened-views.md](opened-views.md) VW-11). How a result shows is decided by the page's layout ([layouts.md](layouts.md) context variants). Move up and Move down change manual order (QRY-05). Insert and Paste above and below on any result, including texts and headings, create or paste into the query's directory next to the result, never beside the source item in its physical parent; the new entry is filled by the page and, when it fits, is placed there as a result (QRY-13, QRY-14). Enter continuation, including Enter on a result's title, saves the rename and starts the same-type draft below that result without leaving the page (NEW-04). Indent and Outdent are unavailable on results. Copy duplicates the matched item as from its own folder, and Copy as link copies a reference (CLP-02, CLP-03, QRY-12). Cut is unavailable on results, including selections that contain one, because a result has no placement to take out. Delete removes the matched item itself ([organizing-entries.md](organizing-entries.md) ORG-04). Results accept scattered selections for every multi-target command except reordering ([placement-and-ranges.md](../patterns/placement-and-ranges.md) PLC-08).

Dragging rows into any row that holds children, an own entry or a result, drops them into it as on a folder page (PLC-06): own entries move into it, and each result gets a link to its item there, as Paste as link would, staying where it was in the query with its slot. A drop into a container that already links the result, is its own folder, or is the result or something it holds changes nothing for that result and is not offered. A mixed drop is one undo step. Why: DEC-22, DEC-49, ORI-38, ORI-125, ORI-128, ORI-130, ORI-141.

**QRY-08 Results change after commands.** When a command makes an item stop matching, it leaves the results on the next reload, focus moves to the next result, and the feedback names the item. When the workspace filter folds a result, such as a completed todo, it moves behind the filtered row. Items that start matching appear in their sorted or manual position.

**QRY-09 Creating queries.** Create query makes a folder with a query in the saved views destination from a name and expression, using the exact name typed (NEW-08), and opens it; command search accepts "Query <expression>" and "Create query <title> | <expression>" ([commands-and-choosers.md](../patterns/commands-and-choosers.md) CMD-06). The Query draft type makes one in place with an empty expression and opens it ready to edit ([creation.md](creation.md) NEW-03). Save view as query makes one from the current page ([search-and-visibility.md](search-and-visibility.md) VIS-06). Why: ORI-129.

**QRY-10 Physical contents.** A folder's or todo's physical children (a README, notes, files, headings, subtodos) are listed with its results and behave as ordinary entries. Own headings support section zoom ([model.md](../foundations/model.md) MOD-09, [navigation.md](../patterns/navigation.md) NAV-07), and Add to section places a new entry after the section's last slot, including a trailing result. Placing an entry in a query's folder never makes it a result; an item is a result only by matching. Adding, pasting, indenting, dropping or moving into the folder places entries physically, except a created or converted todo that fits a plain folder's query (QRY-14). Delete, Copy and Move of the folder carry only its physical children, and `directory:` matches only physical children. Why: ORI-129.

**QRY-12 A result is not a placement.** A result row represents the matched item itself, as a symlink shows its target, with no stored placement of its own, so every command that changes the item acts on the item (QRY-07). Copy duplicates the item exactly as from its own folder, and Copy as link makes the reference ([clipboard.md](clipboard.md) CLP-02, CLP-03). Dropping a result into a container is the one place a result becomes a link (QRY-07). Why: DEC-22, ORI-128, ORI-141.

**QRY-13 Pages fill empty fields.** A page fills the empty fields of what you create in it so that it fits what you are looking at. It does so once, when the item is created or gains or changes its type (Turn into todo, the `[] ` prefix, or choosing Todo), and only fills empty fields: it never changes the type you chose and never overwrites a value. Add, Insert and Enter continuation start a draft of the page's default type ([creation.md](creation.md) NEW-04), and a text has no fields to fill. The fill belongs to the creation's one undo step, and applies on a plain folder with a query; a todo with a query fills nothing (QRY-14). Why: ORI-79, ORI-129.

A page's `type:` predicate also sets the default type of new rows in it, groups included: Add, Insert and Enter continuation start a draft of the type the first positive `type:` predicate names, when a draft can be that type (todo, folder or query). A query with no such predicate, and a plain folder, keep Text, and a folder expanded inside a page keeps its own default. Backspace on the empty draft makes it a text draft, which stays in the page as an own entry (a file placed in a query's directory is never a result). Enter on an empty todo draft keeps NEW-04's meaning, and a multi-line paste into an empty draft creates texts, never many items. Why: ORI-79, DEC-28.

A page's constraints are its query's predicates and, inside a group, that group's value. Code writes what each constraint can write, starting with the group's value, then checks the candidate as it would sit in its destination with the query's own matching, and in a group that it would show in that group. A constraint that cannot be written is not an error; the check decides. A group by Parent chooses the folder the entry is created in, for text too.

| Constraint | What filling writes |
| --- | --- |
| `status` ready, backlog, done or closed; a Status group of those | That status, as Set status does ([todos.md](todos.md) TDO-04) |
| `schedule.by`, `due`, `schedule.next` or `scheduled:true`; a group on one of these | By: the nearest date that satisfies the comparison (`<=D` and `:D` write D, `<D` the day before, `>D` the day after); `scheduled:true` writes today |
| `schedule.from`; a group on it | From, by the same date choice |
| `assignee:<URI>`, `owner:<text>`; a group on either | That value |
| A Parent group | The folder the entry is created in |
| `assigned:true`, `owned:true`, `blocked:true`, `review:true`, `booked:true`, `reminder:true`, `reminder.at`; a Type, Attention or `(none)` group; a group on `createdAt`, `activityAt` or another field | Nothing; the item does not fit |
| Any other predicate | Not written; the check decides |

Negations, `false` flags, `actionable:true` and `-status:done` are satisfied by a new todo's defaults. When a group and a predicate constrain the same field, the group's value is written first and the predicate then only judges it. From is never later than By (SCH-01).

**QRY-14 Fit, move, and fallback.** When the candidate fits, a todo is created in the Todos destination ([workspace-and-local.md](workspace-and-local.md) WSP-02), or in the folder a Parent group chose, not in the query's directory. It is then a real result: it leaves the page when it stops matching (QRY-08), and the order places it beside the row the user was on, or at the top when added there ([placement-and-ranges.md](../patterns/placement-and-ranges.md) PLC-02). An existing file in a query's directory that becomes a todo that fits moves to the same destination at the same place. When it does not fit, anything, text and todo alike, stays an own entry at the same position, silently, and nothing the fill wrote is removed. On a page that is not a query, an item stays where creation puts it. A missing destination folder is created as a plain folder; creating it, the item, the fill and the move are one undo step, and Undo removes the folder it created. If the destination path holds a file, the creation fails with that reason and changes nothing. Why: ORI-79.

In a todo with a query, Add, Insert, paste and conversion create physical subtodos with nothing filled and nothing moved to the Todos destination, so such a todo has no By date unless the user sets one. Its type still follows the query's `type:` predicate (NEW-04). Why: ORI-129.

**QRY-15 Recent activity.** A todo's activity time is the latest of when it was created, completed, last changed, and its newest comment was added. It can be matched, sorted and grouped like `createdAt`, so a query of open todos with activity in the last week shows what moved recently. A comment added to the todo moves it; a comment on another directory about it does not. The todo stays one row with no line for its comment, and its comments are not results unless the query asks (COM-12). Why: ORI-85, ORI-91, DEC-64, ORI-156.

**QRY-16 Add query.** Add query… is offered on every folder and todo with no query, in its row menu, header menu and command search. It gives an empty expression, which matches everything, and opens it for editing (QRY-03). The item keeps its type, name, title and physical children, and its results show beside them. It is one undo step. Why: ORI-129.

**QRY-17 Remove query.** Remove query is offered on every folder and todo with a query. It removes the expression and the result slots in the manual order, and keeps the sort, the group and the physical children's order. What remains is exactly the physical folder or todo; no result is deleted, because results were never stored in it. It is one undo step that brings the query and its slots back. Why: ORI-129.

## Context variants

A folder with a query reached through a symlink behaves as when opened directly, and a symlink to it is labeled by its own name ([presentation-and-accessibility.md](../patterns/presentation-and-accessibility.md) PRE-03). Copying a folder with a query duplicates the folder, its expression and children, never its results; one that appears as another query's result copies as any matched item does (QRY-12). Headless listings include a query's own entries and results in QRY-05 order, results marked as references carrying the item's real path.

## Client profiles

### TUI

QRY-02, QRY-04: A folder or todo without a query has no drawer; its saved sort and group show as rows under its title once set, and Add sort, Add group, Edit sort… and Edit group… in the command bar change them. The TUI has no Group by choice and groups nothing but the stored group (OD-12).

QRY-03, QRY-16: The expression, sort and group are edited by focusing their drawer rows, and Add query… edits the expression in the item's own title row. The facet chooser is an overlay where Tab cycles a row's state.

### Web

QRY-03: The facet chooser is a full-screen sheet with a three-way control per row.

QRY-06: A group whose value is a date reads as "Today", "Tomorrow", "Yesterday", a weekday and date within a week, "Nov 12" this year, or "Jan 3, 2027" in other years.

QRY-07: A row dropped into a container row nests as on a folder page (PLC-06): a level sideways below that row in a list, or onto the middle of its cell in a grid, including another group. A drop that links shows the link preview naming it ([links-and-symlinks.md](links-and-symlinks.md) LNK-04); a drop that only moves looks like any move. Why: ORI-141.

### Web phone

QRY-03, QRY-04, QRY-16, QRY-17: The header of a page with a query shows only its name (ORI-84). Expression, sort, group, filters, Add query… and Remove query are in the header menu, and Sort and Group are there on every folder and todo page. The top bar has no filter icon, because the one workspace filter applies everywhere (ORI-67).

## Failure and recovery

An expression that cannot be evaluated shows the error in place of results with the drawer still editable. A failed save of any field keeps its editor open.
