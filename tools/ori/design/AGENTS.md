# Ori design

`design/` is Ori's Figma file plus its product spec, for agents building the real clients: the web app, the TUI, the iOS app, and the native desktop app.

- [behavior/](behavior/README.md) is the source of truth for terms and behavior: what each thing is called, what users see and can do, and what happens when they do it.
- Ori web (`src/web`) is the reference for look and behaviour (ORI-171): the native desktop app follows it, and its desktop layout is where a settled design lands first. Tabs and panes show only under the design flag (`?design=on`, ORI-172).
- [workbench/](workbench/README.md) is for iterating on designs and comparing platforms: skins of the macOS app, Ori web desktop, Ori web phone and the iOS app side by side, all drawn from the Rust screen tree over one shared workspace and UI state, with an overlay that labels each element with its component and links to its glossary term and contracts. It runs at https://workbench.taylors.tech/.

## Building a client from this

1. Take behavior from `behavior/`. Find the contracts that govern the change (the README's file table, or search for the behavior's terms), and search each contract ID you find to see what depends on it.
2. Before making clients differ, look for a `PA-nn:` comment where the code makes the difference (`grep -rn 'PA-[0-9]*:' src core`). An undeclared difference is a gap in one client; declare a real platform difference with a `PA-nn:` comment at its branch, stating the platform reason. [parity/commands.md](parity/commands.md) shows which client lacks which command on which surface; regenerate it with `bun scripts/parity.ts`, and record each missing cell that should stay in `behavior/parity-exceptions.json` as a PA id declared in code (an adaptation) or a todo (a known gap).
3. Take look and layout from Ori web, and from the workbench for designs web has not taken yet; match them as you would match a Figma: spacing, density, hierarchy, and controls, drawn natively. Never copy their code. Parts of it are faked (agent states, some chips, commands that only show a toast), and its feel may be incomplete, so where it is silent, follow the platform's conventions.
4. A web change that reaches something a story shows (`parity/stories.json`) lands in the native desktop app too, or adds a mask with a todo in `behavior/parity-exceptions.json`. `bun run test` enforces it: it fails when a web tree no longer matches its expected tree, and on any unmasked diff in the Mac's verdict, `parity/report.json` ([parity/README.md](parity/README.md)).
5. Use the [glossary's](behavior/glossary.md) terms in code, UI copy, and docs.
6. Code, tests, and technical docs are evidence of what exists, not of what is correct. Never edit a contract just to match the code, and never describe a missing capability as a deliberate limitation. When a contract, the workbench, or an ask that conflicts with one doesn't make sense, name the conflict and propose to Taylor which should change.

## Changing the behavior docs

1. Write intent only: why a rule exists, what the user should feel. A rule a test can hold goes in a test (a Rust test in `core/`, or a rule of the random-session suite in `core/ori-host/tests/sessions.rs`), not in a contract: no new contracts for rules a test can hold. A rule every feature keeps goes in a principle (`foundations/`, `patterns/`); what a feature means goes in its feature document. A difference between clients goes in the code where it is made, as a `PA-nn:` comment.
2. Each contract has one owner. Change it there; elsewhere cite its ID and do not restate it.
3. Write contracts as current intent in the present tense, without quotes, dates, or history. End with `Why: <IDs>.` when a decision explains the rule.
4. Record each new decision of Taylor's in the [decision log](behavior/decisions/README.md): his exact words, the outcome, the contracts it changed, and a Superseded line on any older entry it replaces. Keep what a decision leaves unsettled in `decisions/open.md`.
5. Keep IDs stable. Never reuse or renumber one; a deleted contract leaves a gap.
6. Keys are owned by `src/client/commands.ts`. Name commands in contracts; do not copy key tables.
7. Run `bun test scripts/behavior-docs.test.ts` in `tools/ori`. It fails on client words or history outside Client profiles, unknown subsection names, and duplicate or dangling IDs (a cited `PA-nn` must be declared by a `PA-nn:` comment in the code).

Write in direct user-facing language about what the user sees, not implementation variables. Sentence-case headings, flat lists, no emojis, no em dashes, no hard-wrapped lines.

## The workbench

The workbench is a pared-down sketch that agents maintain for Taylor's design iteration; it is not product code. It reads and writes `behavior/` directly, so a Save in its Docs panel edits the real docs. Keep `workbench/components.json`, the component catalogue, in step when a term or a contract ID changes, and keep web's `data-component` and `data-variant` attributes in step with it: each component with `"web": true` is stamped on web elements under its kebab-case name, and `src/web/e2e/design.e2e.ts` fails when one is missing. The native clients' locators are in the same file; [parity/](parity/README.md) checks which client draws which component (ORI-183). When Taylor settles a design in the workbench, record the decision, update the contracts and the glossary, and apply it to Ori web, so the native clients can follow.
