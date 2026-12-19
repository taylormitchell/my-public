# Realisation check

Each client is checked against the Rust screen tree it draws, not against another client's capture. `ori-view` builds the screen tree for a page (`core/ori-view/src/screen.rs`: components, variants, actions, keyed to rows), and a client realises it. The check compares what the client drew with that tree.

## Web

`scripts/realisation.ts` (a stage of `bun run test`; `bun scripts/realisation.ts [story...]` runs it alone) opens each story in `stories.json` on the look seed (`src/desktop/look-seed.ts`, served by `src/desktop/look-server.ts`) in web desktop (1280×900, `?design=on`) and web phone (390×844, touch), carries out the story's steps, and compares two lists of lines, one per component with its variants and action, ignoring nesting and order:

- what web drew in the page, read from the DOM stamps `data-component`, `data-variant` and `data-action` (set by `ScreenRow.tsx` from the tree's nodes, and by web itself for what it draws locally), with a standing chip's `place` measured from the render;
- the tree web published for the rows it drew (`window.__oriScreen`, set in `EntryList.tsx`), with quiet chips kept only in the hovered row.

A node the tree has and web did not draw (`-`), or one web drew that the tree does not have (`+`), fails. A difference has to repeat to count, since a render can miss its settle time on a loaded machine. A phone does not compare its page header (its top bar and Location sheet are not part of the page) or a chip's `place` (PA-44, PA-53).

## Stories

`stories.json` holds a few pages and interactions: the Today page with overdue chips, a todo page with every field set and its comments open, drafts (Escape, Enter's continuation, saving), a title edit in flight, a three-row selection, and Enter and `dd` in a query. Each story is a page and a list of `steps` (`Step` in `scripts/realisation.ts`): hover, expand, fold, add, edit, right-click, select, shift-click, keys, typing, and `hold`, which never answers writes to an API route so the story ends while they are in flight. Interaction stories write to the look seed, so a fresh look server runs each.

## Other clients

The macOS app and iOS are not checked yet; see `todos/strategy-keeping-oris-clients-consistent/realisation-check-for-the-macos-app-and-ios`. The macOS app reports what it draws with `ori-desktop --tree <file> --screen <file>` (a Rune element tree with `component:` markers and the tree it was given); iOS has no reporter now (its `ParityStories` UI suite was deleted, and so were the component locators that mapped the macOS app and iOS to components; `tide log` has both).

## Commands

`bun scripts/parity.ts --check` (`scripts/parity.test.ts`) is the command matrix: every command on every surface in every client, read from each client's dispatch code, failing on a gap with no entry in `../behavior/parity-exceptions.json`.
