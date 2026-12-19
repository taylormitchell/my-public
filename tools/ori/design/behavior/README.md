# Ori behavior catalogue

The source of truth for what Ori's clients do, in intent: the web on desktop and phones, and the native iOS and desktop apps. A contract here says why a rule exists or what the user should feel. A rule that a test can hold lives in a test (the Rust tests in `core/`, the random-session suite in `core/ori-host/tests/sessions.rs`), not here: no new contracts for rules a test can hold. [ARCHITECTURE.md](../../docs/ARCHITECTURE.md), [QUERIES.md](../../docs/QUERIES.md), [SCRIPTING.md](../../docs/SCRIPTING.md) and the other technical docs own implementation and link here for behavior. How to build from these docs and change them is in [../AGENTS.md](../AGENTS.md).

Ori is a thin layer over files and folders. [PRODUCT.md](../../docs/PRODUCT.md) states the principles every behavior follows from; where a contract disagrees with it, suspect the contract. Why: ORI-90, ORI-116.

## Precedence

1. The catalogue is the best current account of intended behavior, and it has errors. Where code disagrees, suspect the code first, but say so when a contract looks wrong. Missing code is never a reason to weaken a contract.
2. Each contract has one owning document. Elsewhere it is cited by ID. When two statements conflict, the owner wins.
3. Clients differ only where a `PA-nn:` comment in the code declares the platform reason (`grep -rn 'PA-[0-9]*:' src core`). Any other difference is a gap in one client.
4. Product decisions are Taylor's, recorded in the [decision log](decisions/README.md). Calls marked "Agent-selected" there are guesses; an ask from Taylor that contradicts one replaces it.

## Layers

| Layer | Where | What it says |
| --- | --- | --- |
| Principles | `foundations/`, `patterns/` | Invariants every feature and client keeps. They never name a client, a control's place, or a key. |
| Feature specs | `features/` | What each feature does, in client-neutral terms. |
| Client profiles | Each document's `## Client profiles` | How each client reaches the contracts: `### Web` (phone and desktop alike), `### Web desktop` (a fine pointer, at any window width), `### Web phone`, `### iOS` (the native iPhone app), `### macOS` (the native desktop app). |

A contract is a paragraph that starts with its bold ID and title, states current behavior in the present tense, and ends with `Why: <decision IDs>.` when a decision explains it. IDs look like `NAV-04`, platform adaptations `PA-18` (declared in code, not here), decisions `ORI-82` and `DEC-14`, open questions `OD-12`.

## Files

| File | Owns |
| --- | --- |
| [glossary.md](glossary.md) | Terms |
| [foundations/model.md](foundations/model.md) | Identity, classification, order, texts, sections, links, trash, settings (MOD) |
| [foundations/state-and-persistence.md](foundations/state-and-persistence.md) | State classes, shared disclosure, persistence, changes from elsewhere (ST) |
| [foundations/interaction-model.md](foundations/interaction-model.md) | Rows and hosts, focus, selection, activation, availability (INT) |
| [patterns/navigation.md](patterns/navigation.md) | Pages, Open, routes, Back, Reveal in folder, addresses (NAV) |
| [patterns/disclosure.md](patterns/disclosure.md) | Expansion, folds, previews, the metadata drawer (DIS) |
| [patterns/commands-and-choosers.md](patterns/commands-and-choosers.md) | Commands, menus, choosers, forms, command search (CMD) |
| [patterns/editing.md](patterns/editing.md) | Editors, commit, empty text, conflicts (EDT) |
| [patterns/placement-and-ranges.md](patterns/placement-and-ranges.md) | Insertion, reorder, move, indent, drag (PLC) |
| [patterns/undo-history.md](patterns/undo-history.md) | Undo and Redo (UND) |
| [patterns/async-and-recovery.md](patterns/async-and-recovery.md) | Predictions, feedback, failures, offline (ASY) |
| [patterns/presentation-and-accessibility.md](patterns/presentation-and-accessibility.md) | Glyphs, labels, chips, wrapping, accessibility (PRE) |
| [features/opened-views.md](features/opened-views.md) | Each type's page, header commands, row anatomy (VW) |
| [features/layouts.md](features/layouts.md) | Document, List, Cards, Icons; grouping; item display (LAY) |
| [features/text-items.md](features/text-items.md) | Texts, headings, inline item links (BLK) |
| [features/files.md](features/files.md) | Named files, previews, the document editor (FIL) |
| [features/creation.md](features/creation.md) | Creation, drafts, types, names (NEW) |
| [features/organizing-entries.md](features/organizing-entries.md) | Rename, delete, trash, restore (ORG) |
| [features/clipboard.md](features/clipboard.md) | Copy, cut, paste (CLP) |
| [features/links-and-symlinks.md](features/links-and-symlinks.md) | Symlinks, link entries, heading, URL and remote links (LNK) |
| [features/todos.md](features/todos.md) | Todo states, completion, fields, blocked, review (TDO) |
| [features/comments.md](features/comments.md) | Comments (COM) |
| [features/decisions.md](features/decisions.md) | Decisions: the file, answering, delivery, rows and page (DCN) |
| [features/scheduling-and-reminders.md](features/scheduling-and-reminders.md) | Schedules, repeats, reminders, calendar events (SCH) |
| [features/agents.md](features/agents.md) | Assignment, live state, sessions, review handoff (AGT) |
| [features/queries.md](features/queries.md) | Queries, manual order, groups, results (QRY) |
| [features/search-and-visibility.md](features/search-and-visibility.md) | Hidden, filtered, find in page, item search (VIS) |
| [features/workspace-and-local.md](features/workspace-and-local.md) | Workspace, destinations, settings, hosts (WSP) |
| [features/workspace-migrations.md](features/workspace-migrations.md) | Schema versions and upgrades (MIG) |
| [decisions/](decisions/README.md) | The decision log: Taylor's decisions (ORI), judgments (DEC), open questions (OD) |

Command names and keys are owned by `src/client/commands.ts`.
