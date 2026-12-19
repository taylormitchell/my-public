# Keeping Ori's clients consistent

Written 2026-12-06 for `tools/ori/todos/strategy-keeping-oris-clients-consistent`. Research and recommendation; nothing here is built. "Observed" means read in the code, docs, todos or a session transcript this session; "inferred" is my reading. Sources outside the repo marked **fetched** were read this session; the 2026-11-29 and 2026-12-01 drawer notes cover the rest of the prior art and are not re-fetched here.

The two gaps that prompted this: the native desktop app showed none of web's schedule chips on Today ("by Yesterday" overdue, "Yesterday" with a repeat marker), and it dropped a blank new item on Escape where web keeps it. Another agent fixed both (opencode://session/ses_db443c0c7ffeNSXBGAXqgzucX9, todo `…/bring-the-desktop-app-to-feature-and-design-parity-with-ori-web/desktop-schedule-chips-missing-on-today-and-escape-discards-a-blank-draft`); what it found is used below.

## Summary

**Diagnosis.** Ori already has the right architecture for consistency and most of the right checks. The gaps slipped through for four reasons, none of which is a missing description of the UI:

1. The checks that can see a native client run only on the Mac, by hand, and only report. Neither the command matrix, the component manifests nor the expect trees are in `bun run test`, and the desktop's own `cargo test` suite has no `test` script, so the nightly run never touches the native desktop app.
2. The stories are static scenes. Nothing drives an interaction (open a draft, press Escape) and reads the result, so a client that bypasses a shared rule on an input path is never exercised.
3. The expect trees record what is drawn and in what order, not where or whether it is visible. The chips were in the desktop's tree all along; they were drawn at the far edge of the column, out of the cropped screenshot.
4. Nothing records which client paths call which shared rule. `ori-view` has had the Escape rule (`exit_draft`) since phase V step 3; the desktop never called it, and no check noticed.

**Recommendation.** Keep one description of the UI, derived from the running clients, diffed against web, failing somewhere automatic. The expect trees are already that description's expectation side. Make them bite, in this order, each a small todo:

1. Run the native checks on the Mac after each app build and check their verdicts in, so a Linux test in `bun run test` fails on a diff or a stale verdict. Put the command matrix in `bun run test` today.
2. One step vocabulary for stories, interpreted by every client's harness, so a story is written once and can end an interaction (Escape on a blank draft) rather than only open a scene. Then add the interaction stories for the rules that have bitten: drafts, completion of a repeating todo, quick schedules.
3. Let trees carry what the eye sees: `presence` and `place` (added by the fix), plus whether a node is visible. Coarse relations, never pixels.
4. Add a "rules" axis to the parity report: for each shared rule in `ori-view` and `ori-store`, which client calls it, derived from code as the command handlers are. A client with its own copy of a rule is a gap with a todo.
5. Promote a tree for every story (9 of 23 have one) and finish tagging iOS and the desktop so "untagged" cells disappear.

**What not to build.** A spec-first UI description per screen with platform conditionals; an explorer that renders mocks from it; a shared renderer (json-render, DivKit); a component compiler (Mitosis); vercel-labs/ui; pixel diffs across clients; server-driven UI; more catalogues or a `when` language. Each adds a copy of something `ori-view`, web or the trees already own.

## 1. What exists, and how well each part works

| Layer | What it guarantees | Where it runs | Fails? | What it cannot see |
| --- | --- | --- | --- | --- |
| `ori-view`, `ori-store` (core/README.md) | Rows, chips, glyph state, commands and menus, placement, drafts, predictions, loads and the write guard are one Rust rule, verified by differentials of millions of cases when ported | Every client, in process or through wasm and UniFFI; `cargo test` nightly | Yes, for the rule itself | A client that does not call the rule (Escape); a client that draws the answer wrong (chips); anything the rules do not own: layout, forms, the shell |
| Command matrix (`scripts/parity.ts`, `design/parity/commands.md`) | Every command on every surface is handled, adapted (PA row) or a gap (todo), per client, from each client's dispatch code | Linux | Prints gaps; not in `bun run test` (observed: no `parity` in `scripts/test.ts` or `package.json` scripts) | Whether the handler does the right thing |
| Component manifests (`parity-components.ts`, `components.md`) | Which component and variant each client drew in each story | Web on Linux; macOS and iOS on the Mac, manifests checked in | Reports only (ORI-183) | Order, nesting, text, actions, position, visibility |
| Expect trees (`parity-trees.ts`, `design/parity/trees/`) | Components, variants, nesting and click actions per story, diffed against web's tree, iOS against its own | Same as manifests | Reports only; 9 of 23 stories have trees | Geometry, visibility, text, timing, gestures; interactions, since a story is a scene |
| Look pairs (`src/desktop/scripts/look-pairs.ts`, tree screenshots) | Web and the macOS app side by side for a person to look at | The Mac, by hand | Never; the README says screenshots "are never diffed" | Anything nobody looks at. A `chips` pair existed and the fixing agent found it had shown the gap |
| Behaviour catalogue (`design/behavior/`) | Terms, contracts with IDs, client profiles, the PA register, decisions | Read by agents; `behavior-docs.test.ts` lints the prose | The lint fails on prose faults, not on behaviour | Nothing executes a contract against a client. EDT-06 said what Escape does; the desktop did otherwise for a week |
| `parity-exceptions.json` and the `PA-nn:` comments in the code | The allowed-difference list, each entry citing a platform reason declared in code or a todo | Linux, with the matrix | Stale or invalid exceptions fail the matrix | Differences no check reports |
| Workbench (`design/workbench/`) | Web beside an HTML iPhone skin on one state, an inspector, docs editing | my-pc, for design iteration | Not a check | It is for deciding, not verifying; the 11-29 review recommended narrowing it |
| Client suites | Web Playwright journeys and TUI journeys (Linux, nightly); desktop `cargo test` (14 test files, the Mac, no `test` script, so not nightly); iOS UI suites (the Mac) | | Yes, within one client | Agreement between clients |

Observed strengths: the shared core removed whole classes of drift (the core README's "where clients disagreed" lists are the record), the command matrix is deterministic and already has "two legal moves" on a failure, and the trees found six desktop gaps on their first run (`drawer/2026-11-29-ui-expect-tests.md`, "The six gaps"). The desktop's tree for `todo-empty-inline` shows chips `kind:schedule` and `kind:overdue` present, which is exactly as far as the check reaches.

## 2. Why today's two gaps slipped through

**Chips** (observed in the fixing session's transcript, not reproduced here). `ori-view` gave Today's rows standing "by Yesterday" and "Yesterday" chips; the desktop drew them. A workaround for a Rune text input, with a comment that was wrong for the pinned Rune version, let the title field fill the row, so the chips sat at the right edge of the 720 px column instead of after the words, and Taylor's screenshot was cropped at 640 px. Every mechanical check passed: the matrix has no cell for a chip, the manifests and trees record presence and kind, and a `kind:overdue` chip was present. The one artefact that showed it was a look-pair screenshot, which nothing diffs and nobody looked at. The fix added a `today-chips` story, a `presence:standing|quiet` variant and a `place:after-label|apart` variant measured from the end of the title text.

**Escape** (observed). `ori-view`'s `exit_draft` has carried EDT-06 since step 3, with a per-client `Policy` (`keeps_empty_line_on_leave`, `flat`); web and the TUI call it. The desktop's `commit_field` (`src/desktop/src/outline.rs`) discarded a blank draft on blur on its own, and Escape blurs, so the shared rule was never consulted. The matrix did not see it because `item.create` is handled; the trees did not because no story presses Escape; the catalogue stated the rule and nothing ran it. The fix routes blur and Escape through `exit_draft` and adds a desktop test. The fixing agent also noted that iOS keeps its own blank-draft guard and that PA-08's reason (software keyboards lack Escape) does not explain why iOS discards a blank on leave while web phone keeps it; that is an open decision below.

Common to both: the desktop is a 10,400-line hand port of web (observed, `wc -l src/desktop/src/*.rs`), built by agents who had the docs, the trees and web to read, and nothing failed when they diverged. Reading is not a check. The 11-29 parity research already named the principle: "Completeness is enforced by a build or a test, not by review", and "cells are filled by evidence from the running client". The native cells are filled by evidence only when someone runs the Mac scripts, and the result is a report.

## 3. Prior art, and what fits a single developer with agents

**vercel-labs/ui** (fetched: [README](https://github.com/vercel-labs/ui)). "A library of behaviors for agents to build and drive the next generation of user interfaces": keyboard navigation, focus, selection, dismissal, popups, drag and drop and their ARIA in `@ui-sdk/core`, with adapters for React, Vue, Svelte, Solid, Web Components and Angular, in beta. It is platform-agnostic across web frameworks only; there is no Swift, Rust or terminal target. Its role, behaviour primitives shared by several renderers, is the role `ori-view` already plays for Ori across three UI technologies. Not relevant to Ori's problem; relevant only if Ori web's own focus and popup code were the pain, which it is not.

**json-render** (fetched: [README](https://github.com/vercel-labs/json-render)). "A framework for generative UI": JSON specs constrained to a catalog of components and actions, rendered by React, Vue, Svelte, Solid, React Native, Ink and a Swift package. This is the "shared UI description the clients render" option the 11-29 review called overbuilding. The catalog is the lowest common denominator of what every renderer can draw; Ori's rows are an outliner with inline editing, hover clusters, drags and a gutter, which fit a catalog badly, and every tweak crosses the catalog, the spec and each renderer.

**DivKit** (fetched: [about](https://divkit.tech/en/doc/overview/concepts/about.html)) and **Airbnb's Ghost Platform** (fetched: [deep dive](https://medium.com/airbnb-engineering/a-deep-dive-into-airbnbs-server-driven-ui-system-842244c5f5)). Server-driven UI: the server sends sections, screens and layouts per form factor, and native "section components" on each platform render them. Airbnb's stated motivations are that "each client has to maintain parity with each other" and that "mobile has a versioning problem". The second does not apply to Ori: every client builds from main and the Mac installs itself. The first is Ori's problem, and GP's answer is instructive: content and meaning move to one place, while each platform still hand-builds its section components. Ori's `ori-view` rows are that one place, and the native row drawers are the section components. GP's `LayoutsPerFormFactor` is the form-factor split the 11-29 review proposed for client profiles. There is nothing to adopt beyond what is there.

**Crux** (fetched: [overview](https://redbadger.github.io/crux/overview.html)). A Rust Core holding behaviour and state, native Shells for presentation and effects, managed side-effects the Core describes as data and the Shell performs, typed messages generated for each language so "breaking changes in the core will result in build failures in the Shell". `ori-view` plus the sans-IO `ori-store` is this pattern; the typed boundary exists for iOS (UniFFI) and the wasm `.d.ts`, and the desktop links the crate directly. What Crux adds that Ori lacks is the discipline that the Shell is "as thin as it can be": the desktop's blank-draft guard was Shell code doing Core work.

**1Password 8** (fetched: [the story so far](https://blog.1password.com/1password-8-the-story-so-far/)). A Rust Core "stopping just short of the user interface", three UI technologies (web, SwiftUI, Android views), "view models" so that changing the sidebar's grouping "required no frontend changes at all", a component library matched across frontends and the design system, and feature teams that move every app together. They cut the SwiftUI Mac app because two desktop UIs cost too much, and still hand-built each frontend. The lessons are already Ori's: view models are the lever, the number of UI technologies is the cost, and consistency came from process plus Core, never from a UI description.

**Mitosis** (fetched: [overview](https://mitosis.builder.io/docs/overview/)). Compiles a static JSX subset to Angular, React, Qwik, Vue, Svelte, Solid and React Native. Web frameworks only; no Swift, Rust or OpenTUI. Irrelevant.

**Reflex, Ably, Kotlin expect/actual, MDN compat data, FeatureParity** (`drawer/2026-11-29-parity-schema.md`). Reflex is the closest to what is missing now: "share the test, not the code", one behaviour test run against each native app over a screen node of `name`, `state`, `actions`. Ori's trees are the `state` node; what is missing is driving `actions` through a shared script.

**Snapshot and approval testing, Playwright aria snapshots, Compose semantics, swift-snapshot-testing, cross-platform oracles** (`drawer/2026-11-29-ui-expect-tests.md`). Text over image for anything cross-platform; the semantic tree over the DOM; the browser as oracle with a tolerance; X-PERT's relative alignment relations instead of coordinates, which is the shape the fix's `place` variant took. Image diffs pin a simulator, a font and a display scale, and would not have caught Escape at all.

**Model-based testing** (`drawer/2026-12-01-flicker-testing.md`). The rows-sequence invariant is a model-based check within one client. Across clients, the model is web's tree after the same scripted steps, which is Reflex again.

**Design tokens** (11-29 review, "Look"). Worth a small file when look drift is the complaint. It is not what bit here: the desktop's density and colours already match web; the chips were misplaced by a layout workaround, which tokens would not reach.

What fits Taylor's situation, taking these together: agents do well when a check fails with a precise work order, and badly when asked to read docs and stay consistent. The Rust core removes the drift it owns. The remaining drift is in drawing, in input paths and in the shell, and the checks that see those exist but do not run or fail. So the leverage is in the harness, not in a new artefact.

## 4. Taylor's idea: a platform-agnostic UI description

The idea: one file per screen with per-platform conditionals (or separate files where platforms differ a lot), an explorer rendering web, desktop and iOS mocks from it, and he notes it is only a source of truth if the apps are tested against it, and it does not cover behaviour.

Assessment:

- **Ori already has the description, in two halves, each tested against the apps.** Content and meaning are `ori-view`'s answers: which rows, which chips with which text and whether they stand or stay quiet, which commands with which labels and availability, where a draft goes and what Escape does. Arrangement is each client's expect tree: the components, their variants, their nesting and what a click does, in one text format, promoted from web. Together they say what a screen shows and offers on each platform. Platform differences are the PA rows, applied as masks. A third, spec-first file would restate these.
- **The conditionals already exist as data.** `Client` in `ori-view` (`platform`, `input`, `forms`, and the rest) is the per-platform conditional for everything `ori-view` owns, and the PA register is it for everything else. A spec file's `if ios` would duplicate both.
- **Mocks are the costly kind of source.** The 11-29 review found the workbench's iPhone skin, an HTML copy drawn from screenshots, "the costliest kind of mock to keep honest", and recommended that stills be generated from real clients and never kept as the spec. An explorer rendering mocks from a spec is that skin generalised. The honest renders already exist: the tree runner saves a screenshot of each client's real render beside its tree, and `look-pairs.ts` pairs web with the macOS app.
- **He is right about the two limits**, and they decide it. A description nobody tests against is documentation, and Ori has that in the catalogue; a description that is tested against the apps is an expect tree, and Ori has that too. Behaviour stays in `ori-view`. So the idea's useful content is "test the apps against one description", which is the recommendation below, applied to the description that exists.
- **"Mapping actions to surfaces plus enough stories covers most of it."** Yes, observed: the matrix covers reach, the trees cover what is drawn, and the stories choose what gets covered. Today's gaps were a story that did not exist (Escape) and a dimension the trees did not carry (position). Both are additions to the existing machinery.

## 5. Recommendation in detail

The principle: one description of each screen per form factor, derived from the running clients, diffed against web, failing somewhere automatic, with every allowed difference citing a PA row or a todo. Everything below serves that.

### 5.1 Make the native checks run and fail

Observed constraints: the Mac is intermittent (`tools/infra/hosts.yml`), nightly checks must not need it, and the Mac already builds and installs the desktop app on every landing (`src/desktop/package.json` auto-apply, `build-app.sh`), so there is a Mac-side hook after every relevant change.

- On the Mac, after `build-app.sh` builds (or on a Mac launchd timer when the Mac is awake), run `cargo test --release --tests` in `src/desktop` and `parity-trees.ts` for every story with a tree, for the macOS app and web desktop, and write one checked-in verdict file, say `design/parity/report.json`: per client and story, `ok`, `diff` (with the unified diff), or `error`, with the commit it ran against and the time. iOS's ParityStories can join on the same timer, less often.
- On Linux, one Bun test in `bun run test` reads the verdict file and fails on any `diff` or `error`, and fails on a verdict older than the newest change to `src/desktop`, `core/ori-view` or `src/web` by more than a day. This is the pattern the iOS drawn manifests already use (run on the Mac, check in, read anywhere), and the flicker note considered and deferred for frame logs. For trees it is the smallest route to a failing check.
- Put `scripts/parity.ts` in `bun run test` now; it runs on Linux and already fails on a stale or invalid exception. Add the components and trees for web desktop and web phone, which also run on Linux.
- The two legal moves stay: fix the client, or record a PA row or a todo in `parity-exceptions.json` as a mask.

### 5.2 One step vocabulary, interpreted by each client

Observed: `stories.json` already has a small vocabulary for web (`hover`, `expand`, `fold`, `shiftClick`, `openComments`, `keys`, `type`, `rightClick`, `select`, `toast`), but the desktop runs a named `scene` hand-coded in `src/desktop/src/app.rs` and iOS runs steps hand-coded per story in `ParityStories.swift`. Every new story costs a Rust scene and a Swift case, which is why only 9 stories have trees and none ends an interaction.

- Give the desktop's `--tree` runner and `ParityStories` an interpreter for the same steps, mapped to each client's own input: `keys` to Rune key events, `rightClick` to a context menu or long press, `hover` to a pointer move or nothing on touch. The web interpreter in `parity-lib.ts` is the model. Replace the hand-coded scenes as stories are touched.
- Then add stories that end an interaction and print the tree after the last step: `draft-escape` (Add, Escape; expect a blank text), `draft-enter-enter-escape` (EDT-06's "leaves a blank line"), `complete-repeating` (the pending row, ASY-02), `quick-schedule-next-week` (ORI-190), `drag-selected-run` (ORI-188). Each is one of the rules that has already bitten or been decided this fortnight.
- This is Reflex's "share the test, not the code" at Ori's scale: one script per story, no shared test framework.

### 5.3 Trees carry what the eye sees

- Keep the fix's `presence` and `place` variants. Add `visible` (drawn but hidden, as web's quiet chips are in the DOM with zero opacity, against not drawn at all), so a tree says whether a person sees the node in that state.
- Keep geometry to relations the reader can check by eye: "after the label", "in the gutter", "at the row's end". X-PERT's lesson (ui-expect-tests note) is that coordinates across engines are noise and relations are signal. Do not add pixel positions or sizes to the trees.
- Hover states are stories: a story that hovers a row shows the quiet cluster. `errands` already hovers "Renew the permit" and has no tree; promote it.

### 5.4 A "rules" axis in the parity report

The matrix joins the command catalogue with each client's handlers. Do the same for the shared rules:

- A small table in `scripts/parity.ts` of each shared rule and the symbol each client must call: `draft` with `exit` (the web's `exitDraft`, the TUI's, the desktop's new `exit_field`, iOS's `OriComposer`), `predict`, `placement`, `commands`, `item_chips` through `rows`, `quick_schedule`. Report `yes` from a grep of the client's dispatch code, as the desktop `HANDLES` check is done, `gap` with a todo, or `A` with a PA row.
- A client that keeps its own copy of a rule is a gap, even when the copy agrees today. iOS's blank-draft guard is the first entry.
- Cheap, deterministic, Linux. It would have shown the Escape gap as a red cell the day step 3 landed.

### 5.5 Finish the coverage that exists

- Promote a tree for all 23 stories from web; mask the known adaptations; file the diffs as desktop and iOS todos as the two earlier rounds did (`desktop-gaps-from-the-todo-empty-inline-expect-tree`, `desktop-gaps-from-the-new-parity-stories`, both done).
- Tag the iOS and desktop components still `untagged` in `components.md` (Page, Gutter, Label, Contents and the rest on iOS; Main area, Focus, Action target, Favourites on the desktop), so a missing component reads as missing.
- Keep `tests/keys.rs` and the desktop's `HANDLES` check as they are.

### 5.6 Process

- A change that lands in web and reaches something a story shows must either land in the desktop too or add a mask with a todo; the failing tree is what enforces it, and the agent making the web change is the one to do it. Write that one line in `design/AGENTS.md` once 5.1 exists, so the rule has teeth before it has prose.
- Taylor's review is the tree diffs and the paired screenshots on a todo, not the apps themselves. The fixing agent produced exactly that artefact (web beside the macOS app on `today-chips`); make it the standard attachment.

### Decisions for Taylor

1. **Blank draft on leave.** The desktop now matches web on Escape. iOS discards a blank draft on any leave; web phone keeps it; PA-08's reason (software keyboards lack Escape) explains the web's choice but not iOS's. Either unify on "every exit keeps a blank text" and retire PA-08's phone half, or add a PA row saying why iOS differs. Recommended: unify; the difference has no platform reason.
2. **Verdicts checked in from the Mac** (5.1) means commits from the Mac's job land through Tide and my-sync. Fine for small JSON, as the iOS manifests are; say yes or pick a Mac-only location that a Linux check can read over SSH when the Mac is up.
3. **Native tabs always on.** `close-the-look-differences-found-on-real-data` left "decide with Taylor whether native keeps tabs always on" open; it is a PA-54 line either way.

## 7. Taylor's follow-up: a Rust-owned, executable UI representation

Added 2026-12-06 after Taylor's voice follow-up. He proposes extending the Rust client layer until it owns shared client state and its transitions, the action implementations, and a platform-agnostic structure of each screen with typed action bindings, parameterised by platform and forked per platform where a screen is genuinely different. Each client renders that structure through wasm or the native bridge, so platform code mostly maps nodes to widgets. He asks whether the Rust output could also be the expected semantic structure a client's rendering is compared with, instead of web's captured output, and whether tight derivation removes the need for parity tests.

This is not the spec-first document section 4 argues against. A hand-written description is true only when tested; a structure the clients render from is true by construction for whatever it covers. It is the direction `ori-view` has been taking since phase V, carried further up the stack, and it is the direction the 11-29 review's "How far shared Rust takes this" stopped short of. The fair assessment is about where to stop.

**The Vercel library.** Taylor's description (define the UI abstractly, then any framework implements it per the spec) matches **vercel-labs/ui**, the UI SDK (fetched, README): `definePrimitive` declares a primitive's `state`, `api` (its actions) and `slots` (parts with attributes, presence conditions and handlers), and `createParts` renders the same parts in React, Vue, Svelte, Solid, Web Components or Angular, "the parts are the same in every one". That is the shape he is proposing, in TypeScript for web frameworks only. The other candidate, **json-render**, is a JSON spec rendered against a component catalog, with a Swift package; it is closer to "structure as data" but is built for AI-generated screens, not for one app's source of truth. The UI SDK's state, api and slots triple is the useful model: Ori's Rust version would be state plus events plus a tree with action bindings.

**Where the boundary sits today** (observed). `ori-view` answers, per call: the rows of a page (eighteen row kinds, from `TextItem` and `Item` to `Field`, `Ghost`, `Preview`, `CommentsHeading`), each item row's chips with `standing`, `repeat` and an action, the field block, the commands and menus for a target (ids, labels, availability, submenus, the phone sheet), placement for every arrangement and drop, the draft rules for every creation event, predictions, and the quick-schedule and date rules. `ori-store` owns what is loaded and when to reload. The clients own: UI state (cursor and focus, selection, expanded and folded sets, zoom, open sheets, panes and tabs), which they pass back as row options; the run of each command (web's `ACTIONS` map, 67 entries with 36 form kinds described as data; the desktop's `run_command` arms; iOS handlers), that is, which routes to call and what to focus afterwards; the composition of everything above the rows (page header and drawer, toolbar, breadcrumbs, sidebar, tabs, toasts, sheets); the mapping from input to command ids (one shared key table); text editing itself (caret, IME, text selection); and look. The desktop's `page::Kind` is a hand mirror of `ori-view`'s `Row`, and its `component_tag` and web's `data-component` stamps are hand mirrors of the component tree. Those mirrors are exactly where today's drift lives.

**What the proposal adds, in three steps of increasing cost.**

1. *Shared UI state and transitions.* Cursor, selection, disclosure, zoom and which row is being edited become a Rust state machine: `apply(event)` then `rows(state)`. Web's `EntryList`, the desktop's `selection.rs` and `outline.rs` and iOS's selection code each implement today. Cost: moderate; the rules are already specified by contract and the desktop's selection tests exist to port. Text editing internals stay in the client; the shared state holds only which row is edited and the committed text, as the draft events already do.
2. *Action implementations as effects.* `run(command, targets, client)` returns effects: the route calls with their bodies, the prediction, where focus lands, a form to open, a toast. Clients perform them. This is Crux's managed effects and 1Password's view models. Four run maps become one, and with a generated `CommandId` enum an unhandled effect kind is a build error in each client, which is the parity schema's "exhaustive by type" end state. Cost: moderate; `predict`, `placement` and `creation` already return most of each request's body, so this is mostly moving the glue.
3. *Screen structure with action bindings.* `screen(state, client)` returns a tree of nodes, each a component id from `components.json` with variants, children and the command or UI verb a press runs, covering the page (header, drawer, rows with gutter and hover cluster, comments) and the menus and sheets as data; the shell (sidebar, tabs, panes, toolbar) stays per client or comes last. Clients map node kinds to widgets. The `Client` struct is the platform parameter; a forked screen is a node kind only one client draws, listed like a PA row. Cost: high for web, which would re-render its row and header components from the tree; low for the desktop, which already draws from `Row` in Rust and would delete `page::Kind` and `component_tag`; medium for iOS.

**Could the Rust tree be the expected structure?** Yes, and it is a better oracle than web for what it covers. Today web is the reference and can itself be wrong; the trees found desktop gaps, never web's. With the tree as input, a client's rendered tree should equal the input modulo the platform mapping, so the comparison stops asking "do the clients agree" and asks "did this client realise the tree": every node drawn, bound to the right action, visible, placed in relation to its siblings. That check is per client, needs no web run, and its masks are the forks and PA rows. It would have caught Escape at step 1 (one state machine, one rule) and the chips at step 3 only if the tree carries `visible` and `place`, which is why section 5.3 still stands.

**Does tight derivation remove the parity tests?** It shrinks and relocates them.

- Gone: cross-client agreement on rows, chips, menus, drafts, selection and action wiring, because there is one implementation. The command matrix becomes a compiler check.
- Moved into Rust unit tests, cheap and nightly on Linux: every UI-state rule (INT, DIS, NEW, EDT, PLC), the rows-sequence invariant, and `screen` output per story as an expect test.
- Still needed per client, on its own platform: a realisation check (tree in against tree drawn, with visibility and placement relations), since a mapping can drop a node, bind the wrong handler or draw it off-screen; look pairs for a person; the client's own journeys for text editing, gestures, drag, timing and flicker, which the tree cannot describe; and anything deliberately forked.
- Unchanged: the native checks still run on the Mac, so section 5.1's verdict file is needed either way.

**Reasons for exploring it.** Ori is one developer with agents building four clients in three UI technologies; every rule that lives once is a rule an agent cannot get wrong in one client. The desktop already proves the shape: it links `ori-view` directly, draws from `Row`, and the 11-29 review found that about two thirds of its gap list vanished once `commands` moved into Rust. Steps 1 and 2 are the natural continuation of phase V and would be done anyway over time. 1Password's experience ("we changed the grouping in the Core and our frontends updated automatically") is this at step 2.

**Reasons against, or for stopping early.** Step 3 pulls towards the lowest common denominator: the hover cluster, iOS's context menus and swipes, Rune's tabs and the web's contenteditable all need either `Client` parameters or forks, and each fork is a local return of drift. Web is the largest client and would be rewritten last, so the two clients Taylor uses most (web and the phone) benefit last. Hover, pointer position and caret must stay local or every mouse move crosses the bridge. The 11-29 review's warning about "layout from Rust" holds for geometry: the tree should say structure and relations, never sizes. And the oracle moving into Rust means the design iterates in Rust; the workbench's fast loop on web is lost unless web renders from the tree too.

**A bounded experiment, if Taylor wants one.** In a Tide fork, with the desktop as the only consumer, since it is Rust and already draws from `Row`:

1. Add `screen(options, client)` to `ori-view` for the page region only (header, drawer, rows with gutter, hover cluster and chips, comments), returning the node shape the expect trees already print.
2. Have the desktop draw the page from it, deleting `page::Kind`, `component_tag` and the row composition in `view.rs` that it replaces; the `--tree` runner then reports what Rune drew against what `screen` said.
3. Move cursor and selection into a Rust state machine driven by events, with the desktop's `selection.rs` as its consumer and its existing selection test as the acceptance test.
4. Measure: lines deleted from the desktop; whether the `today-chips`, `todo-empty-inline` and `view-texts` trees match `screen`'s output with only PA masks; page build time against the 300 ms the desktop spends on `drawer` today; and how many `Client` parameters and forks the page needed.
5. Decide after that: if the desktop's page came out smaller and the trees match, plan web's row components on the tree and step 2's effects; if the fork count or the parameter count grew past a handful, stop at steps 1 and 2 and keep the trees as the cross-client check.

About a week of agent time, no web or iOS change, and reversible.

The experiment ran on 2026-12-06; results and recommendation: [rust-screen-experiment.md](rust-screen-experiment.md).

## 6. What not to build, and why

- **A spec-first UI description per screen**, with or without per-platform conditionals. It would be the third statement of what `ori-view` answers and the trees record, true only when tested, and tested only by becoming a tree.
- **An explorer rendering mocks from a spec.** Mocks drift from the apps and cost the most to keep honest. The real clients' screenshots beside their trees are the honest renders, and the workbench is for deciding a design, not verifying it.
- **A shared renderer or catalog-render layer** (json-render, DivKit, server-driven UI). It drops the UI to what every platform can draw and routes every tweak through a catalog, a spec and three renderers; the release-cadence problem it solves does not exist here.
- **Cross-framework component compilers** (Mitosis) and **web behaviour libraries** (vercel-labs/ui). Web-only; Ori's three technologies are React, Rune and SwiftUI.
- **Pixel or image diffs across clients.** Font, scale and simulator pinning; blind to behaviour; the trees with `place` and `visible` cover the cases that matter.
- **More catalogues**, a `when`-clause language, versions or partial flags in the matrix, a cross-client Storybook. The 11-29 research's "What to skip" stands.
- **Design tokens now.** Keep the idea for when look drift, not layout or behaviour, is the complaint.
- **A behaviour-catalogue checklist or verification log kept by hand.** The 11-29 review cut these; the report file in 5.1 is the machine-written replacement.
