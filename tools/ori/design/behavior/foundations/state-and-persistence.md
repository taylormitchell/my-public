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

Content changes are undoable steps ([undo-history.md](../patterns/undo-history.md)); shared view state changes are not (UND-03) and never affect queries, item search, or references.

## Shared rules

**ST-03 Disclosure is keyed by placement.** An expansion or fold belongs to a placement, not to a page, so a choice made in one page holds in every page showing that placement.

**ST-05 Disclosure is shared.** Expansions, folds, and drawer choices are shared view state: every client sees the same disclosure, and there is no per-device or per-client disclosure. Show-more reveals, revealed filtered rows, and Show hidden uncover concealed content for the current reading only, and stay session state. Why: ORI-15.

**ST-07 Path changes made through Ori remap state.** After a rename or move, shared disclosure and this client's own session and device-local state follow the item, so nothing the user set up is lost to a rename.

**ST-08 Unknown path changes do not guess.** When a path disappears through a change Ori did not perform, state stored for it is dropped and never reattached to another item by similar name, label, or position.

**ST-11 Draft recovery.** Where a client can, it keeps unsaved drafts so an interrupted session offers them back. A file's draft needs no offer: it is saved at the next start (EDT-10). Why: ORI-12, DEC-44, ORI-248.

**ST-16 Command usage is counted device-locally.** Counts record which commands run, from which surface, and on what kind of target, never what was typed; they stay on the device and only let each surface's command order follow use. Why: ORI-136.

## Lifecycle and failure

Unreadable device-local or shared view state starts with defaults silently, and a disclosure change that cannot be written applies for the rest of the session without being queued.
