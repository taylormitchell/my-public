# Ori design workbench: Ori web and iOS on one state

The workbench where Taylor designs Ori across platforms with an agent. How agents use it when building a real client is in [../AGENTS.md](../AGENTS.md). One page shows Ori web itself, with the design flag on, beside a skin of the native iOS app. Both read one seeded workspace through one Ori engine, so a data change on either side shows on the other, and a bridge keeps their UI state in step: the page, the focused row, expansions, row menus, the command bar, the metadata drawer. A docs panel renders and edits Ori's behavior docs in [../behavior](../behavior/README.md) in place, and an inspector ties every element to its glossary term, contracts and platform adaptations. What's settled here is recorded in the behavior docs and applied to Ori web, which the native apps follow.

- URL: https://my-pc.tailc0f1bc.ts.net:8455/
- Server: `server.ts` (Bun, port 8456). It seeds a workspace in `/tmp/ori-workbench/my` and runs one Ori engine on it, serving Ori's API and a build of Ori web (made into `tools/ori/.e2e/workbench-web` at start whenever web's sources are newer) on the workbench's own origin, so the workbench can read the frame's document. `/` is the workbench page except inside the frame, the workbench's own API is under `/wb/`, and every other path is Ori web. Agent sessions on two todos are faked in the engine's answers, so their glyphs show an agent's state on both sides. "Reset data" reseeds and reloads the frame.

## Using it

- Use Ori web as usual on the left and the iPhone on the right (tap, chevrons, press and hold, swipe, ⓘ); the other side follows. Completing or moving rows on either side reaches the other through the workspace's change cursor.
- **Inspect**: hold Option over either side, or press Inspect. Every mapped element gets a coloured box, the same colour on both sides (dashed when the component is missing on the other platform). Hover for the glossary term and definition; click to open the Component view: definition, where each platform shows it, platform-adaptation (PA) rows split into desktop and phone parts with their reason, the contracts that govern it, and every passage in the behavior docs that mentions the term or those IDs. The selected component stays highlighted on both sides and its PA rows show under each platform; Esc or closing the panel clears it.
- **Show me**: a PA row with a scene (components.json `scenes`) gets a button that puts both sides into that state through the bridge: PA-01 focus, PA-02 row menus, PA-04 an expanded row, PA-17 and PA-18 a deep route. PA-07 (a drag in progress) shows on the iPhone only, because web has no drag message.
- **Docs**: the Docs button opens the panel; the Docs tab renders every Markdown file in `../behavior/` (headings, tables, lists, links between the docs, contract and decision IDs as links to their definitions; undefined IDs and links outside the folder are dotted). Edit opens the raw Markdown; Save (or Cmd/Ctrl-S) writes the real file through `POST /wb/docs/save` and re-indexes, so the Component view and inspector update at once. Only existing files can be written.
- **Command bar**: web's own (⌘K or Ctrl-K). Opening it shows the iPhone's analogue, the More… sheet, whose list is in `public/commands.js`.
- **Last action**: one subtle line under the two apps names the last action as its component and where it came from ("Expand · desktop: Ori web", "Open row menu · iOS: press and hold"). Clicking it opens that component. Action components are in `components.json` (`kind: "action"`, mapped to dispatcher action names); the full log stays behind Debug.
- **Tabs, panes, sidebar, rows**: all Ori web's, under the design flag. The iPhone follows the page focused in web.
- **Appearance**: System / Light / Dark sets the workbench page; Ori web follows the system, and the iPhone stays light, as the original.
- **Debug**: shows the shared UI state and the dispatched-action log.

## How the frame is wired

The frame is Ori web at the iPhone's page with `?design=on`, which turns on tabs and panes and the bridge below in that browser. The bridge is in `public/host.js`: it turns web's messages into dispatched actions (origin "desktop · Ori web"), mapping each row's entry path to the iPhone's row key, and posts the iPhone's and the scenes' actions into the frame. Web restores focus itself after an action sent to it; the bridge follows that without naming it the last action. Expansions are matched by reading web's `aria-expanded` on each row, since web keeps them in the workspace.

- **Inspector.** Web stamps each component with `"web": true` in `components.json` as `data-component` on its elements, under the component's kebab-case name (`item`, `glyph`, `label`, `chip`, `open-control`, `gutter`, `page`, `main-area`, `tab`, `pane`, `field`, `toast`, …), space-separated when one element is several (`command-bar more-commands`), and its variants as `data-variant`, space-separated `dimension:value` tokens (`type:todo state:agent-working` on a glyph, `kind:overdue` on a chip, `type:todo placement:result` on an item, `state:empty` on contents). Focus and action-target move with the row cursor and the row a menu is open on. Unfocused panes draw their page in an open shadow root, so the inspector has to look inside `.pane .mirror` shadow roots too. `src/web/e2e/design.e2e.ts` checks every web component is stamped.
- **Bridge.** Web posts `{ source: "ori-web", action, payload }` to its parent for each UI action and page change, and applies `{ target: "ori-web", action, payload }` sent to it, using the dispatcher's names. Rows are named by their entry path (`payload.path`), not by the workbench's row keys. A message web applies is not echoed back. Data changes (complete, reorder, move) are not bridged: both sides see them through the shared workspace's change stream.
- **Messages web posts:** `ready` (path), `navigate` (path), `set cursor` (path), `open row menu` (path), `close row menu`, `open command bar`, `close command bar`, `toggle expanded` (path), `toggle metadata` (path), `toggle sidebar`.
- **Messages web applies:** `navigate` and `open row` (path), `back`, `set cursor` (path), `open row menu` (path), `close row menu`, `open command bar`, `close command bar`, `toggle expanded` (path), `toggle metadata` (path), `toggle sidebar`, `select tab` (pane, tab), `new tab` (pane), `close tab` (pane, tab), `split` (side: right or bottom), `open to side` (path).

## Files

- `components.json`: the component catalogue (ORI-183). Main area and Page frame the window; Item, Glyph and Label are the primary row components. Each component names a glossary term (or a definition when no term fits), `web: true` when Ori web stamps it (above), `skin`: CSS selectors in the iPhone skin, governing contract IDs, PA rows, `variants` (each dimension's values, and the skin's data attribute for it), `shows` (the object attributes it shows, for [../parity](../parity/README.md)), `clients` (locators in the native macOS and iOS apps), and aliases used when scanning the docs; `scenes` maps PA rows to show-me states. Edit it and reload the page.
- `server.ts`: the seeded workspace, the Ori engine, Ori web's build, and the `/wb/` API (snapshot, act, reset, docs).
- `../behavior/`: the behavior docs the Docs panel renders and saves, read live.
- `public/core.js`: the shared store, the dispatcher (with `onAction` for the bridge), the show-me scenes, the change watcher, and the knowledge (mapping and docs index). The iPhone's rows come from the committed `ori-view` wasm (`tools/ori/src/client/view-wasm/`); Move up/down, Indent/Outdent and drops use its placement API.
- `public/docs.js`: the Markdown renderer and the index of contracts, glossary terms and PA rows.
- `public/ios.js`, `ios.css`: the iOS skin, recreated from the simulator screenshots in `ref/ios/`.
- `public/inspect.js`: the inspector overlay for both sides and the shared drag-gap helpers.
- `public/host.js`, `host.css`, `index.html`: the workbench page, the bridge, and the docs panel.
- `screenshots/`: earlier shots, from the retired hand-made macOS skin up to `v7`.

## Run or stop

A transient systemd user unit on my-pc serves it on port 8456, behind `tailscale serve --https=8455`.

```bash
export XDG_RUNTIME_DIR=/run/user/$(id -u)
systemctl --user status ori-workbench          # transient unit from systemd-run
systemctl --user restart ori-workbench         # after changing server.ts (static files are read live)
systemctl --user stop ori-workbench            # stop the server
tailscale serve --https=8455 off               # remove the tailnet entry
# start again after a reboot:
systemd-run --user --unit=ori-workbench --working-directory=$HOME/my/tools/ori/design/workbench -p Nice=10 $(which bun) server.ts
```
