# Ori CLI

This reference owns shell invocation, input/output, and embedded runtime
details. [Workspace and local capabilities](../design/behavior/features/workspace-and-local.md)
owns the headless-surface boundary; [Editing](../design/behavior/patterns/editing.md)
and [Files](../design/behavior/features/files.md) own intended editing outcomes.

The TUI remains the default when `ori` is run without a subcommand. The shell
commands below are small adapters over the generated Ori API; use `ori api` for
other operations rather than expecting a CLI command for every endpoint.

## List a folder

```sh
ori ls [path]
ori ls -l --all tools/ori/todos
ori ls --json views/today
```

`ori ls` prints one line per entry in the order Ori shows it: the rendered label
(headings with their `#` markers, text items, `[ ]`, `[x]`, or `[-]` todos by
status, `name/` for folders), then the entry's
workspace path, and `-> target` for symlinks, which are labeled by their
target. Blank text items are skipped. A folder or todo with a query lists its own entries and results as
one list, as both clients do. The workspace hidden and filter rules apply; a
final line counts what they removed, and `--all` shows those entries with a
`(hidden)` or `(filtered)` mark. `-l` adds todo fields (status, schedule,
reminder, blocked, assignee), and `--json` prints the rows instead.

`ori migrate` previews pending workspace migrations and `--apply` runs them.
A step held back during a rollout runs only with `--include-held`; see
[WORKSPACE_MIGRATIONS](WORKSPACE_MIGRATIONS.md).

`ori init [directory]` marks a directory as a workspace root by writing
`.ori/settings.json` as `{}` when it is missing. Commands find their workspace as
the nearest ancestor of the working directory holding that file (or, until the
old format is removed, `.ori/schema.json`), else the configured default.

## Read and write editable documents

```sh
ori read [path]
cat edited.md | ori write [path]
```

Paths are resolved from the current working directory and must stay inside the
active workspace. Omitting the path selects the current directory. `ori read`
writes the exact editable representation to stdout, without a JSON envelope or
added newline. `ori write` replaces that representation from stdin and produces
no stdout output. Errors and diagnostics go to stderr with a nonzero exit code.

The editable representation and supported document kinds are documented in
[Scripting's directory document codec](SCRIPTING.md#directory-document-codec).

## Item display

```sh
ori display content notes/plan.md notes/photo.png
ori display file notes/plan.md
ori display content --default notes
```

`ori display` sets how entries show in the Document layout, in each entry's own
directory. With `--default` it sets a directory's default for its Markdown files.
The rules are owned by the [behavior catalogue](../design/behavior/features/layouts.md).

## Add files

```sh
ori add photo.png plan.pdf notes.md --to notes/trip
ori local notes/trip/photo.png.uri
```

`ori add` adds each local file to the folder named by `--to`, resolved from the current working directory like other paths, and prints the workspace path it created, one per line. Ori decides where the bytes live: text Ori can edit becomes an ordinary file; a SQLite database (recognised by its header, whatever its name) is stored in the database home and linked (see Databases below); anything else is written into the folder as an ordinary file, whatever its type or size. A taken name gets a numeric suffix, so nothing is overwritten. The command runs the same `POST /api/fs/add?parentPath=<folder>&name=<file name>` operation as the web client, whose body is the raw file bytes; the rules are owned by [Links and symlinks](../design/behavior/features/links-and-symlinks.md).

`ori local <path>` prints a local path holding the item's real bytes: the file's own path for an ordinary file, and for a `.uri` link to a Dropbox file a downloaded copy named with the file's extension, and for a link to a database on this machine the live database's own path (a database on another machine is refused; use `ori sql`). Read from the path; do not write to a downloaded copy. It runs `POST /api/fs/local`.

## Databases

```sh
ori new-db plans.db --to notes
ori sql notes/plans.db.uri 'create table plans(id integer primary key, title text)'
ori sql notes/plans.db.uri 'insert into plans(title) values (?)' --param 'write docs'
ori sql notes/plans.db.uri 'select * from plans where id > ?' --params '[0]'
ori sql notes/plans.db.uri --json < query.sql
ori link sqlite://my-server/var/lib/example/data.db --to notes
ori link 'dropbox:/Camera Uploads/photo.png' --to notes --name photo.png
```

A database is a `.uri` link file holding `sqlite://<host>/<absolute path>`, where `<host>` is a name from `tools/infra/hosts.yml`; Ori shows it as the database. Ori keeps the databases it creates or is given in its database home, `/var/lib/ori/db/<folder path>/<name>` on my-server, whichever machine the command runs on, and backs them up nightly. `ori add` takes a SQLite file there, `ori new-db <name> --to <folder>` creates an empty one (`POST /api/database/create`, a name and a folder, one Undo step), and `ori link <uri> --to <folder> [--name <name>]` records one that lives elsewhere, or any other link, placing `<name>.uri` at the top of the folder (the name defaults to the last part of the target's path; it runs `POST /api/link/clip`). Removing a link never touches the database. The rules are LNK-19.

`ori sql <path> [sql]` runs SQL on the database a link file names (`POST /api/database/sql`, LNK-22). The SQL is the argument or stdin. Any statement runs, reads and writes alike, and writes are not Undo steps. Each `--param` supplies the next `?` and is read as JSON when it parses (`5`, `null`, `true`, `"5"`) and as text otherwise; `--params` takes all of them as a JSON array. With parameters the SQL is one statement; without, it may be a script of several statements, which prints only the number of rows it changed. The default output is a padded table with a count line (cells over 60 characters are cut, a blob shows as `<blob N bytes>`, NULL as `NULL`); `--json` prints the result, `{ columns, rows, changes, lastInsertRowid, truncated }`, where `rows` are arrays in column order, a blob is `{ "$blob": <byte length> }`, and `truncated` is true when more than 10,000 rows were left out. A repeated column name gets a suffix (`id`, `id:1`).

Ori opens the file in process when the link's host is the machine it runs on, and otherwise runs `bun <repo_root>/tools/ori/src/server/sqlite-host.ts` on the owning host over SSH (`ssh -o BatchMode=yes -o ConnectTimeout=5`, with a shared connection kept in `~/.cache/ori/`), sending the request as JSON on stdin; the host's repo root comes from `tools/infra/hosts.yml`, and its checkout must be on a revision that has the script. The machine's name is its hostname without `.local`, or `ORI_HOST`. `ORI_DB_HOST` and `ORI_DB_ROOT` move the database home, and `ORI_SQLITE_REMOTE_SCRIPT` replaces the script path, for tests. The Node CLI build cannot open SQLite files and reports that, and it has no host list to reach other hosts.

## Generated API passthrough

```sh
ori api document.read '{"path":"views/today"}'
ori api document.write - < request.json
ori api --list
ori api decisions.create '{"parentPath":"drawer","title":"Pick one","questions":[{"title":"Which?","options":["A","B"]}]}'
```

`ori api` resolves dot-separated operation IDs from the generated SDK, accepts
one JSON object argument or `-` for JSON on stdin, and prints the API response as
JSON. Operation names and summaries come from OpenAPI. API request paths are
exact workspace-relative paths and are never rewritten relative to the current
directory. Misspelled operation names include nearby methods when available.

The initial shell surface has no `ori patch` command. Exact document patches
remain available through the API passthrough as `document.patch`.

## MCP server

```sh
ori mcp
```

`ori mcp` serves the same agent tools as the OpenCode plugin over stdio MCP:
operation `ori.todo.logs.append` becomes the tool `todo_logs_append`, plus a
`guide` tool over `src/agent/guide/`. The workspace resolves from the server's
working directory. From workspace schema 5, where todos are the Todo app's, neither
offers todo or decision operations; the plugin keeps their names only to say what
replaced them. Unlike the plugin, it cannot default `todo.assign`'s
assignee or the author of `comments.add` (or `todo.logs.append`) to the calling session. Claude Code installs it from
`tools/agent/config/claude/mcp.json`.

## Runtime

`read`, `write`, `api`, and `mcp` run Ori embedded in the CLI process, like every other
client. Calls that read the index (`ls`, queries, search, moves) first catch the
shared index up from git, building it if it has no complete build. Calls on
exact paths (`read` and `write` of a text file, `todo.get`, `todo.create`,
`todo.update`, `todo.complete`, `todo.logs.list`, `todo.logs.append`,
`comments.list`, `comments.get`, `comments.add`, `comments.update`, `get`,
`fs.read`, `fs.write`) skip that and touch only their paths, publishing what
they change; see "Index coordinator" in [ARCHITECTURE](ARCHITECTURE.md).

On a machine where nothing but Ori writes a workspace (no git pulls, hand
edits, or other tools), list it in the global config to skip the git checks
entirely:

```json
{ "soleWriterWorkspaces": ["~/notes"] }
```

in `~/.config/ori/config.json` (or `$XDG_CONFIG_HOME/ori/config.json`). Paths
may start with `~` and must name the workspace root. Changes made outside Ori
then appear only after `ori index refresh` or `ori index rebuild`.

### Index change sources

By default the index finds changes made outside Ori through git. Where
something else already knows which files changed, such as Tide's change journal,
name the command that prints it in the global config instead of paying for git
or a walk:

```json
{
  "changeFeeds": {
    "~/my": { "command": ["tide", "changes", "~/.config/tide/my.json"] }
  }
}
```

The key is the workspace root, which must be the root Tide syncs, because the feed
reports paths relative to it. Ori runs the command with `--since <cursor> --json`
appended and reads `{"deviceId": "...", "cursor": <latest>, "reset": <bool>, "paths": [...]}`
from its output; it keeps the cursor and device id in the index and walks the
workspace when the feed answers `reset: true`, names another device, or the
command fails. A leading `~/` in a
word of the command is expanded; use an absolute path for the program when the
process's `PATH` lacks it. A workspace that has a feed ignores
`soleWriterWorkspaces`. The desktop hosts (my-pc, my-server, my-macbook) all
use the entry above with `"~/.local/bin/tide"` as the program; an edit made by
hand while the Tide daemon is stopped reaches the index when the daemon next
scans. Hosts that embed Ori pass `changeFeed` to
`createOriApplication` instead; see "Index coordinator" in
[ARCHITECTURE](ARCHITECTURE.md).

## Node build

```sh
bun run build:node-cli
node dist/ori-node.mjs ls todo
bun run build:node-cli --outfile /path/to/ori.mjs
```

`build:node-cli` bundles `src/cli/main.ts` into one minified ES module for Node
22.13 or later, at `dist/ori-node.mjs` unless `--outfile` names another path. It
loads Ori's Rust engine from `ori-node.node`, which the build copies beside the bundle from `core/dist` when this checkout has built its current Rust source (`bun core/scripts/build-node.ts`; the module is per platform). Without one, the first run downloads the prebuilt engine of that source for the platform (about 4 MB) into `~/.cache/ori`, so a machine with Node and no Rust toolchain runs it; see "Binding" in [ARCHITECTURE](ARCHITECTURE.md#rust-engine). The bundle
has every command above except `mcp` and the TUI, uses `node:sqlite` for the
index, and has no OpenCode connection, so session links show as unavailable.
The bundle carries no service registry or host names;
`src/cli/node-cli.e2e.test.ts` builds it, runs the commands with the bundled
Node 22 runtime against a scratch workspace, and checks the bundle for personal
hosts and paths. Set `ORI_TEST_NODE` to run it with another Node binary.

## Check and standalone tools

```sh
ori check [workspace] [--base <ref>] [--json]
ori usage [workspace] [--days 30] [--by command,surface,submenu,target] [--json]
```

`ori check` validates a workspace's files without the index: metadata in either
format, comments (old-format ones inside todos, new-format ones everywhere),
IDs, blockers, and references. Editing a comment is allowed; deleting one is a
`comment-deleted` warning. With `--base`, it also compares the files with
that explicit Git ref and detects introduced data mistakes
([workspace-and-local.md](../design/behavior/features/workspace-and-local.md) WSP-08,
DEC-57). Problems in files unchanged since the base are counted but not listed.
It exits 0 without errors (warnings are advisory), 1 on edit problems, and 2
when it could not check, such as an unavailable base or unreadable workspace.

`ori usage` totals the commands the clients on this machine ran in the workspace,
largest first, grouped by any of `command`, `surface`, `submenu`, `target`, and
`client` (ST-16; [ARCHITECTURE](ARCHITECTURE.md) "Command usage"). It reads the
device-local `.ori/cache/commands.log` and prints "No commands recorded" when
there is none.
It never authorizes actions or selects a publication baseline. The rules and their meanings live in
`src/check/check.ts`, and the files guide's reference section is generated from
them.

Ori's apply builds the standalone tools into `tools/ori/dist/standalone/` on
every host, and `bun run build:standalone [--out <directory>]` writes them
anywhere else. Ori places them in no workspace; a consumer copies `ori.mjs` and
`README.md` where it wants and points its agents at the guide. The script runs
on Node 18+ without Ori, dependencies, or SQLite, from the workspace root:

```sh
node <path>/ori.mjs help
node <path>/ori.mjs check --base <workspace-supplied-ref> --json
node <path>/ori.mjs complete todo/my-task --as-of 2026-10-21 --time-zone America/New_York --json
node <path>/ori.mjs reopen todo/my-task --json
```

Operation JSON contains `path`, `advanced`, and resulting `metadata`; failures
exit 2 with an `error` object. `--as-of` controls recurrence's local date, not
the completion timestamp. Without it, today uses the supplied time zone or the
machine default. The generated guide documents lifecycle side effects and
reference repair. These commands do not synchronize or publish workspace data.

`ori.mjs` is a Bun bundle of `src/standalone/main.ts` for Node 18 or later,
about 600 KB unminified; `help` prints the embedded README. The build rewrites a
file only when its bytes change.
