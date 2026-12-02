# opencode-desktop

OpenCode plugin (V2.2.1) that lets links and agents drive the desktop app. Run `bun run build` after editing `src/gui.tsx` or anything it imports; `dist/` isn't committed, so each machine builds its own after pulling.

- Deep links: `opencode://session/<id>` opens the session as a focused tab from whichever connected server holds it, asking the app's own server first. `opencode://<server>/session/<id>` picks a server by name, hostname, or first hostname label, and falls back to the same search. macOS already sends `opencode://` links to the app, whose own handling covers only `open-project` and `new-session`. The plugin's main-process entry listens to Electron's `open-url` itself, queues session links, and tells the focused window (over the `taylor.desktop.links` Ipc) to take them. A link that launches the app from quit arrives before the plugin starts, so it's missed; click it again.
- Agent tools (codemode): `desktop.tabs.list`, `desktop.tabs.open`, `desktop.tabs.focus`, `desktop.tabs.close`, `desktop.notify`.

## Where to load it

The desktop app loads a plugin's window part (`./gui-experimental`) only from its own server: the service it runs or connects to as its built-in server, not servers added by URL. So:

- List the plugin in the config of the desktop app's own server, or deep links do nothing.
- List it on every server whose agents should have the `desktop.*` tools. A window polls each server it lists, so tools on a remote server reach the window as long as that server also loads the plugin.

On a machine whose sessions live on a remote server, that's two configs.

## How the tools reach the window

The server part (`src/server.ts`) registers the tools and an RPC, `taylor.desktop`. Each desktop window long-polls `poll` on every server it lists (20s), and reports focus changes with `focus`. A tool call queues a command for the most recently focused window and waits up to 15s for that window's `result`. The queue (`src/hub.ts`) is a process-wide singleton, since the server runs one plugin instance per location. The main-process entry raises the window and catches deep links.

Relies on the experimental `./gui-experimental` API, so it may break when OpenCode updates. Before OpenCode 2.4 it read links from an internal `opencode:deep-link` window event, which 2.4 removed.
