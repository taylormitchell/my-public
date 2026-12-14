# Undo and Redo history

This document owns the undo history: what counts as a step, how Undo and Redo behave, and their limits around concurrent changes, editors, and effects outside the workspace. What each command changes belongs to its feature document.

## Shared rules

**UND-01 Scope.** Each client session has one undo history covering every page and context. Undo in any page reverses the session's latest step wherever it was made. The history holds only this session's changes, is never shared with another session, device, or client, and ends with the session. A step is everything one user action changed in durable content, recorded by captured identity (INT-09) with its state before and after.

**UND-02 Every content change is a step.** Every change to durable content the user makes through the client records a step: committed text in every editor, every form, chooser, or quick choice that applies a value, Complete and Reopen, every creation (continuations, conversions, links, Add to…, quick notes, Save view as query included), rename, reorder, indent, outdent, Move to…, drag, Delete, Cut, every Paste, Restore, query sort, group, and manual order, the order of an item's drawer fields, and workspace settings (VIS-05, WSP-04). Delete permanently is the only content change that is not a step (UND-08). Why: ORI-09.

**UND-03 What history leaves alone.** Undo and Redo never reverse or reapply: navigation, disclosure (ST-05), focus, selection, scroll, Show hidden and other reveals, the Ori and system clipboards, uncommitted draft text (UND-09), and any change this session did not make, whether by another client, session, device, agent, script, synchronization, or an external editor (WSP-05). Schema migrations are never steps (MIG-02). Restoring schedule fields uses the current format.

**UND-04 Step boundaries.** One user action is one step, however many items or fields it changes:

| User action | Step |
| --- | --- |
| An inline editor session | Everything its commit changed, however much was typed meanwhile (EDT-04); Discard records nothing |
| A document editor | Each Save |
| A form, chooser, or quick choice | Each Save or choice, with every field it changed |
| A command on a selection | Every target together (INT-14) |
| A paste, drag, or drop | Every item it placed |
| Enter that splits or continues | The commit of the current text is one step; each continuation is its own once committed (BLK-03) |
| A command with consequences | Its whole effect: Complete with every field it clears or advances (TDO-03, SCH-09); Turn into todo with the todo and the replaced text; Move and leave link… with the links left; a rename or move with the references rewritten (MOD-12) |

A command that partly fails records a step for exactly the parts that succeeded (ASY-08). A failed pending creation records none (EDT-09).

**UND-05 Undo and Redo.** Undo reverses the latest step not yet undone; Redo reapplies the latest undone step. Each acts on one step and repeats to walk further. Any new change after Undo discards the steps Redo could have reapplied. Each is unavailable, with that reason, when nothing remains (CMD-09). Their labels name the step and its target ("Undo Move plan.md to old"). Feedback for every change that records a step offers Undo (INT-13); feedback for Undo and Redo names what changed and offers the opposite command.

**UND-06 Reversal is exact and keeps identity.** Undo returns each changed thing to the state the step found it in, and Redo to the state the step left. Identities are preserved: the same files, todo IDs, and paths, with references rewritten back (MOD-12). Entries return to their previous positions (ORG-05). Undoing a creation (a paste, duplicate, link, or conversion's todo) moves what it created to trash, and Redo restores it with the same identity; undoing a removal or Cut restores from trash. Undo never deletes permanently. Undoing a field change restores only the fields that step changed, so a change to another field of the same item survives (EDT-08); for Complete, Reopen, and Set status that means every field the command changed, including schedule, reminder, assignee, and review ask. Undoing Move and leave link… returns the entries and trashes the links left; undoing the first Paste of cut entries sends them back to trash in their cut state so the clipboard can paste them again (CLP-08). Restoring or clearing an assignee through Undo is itself an assignment change and appends its own comment (AGT-01); Undo never removes comments Ori wrote for assignment changes.

**UND-07 Undo never overwrites newer work.** Before applying, Undo checks that each thing the step changed is still as the step left it, and Redo that it is still as Undo left it. A part whose target has since changed (edited, renamed, moved, removed, or permanently deleted by anyone) is not applied and nothing is written over it; parts that still match are applied. The feedback names what was not reversed and why ("plan.md was renamed elsewhere and stays in old"). Redo reapplies only what that Undo reversed. A step none of whose parts can apply leaves the history with that message, so the next Undo reaches the step before it. There is no forced Undo. A failure to reach the service is not a conflict: nothing changes, the step keeps its place, and the user can retry (ASY-09).

**UND-08 Effects outside the workspace.** Undo and Redo reverse only workspace content. When a step also caused an outside effect, the Undo label or feedback says what remains:

- Start agent… and Message assignee…: Undo restores the previous assignee, but the session keeps existing and the handoff or message stays sent (AGT-04, AGT-11). A plugin command's writes are one Undo step; what it did outside Ori stays.
- A delivered reminder notification is not recalled (SCH-05).
- Block time…: Undo removes the link and any schedule it set, but the calendar event stays (SCH-10).
- Opening a URL or session and writing the system clipboard are not steps.
- Delete permanently is irreversible, explicitly confirmed (ORG-09), and earlier steps that need a deleted entry report it as permanently deleted under UND-07.

**UND-09 Undo and editors.** While an editor is open, its own text undo and redo act only within the draft and write nothing; the history's Undo and Redo are not text keys. Invoking them from the command bar, a menu, or command search with an inline editor open first resolves the editor as any command does (EDT-12): its commit becomes the latest step, which Undo then reverses. A document editor with unsaved changes is never altered by history: Undo and Redo of a step that changed its file are unavailable, with that reason, until it is saved or discarded. While a form or chooser is open, Undo and Redo are unavailable until it is saved or dismissed; a keyboard Undo pressed while a form's Save waits for the service runs once the form closes, and stays unavailable if the save fails.

**UND-10 Undo stays where the user is.** Undo and Redo never open another page or add navigation history, and they work after navigating away. Reversed or reapplied entries visible in the current page are revealed if folded (DIS-10) and focused (PLC-10); otherwise the feedback names them and where they are. When a step changes the opened item's path the page follows it (NAV-11); when Undo trashes the opened item the page leaves it as for any removal (ORG-07).

Background refresh never changes the undo history. Undo and Redo wait for this session's pending changes to finish (EDT-09) and revalidate their captured step on apply (INT-10).

## Client profiles

### TUI

- UND-05: Undo and Redo are offered in navigation mode and in the command bar with step labels; results show in the status line.

### Web

- UND-05: Undo and Redo are offered with step labels in the header menu and the search panel. The web client shows no Undo with feedback (PA-27).
- UND-09: Undo and Redo have shortcuts that work when no text field has focus; inside a text field the same keys are the browser's text undo.

### iOS

- UND-05: Undo and Redo are at the top of Home's and each page's `···` menu, named for their step, and shaking the phone opens an alert with Undo and, when there is one, Redo, as iOS does. Delete's notice offers Undo, and the notice after Undo or Redo offers the opposite command.
- UND-09: A shake while a text field has focus is the system's text undo; while a form or chooser sheet is open a shake does nothing.
