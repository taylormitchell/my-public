# Ori design

`design/` is Ori's Figma file plus its product spec, for agents building the real clients: the web app, the iOS app, and the native desktop app.

- [behavior/](behavior/README.md) is the source of truth for terms and behavior: what each thing is called, what users see and can do, and what happens when they do it.
- Ori web (`src/web`) is the reference for look and behaviour (ORI-171): the native desktop app follows it, and its desktop layout is where a settled design lands first. Tabs and panes show only under the design flag (`?design=on`, ORI-172).

## Building a client from this

1. Take behavior from `behavior/`. Find the contracts that govern the change (the README's file table, or search for the behavior's terms), and search each contract ID you find to see what depends on it.
2. Before making clients differ, look for a `PA-nn:` comment where the code makes the difference (`grep -rn 'PA-[0-9]*:' src core`). An undeclared difference is a gap in one client; declare a real platform difference with a `PA-nn:` comment at its branch, stating the platform reason. `bun scripts/parity.ts` shows which client lacks which command on which surface; record each missing cell that should stay in `behavior/parity-exceptions.json` as a PA id declared in code (an adaptation) or a todo (a known gap).
3. Take look and layout from Ori web; match it as you would match a Figma: spacing, density, hierarchy, and controls, drawn natively. Never copy its code. Where it is silent, follow the platform's conventions.
4. Web draws each page's rows from the Rust screen tree, and `bun run test` fails when what web drew differs from that tree on a story in `parity/stories.json` ([parity/README.md](parity/README.md)). The native clients draw from the same tree.
5. Use the [glossary's](behavior/glossary.md) terms in code, UI copy, and docs.
6. Code, tests, and technical docs are evidence of what exists, not of what is correct. Never edit a contract just to match the code, and never describe a missing capability as a deliberate limitation. When a contract, or an ask that conflicts with one doesn't make sense, name the conflict and propose to Taylor which should change.

## Changing the behavior docs

1. Write intent only: why a rule exists, what the user should feel. A rule a test can hold goes in a test (a Rust test in `core/`, or a rule of the random-session suite in `core/ori-host/tests/sessions.rs`), not in a contract: no new contracts for rules a test can hold. A rule every feature keeps goes in a principle (`foundations/`, `patterns/`); what a feature means goes in its feature document. A difference between clients goes in the code where it is made, as a `PA-nn:` comment.
2. Each contract has one owner. Change it there; elsewhere cite its ID and do not restate it.
3. Write contracts as current intent in the present tense, without quotes, dates, or history. End with `Why: <IDs>.` when a decision explains the rule.
4. Record each new decision of Taylor's in the [decision log](behavior/decisions/README.md): his exact words, the outcome, the contracts it changed, and a Superseded line on any older entry it replaces. Keep what a decision leaves unsettled in `decisions/open.md`.
5. Keep IDs stable. Never reuse or renumber one; a deleted contract leaves a gap.
6. Keys are owned by `src/client/commands.ts`. Name commands in contracts; do not copy key tables.
7. Run `bun test scripts/behavior-docs.test.ts` in `tools/ori`. It fails on client words or history outside Client profiles, unknown subsection names, and duplicate or dangling IDs (a cited `PA-nn` must be declared by a `PA-nn:` comment in the code).

Write in direct user-facing language about what the user sees, not implementation variables. Sentence-case headings, flat lists, no emojis, no em dashes, no hard-wrapped lines.

## The component catalogue

`workbench/components.json` is the catalogue of components the screen tree and web's `data-component` and `data-variant` stamps name (the workbench app that drew from it was retired on 2026-12-19). Keep it in step when a term or a contract ID changes: each component with `"web": true` is stamped on web elements under its kebab-case name, and `src/web/e2e/design.e2e.ts` fails when one is missing. `core/ori-view/src/screen.rs` fails when a component it emits is not in the file.
