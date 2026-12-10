# Ori design workbench: platform skins over one Rust core

The workbench where Taylor designs Ori across platforms with an agent. How agents use it when building a real client is in [../AGENTS.md](../AGENTS.md). One page shows any combination of four skins side by side: the macOS app, Ori web desktop, Ori web phone and the iOS app. Each skin is a web rendering of that platform's look and layout. All four draw the same sample workspace from the same Rust core, so a press in one skin changes the others within a second. A docs panel renders and edits Ori's behavior docs in [../behavior](../behavior/README.md) in place. What's settled here is recorded in the behavior docs and applied to Ori web, which the native apps follow.

- URL: https://workbench.taylors.tech/ (tailnet only, like every `*.taylors.tech` app; my-server hosts it as the app-server app `workbench`)
- API: `api.ts`, the app's handler. It seeds a throwaway sample workspace in `$TMPDIR/ori-workbench/my` when it starts and on Reset, runs one Ori engine on it and serves Ori's API under `/api/workbench/` and the workbench's own API under `/api/workbench/wb/`. Agent sessions on two todos are faked in the engine's answers, so their glyphs show an agent's state in every skin. "Reset data" reseeds.
- Static: `stage.ts` gathers `public/`, `components.json`, the committed `ori-view` wasm and Ori web's built stylesheet (`web.css`, taken from Ori's own `dist/web` when it is current, else built into `tools/ori/.e2e/workbench-web`) into `dist/`. The page's own files are fetched by relative path; the API is the one constant `API` in `public/core.js`.
- Docs Save writes `../behavior/` in the checkout the handler runs from. On my-server that is the live repo, so a Save there is committed by my-sync like any edit.

## How it works

- `public/core.js` is the one client core in the page: the wasm `View` loads pages from the engine, and one shared UI state holds the page, history, expanded rows, folded sections, revealed filtered rows, metadata drawers, the row cursor and the open row menu. It asks `View.screen` for the page's rows and screen tree once per input kind: `pointer` (platform desktop) for the macOS and web desktop skins, `touch` (platform ios) for web phone and iOS.
- A skin is a module in `public/skins/` with a size, an input kind, CSS and a part map from the tree's component ids to markup. It draws the tree and nothing else. `skin.html` and `skin.js` load one skin in an iframe at the platform's size (macOS 1100x720, web desktop 1280x900, phones 390x844), scaled to fit the page. The web skins draw over Ori web's real built CSS, with its hover and pointer media rules forced to the skin's input kind.
- A press in any skin sends the node's typed `Action` (`src/client/screen-types.ts`) to `dispatch` in `core.js` once. Data changes (complete) go to the engine, UI changes to the shared state, and every skin redraws; data changes from anywhere also arrive through the engine's change cursor. Wired actions: `complete-todo`, `open-item`, `expand`, `fold-section`, `collapse-group`, `reveal-filtered`, `toggle-metadata` and `row-menu` (a list of the core's `commands`, from the drag handle or a right click; `Open` runs, the others say they are not wired). Other actions (editing, adding, chips, comments) show a note.
- **Components overlay**: the Components button, or holding Option, outlines every element that carries `data-component` and labels it with the component id, coloured per component across all skins from `components.json`. Click a label to open the component in the docs panel: definition, glossary term, platform adaptations, governing contracts and mentions in the behavior docs.
- **Docs**: the Docs button opens the panel; the Docs tab renders every Markdown file in `../behavior/` and Save (or Cmd/Ctrl-S) writes the real file through `POST /wb/docs/save`.
- **Pages**: the page picker switches the shared page for all skins; pressing a row's Open control, label or glyph opens it too, and the phone skins' back arrows go back.
- Skins on or off persist in the browser's local storage.

## Gaps, per skin

What each skin cannot match, also shown under its frame.

- **macOS app**: native menus, window chrome, the system font's exact metrics, text editing (caret, IME) and the Rune renderer's anti-aliasing. Sidebar, tab strip and toolbar are static sketches; only the page region follows the app. Hover shows the gutter, quiet chips and Open as the app does, from CSS `:hover`.
- **Ori web desktop**: the markup and class names follow Ori web's rows, but the components are drawn from the tree, not Ori web's React, so behaviours that live in React (editing, drag, selection, long press) are missing. The shell (sidebar, tabs, command bar) and the comments section are missing.
- **Ori web phone**: as web desktop, with touch media rules forced on. The bottom search bar and add button, sheets, swipe and long press are missing; a right click opens the row menu.
- **iOS app**: plain HTML and CSS in the look of the simulator references in `ref/ios/`. No SF Symbols, Dynamic Type, glass blur, haptics, swipe or drag. The status bar is a sketch. The row menu is a plain list, not the native context menu.
- **All skins**: light appearance only, a file's preview lines show only the line text, the metadata drawer shows fields by name with the item's frontmatter as text (the tree's field nodes carry no value), and row selection (`select`) is not wired.

## Faithfulness

`screenshots/v8/` has each skin (`*.skin.png`) beside a real screenshot of its client (`*.real.png`) for `home` and `views/today`. Web is Playwright against Ori web on the same seed (`MOCK_WORKSPACE=/tmp/x PORT=8467 bun server.ts` from `main` serves it at `/areas/home`), at 1280x900 and 390x844 with touch. iOS is `ref/ios/ori-01-home.png` and `ori-02-today.png`, from the simulator on a different workspace. macOS is `src/desktop/shots/look/folder-light.png` (the native app beside web on the desktop's look workspace); there is no macOS shot of the workbench seed, so the pair is for look only.

## Files

- `components.json`: the component catalogue (ORI-183). Each component names a glossary term (or a definition when no term fits), `web: true` when Ori web stamps it, governing contract IDs, PA rows, variants and aliases. Its ids are the `data-component` values the skins stamp from the tree. Edit it and reload the page.
- `api.ts`: the app-server handler: the seeded workspace, the Ori engine and the `/wb/` API (snapshot, act, reset, docs, docs save). `stage.ts`: builds the static folder. `deploy.ts`: publishes both. `server.ts`: the local dev server.
- `public/index.html`, `host.js`, `host.css`: the page, the skin picker, scaling, the overlay switch and the docs panel.
- `public/core.js`: the shared client core and dispatcher. `public/docs.js`: the Markdown renderer and the index of contracts, glossary terms and PA rows.
- `public/skin.html`, `skin.js`: the page one skin frame loads: render, press delegation, overlay boxes.
- `public/skins/common.js`: icons, todo boxes, the tree walk and `Pass`, one render. `macos.js`, `web.js` (with `web-desktop.js` and `web-phone.js`), `ios.js`: the skins.
- `ref/`: web and iOS reference captures. `screenshots/`: earlier shots up to `v7`, and `v8` for this workbench.
- `../behavior/`: the behavior docs the panel renders and saves, read live.

## Deploy and dev loop

`@my/ori-workbench` (this folder's `package.json`) is auto-applied on my-server: a landed change here, or to Ori's `src/web`, `src/client`, `src/shared` or `src/server`, runs `deploy.ts`, which publishes the API (`publishApi`) and the staged static folder (`publishStatic`) as the app `workbench`. Ori's own apply, which it depends on, builds `dist/web` first. To apply by hand on my-server: `ssh my-server 'cd ~/my/tools/ori/design/workbench && bun run apply'`.

To iterate locally, run `bun server.ts` here (port 8456, or `PORT=`) and open `http://127.0.0.1:8456/`. It serves the same page and handler on one origin; reloading the page restages the static files, and a change to `api.ts` needs a restart. Use a different `MOCK_WORKSPACE` if another copy runs on the machine.
