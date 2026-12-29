# Workspace schema migrations

[Behavior](../design/behavior/features/workspace-migrations.md) owns the user contract.

`.ori/schema.json` stores `{ "schemaVersion": N }` and is tracked with settings. A missing file means version 0. Cache and trash remain untracked. `WorkspaceMigrations` in `src/server/migrations.ts` owns the ordered steps: array index N converts version N to N+1. Startup reads only this one small file. Preview and apply are explicit off-critical-path operations, never part of normal reads or writes.

## Adding a migration

1. Ship read compatibility on every host first. A forward guard only protects versions of Ori that already implement it; it cannot stop an older executable that predates the guard. Restart long-running services and TUIs before applying a new format.
1. Append a named step with a one-line description to `WORKSPACE_MIGRATIONS`. The array length is the current version; never reorder existing steps.
1. Make the step inspect each record immediately before changing it, skip already-converted records, preserve unknown fields, and use atomic file replacement. The service serializes migrations locally; Git races on separate hosts must converge through idempotent conversion. Only bump the workspace version after the whole step succeeds.
1. Test a copied workspace: preview, apply, interruption/rerun, concurrent calls, no-op rerun, and refusal of writes on a newer version. Test migration UI in a fixture workspace. Never develop a migration against live data.
1. Update the behavior catalogue and SDK. Review undo snapshots, trash restores, old API inputs, indexes, saved queries, and external callers for paths that can restore old data.
1. After all hosts and workspaces have upgraded, remove legacy read compatibility in a separate change. Keep the migration step for older workspaces that may still be opened.

Migrations do not enter session undo history. A failed step leaves its version unchanged, while already converted records remain safe to rerun. The server refreshes its index and publishes a change after apply. Explicit preview counts can walk the workspace; the ordinary status check must stay O(1).

## Holding a step

A step with `held: true` counts toward `currentVersion`, so the guard lets a workspace that has taken it through, and a process's `currentVersion` proves it has the compatible code. It is left out of `pending`, so no client prompts, and it runs only with `ori migrate --include-held` (`includeHeld` on `ori.migrations.preview` and `ori.migrations.run`). Hold a step while code reaches every host, and remove the flag once every workspace has taken it. Version 3 is held now.

## Version 1: From/by schedules

The step rewrites legacy `schedule.date` in todo `.ori.json` files to equal `from` and `by`, preserving explicitly present new ends and every unknown field. It includes recoverable trash so restoration cannot bring back Date. It skips symlinks, nested Git repositories, `.git`, `node_modules`, and the device-local `.ori/cache`. Missing or malformed metadata fails the step rather than marking a partial upgrade complete.

Read compatibility was removed on 2026-10-25 after the personal and work workspaces reached version 1. Reads and the API now ignore or reject Date; only this step converts it. Session history is in memory and captures fields from current reads, so Undo cannot restore Date. Trash is untracked and per host, so a host that did not run the step can still hold trashed todos with Date; restoring one brings it back unscheduled.

## Version 2: Standard files

[Behavior](../design/behavior/features/workspace-migrations.md) MIG-06 owns the contract; `src/server/migrate-standard-files.ts` is the step.

Ori reads and writes only the new formats at every schema version: new text is a Markdown file in content mode, there is no `block` item type, a new link is a `.uri` file, and heading links accept only `.md` targets. Only this step reads `.block` and `.link` files. `OriMutationService.create` does not map old names, so a client that names a `.link` file gets that file.

A workspace still at version 1 is not refused. Clients and `ori migrate` offer the step through the normal prompt, and writes continue: new text is already a Markdown file in content mode, so the step converts only what is old. Until it runs, the workspace's `.block` and `.link` files show as plain text files instead of text items and links.

The step walks with the workspace ignore policy, skipping nested Git repositories, symlinks, and `.ori/` apart from `.ori/views`. It plans each directory in `order` then name order, so the same files get the same names, and writes the plan to `.ori/migrations/standard-files.json` before touching anything. It then renames files without changing their bytes, rewrites `order`, `/path` references, and `display`, and rewrites heading URIs, `[[...]]` and Markdown links, `.ori/view-state.json`, and settings favourites. The step reads `.block` and `.link` directly, including the old heading URI form, since nothing else does.

Run it on one host, with that host's my-sync timer stopped, and commit only what it changed. The manifest lets a rerun finish an interrupted conversion with the same names and repair any `order` that still names an old path.

The rollout first held the step, then released it on 2026-11-07. The personal workspace took it on 2026-11-08 and the work workspace later that day. The `migrate:standard-files` sweep script and `ori check`'s `format-old` warning were removed on 2026-11-09, along with the held-step mechanism, which version 3 restored.

Trash is not migrated. It is untracked and per host, so conversion could never be complete, and tracked trash records name their old paths. A restored `.block` or `.link` shows as a plain text file, so both stay in `TEXT_EXTENSIONS`. Its type follows the extension like any file, except that `link` is reserved for `.uri` files, so a `.link` file's type is `file`. Session history is in memory, so restart services after applying. An old Undo that names a converted path fails with a conflict rather than restoring anything.

Saved queries are not rewritten beyond their path references: `type:md` starts to match converted text, and `type:block` matches only leftover `.block` files. No saved query in the personal workspace matched text.

## Version 3: Comments

`src/server/migrate-comments.ts` is the step; it is held. A directory's metadata moves from `.ori.json` to `.ori/meta.json`, and its comments from `log/<name>.md` to `.ori/comments/<name>.md`. Every file keeps its name and bytes, so Git records 100% renames. The root also gains `.ori/settings.json` as `{}` when it has none, since the root marker becomes that file.

**Compatibility period.** Ori reads both formats at every schema version: metadata from the current format's file, else the other; comments from the union of both folders, the current format's copy winning. Writers follow the schema: below 3 nothing on disk changes, and at 3 metadata and new comments go to the new locations and a leftover `.ori.json` is removed on the next write. The step stays held until every Ori process on my-pc, my-server and the Macs reports `currentVersion: 3`, which proves it has the compatible code. Then run `ori migrate --include-held --apply` once on each workspace, on one host with that host's my-sync timer stopped, commit what it changed, and restart Ori services and OpenCode servers. After both workspaces are at 3, remove the `held` flag, read compatibility for `.ori.json` and `log/`, and the `todo.logs` alias in a separate change; the step stays for older workspaces.

The step walks with the workspace ignore policy, skipping nested Git repositories, symlinks, any `.ori/` folder except the root's `.ori/views`, and ignored files. It writes `.ori/migrations/comments.json` (every comment's old and new path, and each directory whose `log/` held comments) before touching anything, so a rerun finishes an interrupted conversion with the same targets. Moves hard-link the file to its new name and then remove the old one, so a crash never loses a file, and a destination with different bytes fails the step instead of being overwritten.

- A `log/.ori.json` holding only `order` and `display` is deleted once its files move, and the emptied `log/` is removed. A `log/` holding anything else, such as other files or a `.ori.json` with other fields, stays, is reported on the console, and its `.ori.json` is not converted. The parent's `order` loses `log` when the folder is gone.
- Every Markdown file in a `log/` becomes a comment, including documents that were never log entries. Comments sort by name, so a file whose name does not start with a date is renamed with its time as a prefix: its `createdAt`, else the author time of the commit that first added it (`git log --follow --diff-filter=A`), else its modified time. Its bytes do not change, and the manifest keeps the chosen name for reruns. In `~/my` on 2026-11-09 that was one file, `tools/ori/todos/log/agent-session-integration.md`.
- A directory in a `log/` gets no metadata of its own: the step never converts a `.ori.json` inside a folder named `log`.
- References to moved comments are rewritten: heading-style `ori:/<dir>#<path>` URIs in `.uri` files (the directory part becomes the directory that owns the comment), symlink targets (relative or absolute), Markdown and `[[wiki]]` links in `.md` files and in metadata, `/path` entries in `order`, `.ori/view-state.json`, and settings favourites. A moved comment's own relative links are rewritten to keep their targets. A comment is never changed otherwise, including the 86 that have no frontmatter.
- A metadata file's relative links are rewritten as if the file were still at `.ori.json` in its directory.
- A todo's activity time includes its metadata file's modified time, and Git writes every moved `.ori/meta.json` fresh on each host that pulls the step, so Active shows every todo as active at pull time for a while afterwards. Accepted as a one-off on 2026-11-09; a fresh clone of the workspace does the same.
- The trash is not migrated. It is untracked and per host, so conversion could never be complete; a restored old-format directory is read by the compatible code. Session history is in memory, so restart services after applying.

Preview counts metadata files, comment files, references to rewrite, and the root marker, and the summary also lists the log folders it would remove or keep. Reruns count only what is still left, so a finished workspace reports zero.

## Version 4: Query folders

[Behavior](../design/behavior/features/workspace-migrations.md) owns the contract; `src/server/migrate-query-folders.ts` is the step. It is not held, so it follows held step 3 and runs when step 3 is released or with `--include-held`.

Ori reads a legacy `type: "query"` as a folder whose metadata has `query`, with no title, at every schema version, so a workspace works before the step runs and a query restored from trash still reads as a folder with a query. The step deletes `type`, `id`, and `title` from each such metadata file, deletes `description` when it is empty, and keeps every other field in its place. It writes the file atomically. A todo with a query has `type: "todo"` and is not touched.

It walks like the comments step, with the workspace ignore policy, skipping nested Git repositories, symlinks, and `.ori/` apart from `.ori/views`, so trash is left alone. It reads either layout, `.ori.json` or `.ori/meta.json`, so it works in a preview taken before step 3 and in the apply that follows it. It reads and parses every file before writing any, so malformed metadata fails the step with no change, and it needs no manifest: a converted file no longer matches, so a rerun converts only what is left. Preview prints each folder whose title differs from its name, since that label changes to the name, and counts the files it would change.

Run it with `ori migrate` and `ori migrate --apply` on one host, with that host's my-sync timer stopped, and commit what it changed. Restart Ori services and TUIs on every host before applying, since an older process reads a converted folder as a plain folder with no results until it restarts.

## Version 5: Todos in the Todo app

5 means the workspace's todos are `*.todo.md` files that the Todo app owns (MIG-08). Taylor's workspace took it on December 29, 2026; Ori has no step from 4 to 5 and never writes 5. It knows the version, so it still writes at 5 and refuses only above it. The engine (`core/ori-data/src/moved.rs`) refuses to write an old-format todo or to make one appear, and `refuseMovedTodos` covers the TypeScript paths that skip the engine or act before it. Todos left behind can still be read and moved to trash, and a move leaves their links as they are. In web, a path that no longer opens and that `.todo/moved.json` names goes to its todo in the Todo app (`src/web/lib/moved.ts`). Ori builds from before this check in their engine only, so the iPhone app and any running server or Mac app must be updated before a workspace takes 5.

The next Ori step cannot be number 5: give version 5 a step that does nothing and start at 6.
