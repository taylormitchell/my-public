# Commands, menus, choosers, and forms

This document owns the intent behind command naming, menus, forms, help, and the confirmation policy. Targets and availability are owned by [interaction-model.md](../foundations/interaction-model.md). `src/client/commands.ts` owns every command's name and keys, and `core/ori-view` decides what is available and why.

## Shared rules

**CMD-01 One name, one meaning.** A command has one name and one effect everywhere. A label may add the target ("Move 3 entries to…") but never renames the command, and a different effect is a different command.

**CMD-02 Contextual menus.** A menu lists only the commands available for what the user acted on, with Delete last. A command may be left out of a menu when it has a closer home, such as a todo's agent commands on its Assignee field, so long as command search and its key still reach it. A right-click on the words of a row's inline field opens the row's menu while the field is not focused, without focusing it or moving its caret; once the field is focused, a right-click opens its text menu (cut, copy, paste), and a left click always focuses it. Why: ORI-23, ORI-47, ORI-67, ORI-132, ORI-234.

**CMD-05 Forms.** A form edits a structured value and applies only on Save, so dismissing it with Escape discards. Forms are the one place Escape does not save; every other text field is an inline editor that saves on Escape ([editing.md](editing.md) EDT-04). A saved form is one undo step.

**CMD-07 Help.** Help is generated from the command table that every client also reads for labels, key hints, and key handling, so it cannot drift from the real bindings.

**CMD-08 Confirmations only for irreversible actions.** Ori does not ask "Are you sure?" before recoverable commands: every content change can be undone and Delete is recoverable from trash. Delete permanently, the one irreversible command, always asks and names its scope (ORG-09). A multi-key sequence is a binding, not a confirmation.

## Client profiles

### Web phone

- CMD-02, ORI-67, ORI-130: A row's action sheet answers what to do with this row right now. It never scrolls and ends where the thumb is; everything else sits under More.
- CMD-05, ORI-67: Choosers that need a search field fill the screen with the field pinned at the top, so results never hide behind the keyboard.
