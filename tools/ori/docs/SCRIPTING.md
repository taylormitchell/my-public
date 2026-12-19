# Ori Scripting

This reference owns SDK recipes, document serialization, and embedded-script
runtime details. [The behavior catalogue](../design/behavior/README.md) owns intended
user-facing outcomes; these recipes describe the current API, not client conformance.

Use Bun when an operation needs to compose Ori with files, another SDK, or an
external API. For a small one-off, run the code as a Bun eval from `~/my`:

```sh
bun -e '
import { ori, print } from "@my/ori/script";
print({ workspaceRoot: ori.workspaceRoot });
'
```

For a multi-line or reusable operation, put the script in `~/my/tmp/` and run
it from `~/my` with `bun run tmp/name.ts`. That location is ignored by Git.
Import the script client from the stable entry point:

```ts
import { ori, print } from "@my/ori/script";
```

`@my/ori/sdk/script` remains compatible.

Initialize a local workspace before using the script client when needed:

```ts
import { initOriWorkspace } from "@my/ori/script";

const workspace = await initOriWorkspace({ path: "./project" });
```

Initialization creates the directory and its `.ori/settings.json` marker (as `{}`
when missing) only. It is a local
filesystem operation, not an API operation, because accepting arbitrary server
filesystem paths remotely would be unsafe.

## Paths

Every API path is an exact filesystem path relative to `ori.workspaceRoot`,
without a leading slash. Extensions are part of file identities. Do not shorten,
normalize, or infer paths from titles. If a caller starts with an absolute path,
it can remove the exposed root using its preferred path library.

Paths are always relative to `ori.workspaceRoot`. For example, the todo store in
the personal workspace uses paths such as `tools/ori/todos`.

## Create Related Todos

Use returned paths for dependent writes instead of reconstructing slugs:

```ts
import { ori, print } from "@my/ori/script";

const project = await ori.todo.create({
  parentPath: "tools/ori/todos",
  title: "Review proposal",
});
const followUp = await ori.todo.create({
  parentPath: project.path,
  title: "Send feedback",
  links: [project.path],
});

print({ project: project.path, followUp: followUp.path });
```

Todos are JSON-backed directories. Use `description` for a short summary and
an ordinary `README.md` child for substantial Markdown. Updating `description`
never deletes or converts an existing README. `README.md` is content, not a
type marker.

Set a todo's primary external page with `url` when creating it, or with
`ori.todo.update({ path, patch: { url: "https://example.com/issue/123" } })`.
Use `{ url: null }` to clear it. The separate `links` array holds supporting
references.

## Placement

`todo.create`, `file.create`, `file.createMany`, `directory.create`,
`symlink.create`, `query.create`, `move`, `moveMany`, `moveAndLeaveLinks`,
`moveAndLink`, `copy`, and `paste` place their entries at the top of the parent when no
placement is given, so new and moved items are noticed rather than landing in
whatever section happens to be last. Clients pass an explicit position for
their own commands, which keep the insertion points in
[Placement and ranges](../design/behavior/patterns/placement-and-ranges.md).

| Input | Placement |
| --- | --- |
| nothing | Top of the parent |
| `position: "top"` or `"end"` | Top or end of the parent; `relativeTo` is ignored |
| `relativeTo` | Directly below that sibling |
| `relativeTo` with `position: "above"` or `"below"` | Above or below that sibling |
| `heading` | Directly below that heading, at the top of its section |

`heading` names a heading in the parent by its text item path or its text,
case-insensitively, with or without the `#` markers (`"Waiting"` or
`"## Waiting"`). It cannot be combined with `relativeTo` or with a position
other than `top`, and an unknown or ambiguous heading is rejected with the
parent's headings listed. `above` or `below` without `relativeTo` is rejected.
`reorder` and `reorderMany` keep their required explicit position.

```ts
await ori.todo.create({ parentPath: "areas/home", title: "Reply to Eduardo", heading: "Do next" });
await ori.move({ path: "areas/home/reply-to-eduardo", parentPath: "areas/home", heading: "Waiting" });
await ori.file.createMany({ parentPath: "drawer", texts: ["Appended"], position: "end" });
```

## Read A Directory Projection

Use `ori.list` for the ordered projection shown when a directory is open in the
TUI. Each entry has its exact path, `entryKind`, `presentationKind`, and
`renderedText`; an entry that reads as text in Document, a one-line Markdown file
in content mode, also preserves `rawText`. Hidden entries are
omitted unless explicitly requested. Directory metadata (`.ori.json`, or
`.ori/meta.json` at schema 3), any directory's `.ori/` folder, and comments are
storage and never listed, even with `includeHidden`; an old-format `log/` folder
is a hidden entry ([model contract](../design/behavior/foundations/model.md)).

A folder or todo with a query includes its own entries and matching results in the same order
as `document.read` ([QRY-05](../design/behavior/features/queries.md)). Each row has
`isResult`: results are `true`, physical entries are `false`. A result's `path`
is the matched item's real workspace path, not a child path of the folder.
`asOf` and `timeZone` set the client date for date predicates. `ori ls` uses
this same projection.

```ts
const directory = await ori.list({ path: "tools/ori/todos" });
for (const entry of directory.entries) {
  print({ path: entry.path, kind: entry.presentationKind, text: entry.renderedText });
}
```

Use `includeHidden: true` only when hidden entries are needed. Pass `entryPaths`
to `list` to read only those children, in that order, without listing the rest;
a child that is missing is left out. Use the exact
returned entry paths with the generic structural operations. Removal always
moves entries to recoverable trash and accepts mixed entry types:

```ts
const removed = await ori.remove({ paths: ["notes/call-the-bank.md", "notes/archive"] });
print(removed);
```

Use the document API for stable editable content. `document.read` and
`document.write` work on directories and supported text files; `document.patch`
applies exact sequential replacements when that is more convenient:

```ts
const document = await ori.document.read({ path: "tools/ori/todos" });
const updated = await ori.document.write({
  path: document.path,
  content: `${document.content}\nNext step`,
});
```

The lower-level `ori.fs.read` and `ori.fs.write` operations read and replace
text-file source, with `expectedHash` available to reject stale writes. The CLI
offers `ori ls`, `ori read`, `ori write`, and `ori api`; see [Ori CLI](CLI.md).

## Directory Document Codec

`document.read` returns `path`, `resolvedPath`, `content`, `hiddenPaths`, and
`filteredPaths`. Text files return complete source including frontmatter.
Directories serialize their direct children as the clients show them: entries
the workspace `hidden` rule drops or the `filter` rule folds are left out and
listed in `hiddenPaths` and `filteredPaths`. Pass `includeHidden` or
`includeFiltered` to read, write, or patch with them included, like Show hidden
or revealing a filtered row. Writes and patches apply to the same view: entries
it leaves out are never removed or edited, and each keeps its place after the
visible entry it followed. Binary files and internal Ori metadata are not
documents. Supported in-workspace symlink targets are followed, while the
response retains requested and resolved identities. `asOf` and `timeZone` set
the client date for date predicates, as in `query.get`.

The document of a folder or todo with a query also lists its results, in the order the clients show them
(QRY-05), as read-only lines:

```text
## Morning
<result path="areas/memory/study-anki" title="Study Anki" />
## Later
<result path="todo/misc/choose-dinner" title="Choose dinner" />
```

Moving result lines among the folder's own entries records the manual order,
only when the arrangement differs from the current one. Every shown result must
stay in the document, a result line must name a shown result, and its title,
when given, must be unchanged; a result leaves only when it stops matching. A
document with no result lines leaves the results where they are, and new own
entries follow the own entry before them. A saved `group` only regroups the
one list for display, so result lines and `reorder` move rows in `order`
whatever the group. Result lines are not accepted outside the documents of folders and todos with a query.

Each plain line represents a text file: a Markdown file in content mode, named
from its first words. A
write keeps an existing text item's file when the line names its path, then when its text is unchanged,
then by position, so inserting a line does not move other text items' files. One to
six leading Markdown
`#` characters followed by whitespace and nonempty single-line text produce
heading presentation without changing file identity. Plain lines are always
text items: `- [ ] Call Sam` stays a text item, as it does in the clients until
Turn into todo. Blank lines separate nothing and are ignored; a spacer text item is
`<blank />`. Structural entries use strict self-closing tags with exact
workspace-relative paths:

```text
<file path="notes/example.md" />
<directory path="notes/archive" />
<todo path="todo/example" title="Example" status="backlog" url="https://example.com/pr/1" />
<query path="todo/views/example" query="type:todo" />
<symlink path="notes/placed-example" target="todo/example" title="Example" status="backlog" />
<blank />
```

Todo lines carry the todo's fields as attributes, in this order and only when
set: `status` (omitted when `ready`), `url`, `next`, `description`, `review`
(the review ask), `reviewurl` (what to open to review), `blocked` (the blocker reason), `blockedby` (the blocking
todo's ID), and `assignee`. A query line is a folder with a query and carries only its path and expression; a todo line adds `query` when the todo has one. A symlink line to a todo also shows its
target's `title` and fields, so a
placed todo reads like a local one. Editing an attribute edits the field, on
the target for symlinks (LNK-01); an empty value clears it, and an omitted
attribute leaves the field unchanged, so `<todo path="…" title="…" />` never
erases fields. A symlink line's title and fields apply only while its target is
unchanged; changing `target` retargets the link and nothing else.

A todo or symlink line may omit `path` to create a new entry: the name comes
from the todo's title or the symlink target's name, made unique among the
directory's children. A new todo line's attributes set its fields.

Attribute values escape only `"` as `&quot;`, line breaks as `&#10;`, and an
`&` that would otherwise read as one of these entities, so titles such as
`Anu's` appear unchanged. Older `&#39;`, `&lt;`, `&gt;`, and `&amp;` forms are
still read. Query tags create folders with a query; a `.md` suffix is an ordinary directory name. Multiline text items use
one physical line containing a JSON string:

```text
<text-item path="notes/first-line.md">"First line\nSecond line"</text-item>
```

Escape a plain line beginning with a backslash or a recognized tag name with
one additional leading backslash. `document.patch` applies exact replacements
sequentially. The server parses and plans directory writes; clients submit the
editable representation rather than constructing filesystem diffs. Raw
`fs.read`/`fs.write` do not implement this codec or binary transport. Intended
editing behavior is owned by [Editing](../design/behavior/patterns/editing.md) and
[Files](../design/behavior/features/files.md).

## Update, Comment, And Move

Read first when a path is uncertain, then use the returned exact path:

```ts
import { ori, print } from "@my/ori/script";

const todo = await ori.todo.get({
  path: "tools/ori/todos/review-proposal",
});
await ori.todo.update({
  path: todo.path,
  patch: { review: { ask: "Review the API section and decide whether it needs another example." } },
});
const comment = await ori.comments.add({
  path: todo.path,
  summary: "Reviewed first draft",
  body: "The API section needs one concrete example.",
});
const moved = await ori.move({
  path: todo.path,
  parentPath: "tools/ori/todos/proposals",
});

print({ comment: comment.path, moved: moved.item.path });
```

Pass `null` to clear nullable update fields such as `schedule`, `reminder`, `blocked`, and
`next`; omitted fields are preserved. Completing a recurring todo advances its
schedule. `ori.todo.scheduleLater` persists a per-todo exponential backoff:
one day, then two, then four; an explicit schedule update resets that backoff.

Schedules use `{ from?, by?, repeat?, description? }`: From is earliest availability; By is the soft Due today surfacing date. Set both ends to X for On X. Schedule input rejects unknown fields, including the retired `date`. For example, `{ schedule: { by: "2026-11-15" } }` can be acted on now and surfaces November 15. `scheduleMany` accepts `today`, `tomorrow`, `this-weekend`, `next-week`, and `later`; Today/Tomorrow replace windows with On. Queries support `schedule.next` and relative dates such as `today+7d`. See [the schedule contract](../design/behavior/features/scheduling-and-reminders.md) for command and repeat semantics.

Use `ori.todo.updateMany` to apply one metadata patch to several todos as one
history action. It returns successful todo results and per-path failures:

```ts
const updated = await ori.todo.updateMany({
  paths: ["todo/first", "todo/second"],
  patch: { status: "backlog" },
});
print(updated);
```

The API operation is `POST /todo/update-many`; its request and response schemas
are owned by the generated SDK contract.

Use `ori.fieldOrder.set` to store the order a todo's or folder's drawer lists
its fields in, as one history action. `names` is the whole `fieldOrder` list in
its directory's metadata (`.ori/meta.json` at schema 3), and an empty list removes
it. The metadata keeps names it does not know, and the drawer ignores them
((../design/behavior/features/todos.md)). `ori check` accepts `fieldOrder` as an
array of strings.

```ts
await ori.fieldOrder.set({ path: "todo/first", names: ["description", "status"] });
```

## Assignment And Comment Authorship

Ownership is independent of the concrete session assignee. Create accepts
`owner?: string | null`; update accepts `patch: { owner: "nightly-checks" }`
or `{ owner: null }` to clear it. Omitted fields are preserved. Todo reads
return `owner: string | null`; item projections also expose `owner`.
The string is free-form and has no registry. Completion preserves ownership.
Agent-owned routine todos may be completed by their responsible automation
when no review ask is set. Human-owned completion remains Taylor's acceptance.

A todo has one optional assignee URI in its metadata. Assign an existing agent,
or clear its assignment:

```ts
await ori.todo.assign({
  path: todo.path,
  assignee: "opencode://session/ses_abc123",
});
await ori.todo.update({ path: todo.path, patch: { assignee: null } });
```

The OpenCode plugin's `opencode.start-agent` command (`POST /plugins/command/run`
with `{ id: "opencode.start-agent", paths: [path], input: { server, agent } }`)
creates an OpenCode session with the handoff prompt and assigns it. `ori.link.search`,
`ori.link.send` and `ori.link.markRead` reach any link provider. Completing or closing a todo keeps its
assignment; completing a repeating todo clears it as the todo advances.
Assignment changes add comments with no author.

## Comments

Any directory can have comments ([comments contract](../design/behavior/features/comments.md)):

```ts
const added = await ori.comments.add({
  path: "notes",
  summary: "Keep the short route",
  body: "The long route adds a day.",
  tag: "decision",
  about: "plan.md",
});
const page = await ori.comments.list({ path: "notes", limit: 3 });
print({ total: page.total, newest: page.entries.map((comment) => comment.title) });
await ori.comments.update({ path: added.path, summary: "Keep the short route for now" });
print(await ori.comments.get({ path: added.path }));
```

- `ori.comments.list({ path, limit?, offset? })` returns `{ total, entries }`,
  newest first by file name. It reads the names in both comment folders and only
  the files it returns.
- `ori.comments.add({ path, body, summary?, tag?, about?, author? })` needs a
  nonempty summary or body. `about` must name an existing entry of `path`, else
  the call fails with 400. The script client and the OpenCode plugin default
  `author` to the calling session (`OPENCODE_SESSION_URI` here); pass `null` for
  an unattributed comment.
- `ori.comments.get({ path })` and `ori.comments.update({ path, summary?, body? })`
  take a comment's path. Update edits the title (stored as `summary`; `null` or
  blank removes it) and body; author, time, tag, and about stay.
- A comment is `{ path, name, directoryPath, createdAt, summary, title, author,
  tag, about, body }`. `title` is the summary, else the body's first nonblank
  line without Markdown markers; `createdAt` falls back to the time in the file
  name.

Adding and editing are undo steps; removing a comment uses the generic
`ori.remove`. Renaming an entry rewrites `about` in its directory's comments.
A comment's name never changes: rename and move reject comment paths.
`ori.todo.logs.list` and `ori.todo.logs.append` remain as aliases over the
comments service with their old shapes until the old format is removed. Comments
keep their authors when the todo is reassigned. See
[Architecture](ARCHITECTURE.md#assignment-and-comment-storage) for projection/storage
details, [Agents](../design/behavior/features/agents.md) for intended behavior, and
[Directory metadata migration](../todos/move-todo-and-query-metadata-into-orijson/directory-metadata-migration.md#assignment-migration)
for historical conversion commands.

Set handoff review with `patch: { review: { ask: "Approve the draft" } }`;
`review: null` clears it. The ask is trimmed and nonempty. Create accepts the
same optional `review` object or `null`. A legacy `status: "review"` write maps
to stored `status: "ready"` and the existing ask or `"Review"`, unless an explicit
review value is supplied. Use `review` directly in new scripts. See
[Todos](../design/behavior/features/todos.md) for lifecycle decisions.

## Reminders

A todo can have one optional, one-shot push reminder, independent of its schedule:

```ts
await ori.todo.update({
  path: todo.path,
  patch: { reminder: { at: "2026-09-18T09:00:00-04:00" } },
});
await ori.todo.update({ path: todo.path, patch: { reminder: null } });
```

`at` must be an ISO date-time with an explicit UTC offset or `Z`. The definition
lives in the todo directory's metadata. Non-repeating completion clears it;
repeating completion advances it by the same calendar days as the schedule anchor,
keeping its acting-zone local time across daylight saving changes.

Push delivery runs independently on `my-server` through Pushover, except for
reminders the iOS app has claimed as its own local notifications (SCH-12). A reminder
created on another machine becomes eligible after its files sync to the server.
Delivery bookkeeping is durable server-local state, separate from the todo and
the disposable Ori indexes.

## Clip From A Bookmarklet

`/api/link/clip` takes `{ parentPath, url, title? }` and creates a URL link
entry at the top of `parentPath` ((../design/behavior/features/links-and-symlinks.md)).

- `GET` with those as query parameters returns a page that closes itself. A
  bookmarklet opens it with `window.open`, which works on sites such as GitHub
  whose Content Security Policy text items `fetch` to other hosts through
  `connect-src`.
- `POST` parses the body as JSON whatever its content type, so a page can send
  it as a CORS simple request (`mode: "no-cors"`) where `connect-src` allows it.

```js
javascript:void window.open('http://127.0.0.1:3011/api/link/clip?'+new URLSearchParams({parentPath:'drawer',url:location.href,title:document.title}),'ori-clip','width=320,height=120')
```

## Compose APIs

Ordinary scripts can combine SDKs in one process. Register each local SDK with
Bun and add it as a `link:` dependency in the automation workspace, then import
both normally:

```ts
import { listTasks } from "@my/google/script";
import { ori, print } from "@my/ori/script";

const tasks = await listTasks({ maxResults: 20 });
const created = await Promise.all(
  tasks.map((task) =>
    ori.todo.create({
      title: task.title ?? "Untitled Google task",
      description: task.notes ?? "",
    }),
  ),
);
print(created.map(({ path }) => path));
```

## Runtime

Importing `@my/ori/script` discovers the nearest ancestor of the current
directory containing `.ori/settings.json` (or, until the old format is removed,
`.ori/schema.json`), falling back to `defaultWorkspace` in
`~/.config/ori/config.json` (default `~/my`), and runs the generated SDK
against Ori embedded in the script's process. There is no separate service: every
client shares the workspace's `.ori/cache/index.sqlite`, which catches up from git
before index reads, so a script sees commits and uncommitted edits made elsewhere
([CLI runtime](CLI.md#runtime) covers exact-path calls and sole-writer
workspaces).
`ori.workspaceRoot` is the discovered root. Call `dispose()` when a long-running
script is finished with Ori.

Browser backend selection does not change this embedded runtime. For HTTP
callers, `createOriClient` from `@my/ori/sdk/client` accepts an explicit
`baseUrl` ending in `/api`. Cross-origin browser callers also pass
`credentials: "omit"` for the HTTP server's cookie-free CORS policy;
the allowed origins and `VITE_ORI_BACKENDS` deployment configuration are
documented in [Architecture: Web](ARCHITECTURE.md#web).

Use `print(value)` for consistent two-space JSON output. If a script lives
outside `~/my`, run it with an appropriate local package setup; changing Bun's
working directory alone does not make `@my/ori/script` resolvable from an
arbitrary path.
