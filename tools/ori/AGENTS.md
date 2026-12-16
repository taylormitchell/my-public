# Ori Contributor Context

Before changing Ori, however small the change, read
[docs/PRODUCT.md](docs/PRODUCT.md), the product's principles and smells, and
[glossary.md](design/behavior/glossary.md). The rest is an index: read a doc
when your change touches what it covers.

## Product and design

- [design/AGENTS.md](design/AGENTS.md): the behaviour catalogue and the design
  workbench, what each is the source of truth for, and how to look up a
  contract. Update the contracts a change affects in the same commit as the code.

## Technical docs

[ARCHITECTURE](docs/ARCHITECTURE.md), [SCRIPTING](docs/SCRIPTING.md),
[QUERIES](docs/QUERIES.md), [IOS](docs/IOS.md) (the native iOS client in
`src/ios`), the desktop app's [README](src/desktop/README.md) (`src/desktop`),
the Rust core's [README](core/README.md), and the other docs in `docs/` own
source, storage, runtime, API, query-language, and test details, and cite
behavior contracts by ID rather than restating them.

## Clients

Ori's maintained clients are web, the macOS desktop app, iOS and the CLI. A feature or fix is done when it works in each of them where it applies, not only in the client where it was noticed or is quickest to test. Prefer putting behaviour in the shared core (ori-view, ori-core) so every client gets it from one place; where a client needs its own code, such as a settings control or a widget, add it there too, or say plainly in the report which client is left and why. The TUI is paused since 2026-12-15 (Taylor no longer uses it): avoid new TUI work and don't extend it for new features; keep it building and fix it only when a shared change breaks it.

## Developer guidance

- [docs/CLIENTS.md](docs/CLIENTS.md): how to see a change in web, iOS, the
  macOS app and the TUI, and the scratch workspaces each uses.
- Tests: the full `bun run test` takes about 40 seconds and runs nightly, and
  failures get a follow-up. It runs `scripts/test.ts`: the Bun tests in shards,
  the typecheck, and the web journeys together, then the interaction benchmark
  on a quiet machine. When to run it yourself is in the shared agent
  instructions. The web client's Playwright journeys are in `src/web/e2e`
  (`bun run test:e2e:web`); each Playwright worker starts its own API server on
  a fresh sample workspace from `scripts/web-e2e-workspace.ts` and serves the
  production web build, so several runs can share a machine. For the TUI, follow
  [docs/TUI_TESTING.md](docs/TUI_TESTING.md).
- Imports: `core/` and `src/desktop/` are their own workspaces, so scripts there
  import Ori code as `@my/ori/...` (see `exports` in `package.json`), never
  `../../src/...`. `bun run --cwd tools/layout test` fails on a relative import
  that leaves its package; run it after adding files there.
- Changing `core/ori-view/src/screen.rs` (the screen tree): `bun run screen` runs the screen and
  selection tests, regenerates `src/client/screen-types.ts` and rebuilds the committed wasm.
  Web draws every row of a page's contents and its Comments section only from that tree, in every layout (`src/web/components/entries/ScreenRow.tsx` maps each part of an item or text row to React, `ScreenRows.tsx` draws the other rows and the Cards and Icons tiles, `useAction.ts` maps each action to a handler), on desktop and phone; there is no flag or second path. Creation drafts are rows of the tree too (`placement:draft`, ORI-217), drawn by `DraftRowView.tsx` with the field in the label's place while open; rows are keyed by `node.id ?? key`, so a draft and its entry are one element. Editors (text, rename, content) and the page header and drawer are drawn locally. iOS draws its item, text and heading rows, creation drafts (`DraftRowView` in `Creation.swift`), group headings, filtered rows, previews and the Comments heading from the tree (`src/ios/app/Sources/Ori/ScreenNode.swift`, `RowPress`), keyed by `node.id ?? key`.
- Latency: interactions should respond within 100 ms, so request work must
  scale with what it touches, never with the workspace; see "Interaction
  latency" in [ARCHITECTURE](docs/ARCHITECTURE.md). Tests fail when a request
  runs a full scan. When a change touches mutations, indexes, trash, history,
  or the client store's reloads, run `bun run bench:interactions` (under a
  minute) before and after. Interactive clients log per-minute
  input-to-next-frame summaries to `.ori/cache/interactions.log`, and
  event-loop stalls over a second and critical-path violations to
  `.ori/cache/stalls.log`, both device-local. Check them when a change might
  affect responsiveness.
