# Directory metadata migration

This is a historical conversion runbook, owning migration mechanics rather
than current UX. The runtime reads only canonical directory metadata; the
tools remain available for older workspace copies. [Architecture](ARCHITECTURE.md)
owns current storage, and [the behavior catalogue](../design/behavior/README.md) owns
intended user-facing behavior. Rollout prerequisites below describe the original
legacy-to-canonical transition, not a pending product adoption.

`scripts/migrate-directory-metadata.ts` converts the marker/frontmatter storage
used by older Ori workspaces to directory metadata. It is an explicit,
workspace-wide filesystem migration, not an ordinary Ori mutation.

## Invocation

The workspace argument is mandatory and must name a real directory containing a
real `.ori/` directory. The command is a dry run unless `--apply` is supplied:

```sh
bun tools/ori/scripts/migrate-directory-metadata.ts --json /path/to/workspace
bun tools/ori/scripts/migrate-directory-metadata.ts --apply /path/to/workspace
```

Run the first command, inspect every reported conflict and planned change, and
resolve conflicts before applying. `--json` emits a machine-readable plan
summary; without it the plan is human-readable. The script never defaults the
workspace to the current directory. `--apply` is intentionally explicit and is
for Taylor to run later on a disposable copy or the intended workspace; agents
must not apply this migration to live or worktree user data.

Stop Ori before applying. The script checks all source fingerprints again just
before its first write, so it refuses to apply a plan after a source or
destination has drifted. Individual files are written through temporary files
and renamed atomically. A multi-file migration is not a workspace transaction:
if a later operation fails, do not manually guess at the state—run the dry run
again. Already-written canonical metadata and README files are recognized when
they exactly match the migration, so retrying is safe.

## Resulting storage

Only a converted todo/query directory receives a new `.ori.json`. Existing
ordinary directories are not made into metadata-bearing directories and are
not reordered merely because they were scanned. An existing `.ori.json` is
updated only when the migration must rewrite a path/reference or an order entry
that names a converted child. Existing metadata and unknown fields are retained
byte-for-byte in value; untouched files and ordering are left alone.

Each converted directory's `.ori.json` has an `order` array containing exact
local child filenames. Existing order entries are retained when they still name
a final child, then missing physical children are appended in the filesystem's
enumeration order. `.ori.json` and the control directory itself are not order
entries.

For a todo directory, typed `index.md` wins over `TODO.md`. If there is no typed
index, `TODO.md` is the fallback marker. The selected marker's frontmatter is
flattened into the containing `.ori.json`, including IDs, statuses, schedules,
reminders, and unknown fields. Its body becomes `description` when it is short,
single-line, and plain; substantial or Markdown/link-bearing prose is kept
byte-for-byte (apart from reference rewrites) in `README.md`. A missing legacy
ID or title remains absent; the migration does not manufacture fields solely to
classify a directory. Explicit malformed values are preserved and surfaced to
the runtime's normal validation rather than silently repaired. A pre-existing
description or README is never overwritten; a disagreement is reported before
any write.

For a query Markdown file whose frontmatter has `type: query`, the normal
conversion is `name.md` → `name/`. Its frontmatter becomes `name/.ori.json`;
`query`, `sort`, `group`, and all unknown fields are retained. Legacy
`childOrder` is converted through the legacy result snapshot into the current
single `order` array (own filenames and slash-prefixed workspace references);
neither `childOrder` nor `resultOrder` remains in current output. A query body follows the same description/README rule. Existing
extensionless destinations, metadata, descriptions, or README content are
merged only when they agree; otherwise the plan has a conflict.

An old marker path maps to the emitted README when one is emitted, and to the
todo directory otherwise. An old query-file path maps to its new query
directory (not its README). This rule is used for Markdown links, wiki links,
known metadata link fields, query path predicates/pins, symlink targets, and
parent `.ori.json` order entries. Relative Markdown destinations are rendered
relative to the new README location, so links remain correct when query prose
moves from `queries/name.md` to `queries/name/README.md`.

Secondary markers are deliberately conservative. A typed `index.md` alongside
`TODO.md` leaves the secondary file untouched and reports a conflict rather
than deleting potentially meaningful data. An `index.md` declaring `type:
query` inside a directory is likewise a conflict. A plain, untyped `index.md`
is an ordinary child when `TODO.md` is selected.

## Traversal and derived state

The scan honors the root `.gitignore`, always excludes `.git/`,
`node_modules/`, `.ori/cache/`, and `.ori/trash/`, and never follows symlinks.
`ORI_IGNORE` and optional `ignore`/`ignores`/`ignoreRules` arrays in
`.ori/settings.json` are added using the same ignore-rule syntax. `.ori/views/`
and its saved queries are an explicit exception to the ordinary `.ori/`
exclusion, while nested ignored directories and `node_modules` remain excluded.
Other `.ori/` control files are not migrated. After a plan
with changes is applied, known disposable SQLite index files under
`.ori/cache/` are removed so Ori can rebuild them; trash is never touched.
The scan reads payloads only for legacy Markdown, `.block` reference-bearing
files, `.ori.json`, and the explicitly needed settings file. Large or binary
ordinary entries are represented by their path/kind for collision and order
checks without being decoded into memory.

The migration does not rewrite arbitrary prose, external URLs, code spans, or
unknown metadata values. It rewrites resolved Markdown/wiki references and the
known path-bearing fields listed above. Invalid paths, malformed metadata, path
collisions, and destination drift are reported as conflicts. A dry run makes no
filesystem changes, including no cache changes.

## Historical Git-backed rollout

Treat a Git-backed workspace as one migration, not as eight independent local
edits. Before cleanup is merged, use this checklist for all eight workspace
copies/entries in the rollout inventory:

1. Update Ori and its SDK/runtime to a compatible revision on every machine
   that can read or write the workspace. Do not let an old writer run against a
   new directory schema.
2. Stop Ori services, TUIs, reminder jobs, and other writers on every machine.
   Confirm no process is writing the workspace before using `--apply`.
3. Choose one authoritative checkout/copy. Run the dry run there, review all
   conflicts and changes, and make the one apply there. Do not independently
   migrate multiple Git clones of the same workspace while sync is active.
4. Sync/commit the resulting metadata, directory moves, README files, and
   reference rewrites through the normal Git workflow. The other copies should
   receive the one migration through Git sync, not race it with their own
   migration.
5. On each of the eight entries, validate that converted todos and queries
   open, links/pins/symlinks resolve, exact child order is intact, and ordinary
   files/directories gained no `.ori.json`. Re-run the dry run on each copy and
   require no changes and no conflicts.
6. Only after all eight validations pass, restart the compatible services and
   merge or remove legacy-cleanup code. Keep the migration commit and any
   rollback copy until that point.

If a copy drifted or a writer restarted, stop and rerun the dry run against
that copy. Never resolve a conflict by deleting a marker, README, metadata, or
Git state by hand without preserving its contents first.

## Optional Legacy Order Cleanup

After migration, `order` is the only physical ordering field. The runtime
ignores leftover todo `childOrder`. The historical cleanup tool previews by
default; run from the repository root:

```sh
bun tools/ori/scripts/strip-child-order.ts /path/to/workspace
bun tools/ori/scripts/strip-child-order.ts /path/to/workspace --apply
```

It removes a todo's `childOrder` only when every named child directory is
already in `order` or no longer exists. It reports unsafe metadata and exits
with code 2 instead of removing order information that still matters. Inspect
the preview and resolve unsafe cases before Taylor applies it. Query
legacy `resultOrder` is not removed by the child-order stripping tool. Use the
[query-order migration](QUERY_ORDER_MIGRATION.md) for that format.

Historical rollout record (2026-09-18): Taylor's workspace was migrated
on the PC and synced to the server and MacBook. Leftover todo
`childOrder` fields were stripped that day. This record is not verification of
any other workspace copy's current state.

## Assignment Migration

The assignment migration (`bun run migrate:assignees`) and the session URI migration (`migrate:session-uris`) have run on every workspace and were removed with core's `opencode-session` link target, which they read; check out an earlier revision to run them. For older session-link/named-agent storage, run from `tools/ori`:

```sh
bun run migrate:assignees --root ~/my
bun run migrate:assignees --root ~/my --apply
bun run migrate:assignees --root ~/my --apply --choose 'todo/path=opencode://session/ses_abc123'
```

The script previews by default. It converts current session links into one
assignee, preserves current and historical links as unattributed system log
entries, removes migrated links and empty session directories, removes obsolete
named-agent assignments, and rewrites saved `session:true` queries to
`assigned:true`. Multiple current identities require an explicit `--choose`;
the todo is otherwise left untouched. Terminal todos keep references in logs
and receive no assignee. Stable migration log filenames make reruns safe.
The runtime supports only the new format. Current storage and authorship are
documented in [Architecture](ARCHITECTURE.md#assignment-and-comment-storage).

## OpenCode session URI migration

Deploy the dual-scheme Ori reader before changing `openCodeSessionUri` or
publishing migrated workspace data. Confirm Ori services and long-lived
OpenCode plugins on every syncing host have loaded the compatible reader,
then deploy the canonical writer. A single my-sync update is not a rollout
barrier: hosts can pull and restart at different times.

Preview, then apply through Ori's todo API:

```sh
bun run migrate:session-uris --root ~/my
bun run migrate:session-uris --root ~/my --apply
```

The script rewrites only todo `assignee` and `review.url` values under `todo/`
(override with `--todo-path`). It does not follow symlinks, rewrite log authors
or text, or touch other links and memory. Equivalent assignments create no
reassignment log. Reruns report no changes. See [agents and sessions](../design/behavior/features/agents.md)
for the canonical identity and legacy-read contract.
