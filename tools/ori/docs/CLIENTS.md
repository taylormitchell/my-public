# Seeing a change in each client

Ori has four interactive clients: web (desktop and phone layouts, `src/web`), the native iOS app (`src/ios`), the native macOS app (`src/desktop`, Rune), and the TUI (`src/tui`). The TUI is paused: it gets no new features and is only kept building and fixed when a shared change breaks it, so a change is done when it works in web, iOS, the macOS app and the CLI where it applies ([AGENTS.md](../AGENTS.md), Clients). Rows, placement, commands and other display rules come from the shared `ori-view` crate, so a change there shows up in every client; a change to one client's drawing shows only there. Ori web is the reference for look and behaviour ([design/AGENTS.md](../design/AGENTS.md)).

When a change is visible, look at it in each client it reaches. Each one has a way to show you its real output on a scratch workspace:

| Client | How to see it | Where it runs |
| --- | --- | --- |
| Web | Headless Playwright against a scratch server (`scripts/web-e2e-workspace.ts` builds the sample workspace; `src/desktop/look-server.ts` serves the built web app over one). Use a phone viewport with touch for the phone layout, and `?design=on` for tabs and panes. | Any host |
| iOS | `bun run ios:sim` builds and launches in the simulator, `xcrun simctl launch booted org.taylormitchell.ori -oriOpen <path>` opens a page, `xcrun simctl io booted screenshot <file>` captures it. `bun run ios:test` runs the UI suites on an isolated scratch workspace; use your own simulator (`ORI_SIM=<name>`) when other agents may be testing. See [IOS.md](IOS.md). | The Mac |
| macOS | The headless renderer draws the real app's frames: `target/release/ori-desktop --snap shot.png --scene settled` with `ORI_DESKTOP_WORKSPACE` and `ORI_DESKTOP_PAGE` set, and `scripts/look-pairs.ts` puts the same scenes beside web's. It misses only what macOS itself draws (window buttons, native menus, WebKit pages); see the desktop README. | The Mac |
| TUI (paused) | [TUI_TESTING.md](TUI_TESTING.md). Its journeys in `bun run test` stay as a smoke check that it still builds and runs; don't extend them. | Any host |

The Mac is `ssh -o ConnectTimeout=10 my-macbook`, with `export PATH=$HOME/.local/bin:$HOME/.bun/bin:$HOME/.cargo/bin:/opt/homebrew/bin:$PATH`; work there in your Tide fork's copy, which syncs within seconds.

The scratch workspaces are seeded by `scripts/web-e2e-workspace.ts` (web), `src/ios/test/fixture.ts` (iOS), and `src/desktop/scratch-server.ts` and `look-server.ts` (macOS). When your change concerns something a seed lacks, such as a file type, a text inside a saved view, or an agent state, add it to the seed before you look.

The installed `~/Applications/Ori.app` is built by the Mac itself: when a change to `src/desktop`, `core/ori-view`, `core/ori-host`, `core/ori-data` or `src/client/commands.ts` lands on main, the Mac's auto-apply (`ori-desktop`, `src/desktop/package.json`) runs `build-app.sh` from `~/my`, and the running app relaunches itself. Agents land and wait; they do not install. `build-app.sh` run from a fork only builds.
