# Plugins

A plugin extends Ori without changing Ori's source: it is a TypeScript module this machine lists, which the server loads once and which registers extensions. A plugin can read and write the workspace, react to what happens in it, run background jobs, add commands with forms, and tell Ori what a link's URI means. The contract is `src/plugin.ts` (`@my/ori/plugin`); the host is `src/server/plugins.ts`; behavior is LNK-23 and AGT-*. `src/plugins/example-links.ts` is a small example to copy, and the two worked examples below, OpenCode and GitHub, use nothing a third plugin could not.

Built-in code names no plugin. Nothing outside `src/plugins/opencode/` knows OpenCode, sessions or `opencode://`, except the TUI's entry point, which registers the `ori tools` subcommands that OpenCode's own plugin calls (Ori as a plugin of OpenCode, the other direction).

## What is core and what is a plugin

Several features were once OpenCode's and are really agent or link concepts, so Ori owns them and plugins feed them:

- *Assignee*: a todo's `assignee` is the URI of whoever works on it. The details its provider gives are the todo's agent glyph, agent chip and Agent grouping.
- *Message assignee*: sends text to the assignee through its provider's `send`. Any provider with `send` gets it.
- *Unread and Mark read*: `details.unread` and the provider's `markRead`.
- *Decision delivery*: an answered decision's answer goes to its `author` URI through that provider's `send`.
- *touchedAt*: the host records each open todo's assignee `activityAt` in `.ori/agent-activity/<host>.json`, keyed by the assignee's URI.
- *Pickers*: "Link from…" searches every provider that can `search`. "Assign…" searches only providers that can `search` and `send`, since an assignee is something you can message; a pull request is not one.
- *Link details*: the generic page for any link's details.

What stays in a plugin: recognising and fetching its links, searching, sending, marking read, its own commands (OpenCode's "Start agent…" and "Open in terminal"), and its connection settings.

## Writing one

```ts
import { definePlugin } from "@my/ori/plugin";

export default definePlugin({
  id: "pull-requests",
  setup(ctx) {
    const registration = ctx.links.provide({
      id: "pr",
      match: (uri) => {
        const found = /^https:\/\/git\.example\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/.exec(uri);
        return found ? { key: `${found[1]}#${found[2]}` } : null;
      },
      fetch: async (refs, signal) => {
        // One call for every ref that needs details; batch when the service allows it.
        const details = new Map();
        for (const ref of refs) {
          const result = await ctx.spawn(["pr-cli", "view", ref.key, "--json"], { timeoutMs: 20_000 });
          const pr = JSON.parse(result.stdout);
          details.set(ref.key, {
            title: pr.title,
            state: pr.merged ? "done" : pr.checks === "failing" ? "failed" : pr.blocked ? "attention" : "working",
            stateLabel: pr.merged ? "Merged" : pr.checks === "failing" ? "CI failing" : "Open",
            badges: pr.approved ? [{ label: "Approved", tone: "good" }] : [],
            actions: [{ label: "Open checks", url: `${ref.uri}/checks` }],
          });
        }
        return details;
      },
      freshMs: 60_000,
    });
    return () => registration.dispose();
  },
});
```

A plugin that imports nothing from Ori works too: `export default { id, setup }` is the whole contract, and the types are only a convenience.

## Loading

The plugin list is machine-local, so a workspace that syncs from somewhere else can never choose what code runs. The server loads, in order:

- the bundled plugins, each a folder in `src/plugins/<id>/` whose `index.ts` default-exports the plugin and which `src/plugins/index.ts` lists, except those `disabledPlugins` in the global config names (`{ "disabledPlugins": ["opencode"] }`). `opencode` is the only one today;
- the paths in `ORI_PLUGINS`, separated by `:`;
- `plugins` in `~/.config/ori/config.json` (`$XDG_CONFIG_HOME/ori/config.json`), each a path or `[path, options]`. Relative paths are relative to that folder, and `~` expands. `options` reaches the plugin as `ctx.options`.

```json
{ "plugins": ["~/code/ori-plugins/pull-requests.ts", ["./plugins/tickets.ts", { "project": "WEB" }]] }
```

Every Ori server reads the list: the web service, and the TUI and `ori` CLI, which run the server in-process. A plugin is loaded on the first read after the server starts; change the list or the plugin and restart the server (or the TUI) to pick it up. Plugins need Bun, which runs every Ori server today.

A plugin that fails to load, throws, or times out is logged to the server's stderr (`ori: plugin ...`) and skipped. It never fails a read.

## The context

`setup(ctx)` gets:

- `id`, `workspaceRoot`, `options`;
- `cacheDirectory`: `.ori/cache/plugins/<id>/`, kept across restarts and never synced;
- `log(message)`;
- `spawn(command, { cwd, timeoutMs })`: runs a command and collects its output, for CLIs that already handle auth;
- `host`: this machine's name as settings' `host` fields give it;
- one area per kind of extension: `links`, `events`, `background` and `commands`, below.

`setup` may return a cleanup, which runs when the server shuts down. Every registration returns `{ dispose }`.

## Settings

A plugin declares the settings a user may change next to its `id`, so turning off one of its built-in behaviors never means forking it:

```ts
export default definePlugin({
  id: "pull-requests",
  name: "Pull requests",
  settings: {
    completeOnMerge: { kind: "toggle", label: "Complete todos when their pull request merges", default: true },
    style: { kind: "choice", label: "Badge style", default: "short", options: [{ value: "short", label: "Short" }, { value: "long", label: "Long" }] },
  },
  setup(ctx) { /* (await ctx.settings()).completeOnMerge */ },
});
```

Each setting is a `toggle`, a `choice` or a line of `text`, with a `label`, an optional `description` and a `default` (`SettingField` in `src/shared/display-settings.ts`). Values live in the workspace settings' `integrations.<id>`, so they sync with the workspace like Ori's own settings, and `ctx.settings()` reads them over the defaults. `/plugins/commands` lists every plugin's declared settings as `settings`, `/config` answers the stored values as `integrations`, and `/settings/update` takes `{ integrations: { <id>: { <key>: value } } }`, setting only the keys it names. Ori web's Workspace settings draws a section per plugin from the declarations, after Ori's own Display settings, which use the same shape. OpenCode declares `unread` ("Report unread replies") and GitHub `completeOnMerge`, both on by default.

## Link providers

`ctx.links.provide(provider)` adds live details to links whose URI the provider recognises:

- a link file's URI (any `.uri` entry whose URI is not a link to an Ori heading);
- a todo's `url`. Each of a todo's `links` gets its own details in the links field, but never sets the todo's state: one long-lived thing linked from many todos would move them all.

`match(uri)` runs on every read for every candidate URI, so it must be pure string work. It returns a `key`; URIs with the same key share details. `fetch(refs, signal)` is called once per refresh with every ref that needs details, and returns details by key. Details are parsed against `LinkDetailsSchema`; an invalid answer counts as a failed fetch for that ref.

Details are cached in memory and in `links-<provider>.json` in the plugin's cache directory, so a restart shows the last known details at once. A read attaches whatever is cached and asks the provider again, in the background, for refs older than `freshMs` (a minute by default). Only links a client reads are ever fetched, so old links in archived folders cost nothing. A long-lived client (web, TUI) gets fresh details through its `ori.live` polling, which waits up to ten seconds for a fetch; a one-shot read (the CLI) waits the same. A failed fetch keeps the last good details and records the error.

Items carry the result as `linkDetails` (`OriLinkDetailsSchema` in `src/server/contracts.ts`). `ori-view` turns it into what clients draw, so a plugin needs no client code:

| Details | Shows as |
| --- | --- |
| `title` | A link file's label |
| `state` `working`, `attention`, `failed` | A link file's glyph, as a session link's signal; a todo's checkbox, as an agent state (`agent-working`, `agent-permission`, `agent-failed`), unless an assigned agent's state shows |
| `mark` `merge`, `queue`, `review` | A todo's checkbox draws it in place of the state's shape, in the state's colour, whenever that provider's state shows there (the assignee's, else the todo's URL's); ignored otherwise. Every client knows these names: web, the macOS app and iOS draw them on the checkbox's 20-unit grid, the TUI as `⋔`, `≡` and `⊙` |
| `stateLabel` | A status chip, toned by the state: bad for failed, warn for attention, good for done |
| `badges` | Status chips in their tone; neutral ones show on hover, others stand |
| `actions` | Status chips on hover that open their URL |
| `subtitle` | The chips' tooltip, after the title |
| `open` | Where a link file's open chip goes |
| `terminal` | The argv a terminal client runs when it opens the link, suspending itself; other clients ignore it |
| `error` | A "Not refreshed" chip on hover |
| `unread` | A standing dot at the row's end, its `label` on hover; the display settings can show the word Unread instead, or nothing |

Details also carry `state` `watching` (waiting on something external, not stuck) and `question` (someone asked you something), `unread` (something new since you last looked, such as an agent's reply; the provider's optional `markRead(ref, at)` clears it, through `POST /link/mark-read`), `source` (where it lives), `unavailable` (`unreachable` or `missing`) and `data` (opaque facts for the provider's own commands). Every link object of an item (`link`, `assignee`, `reviewLink`, each of `linkItems` (a todo's `links`, as link objects), except links to Ori headings) carries `details` when a provider recognises its URI, and a comment's `authorTitle` comes from its author URI's details title.

OpenCode sessions are the provider `opencode` of the bundled plugin in `src/plugins/opencode/`. It answers from its session service's own request cache, so a session is never asked for twice per read, and keeps nothing on disk. `freshMs` is 3 seconds. A session's stored URI is `opencode://session/<id>` with `?service=<service>` (a key of `integrations.opencode.connections`) when the service is known; a lookup asks that service first and the other enabled ones only when it lacks the session (AGT-14). Its `canonicalize` is the only place that knows the older `opencode://<server>/session/<id>` and `opencode-session://<server>/<id>` forms, whose server becomes the service; the host applies it to an assignee before storing it, and `match` accepts every form, so older files keep working. To Ori's core, every URI that is not a link to an Ori heading has no `target`.

The plugin's folder holds everything OpenCode: `index.ts` (the plugin: provider with `send`, `search`, `markRead`, `owns` and `canonicalize`, and the commands below), `session.ts` (the session service and the OpenCode connection types), `uri.ts` (the session URI forms), `connection.ts` and `endpoint.ts` (talking to a server), `settings.ts` (the `integrations.opencode` section: `servers` it may use and `connections` that say how to reach each), `tools.ts` and `opencode-plugin.ts` (the other direction, Ori as a plugin of OpenCode, exported as `@my/ori/opencode-plugin`). Its commands:

- `opencode.start-agent` "Start agent…", for no selection or one todo: `server` (a choice of the enabled servers), `agent` (a choice of that server's agents; optional), `prompt` (multiline; the todo's handoff when empty, required with no todo). It starts the session, assigns it to the selected todo (unless the input `assign` is `false`), and returns a toast and `data` `{ serverId, sessionId, uri }`.
- `opencode.open-terminal` "Open in terminal", for one item whose link or assignee is an OpenCode session: the `terminal` effect running `opencode --server <url> --session <id> <directory>`, with the session's web URL as the fallback.

## Writes, events, background jobs and commands

`setup(ctx)` also gets:

- `ctx.ori`: Ori's own typed API (the `ori` namespace of the client, as scripts use: `ctx.ori.todo.complete(...)`), bound in-process to this server with no network. Its requests are client `plugin:<id>`, and a comment it adds is authored `plugin:<id>` unless it passes an author. Its writes are ordinary mutations, so every client sees them.
- `ctx.runtime`: `service` in the long-lived server (`src/server/standalone.ts`), `embedded` in the TUI, the CLI, OpenCode and tests.
- `ctx.settings()`: the workspace settings' `integrations.<id>`, over the defaults of the settings the plugin declares (below); `ctx.options` stays the machine's own entry.
- `ctx.events.on(name, handler)`: `item.created`, `item.updated`, `todo.completed`, `comment.added` and `decision.answered` carry `{ item, source }`, where `source` is the client that wrote (`plugin:<id>` for a plugin's own writes); `link.changed` carries `{ uri, previous, details }` when a fetch changes a link's `state` or `unread`. The server emits them after each engine mutation (`RustHost.mutate`, through `OriPlugins.observe`), and handlers run after the request, never failing it; errors are logged. Events that plugins' writes cause, more than five links deep, are dropped.
- `ctx.background.every(ms, run)`: runs only when `runtime` is `service`, first about half a second after load, never overlapping itself; errors are logged and it stops when the server does.
- `ctx.commands.add(command)`: an `id` named `<plugin>.<name>`, `name`, `group`, `submenu` (commands that name the same one fold into a submenu of row and selection menus where its first one would be, and command search lists them as `Submenu: Name`; one alone shows inline), `icon`, `when` (`selection` of `none`, `todo`, `optional-todo` (none or one todo), `item` or `items`, optionally the `provider` the item's link or assignee belongs to and a `field` it must have or lack), `input` fields (`text`, `multiline`, `choice` with static options or an async function of the selection and the form's other values, `link` that searches a provider) and `run({ selection, input })`, which may return the effects `open`, `toast`, `navigate` and `terminal` for the client to carry out, or `{ effects, data, external }` where `data` is what it made, for a caller that runs it programmatically, and `external` says what undo leaves in place. When the client that runs a command has an undo history session, the command's writes through `ori` are one action in it, whose receipt `POST /plugins/command/run` returns in the `x-ori-history-receipt` header like any mutation; writes from events and background jobs join no history. An error it throws answers as a 400 with its message. Routes: `POST /plugins/commands` (commands with their `when` and form, and the link providers with `search`, `send` and `markRead`), `POST /plugins/command/options` and `POST /plugins/command/run`.
- `ctx.links.details(uris, { fresh })`: the details for the URIs a provider recognises, asking again for stale ones, or for all of them when `fresh`.

A link provider may also give `send(ref, text)` (`POST /link/send`), `search(query, signal, limit)` (`POST /link/search`; results may carry `stateLabel` and opaque `data`), `canonicalize(uri)`, `owns(ref)` (whether this machine acts on the thing, true when absent), `peek(ref)` (details known without asking, which a read that does not wait shows until the first fetch lands), and its details may carry `activityAt`, epoch milliseconds.

The service runs two jobs of its own through the providers. Decision delivery sends each answered decision to its `author` URI with the provider's `send` (and, when that thing is gone, to the todo's assignee), from the host that `owns` it, and records `deliveredAt`. Agent activity writes each open todo's assignee `activityAt` to `.ori/agent-activity/<host>.json` for the assignees this host owns, which becomes `touchedAt` (docs/QUERIES.md).

## GitHub example

`src/plugins/github/index.ts` is a plugin built only on the public contract, and it is not bundled: add its path to `plugins` in `~/.config/ori/config.json`, optionally with `{ "token": "..." }` (otherwise `GITHUB_TOKEN`, else `gh auth token`; public repositories work without one at a low rate limit), and restart the server.

```json
{ "plugins": ["~/my/tools/ori/src/plugins/github/index.ts"] }
```

- A link provider `github` for `https://github.com/<owner>/<repo>/pull/<n>` (also `/files`, `/checks`, a query or a hash, normalised by `canonicalize`), keyed `<owner>/<repo>#<n>`, shown as live details on a link file or a todo's `url` or `links`: draft or CI running is `working`, in the merge queue `watching` with the `merge` mark, changes requested or merge conflicts `attention`, CI failing `failed`, awaiting review `watching` with the `review` mark, merged `done`, closed `closed`, otherwise `idle`; with review and CI badges and Files and Checks actions. Refs are fetched in one GraphQL call, or per pull request over REST without a token (which has no review decision or merge queue). `search` lists your open pull requests for "Link from…".
- A background job (service runtime only) refreshes the pull requests that open todos link every two minutes.
- When a link's state becomes `done` (the `link.changed` event, service runtime only), each open todo linking it is completed, with the comment "Pull request merged: <title>" authored `plugin:github`. A pull request that is already merged when first linked does not complete anything.
- The command "Open PR checks" opens the checks page of the selected item's pull request.

## Safety model and undo

Plugins are code you installed on this machine, like OpenCode plugins or shell scripts: full trust, no permission layer. What keeps them safe is structural:

- the list is machine-local, so a synced workspace can never add one;
- a plugin writes through the normal API, so its writes are undoable, in history and in the trash, and visible to every client;
- each plugin's failures stay its own: a load error, a throw or a timeout is logged and never fails a read;
- an event chain that plugins' writes keep causing is cut at five links.

Undo is split by who acted. Writes a command makes while a user runs it are recorded in the running client's history as one action, so Undo reverses the command like any other (its `external` effects, such as a started session, stay). Writes from events and background jobs have no user action behind them, so they behave like a change from another device: reversed by hand, and attributed to `plugin:<id>` in comments and history.

## Worked examples

OpenCode (`src/plugins/opencode/`, bundled) is the whole agent integration: sessions as links with live details, `search` and `send` (so they can be assigned and messaged), `markRead`, `owns` (decision delivery from the host that runs the server), `canonicalize`, two commands, and its server connection settings. GitHub (`src/plugins/github/`, listed by hand) is a different shape on the same contract: pull requests as links with state, badges and actions, `search` over your open pull requests, a background refresh and a `link.changed` handler that completes the todos linking a pull request when it merges. Neither needs core code, and a plugin for another agent harness or tracker is the same job.

## Where this goes

The shape follows OpenCode's plugin API (`packages/plugin` in OpenCode): a module exporting `define({ id, setup })`, a context with one namespace per area of the app, registrations that can be disposed, a cleanup from `setup`, options from the list entry, and each plugin's failures kept to itself. Ori starts with one area, `links`, and adds others as real plugins need them, each its own namespace on the context:

- `fields` and `queries`: typed fields a plugin owns, and query predicates over them (`link.provider:`, `link.state:` would be the first).
- `views`: kinds of folder or file whose page a plugin describes in the same declarative way.

What it deliberately does not take from OpenCode, for now: hot reload (restart instead), transform hooks that edit a stateful collection (Ori has no such collections yet; a provider is a runtime hook), installing plugins from npm, and client-side or UI plugins. Plugins stay server-only and return data in a fixed vocabulary that every client already draws, so the TUI, web, iOS and macOS clients get every plugin for free and a plugin cannot break a client.
