# Ori Architecture

This reference owns current source boundaries, storage formats, and runtime and
deployment mechanics. [The behavior catalogue](../design/behavior/README.md) owns intended
user-facing behavior and [its glossary](../design/behavior/glossary.md) owns terminology.
Implementation details here do not establish conformance with those contracts.

Ori is one Bun and TypeScript workspace with a filesystem domain server, a
generated SDK, an OpenTUI client, a mobile-first web client, and a native iOS
client ([IOS.md](IOS.md)). Every client
runs the server in its own process, or talks to one that does; they coordinate
through the workspace's index database.

## Data Flow

```text
filesystem
  -> repository, mutations, query index, and integrations
  -> Hono routes validated by Zod contracts
  -> generated TypeScript SDK
  -> shared Zustand store (src/client)
  -> TUI: row projection, action registry, and OpenTUI rendering
  -> web: row list, touch gestures, and React DOM rendering
  -> iOS (src/ios): SwiftUI over HTTP, or over this server bundled into the app
```

The TUI, CLI, scripts, OpenCode tools, and scheduled jobs each run the same
generated SDK against an in-process Hono application. `src/sdk/embedded.ts`
builds that client; the server it runs loads the bundled plugins in
`src/plugins/`, among them the OpenCode integration
(`src/plugins/opencode/`, see [PLUGINS.md](PLUGINS.md)), and `src/sdk/runtime.ts`
re-exports it for the Bun entries. The [Node CLI build](CLI.md#node-build) uses
`embedded.ts` directly and has no plugins.
Clients that cannot embed it, such as the web client, use the HTTP API, which
on `my-server` runs inside app-server and on `my-pc` as `ori-api.service`. Each
is one more process of the same kind rather than a shared backend. What the processes need to agree on lives in
`.ori/cache/index.sqlite`: the indexed items and references, the checkpoint
(a git commit or a change-feed cursor) the index last caught up to, and the change cursor TUIs poll. Clients resolve
native source paths and workspace settings locally for editor actions.

## Server

[`src/server/app.ts`](../src/server/app.ts) is the workspace composition root. It
wires the repository, mutation service, persisted indexes, index coordinator,
change tracker, workspace settings, and the plugin host (`src/server/plugins.ts`)
into the API. Every request first asks the coordinator to make sure the index is
fresh. The bundled OpenCode plugin takes its connection as the `bundledPlugins`
option's `createOpenCodePlugin(connect)`; without a connection every server is
unreachable and its session links hydrate as unavailable.
[`src/server/http.ts`](../src/server/http.ts) mounts the application under
`/api` for the HTTP server, with the real connection and the `/openapi.json`
route. Outside App Server (`src/server/standalone.ts`, as on `my-pc`), any `/api` path Ori does not serve, and `/_media/`, go to App Server on `my-server` (`ORI_APP_SERVER_URL`), so an HTML file running in the web client reaches every app's API at `/api/<app>` whichever backend serves it. Ori does not compress responses: gzip here made every API response fail
to decode in browsers through production's proxy path. app-server's nginx serves
`dist/web` on `my-server` and compresses both the built bundles under `/assets/`
and JSON responses under `/api/`.

Two package `imports` keep the server portable. `#sqlite` resolves to
`bun:sqlite` under the `bun` condition and otherwise to
[`src/server/sqlite.node.ts`](../src/server/sqlite.node.ts), a small adapter over
`node:sqlite` with Bun's binding and connection defaults. `#route-docs` resolves
to `hono-openapi` by default and, under the `ori-headless` build condition, to
[`src/server/route-docs.headless.ts`](../src/server/route-docs.headless.ts),
which validates with `@hono/standard-validator` and drops the OpenAPI metadata.
Git and the index-build child run through
[`src/server/process.ts`](../src/server/process.ts) (`node:child_process`), and
nothing on the CLI path uses Bun globals.

[`src/server/repository.ts`](../src/server/repository.ts) resolves exact paths
into items, applies ignore policy, classifies filesystem entries, and ranks fuzzy
path search over the indexed paths. Filesystem `entryKind` is `file`, `directory`, or `symlink`;
recognized conventions add types and metadata without changing path
identity. Root is an item but not an entry.

[`src/server/directory-text-items.ts`](../src/server/directory-text-items.ts)
projects every directory into the ordered `ori.list` response consumed by the
TUI and agents. Directory metadata, every directory's `.ori/` folder, and
comments are storage and never entries (see Storage Boundaries); an old-format
`log/` folder remains a physical entry, hidden by default. A one-line Markdown file in content
mode is an ordinary text-file entry with presentation
metadata, including shared heading parsing, rendered text, and raw text. The
listing reads only the files its directory's `display` shows as content. Symlink entries include their resolved
target separately.

[`src/server/document.ts`](../src/server/document.ts) provides the editable
document API and strict line-oriented directory codec and mutation planner. Text
files are read from complete source; directories build on the visible directory
projection. Symlink documents follow supported in-workspace targets. Writes
delegate filesystem changes to the mutation service.

[`src/server/mutations.ts`](../src/server/mutations.ts) owns filesystem and todo
writes. Mutations update containing directory order where necessary, rewrite
indexed path references, and publish exact paths or affected subtrees to both
indexes. Publication failures leave the completed filesystem mutation intact
and trigger a catch-up. Individual file rewrites
are atomic, but multi-step filesystem operations are not a workspace-wide
transaction.

Creation ordering and undo placement read child names and paths without loading
sibling metadata. The client reloads a creation's parent only if that listing is
already cached; visible queries still refresh. Opening a known file uses the
current item returned with its content rather than fetching the item separately.

[`src/server/query.ts`](../src/server/query.ts) parses and evaluates saved
queries. [`src/server/index.ts`](../src/server/index.ts) maintains versioned item
snapshots; blocked state is derived from the snapshot itself, so a blocker's
status change needs no dependent refresh. Search entries and blocker lookups are
built from the same snapshot and cached per generation. Each item row records the
generation that last wrote it and removals are kept for a while, so a process
whose snapshot is behind reads only the rows that changed since.
The todo-status map reads only todo IDs and statuses from SQLite, using the item
type expression index, without loading the item snapshot. The index is created
on open when missing, without a schema version bump, because long-lived processes
on older code rebuild the shared index whenever its version differs from theirs. Comments
likewise came without a bump: a row written by older code (`latestLog`, or a log
entry stored as a Markdown file) is read in the current shape, and since a comment
file's source signature begins `comment:` where older code wrote `file:`, a
process that reads an outdated comment row refreshes it in the background. Below
schema 3 every other source signature is the same in both versions, so processes
on either never rebuild the index in turn; an older one that refreshes a comment
stores it in its own shape again, and the next newer reader rewrites that one row.
[`src/server/reference-index.ts`](../src/server/reference-index.ts) indexes
resolved Markdown and symlink references for path mutations. Both use
`.ori/cache/index.sqlite` as disposable derived state shared by every process on
the machine. Each process keeps one read connection and one write connection
per database, because opening a connection reparses the schema. Writers in a
process take turns, and across processes they take the database's single write
lock with `BEGIN IMMEDIATE`; waiting for it happens in an async retry loop,
never inside SQLite, so a process waiting on another keeps handling input. WAL
mode keeps reads unblocked. A process patches its snapshot in proportion to
what changed, after its own writes and after other processes' writes alike.

[`src/server/index-coordinator.ts`](../src/server/index-coordinator.ts) keeps the
index current. Mutations publish their own targeted changes. Everything else
(git pulls, hand edits, other tools) is found by catching up from a checkpoint
stored in the index, through one of three change sources
([`src/server/change-source.ts`](../src/server/change-source.ts)). Each
reads the checkpoint and says which paths changed since, or that it cannot, and
the coordinator then walks the workspace. Catch-up takes the write lock,
refreshes the reported files and their ancestor directories (removing
ancestors that no longer exist with everything under them), and stores the new
checkpoint in the same transaction. Concurrent processes therefore take turns,
and the later one finds nothing to do. A checkpoint written by a different kind
of source is not used; the index is walked once and takes the new kind.

- **git**, the default. The checkpoint is the commit the index last saw plus
  the paths dirty then. Catch-up collects `git diff <checkpoint> HEAD`, the
  paths dirty now (`git diff HEAD` and untracked files) and the previously dirty
  paths. Each process checks whether HEAD moved at most once a second; the dirty
  check runs at most every 30 seconds across all processes, using a timestamp
  stored with the checkpoint, so a new CLI process skips it when another process
  checked recently. A missing or unreachable commit, a schema change, or a
  workspace outside git falls back to a full walk. Index walks stop at nested
  git repositories (a directory with its own `.git`, such as a gitlinked
  worktree), as git does, and the dirty check ignores edits inside them.
- **feed**. A change feed, such as Tide's journal of file changes, reports every
  path that changed since a cursor, deletions included, the latest cursor, and
  the id of the device whose journal the cursors count in. The checkpoint is the
  cursor and the device id. At most once a second the source asks the feed for
  changes since the stored cursor and refreshes what it reports. A `reset`
  answer (the cursor is 0 or older than the feed remembers, or newer than its
  latest) or a different device id means the feed cannot say, so the index is
  walked. Cursor 0 always answers reset with the latest cursor, so a walk first
  asks from 0, stores that cursor and device id, and walks; whatever changes
  during the walk comes back on the next call. A feed that fails
  is also walked around once; the cursor stays where it was, so what the feed
  reports when it recovers still covers the gap, and for a minute the index does
  not ask it again. Ori's own writes still publish targeted changes, so a later
  report of the same path finds the stored signature unchanged and does
  nothing. A machine opts in per workspace with `changeFeeds` in
  `~/.config/ori/config.json` ([CLI](CLI.md#index-change-sources)), which runs
  a command; an embedding host passes `changeFeed` to `createOriApplication`
  instead, and then builds in process, because a child process cannot call the
  host's function.
- **walk**: outside git, or when `~/.config/ori/config.json` lists the
  workspace in `soleWriterWorkspaces` (`isSoleWriterWorkspace` in
  [`src/sdk/workspace.ts`](../src/sdk/workspace.ts); no git command runs,
  [DEC-54](../design/behavior/decisions/README.md)). Nothing reports outside changes, so a
  walk runs only when the index has no checkpoint or on explicit refresh; the
  walk then stores a checkpoint without a commit. Because only a completed walk
  writes a checkpoint, an index that targeted publications created from nothing
  is still walked in full.

The source is chosen once per process: an injected feed, then a configured
feed command, then `soleWriterWorkspaces`, then git, and a workspace outside git
is walked. Whichever source is used, the position it reads before a walk is the
one stored after it, so what changes during the walk is found next time.

Routes in `PATH_LOCAL_ROUTES` in
[`src/server/routes.ts`](../src/server/routes.ts) read and write exact paths and
skip catch-up, so they never wait for a first build; their writes still
publish. Those handlers catch up first only when their input needs the index: a
blocker id, a relative placement, or a directory document
([DEC-55](../design/behavior/decisions/README.md)). The TUI and HTTP server run full walks, including
explicit rebuilds, in a short-lived child process
([`src/server/index-build.ts`](../src/server/index-build.ts)). The TUI keeps working
meanwhile: directory views read the filesystem, and query views show what is
indexed so far under a "Building index" row. HTTP index reads wait for the first
usable index, then serve the last good index during later background builds.
Explicit refresh/rebuild calls wait for completion. CLI calls, tools, and jobs
also wait for the build so their results are complete. The design assumes everything Ori
depends on is tracked by git or untracked but not ignored.

Builders serialize on a separate device-local `index-build.sqlite` write lock,
then recheck the shared checkpoint before an automatic walk. This avoids duplicate
missing-index walks without holding the main index's write lock during filesystem
scans. Process exit releases the build lock. A failed coordinator full build backs
off automatic retries for 60 seconds; its error stays visible, and an explicit
refresh/rebuild can retry immediately. Reference inserts reuse two connection-cached
statements, and prepared reference sources retain hashes and occurrences, not full
source text.

Fuzzy-search preparations remain warm while searching the same index generation.
The process-wide fuzzysort caches clear when the searched generation changes,
after 60 seconds without a search, or before caching a 257th distinct query. The
idle timer is unreferenced so it does not keep CLI processes alive. Search ranking
and candidate selection remain unchanged; a cold search pays preparation cost
again after eviction.

### Interaction latency

Interactions must respond within 100 ms, so a request does work in proportion
to what it touches, never to the size of the workspace. Full scans, full
rebuilds, and full snapshot reloads run in the background; a request waits for
one only when nothing usable exists yet (a first build or a schema change) or
the user asked for it (`ori index refresh`). A stale index answers from what it
has and refreshes in the background, at most once a minute.
[`src/server/critical-path.ts`](../src/server/critical-path.ts) enforces this:
routes run each request on a critical path, whole-workspace work calls
`assertOffCriticalPath`, and background or deliberately blocking work runs in
`offCriticalPath`. A violation is logged to `.ori/cache/stalls.log`, and the test
scripts set `ORI_STRICT_CRITICAL_PATH=1` so it fails tests instead.
[`scripts/bench-interactions.ts`](../scripts/bench-interactions.ts)
(`bun run bench:interactions`, under a minute) times key interactions through the
client store against an isolated synthetic workspace with 2,000 todos: a
200-entry directory, a 200-entry movable folder, and 1,600 unrelated archive
entries, plus a directory of 1,000 markdown files. It builds its own index and never reads live workspace data. Scenarios
cover navigation (including a 1,000-file directory), query results, editing, completion
(which also checks that a reload keeps the objects of unchanged items), scheduling, search,
reordering, moves, cut/paste, trash listing, removal, undo and redo. Each scenario
fails on a store error or a median above 100 ms; the existing bulk-folder move
allowance is 500 ms. Maxima and individual samples remain visible for trend
review. These measure store completion, not browser input-to-paint latency.

The index coordinator follows HEAD before each request, at most once a second,
and runs the dirty-file scan (`git diff` and `git ls-files` over the whole
workspace, 0.2 to 0.6 s on `~/my`) in the background every 30 seconds. A request
never waits for that scan once the process has caught up; the first request after
a quiet half minute used to.

Subtree walks process directory entries with bounded concurrency, including
ignore and nested-repository checks. Bounded file reads allocate for the actual
file size up to the read limit, rather than allocating the entire limit for
every small metadata file. A listing, frontmatter or link read of a file within
the limit takes one `readFile` after a `stat` and computes no hash; only the
content read that returns a hash re-checks that the file did not change while it
was read. Building an item reads a small markdown file once, for both its
frontmatter and whether it is editable. A listing takes each child's kind from
the directory read instead of a `stat` per child, shows a markdown file's text
from that same single read, and asks about live details only for the rows it
sends. A write that needs a folder's entry names calls `listChildPlacements`,
which reads the directory once; `listChildren` builds every item. A profile of list requests (`bun --cpu-prof` on a script that calls
`createOriServer(...).fetch`) is the quickest way to find the next per-entry cost.

The full `test` script runs the benchmark with `--stress --record`, so nightly checks
enforce the budgets and retain timestamped JSON measurements in
`data/performance/<host>/`. Compare records with the same fixture version and
host and folder size; they include per-scenario samples, medians, maxima, budgets and critical
path violations. `bun run bench:interactions 5 remove,list` limits the printed
scenarios; prerequisite interactions still run to keep each round valid.
`--stress` moves 1,800 todos in the bulk-folder scenario instead of the default
200, retaining the same 500 ms budget. Nightly checks use this larger fixture
to guard against large-restore bottlenecks.

The synthetic workspace is a fraction of a real one, so
[`scripts/bench-workspace.ts`](../scripts/bench-workspace.ts) times the same kind of interactions on a copy of a real workspace: `bun run bench:workspace prepare ~/my /tmp/ori-bench` once, then `bun run bench:workspace run /tmp/ori-bench`. It covers cold starts of the CLI, the TUI and the web app, and runs each interaction through the store both in-process, as the TUI does, and over HTTP, as the web app does. It has no budgets and is not part of `test`; run it before and after a change that could affect latency.

[`scripts/bench-web-load.ts`](../scripts/bench-web-load.ts) times the web app's first load as a phone sees it, on the same copy: `bun run bench:web-load /tmp/ori-bench`. It serves the production build over the copy through a proxy that compresses like nginx, and loads each path in Chromium at iPhone 13 size with throttled CPU and network, once with an empty HTTP cache and once with a filled one. It reports time to first paint, to the first rows, requests, bytes, long tasks, and each API call's server time. `--web=<dir>,<dir>` compares builds run by run, which a busy machine needs.

### Command usage

Each client counts the commands it runs so menu placement can follow use.
[`src/client/command-usage.ts`](../src/client/command-usage.ts) keeps a count
per command, surface, submenu, and target in memory and reports them once a
minute (and when the web page is hidden or the TUI exits) through
`POST /telemetry/commands`, which appends one JSON line per combination to
`.ori/cache/commands.log`. Recording a run is a map increment, so it never
spends the interaction budget; the report is read-only and skips the workspace
lock and index freshness, as `/telemetry/interactions` does. A line looks like
`{"at":"…","host":"…","client":"web","command":"item.open","surface":"web.menu","submenu":"More","target":"todo","count":2}`.

- `command` is the command ID from `src/client/commands.ts`. Typed text is
  never recorded: the web's typed command search commands are recorded by kind
  (`typed: query`), and Undo and Redo without the step they name. Rows that are
  no registry command, such as the Add field list and a chooser's own choices,
  are not counted.
- `surface` is the door the command came through: `web.menu` (desktop row and
  header menus), `web.sheet.strip`, `web.sheet.rows`, `web.sheet.more` (the
  phone action sheet), `web.selection-toolbar`, `web.command-search`,
  `web.keys`, `web.field-menu` (menus on a todo's fields), and `tui.keys`,
  `tui.command-bar`, `tui.slash`. Cursor movement is not recorded.
- `submenu` is the path of submenus the command sat in (`More`, `Copy as`,
  `Schedule`), or the field menu's name (`Assignee`).
- `target` is what the command acted on, read from its targets: `todo`,
  `folder`, `text`, `heading`, `file`, `link`, `comment`, `selection`,
  `query-result:<kind>` for a row in query results, and `page:<kind>` for a
  page header; a surface names it where it knows better (`recent` and
  `search-result` in command search).

The counting hooks into the command registry rather than into each surface.
The web's `runAction` in [`src/client/actions.ts`](../src/client/actions.ts)
records the command when its context carries an `origin` naming the surface; a
menu, sheet, toolbar, or command search passes its origin to the `run` of the
action it lists, and keys pass theirs through `runRowAction`. A command run
with no origin, such as a click on a row, is not counted. The TUI records in
`dispatchAction` in [`src/tui/lib/actions.ts`](../src/tui/lib/actions.ts),
which every key, command bar choice, and slash menu choice passes through.
`ori usage [--days 30] [--by command,surface,submenu,target] [--json]` prints
totals for the current workspace on this machine, largest first.

[`src/server/change-tracker.ts`](../src/server/change-tracker.ts) stores the
change cursor in the same database. Each successful mutation and each catch-up
that changed rows appends a revision with its client ID, and TUIs poll it to
quietly pull visible resources changed elsewhere. Rows carry only their origin;
a client skips its own revisions.

[`src/server/contracts.ts`](../src/server/contracts.ts) and
[`src/server/routes.ts`](../src/server/routes.ts) are the API source. Hono and Zod
produce [`src/sdk/openapi.json`](../src/sdk/openapi.json), which produces the
checked-in TypeScript SDK under `src/sdk/gen/`.

## Reminder Delivery

Todo directory metadata may contain a one-shot `reminder: { at }`. Reminder
times include an explicit offset or `Z`; schedules and reminders are independent.
The lifecycle contract is in [Scheduling and reminders](../design/behavior/features/scheduling-and-reminders.md).

A separate scheduled runner on `my-server` delivers due reminders through
Pushover without requiring a TUI. It catches the index up and reads only the
todos that set a reminder, then rereads each due todo before sending. Only that host
sends push notifications; the iOS app schedules local ones and claims them in
`.ori/reminder-claims/`, which the runner skips (SCH-12, [REMINDERS](REMINDERS.md)). Definitions arrive through ordinary workspace Git sync;
delivery receipts are durable server-local SQLite state outside `.ori/cache`.
Sending a push does not rewrite the todo. The delivery key uses the workspace,
todo ID, and reminder instant, so a path rename does not resend a reminder.

A second scheduled runner checks the saved `views/today` query at 08:30
and 20:30 America/Toronto. It sends one Pushover notification when that query
has results and sends nothing when it is empty; the saved query is the sole
definition of which todos qualify. See [Due-today notifications](DUE_TODAY.md).

## Client Store

[`src/client/commands.ts`](../src/client/commands.ts) owns every command's name
and keys. Both clients read labels, key hints, help, and key lookup from it.
[`src/client/actions.ts`](../src/client/actions.ts) owns what a command does and
when it is available, as a function of its targets (the selection, else the row
it was used on, in one target shape both clients' rows map to) and the store. A
client supplies only what its platform does (`ClientUi`: which forms it has and
showing them, writing and reading the system clipboard, opening a URL or an
OpenCode session, placing the cursor after a paste or a removal, committing
editors before Undo, starting a draft or an inline editor, going to a place
(an item, a section, the parent, or an entry's folder, adding a history entry
or replacing it as leaving a removed item does) and stepping through its own
history, and the TUI's `$EDITOR`, Quit, and inline link chooser), and each
surface lists command IDs and takes labels and availability from the registry.
Open decides what a row opens: a link's target, a heading's section, a text
item's file, or Retry on an unreadable item. The TUI keeps Enter on the rows
only it lists (comments-section rows, the index warning, filtered rows, more
lines, drawer fields, an opened comment's fields) and Enter editing a text
item as its own input. The creation commands decide where a new item
goes (host, anchor, position, indent, and type) and ask the client to start its
draft there. `ori-view`'s compose keeps the open draft and the submitted ones
for both clients (ORI-217): [`src/client/compose.ts`](../src/client/compose.ts)
sends what typing, Enter at a caret, Escape or leaving, Backspace on empty, and a
type change do to the open draft, and creates submitted drafts one request at a
time in submission order through `createDraftEntry` in
[`src/client/drafts.ts`](../src/client/drafts.ts), the one store call a
submitted draft makes. A submitted draft is a row of the page until its entry
exists; a failed one holds later drafts back until Retry (or the TUI's Discard),
and a continuation anchored on a pending draft follows its entry. Each
client passes a `DraftPolicy` for the empty-line exits its profile in editing.md
decides. The same file decides what Enter does in an existing text
item's editor (`enterTextItem`: the text it keeps and the draft that continues
it) and after a rename (`renameContinuation`: a same-type draft below, above, or
as an expanded todo's first child); each client keeps its text widgets, saves,
conflict and recovery handling, and the TUI its file-line and drawer field
editors. A page's rows include its drafts, placed by `ori-view`. An empty line's
slash menu lists the registry's commands that have a slash label, while what
choosing one does to the open editor stays with the client. The TUI keeps
Rename on file lines, drawer fields, and an opened comment's fields, which only
it lists as rows, and asks for a new query's expression in its command bar. A todo's drawer rows stand for the opened todo,
keeping a URL or link row's own URL. The Ori clipboard is the store's
`clipboard` in both clients; the TUI also mirrors it to a per-user file so its
processes share it. The clipboard commands take rows as what they show, so the
TUI's file lines and drawer fields are line targets copied as text; Cut and
Paste on file lines and Cut on a drawer field stay in the TUI, which alone has
those rows, as do Remove and Shift text on file lines and Remove clearing a
drawer or query field. The organizing commands (Move to…, Add to…, Remove,
display, Turn into, Shift text) take only rows placed in a list, so a TUI
drawer or comments-section row is not their target. The disclosure commands
(Expand, Collapse, Toggle, Fold section, the subtree and layer commands) act
on one entry row and read the opened page's shared rows (`viewRows` in
`src/client/view.ts`), so both expand and cap layers the same way;
moving the cursor to a child or parent row, and off rows a collapse hid, stays
with each client, as do the TUI's drawer, file show-more, and filtered rows. The
view and query commands (filter, hidden items, layout toggle, the opened
query's expression, filters, and manual order, and the opened folder's sort
and group) act on the view and
open the client's form. The selection commands (Select all rows of a host,
Select section, Select or Deselect, Select through here, Clear selection) and
the web's every selecting gesture (a click or Shift-click, the drag handle, a
rubber band, Escape from an editor, Shift+Up and Down, and the phone's taps)
send one event to `ori-view`'s selection machine (`selection.rs`, `select` in
`src/client/view.ts`) through `selectionEvent` in `src/client/selection.ts`. It
sends the page's rows (their depth, which are selectable, a heading's level; a
page's Comments section sits one level down, so it is a host of its own) with
the store's selection and one event, and keeps the answer: the selected row keys,
their host and the anchor of the next Shift-click, which `selectionPickAnchor`
holds even when nothing is selected. `ClientUi.fileLines` adds the TUI's file
lines, a host per file. The web's row cursor is the DOM focus, so it sends the
focused row with an event and focuses the row the answer names. The TUI sends
`extend-to` with the row its own cursor step chose for J, K and Shift+Up and
Down, and `toggle` in the Trash overlay, whose entries go in as `extra` lines.
The row cursor (`selectedRowKey`) is focus, not selection: `selectRow` moves it
and ends the selection, as a plain move does, and `placeCursor` moves it with
the selection, as after extending a run. `actionTargetRows` in
`src/client/interaction.ts` gives a command's target rows: the selection, else
the row used.
Command search, Item search, and Find in view open each client's own bar. Every
surface lists rows by command ID, and nothing looks a command up by its label.
What stays in each client: moving the cursor (the row steps, pages, first and
last, extending a run, Find next and previous) and the row menu key, which are
input over its own row list; the TUI's drawer, file show-more, and filtered
rows; and Move up and Move down on the TUI's file lines. Move up, Move down,
Indent, and Outdent are registry commands over the opened page's shared rows
(`viewRows` in [`src/client/view.ts`](../src/client/view.ts)). `ori-view`'s
`placement` call, which web, TUI and iOS all make, owns a row's reorder host and
group, the paths a folded heading carries, stepping out of an expanded folder,
and writing a group's value when a move or drop crosses groups; a move into
another container asks the client to put its cursor on the moved rows
(`ClientUi.showMoved`), and the web's drag and drop targeting stays web input
that calls the same placement
functions.

[`src/client/store.ts`](../src/client/store.ts) is the application service and
cache both clients share; it performs domain operations through the generated
SDK. Writes whose result the client can predict (text item text, todo completion,
reorder, move, removal) update the cached listing first and reload it from the
server afterwards, or on failure. A reload keeps the cached item object when the
loaded one is equal (`keepIfSame` in `src/shared/equal.ts`), so views that derive
from items do not redraw what did not change; the web `EntryList` likewise keeps
a row's previous object when no field changed and `RowView` is memoized, which is
what lets a todo completion or a move redraw one row instead of the page. Startup
(`hydrate`) loads migrations, config, the change cursor, undo history, the
shared view state and the opened page together, so a cold start is one round of
requests; a path that last read as a query, directory or file starts that read
beside the item read instead of after it (the web remembers the last view's read
in local storage). Clients that run the server in-process pass
local capabilities for source and settings editing; the web client passes none.
`src/client` and `src/shared` import nothing from Node, OpenTUI, or the server,
which the web client's separate TypeScript project enforces.

Saved-query reads already return their physical children, including text item text,
visibility partitions, and hydrated targets. The store derives its physical-child
listing from that response using the same guarded directory commit as ordinary
listings. Opening or refreshing a query therefore evaluates it once, rather than
issuing a second merged listing request and discarding its results.

Each client sends a random client ID with its requests and polls the shared
change cursor, reloading visible resources when another client or a catch-up
changed something. The TUI polls every 500 ms; the web client every 2 s while
it is visible.

## TUI

[`src/sdk/runtime.ts`](../src/sdk/runtime.ts) builds the workspace-scoped
generated client over an in-process application, and
[`src/tui/lib/api.ts`](../src/tui/lib/api.ts) adds the local capabilities.

[`src/tui/lib/build-rows.ts`](../src/tui/lib/build-rows.ts) takes the rows a
page shows from `pageRows` in [`src/client/view.ts`](../src/client/view.ts) and
adds only the TUI's presentation: the opened item's identity and title rows, a
todo's drawer and a query's detail fields, an opened file's lines, the index
warning, and rails along expansions. It draws an expanded or shown-as-content
text file as editable line rows in place of the shared preview rows, and a
todo's properties row as its drawer's field rows. Actions read a row's host from
the shared row itself: `directoryPath` and `entryPath` for a placement,
`resultOf` for a query result, `commentsOf` for a comment, and `symlink`.

[`src/tui/lib/actions.ts`](../src/tui/lib/actions.ts) owns action definitions,
availability, and key dispatch. [`src/tui/App.tsx`](../src/tui/App.tsx)
coordinates drafts, overlays, background refresh, selection restoration, and
rendering.

The TUI saves row expansion, heading folds, and the metadata drawer state in
`.ori/cache/tui-state.json`. It restores these preferences on startup and loads
expanded contents as their rows become visible, including nested expansions.

## Web

The web client in [`src/web`](../src/web) is built to `dist/web` and defaults to
`/api` on the same origin: app-server's nginx serves it on `my-server`, and
`standalone.ts` serves it on `my-pc` and in local use. `FileContents`, which brings
in the markdown and YAML parsers, is a lazy chunk fetched two seconds after
startup; the entry chunk holds everything else. The opened item's path is
the URL's path, each name encoded and slashes kept (`/views/upcoming`), with older `/?path=…` links rewritten on load (`src/shared/address.ts`). See the [navigation contract](../design/behavior/patterns/navigation.md)
for intended interactions; the platform differences are the `PA-nn:` comments in the code.
The TUI and web share the SDK and store, but not rows, action dispatch, or
components. Web actions call store methods on the touched row. The current web
client requires connectivity; its file editor sends the starting content hash
to reject stale writes. Draft submissions are serialized and remain in the
client's pending projection until their entries appear. On iOS, editing actions
focus a hidden field during the initiating tap, then transfer focus to the editor.
These are implementation mechanics, not exceptions to the recovery contract.
Web edits land in the selected service's checkout; other hosts receive them through `my-sync`.

[`src/web/lib/desktop.ts`](../src/web/lib/desktop.ts) is the one place the web
decides what device it is on: a fine pointer, which gets the desktop layout,
hover affordances and the keyboard row cursor at any window width, and a Mac
keyboard for shortcut labels. These change layout and input only;
`styles.css` uses the same media query.

[`src/web/lib/backend.ts`](../src/web/lib/backend.ts) owns build-time backend
configuration, URL resolution, and the browser's `ori:backend` localStorage
selection. Build a deployment with several services using:

```sh
VITE_ORI_BACKENDS='[{"name":"my-server","url":"/api"},{"name":"my-pc","url":"https://my-pc.tailc0f1bc.ts.net:8443/api"}]' bun run build:web
```

The value is a nonempty JSON array of unique, nonblank names and HTTP(S) API
URLs, with no credentials, query, or fragment. Relative URLs resolve against
the page origin. Invalid configuration fails client initialization with a
`VITE_ORI_BACKENDS` error. An unset, blank, or single-entry configuration uses
same-origin `/api`, so local development needs no configuration. The generated
SDK uses the selected URL for every request, with `credentials: "omit"` overriding
the SDK's default `"include"`. With multiple backends, browser
history records and editor recovery keys in sessionStorage include that URL,
so route metadata and drafts are restored only for their own service. The interaction contract
and preference lifetime belong to [WSP-10](../design/behavior/features/workspace-and-local.md).

The HTTP composition in `src/server/http.ts` applies Hono CORS to `/api/*`,
including OPTIONS preflights, JSON content, and `x-ori-client`. It echoes
HTTPS origins at `taylors.tech` and its subdomains, and HTTP localhost or
127.0.0.1 origins for development. Other origins receive no allow-origin
header. It does not enable credentials or cookies.

The rows of a page are `ori-view`'s ([`core/ori-view`](../core/README.md),
"View layer"), not TypeScript's: entries and query results flattened into rows
with depths (inline expansion, heading folds, filtered rows, zoom), regrouped
under the page's grouping, a todo's properties rows, and the Comments section,
with each item row's todo state, agent state, dimming and labels decided there.
[`src/client/view.ts`](../src/client/view.ts) is the clients' one call into it:
the web loads `ori_view_bg.wasm` once at startup (`loadView`, started in
`src/web/entry.ts`), and the TUI, the CLI and the tests load it in Bun and
Node. All of them load the committed build in `src/client/view-wasm/`, so
deploying and developing Ori need no Rust; `bun run build:view` rebuilds it
after a change to `ori-view` (pinned toolchain, so the bytes are reproducible),
`bun run check:view` in `bun run test` fails when the committed copy is stale,
and the standalone and Node CLI bundles inline it as base64 (details in
[`core/README.md`](../core/README.md)). The wasm `View` keeps copies of what the store has
loaded (items, listings, queries, file contents, comment pages), pushed by
identity change on each call, so a page build sends the disclosure the user
chose and receives rows that name their items by where the client holds them;
`view.ts` resolves those names back to the store's own objects, which keeps row
identity for `reuseRows`. The web passes whether a todo shows its properties
row, and the result is the one list that both rendering and drag targeting
read. The client store keeps fetching and caching; only the rules moved.
Those rows include the page's drafts (`compose.rs`). [`src/web/lib/gestures.ts`](../src/web/lib/gestures.ts) owns
press-and-hold and drag on that list, and
`ori-view`'s `resolveDrop` (through `src/client/view.ts`) resolves a drop to a listing
and position. [`src/web/lib/compose.ts`](../src/web/lib/compose.ts) holds the
field being edited, the web's draft and its pending queue in a store, recovers
the open draft from sessionStorage, and guards leaving the page until pending
creations finish; the TUI holds its one draft and its pending queue in `App.tsx`,
keeps accepting keys while creations are in flight, and waits for them only
before Undo, Redo, and indenting a continuation.

## iOS

The native iPhone client lives in `src/ios` (`app/` SwiftUI, `core/` the Rust
library that links Tide and Ori's Rust engine, `build.ts`) and is documented in [IOS.md](IOS.md). It is
not part of the Bun workspace's deploys: `auto-apply:info` ignores `src/ios/`.
By default the app runs Ori's Rust engine in process over a Tide replica of the
workspace (the shared route table in `core/ori-host`); the other mode talks to the HTTP API on `my-pc`. Either way it calls
the same routes through one `OriTransport`, so an engine change reaches the app
at its next iOS build. A listing with a saved group on a field comes back from
`/list` with its groups and each entry's group key, so the app does not
reimplement the web's grouping rules; it polls `/live` for session state every
five seconds, as the web does.

## Running Clients

Agents see and steer open clients through one in-memory registry
([`src/server/clients.ts`](../src/server/clients.ts), NAV-16). The app-server
handler on `my-server` (`production.ts`) holds it. Every other process reaches
it over HTTP: an embedded client (CLI, TUI, scripts, agent tools) at
`ORI_CLIENTS_URL`, default `https://ori.taylors.tech/api`, and `standalone.ts`
only when `ORI_CLIENTS_URL` is set, as `deploy.ts` does for `ori-api.service` on
`my-pc`. Without it, `standalone.ts` keeps its own registry, so local development
and the web journeys never reach production.
Both web backends therefore share one registry, whichever backend a tab chose.

A web tab sends `ori.clients.report` beside its change poll while it is on
screen, and once as it leaves the screen; a TUI sends it every two seconds
unless a draft is open. The reply carries the commands waiting for that client,
which `runClientCommands` in [`src/client/running-client.ts`](../src/client/running-client.ts)
dispatches to handlers each client supplies, one per command kind, so a new
kind fails the typecheck until every client handles it. After running commands
the client reports again, so a list right after shows the new view. The
registry forgets a client a day after it last reported and drops a command
five minutes after it was sent. A web tab's id is new on each page load.

## Storage Boundaries

Tracked `.ori/schema.json` records the workspace data format independently of the disposable index schema. See [Workspace migrations](WORKSPACE_MIGRATIONS.md) for the ordered-step developer recipe and rollout policy.

The workspace root is the nearest ancestor holding the file `.ori/settings.json`;
until the old format is removed, `.ori/schema.json` also marks a root. `ori init`
writes `.ori/settings.json` as `{}` when it is missing.

Each directory keeps its Ori data in one of two formats, and
[`src/shared/storage-paths.ts`](../src/shared/storage-paths.ts) (path predicates)
with [`src/server/workspace-format.ts`](../src/server/workspace-format.ts)
(the schema version and file access) is the only code that names them:

| | Below schema 3 | Schema 3 and above |
| --- | --- | --- |
| Metadata | `.ori.json` | `.ori/meta.json` |
| Comments | `log/<name>.md` | `.ori/comments/<name>.md` |

Reads take both formats at every schema: metadata is the current format's file if
it exists, else the other; comments are the union of both folders, the current
format's copy winning a shared name. Writes follow the schema version, which is
cached on `.ori/schema.json`'s stat so a write's check costs one `stat` and a
read reuses a check from the last second. Below 3 nothing on disk changes: no
subdirectory gains `.ori/`. From 3, every metadata write goes to `.ori/meta.json`
and removes a leftover `.ori.json` (all writes pass through the mutation
service's `metadataWrite`), and new comments go to `.ori/comments/`, so a
stranded old file converges on its next write. Schema 3 is a constant in the
format module, not the length of the migration list, so this code handles the
new format before its migration step ships. `.ori/` in any directory is storage:
never an entry and never shown by Show hidden; the root's `.ori/views` exception
stays. Index walks look inside a directory's `.ori/` only for `comments/` (and
the root's `views/`).

- Ordinary files and directories remain native filesystem entries.
- Directory order is stored in the directory's metadata as exact local storage
  names. Typed directories store their type and flat metadata in that same file;
  unknown fields survive metadata writes.
- Todos are directories whose metadata says so, and any folder or todo can also
  have a query in its metadata. Todo `description` is a
  metadata field and extended prose lives in an ordinary `README.md` child.
  Any directory can have comments with optional `author` identity URIs. A todo's
  optional `assignee` URI lives in its metadata; provider state is hydrated at read time.
- A listing with a query uses the same `order` array for local child names and `/workspace/path`
  result references. The leading slash is a workspace marker, never an OS path.
- `.uri` files contain durable
  external or internal-heading URIs; live provider and heading metadata is
  hydrated at read time.
- `.ori/settings.json` configures workspace behavior.
- `.ori/views` may contain saved queries reached through ordinary symlink entries.
- `.ori/trash` contains entries removed by the generic recoverable remove operation.
- `.ori/cache` contains disposable local indexes, the git checkpoint, the change
  cursor, command-bar access history, and this device's logs: `interactions.log`,
  `stalls.log`, and `commands.log` (see "Interaction latency" and "Command usage").
- Directory metadata is the sole directory-order and typed-item metadata source.

Directory classification requires explicit `type: "todo"` in the directory's
metadata; every other directory is a folder, and a `query` field gives either one
a query source (`listingQuery` in `src/shared/directory.ts`). A legacy
`type: "query"` still reads as a folder with a query until migration step 4
removes it, and any other unknown type is a validation error, not folder fallback.
Legacy `index.md`, `TODO.md`, Markdown query files, and `childOrder` no longer
provide runtime classification or ordering. Conversion tools are documented in
[Directory metadata migration](../todos/move-todo-and-query-metadata-into-orijson/directory-metadata-migration.md).

Item display sits beside `order` in directory metadata as `display`, owned by
`src/shared/item-display.ts`. Mutations that move an entry's name carry its
override as they carry its order entry, and the trash record keeps it across a
removal. The behavior is owned by
[the layouts contract](../design/behavior/features/layouts.md).

The order of a todo's or folder's drawer fields sits there too, as `fieldOrder`,
a list of field names owned by `src/shared/field-order.ts`. `ori.fieldOrder.set`
writes it through the history capture like other metadata writes, so Undo
restores it; `ori-view` reads it when it builds the field rows both
clients show ((../design/behavior/features/todos.md)).

Reorder writes local storage names to `order`; unlisted entries follow
deterministically. Generic file creation preserves the requested extension and
inserts collision suffixes before it. Copied todo trees receive fresh IDs;
copied symlinks retain their targets. Structural mutations do not follow
symlinks. Indexed rewrites cover resolved internal Markdown/wiki references,
exact Ori links, query path references, and symlink targets, not arbitrary
prose, source files, external links, ignored files, or unresolved references.
The intended action semantics live in [Organizing entries](../design/behavior/features/organizing-entries.md)
and [Links and symlinks](../design/behavior/features/links-and-symlinks.md).

## Link Wire Formats And Provider State

A UTF-8 `.uri` file is `text/uri-list` (RFC 2483): exactly one URI line, and
lines starting with `#` are comments. Ori writes the URI line first, then any
metadata as one `# key: value` comment per line, and a final newline:

```text
https://www.patreon.com/posts/quote-leap-12345
# title: Quote Leap | Andy Matuschak on Patreon
# description: A note on quoting
# selection: The first line selected
# selection:
# selection: # a third line, after a blank one
# note: read before Friday
# shared: 2026-12-05T15:06:21Z
```

Reading (`parse_link_file_text` in `core/ori-data/src/text.rs`, the one parser
every client reads items through) takes LF or CRLF, skips blank lines, takes the
first line that is neither blank nor a comment as the link, and reads every
comment of the form `# key: value`, before or after the URI, into
`link.metadata`, a list of `{ key, value }` in file order. A key is letters,
digits, `-` and `_`, read in lower case; one space after `#` and after the
colon is dropped and the rest of the line, `#` and `:` included, is the value.
Lines of one key join with `\n` in order, so a multi-line value such as a
selection is one comment per line and an empty line is `# key:`; a carriage
return in a value becomes a newline. Any other comment, such as `# saved by
hand`, is ignored, and a file of only the URI has no metadata.
`link_file_text` writes the format; the iOS app calls it through `ori-ffi`.
Keys the share sheet writes are `title` (the page's title as the page shows it),
`description`, `selection`, `note`, `author`, `published`, `canonical` (only
when it differs from the URI), `image` (`og:image`) and `shared` (ISO 8601).
Metadata is the file's content, so the persisted item index holds it like the
URI. The label stays the filename (LNK-12). The TypeScript side reads only the
URI (`linkFileUri` in `src/server/link.ts`) for remote files and rewrites.

Rewrites (heading and comment links whose target moved) replace only the URI's
span and keep every other line; a rename moves the file and touches nothing in
it. Its exact filename/path is the placement identity. Unknown URI schemes remain generic
links. Core knows one link target, an Ori heading; every other URI has no
`target`, and what it means is a link provider's (see [PLUGINS.md](PLUGINS.md)).
The OpenCode plugin's session identity uses a stable service-registry server key:

```text
opencode://session/ses_2482eb62effe3aZOMdrd7fsy9E
```

`src/plugins/opencode/uri.ts` recognizes the legacy scheme too, and the
provider's `canonicalize` returns the canonical URI, which the host applies to
an assignee before it is stored. `normalizeIdentity` accepts any URI that is
not a heading link for assignee and author validation; review writes use it too.
The compatibility contract is owned by
[Agents](../design/behavior/features/agents.md#state-identity-and-defaults).

Workspace `.ori/settings.json` selects the OpenCode servers the plugin may use
(`ctx.settings()`; the settings sheets of iOS and macOS still read and write
them as `opencodeServers` in `/config`, until plugins have settings forms):

```json
{ "integrations": { "opencode": { "servers": ["my-pc"] } } }
```

Provider hydration supplies title, state, activity, IDs, working directory,
update time, and native server URL. Asking a server about session links asks
for statuses, pending approvals and every session in one timeout window
(1.5 s), so a server that never answers costs one timeout. The service
remembers each answer in process memory (`OriOpenCodeSessionService`, in the plugin): a read
reuses answers up to 10 s old, including "missing" and "unavailable", so
reloading a view after a write does not ask OpenCode again. `ori.live`
re-reads the items a client names and asks again; clients call it on their
live-refresh cadence for every loaded item that shows a session, which keeps
those answers fresh, and it does not count as opening the items. Starting or
messaging a session forgets that server's answers.

The HTTP server and the TUI create the application with
`backgroundLiveDetails` (ASY-04): every read but `ori.live` answers at once
with each link's latest answer, leaves `details` out for a link no
provider has answered for yet, and asks for answers older than 10 s without
waiting; comment authors' session titles work the same
way. The client store calls `ori.live` as soon as it merges an item whose
session has no details, instead of waiting for the next tick. Without the
option, as in the CLI, SDK and scripts, which read once, a read waits for the
answers. Before this, a 1,361-item `views/created` on my-server spent 0.5 to
1.1 s of a 0.6 to 1.2 s request waiting on 79 session links.

A server's `host` in `connections` names the machine OpenCode runs on. A
caller on that host talks to it over loopback with the credential from its
local service registration; a caller elsewhere, such as my-server, reads that
registration from the host over SSH (`BatchMode`, so it needs the caller's
existing key) and keeps the credential in memory for five minutes, so a
rotated credential is picked up within five minutes and is never copied into
settings. A remote v2 server without a `host` is called unauthenticated.
A replied session (`time.idle` after `time.viewed`) also carries `reply`: the
idle time and the state and activity it shows once read. Mark reply read posts
that idle time through the provider's `markRead` (`ori.link.markRead`) to OpenCode's
`POST /api/session/{id}/view`, the call the OpenCode apps make when a session
is on screen, and forgets the server's answers. The client then shows the reply read at once and
asks `ori.live` again. Provider state is never
written to the link file or persisted item index. Removing configuration or
provider failures leave the durable URI intact; unreachable/unconfigured and
missing-on-a-reachable-server states remain distinct. Loaded session links
refresh independently of index catch-up. Filesystem operations on the placement
do not mutate the session. See [Agents](../design/behavior/features/agents.md) for the
intended presentation and commands.

A heading placement stores an internal URI:

```text
ori:/notes#notes%2Fdecisions.md
```

The path before `#` is the containing directory; the encoded fragment is the
exact workspace-relative path of the heading's file. A comment's address uses the
same form with the comment's path as the fragment and its directory before `#`,
for example `ori:/notes#notes%2F.ori%2Fcomments%2F2026-11-09T14-03-11-123Z-1a2b3c4d.md`;
a `.uri` file holding it hydrates the comment's title, and a symlink to a comment
file hydrates a `comment` target. Reference indexing rewrites these
links when the target moves. Heading text is hydrated from the target, not
copied into the placement. Unavailable or no-longer-heading targets preserve
the link identity. See [Links and symlinks](../design/behavior/features/links-and-symlinks.md)
for navigation and fallback contracts.

## Assignment And Comment Storage

Todo `owner` is a free-form nullable string in todo metadata, independent of
`assignee`. Todo reads and item projections expose it. Clearing owner removes
the stored field; completion preserves it. Queries read ownership and its
presence from indexed metadata; see [QUERIES.md](QUERIES.md).

`assignee` in todo metadata is an optional identity URI, not a named agent
configuration. `todo.get` returns its normalized URI; item projections expose a
nullable object with `uri`, parsed `target` (null unless it is a heading link),
the provider's `details` and live `title`. A URI no provider recognises has no
details. Assignment presence is
indexed; live activity does not expire assignment and is not queryable.
Completing or closing preserves the assignee; only a repeating todo's advance
clears it.
The OpenCode plugin's "Start agent…" command (`opencode.start-agent`) uses a
configured agent as a session-creation parameter and the shared handoff prompt
in `src/shared/session-prompt.ts`. The assignment and
handoff contracts belong to [Agents](../design/behavior/features/agents.md).

A comment is one Markdown file, `<createdAt with : and . as ->-<8 hex>.md`, in
its directory's comment folder. Its name is its identity and never changes,
including when it is edited. Frontmatter holds `createdAt`, optional `summary`,
`author` URI, `tag`, and `about` (the exact name of one entry of the directory);
unknown fields survive rewrites:

```yaml
---
createdAt: 2026-10-06T15:00:00Z
summary: Fixed title truncation
author: opencode://session/ses_abc123
tag: decision
about: plan.md
---
```

A comment without `createdAt` takes its time from its file name. The comments
service is [`src/server/comments.ts`](../src/server/comments.ts) (reads) and
`addComment`/`updateComment` in the mutation service; `ori.todo.logs.*` are thin
aliases over it. A comment is an item with `type: "comment"` and `entryKind:
"file"`, indexed so queries can match it ([QUERIES.md](QUERIES.md#comments)),
but never a directory entry. A todo's `activityAt` and `latestComment`
(`createdAt`, `summary`, `title`, `author`) come from its newest comment in either
folder, and a directory's index signature covers both metadata files and both
comment folders, so a comment arriving by Git moves activity. Adding a comment is
undone by moving it to trash, editing by restoring the previous text; removing,
trashing, and restoring a comment never touch its folder's `order`. Moving,
renaming, copying, trashing, or restoring a directory carries its comments.
Renaming an entry rewrites `about` in its directory's comments; moving one to
another directory leaves `about` naming the old name.

The server never infers authorship from current assignment. Assignment changes
add unattributed system comments containing old and new identities, outside undo;
repeating the same assignment is idempotent. Comment authors survive reassignment/completion.
SDK defaults and historical conversion commands are in [Scripting](SCRIPTING.md#assignment-and-comment-authorship)
and [Directory metadata migration](../todos/move-todo-and-query-metadata-into-orijson/directory-metadata-migration.md#assignment-migration).

## Runtime Entry Points

- `src/tui/main.tsx`: the `ori` CLI. It loads `src/tui/run.tsx`, the interactive TUI, only when no command is given, so a command does not pay for loading the terminal UI.
- `src/cli/commands.ts`: shell-oriented `ori ls`, `ori read`, `ori write`,
  `ori init`, `ori index status|refresh|rebuild`, and generated `ori api`
  operations, shared by both CLI entries; see [CLI](CLI.md).
- `src/cli/main.ts`: the headless CLI entry, without the TUI, `ori mcp`, or
  OpenCode. `bun run build:node-cli` bundles it for Node; see
  [CLI](CLI.md#node-build).
- `src/server/standalone.ts`: embedded-root HTTP server on loopback that also
  serves the built web client. In development it runs directly; on `my-pc`,
  `ori-api.service` runs it and `tailscale serve` exposes it at
  `https://my-pc.tailc0f1bc.ts.net:8443`. Any path that is not a built file, `/api/*`, or
  `/assets/*` gets `index.html`, so a web address loads on a hard refresh. An address with
  `?app` (any value) outside `/api`, `/assets` and `/_media` gets `app-handoff.html`
  instead: a small page with no bundle that opens `ori://open/<path>` and, still visible
  after a second (not hidden, left or blurred), replaces itself with the address without `?app`, which `entry.ts`
  also strips if it is ever loaded with it.
- `src/server/production.ts`: the app-server handler. On `my-server`, app-server
  serves the API and nginx serves `dist/web`, both at `https://ori.taylors.tech` and, as
  the same app under a second name, `https://files.taylors.tech`. Links Ori writes use the first.
  Nginx's `try_files` falls back to `index.html` for a web address; for Ori's addresses with
  `?app` it serves `app-handoff.html` first (`$app_handoff`, `tools/app-server/src/nginx`). Top-level workspace
  names that collide with `/api`, `/assets`, `/_media`, or a built file keep the
  `/?path=…` URL form.
- `src/server/files-api.ts`: `/api/files/<path>`, the workspace's files over plain HTTP
  (GET, HEAD, PUT, POST, PATCH, DELETE), each write one of the mutations the other routes use.
  App Server routes it to Ori on every tailnet site; on my-pc it is the same path on
  `ori-api.service`. The requests it takes are in
  [the design](../todos/explore-splitting-ori-into-a-files-app-and-a-todo-app/files-app-and-api.md).
- `src/web/entry.ts`: the web client's entry. It starts loading the workspace
  and the opened view, then imports `src/web/main.tsx`, the interface, as a
  separate chunk that `index.html` preloads, so the requests travel while the
  interface script is parsed and run. `bun run dev:web` serves it with Vite
  against `bun run dev:api`.
- `src/sdk/script.ts`: workspace-aware script client; call `dispose()`
  when a long-running script is finished with Ori.
- `src/reminders/main.ts`: one-pass Pushover delivery runner; `ori-reminders.timer`
  invokes it every five minutes on `my-server`. See [Reminders](REMINDERS.md).
- `src/due-today/main.ts`: reads the Due today page and notifies only
  when it has todos; `ori-due-today.timer` invokes it twice daily on
  `my-server`. See [Due-today notifications](DUE_TODAY.md).
- `src/calendar-sync/main.ts`: refreshes booked todos' linked Google Calendar
  events; `ori-calendar-sync.timer` invokes it every fifteen minutes on
  `my-server`. See [Calendar sync](CALENDAR_SYNC.md).
- `scripts/generate-sdk.ts`: OpenAPI and SDK generation.
- `deploy.ts`: on `my-server`, installs the notification and calendar sync timers and publishes
  the API and the web client (built with both backends) to app-server; on
  `my-pc`, restarts `ori-api.service` behind `tailscale serve`. Running TUIs and OpenCode
  keep the code they started with until restarted.

## Rust engine

The server, and with it the CLI, TUI, scripts and agent tools that embed it (`createEmbeddedOriClient`), answers every workspace operation from the Rust core (`core/`, see `core/README.md`). The TypeScript core (repository, mutations, index, queries, trash, history, documents) was deleted on 2026-11-29 after the cutover of 2026-11-27; `src/server` keeps the routes, contracts, hydration and the agent, session and calendar integrations.

- **Binding.** `core/ori-node` is a Node-API library (napi-rs), loaded by Bun and by the Node CLI build alike. An engine is named by its source hash (`engineSourceHash()` in `src/server/rust/native-library.ts`), the start of a sha256 over the Rust source of the crates `ori-node` builds from. `bun core/scripts/build-node.ts` builds it into `core/dist/ori-node.node` (git-ignored, per host) and writes the hash it built beside it in `ori-node.source`; `apply:impl` runs it, so every host that runs the service builds its own, and a failed build fails (keeping the last good module). Ori does not start without the module (`createOriDependencies` throws). A checkout that only pulls Ori (my-public, the work laptop, a cloud sandbox) downloads a prebuilt engine instead: my-public's "Ori engine" workflow (`.github/workflows/ori-engine.yml`, generated by my-sync's export in `tools/my-sync/src/public-policy.ts`) runs `scripts/publish-engine.ts` on macOS and Linux whenever the Rust source changes, which builds the engine (against glibc 2.31 on Linux, with `cargo zigbuild`) and uploads it gzipped to the `ori-engine` release as `ori-node-<platform>-<source hash>.node.gz`, keeping the newest 100 per platform. `nativeLibraryPath()` takes `ORI_NATIVE_PATH`, else the first that exists of `core/dist`'s build when it matches the current source hash, the copy beside a bundle, and `~/.cache/ori/ori-node-<platform>-<source hash>.node`, else `core/dist`'s older build. `ensureNativeLibrary()` (run by `connectEmbeddedOriClient` and the standalone server) fills that cache from the release (`ORI_NATIVE_URL` names another gzipped copy) and, while the current source is unpublished, warns and keeps `core/dist`'s older build. `bun run up` downloads the engine and builds it only when none is published. `build:node-cli` copies `core/dist`'s build beside the bundle when it matches and defines the source hash in the bundle, which has no Rust source to hash. The binary is never committed. One `RustEngine` (`src/server/rust/engine.ts`) exists per workspace per process; every call is `call(method, json)` on the libuv thread pool and answers JSON, so the event loop is never blocked. The dispatch behind `call` is `core/ori-host`, which also holds the route table (`Host::route`) the iOS app serves from (IOS.md, "Rust engine"); `src/server/rust/routes.test.ts` keeps `SHARED_TABLE_ROUTES` inside that table and checks each route's answer against the contract.
- **Services.** `createOriDependencies` builds a `RustHost` (`src/server/rust/host.ts`) and three thin services over it: `RustFiles` (reads the routes need beside their own answer: an item, a file's content, a todo, comments), `RustMutationService` and `RustTrashService` (each method one engine mutation, or a few for a batch). The read routes call `createRustReadHandlers` (`src/server/rust/routes.ts`), which lays the live hydration (OpenCode sessions, blocker titles, comment authors) over the engine's items. Write routes run one at a time in a process (`workspaceMutationExclusive`), so a route of several mutations is not interleaved.
- **Index.** `RustIndexCoordinator` (`src/server/rust/coordinator.ts`) follows the workspace's change source (feed, git or walk, `change-source.ts`) and stores its checkpoint in the Rust index (`.ori/cache/index-rust.sqlite`), which the engine refreshes itself after each write. The change log for `/changes/poll` is still `OriChangeTracker` in `.ori/cache/index.sqlite`; a catch-up that refreshed paths or walked records a change with no client there, as `ori-host`'s `catch_up` does, so a client sees what Tide or another writer changed (ASY-03).
- **History.** The engine keeps one `History` per client id. Each step has an id and can be undone or redone while its effects are still as it left them, whatever was recorded after it (`undo` and `redo` take the step id; `history-release` forgets steps). The server's receipt for an action holds the ids of the steps the action recorded and anything undo leaves in place (`capture.externalEffect`, such as a started agent session); undo reverses the steps newest first and the receipt for redo holds the steps undo made. An entry a step placed is put back by its neighbours (before its next one, else after its previous one, else at the end) unless it has left the place between them ("Entry was reordered elsewhere").
- **Known differences from the deleted TypeScript core:** `/fs/write` edits files only (TypeScript also took a directory's metadata file, which no client sent); the server options `ignore` and `trashParent` are not passed to the engine; `/query/get` and cut paste report 400 where TypeScript reported 409 for an unavailable cut entry.
