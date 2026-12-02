# State ownership and persistence

Owns which state is shared, derived, device-local, session-scoped, or transient, and how it follows path changes.

## State classes

| Class | Examples | Scope and lifetime |
| --- | --- | --- |
| Durable content | File and text content, directory order, item display, typed metadata (legacy fields included), workspace settings, trash | Every client and device, after synchronization; until changed |
| Shared view state | Expansions, heading folds, each item's drawer choice | Same as durable content |
| Derived | Index, query results, hydrated link and agent details, client caches | Disposable |
| Device-local | Ori clipboard, last opened location, current layout, Group by choices, draft recovery, item search ranking, command usage counts | One client installation per workspace; survives restart |
| Session | Navigation history, undo history, focus, selection, Show hidden, revealed filtered rows, show-more reveals, pending creations | One running session; ends with it |
| Transient | Open menus, choosers, forms, in-progress gestures | One interaction |

Content changes are undoable steps ([undo-history.md](../patterns/undo-history.md) UND-02); shared view state changes are not (UND-03) and never affect queries, item search, or references.

## Shared rules

**ST-01 Durable state goes through the service.** Every change to durable state, shared view state included, is a service mutation; clients never write it directly or keep a private durable copy. The one boundary is Edit source and Edit settings file, which hand a file to an external program that writes the filesystem outside the service; the result is an external change ([workspace-and-local.md](../features/workspace-and-local.md) WSP-05).

**ST-03 Disclosure is keyed by placement.** An expansion or fold is stored against its placement: the containing directory plus the entry's path for entry rows (a symlink's own placement, not its target's), and the query plus the result's path for result rows. The same key applies whether the directory is the opened page or expanded inline elsewhere, so a choice made in one page holds in every page showing that placement. A section page does not apply a fold to its own header heading, and zooming never changes the stored fold.

**ST-04 Disclosure defaults.** A placement with no stored choice shows containers, files, and links collapsed and headings unfolded. Each item's metadata drawer has its own open or closed choice, default open, kept by the item wherever it shows. A page's Comments section starts folded ([comments.md](../features/comments.md) COM-04).

**ST-05 Disclosure is shared.** Expansions of every expandable kind (folders, todos, queries, file previews, session links, symlinks), heading folds, each page's Comments section fold, and each drawer choice are shared view state, written through the service as each change happens, whether direct, by a layer or subtree command, or by an automatic reveal ([disclosure.md](../patterns/disclosure.md) DIS-10). Every client sees the same disclosure after its next refresh (ST-14), and other machines after synchronization ([model.md](model.md) MOD-17). There is no per-device or per-client disclosure; a restart restores what is stored, and the later of two changes to a placement wins. Disclosure is never an undo step or a history entry. Show-more reveals of long previews, revealed filtered rows, and Show hidden are not disclosure: they uncover concealed content for the current reading and stay session state (ST-06). Why: ORI-15.

**ST-06 Session state resets.** Session state (see the table) lasts only for the running session. A new session starts with hidden items hidden, filtered rows folded, previews at their first lines, and an empty undo history ([undo-history.md](../patterns/undo-history.md) UND-01). Show hidden applies to every page of the session and affects no other client.

**ST-07 Path changes made through Ori remap state.** Shared disclosure follows every rename and move the service performs, whoever asked: the service remaps the keys for the entry and its descendants in the same operation. After a rename or move this client performed, it also remaps its own session and device-local state from the mutation's result, not from names: history and route entries, the opened page, focus and selection, captured targets of open choosers and forms, pending drafts' anchors, and Ori clipboard entries.

**ST-08 Unknown path changes do not guess.** When a path disappears through a change Ori did not perform, or another client made, state stored for it is ignored and dropped when next touched (an opened page follows [navigation.md](../patterns/navigation.md) NAV-11), and is never reattached to another item by similar name, label, or position. A todo seen again under a new path is the same todo only if its todo ID matches, and only for todo-specific state such as captured blocker choices.

**ST-09 Deletion clears disclosure.** Deleting an entry drops the shared disclosure stored for its subtree; restoring it starts with defaults.

**ST-10 Location memory.** A client restores the page and route it was last showing after a reload or restored session ([navigation.md](../patterns/navigation.md) NAV-09). The last opened location is remembered device-locally, so a launch without an address, or one that asks to continue, returns there (NAV-14).

**ST-11 Draft recovery.** Where a client recovers drafts, it keeps the active inline draft and any unsaved document editor text so an interrupted session offers them back. A client without recovery keeps drafts only in memory. Which clients recover is registered in PA-20. Why: ORI-12, DEC-44.

**ST-12 Clipboard scope.** The Ori clipboard is device-local, never synchronized between devices or clients ([clipboard.md](../features/clipboard.md)).

**ST-14 Receiving disclosure changes made elsewhere.** Disclosure changes by another client, session, or machine apply on refresh ([async-and-recovery.md](../patterns/async-and-recovery.md) ASY-03). Applying them never discards or retargets an active editor or draft, an open menu, chooser, or form, or the selection; a row being edited, selected, or targeted by an open interaction stays visible until it ends. If it would conceal the focused row, focus moves to the row that was collapsed or folded ([disclosure.md](../patterns/disclosure.md) DIS-05).

**ST-15 Layout and grouping are device-local.** The current layout ([layouts.md](../features/layouts.md)) belongs to one client installation, applies to every container, and is never written to the workspace or undoable. A page's Group by choice and folded groups (LAY-21) are device-local the same way but belong to one page.

**ST-16 Command usage is counted device-locally.** Each client counts which commands run, from which surface, and on what kind of target, never what was typed. Counts stay on the device and workspace, never delay a command, and only let each surface's command order follow use. Why: ORI-136.

## Lifecycle and failure

Background refresh replaces derived state and applies durable changes (ST-14) but touches device-local, session, and transient state only to drop keys for paths that no longer exist (ST-08). Device-local state is flushed before exit. Unreadable device-local or shared view state starts with defaults silently; a disclosure change that cannot be written, such as while the service is unreachable, applies for the rest of the session and is not queued; a corrupt stored record is discarded, never partly applied.

## Client profiles

### TUI

- ST-11: Drafts live only in memory and are not recovered after a crash or dropped session (PA-20).

### Web

- ST-10: The location is the URL and browser history; the last opened page is also remembered per service and opens on a launch without an address.
- ST-11: The active inline draft and unsaved document text are kept per tab, so a reload or eviction offers them back (PA-20).
