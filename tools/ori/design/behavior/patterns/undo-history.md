# Undo and Redo history

This document owns the intent behind undo: what counts as a step and the limits around concurrent changes, editors, and effects outside the workspace. `core/ori-data/src/history.rs` holds reversal, and the property suite holds that Undo restores the tree and Redo puts it back.

## Shared rules

**UND-01 Scope.** Each client session has one undo history across every page. It holds only this session's changes and is never shared with another session, device, or client.

**UND-03 What history leaves alone.** Undo and Redo never reverse navigation, disclosure, focus, selection, the clipboards, or any change this session did not make, whether by another client, an agent, a script, sync, or an external editor. Schema migrations are never steps.

**UND-04 Step boundaries.** One user action is one step, however many items or fields it changes, and a command with consequences is undone with all of them. A command that partly fails records a step for exactly the parts that succeeded.

**UND-06 Reversal is exact.** Undo returns things to the state the step found them in, with the same identities, and never deletes permanently. Undoing an assignee change is itself an assignment change; Undo never removes comments Ori wrote for assignment changes.

**UND-07 Undo never overwrites newer work.** A part of a step whose target has changed since is left alone and named in the feedback, and the parts that still match are applied. There is no forced Undo. A failure to reach the service is not a conflict: nothing changes and the user can retry.

**UND-08 Effects outside the workspace.** Undo reverses only workspace content. When a step also caused an outside effect, such as a started agent session, a sent message, a delivered reminder, or a calendar event, the Undo label or feedback says what remains. Delete permanently is irreversible and explicitly confirmed (ORG-09).

**UND-09 Undo and editors.** While an editor is open, its own text undo acts only within the draft and the history's Undo is not a text key. A document editor with unsaved changes is never altered by history, and while a form or chooser is open Undo is unavailable until it is saved or dismissed.

**UND-10 Undo stays where the user is.** Undo and Redo never open another page or add navigation history, and they work after navigating away. Visible entries they change are revealed and focused; otherwise the feedback names them and where they are.
