# Ori Workspace Files

How to read and edit an Ori workspace with ordinary file tools when Ori itself is not available, as in a cloud clone. An Ori workspace is a directory whose root holds `.ori/settings.json`. Every path below is relative to that root. Ori reads these files directly, so a correct edit needs no import step; `ori.mjs check` tells you whether an edit is correct. Run `node <path>/ori.mjs` from the workspace root, where `<path>` is wherever your workspace keeps the script.

This guide describes the format and operations, not permission to act. Your workspace supplies task scope and any publication workflow. Ori checks validity and likely accidents using one set of rules for everyone.

## Layout

Ori keeps each directory's data in one of two formats, chosen by the workspace's schema version, the `schemaVersion` number in `.ori/schema.json` (missing means 0). Read it before you write.

| | Schema 2 and below | Schema 3 and above |
| --- | --- | --- |
| Directory metadata | `.ori.json` | `.ori/meta.json` |
| Comments | `log/<name>.md` | `.ori/comments/<name>.md` |

Below 3, write only the left column and never create `.ori/` in a subdirectory. From 3, write the right column, and delete a leftover `.ori.json` when you rewrite a directory's metadata. When reading, take either format at any schema: the current format's file if it exists, else the other. A workspace can hold a mix until its migration runs. Below, "metadata file" and "comments folder" mean the one for the workspace's schema.

- From schema 5, todos are `*.todo.md` files that the Todo app owns: never create or edit a todo directory there. What follows about todos is for schema 4 and below.
- A todo is a directory whose metadata file has `"type": "todo"`. Any other directory is a folder. Any folder or todo can also have a query: a `query` expression in its metadata, with optional `sort` and `group`. A folder's optional metadata file holds `order`, `display`, and `fieldOrder`, plus those query fields when it has a query. An old `"type": "query"` reads as a folder with a query.
- A todo's children are ordinary entries: subtodos (directories), `README.md` for longer notes, other named files, text items, link files, and symlinks placing other items.
- A text item or heading is a Markdown file listed as `content` in `display` (see below), and a link is a `.uri` file.
- Name a new text file from its first words in lowercase, joined with `-`, for example `call-the-bank.md`, and `untitled.md` when it is blank. A blank line in a page is such a file holding one newline. Add `-2`, `-3` when the name is taken. Keep the name when the text changes.
- A link file is `text/uri-list`: one URI line, with lines starting `#` as comments. Write the URI first and a final newline; metadata may follow as `# key: value` lines (`title`, `description`, `selection`, `note`, `shared`), one per line of a value. A link's label is its filename, and `# title` is the page's own title.
- The comments folder inside any directory holds that directory's comments, one Markdown file each. It is never an entry of the directory.
- The root's `.ori/` holds `settings.json` (the root marker), the schema version, saved views, trash, and cache. In a subdirectory (schema 3), `.ori/` holds only `meta.json` and `comments/`. Its JSON must be well-formed.

## Todo metadata

The metadata file is one JSON object written as `JSON.stringify(value, null, 2)` plus a final newline. Read it, change only the fields you mean to, and write the whole object back with every other field and the key order intact, including fields this guide does not mention (legacy `tags` and `checklist`, and anything Ori does not know). Never rebuild it from a template.

- Content fields: `title`, `description` (a one-line summary; longer prose goes in `README.md`), `next` (the next concrete step), `url`, `links`, `owner` (free-form), `review: { ask, url? }` (one line for the owner plus what to open), `blocked: { reason?, by? }` (`by` is another todo's `id`, never a path).
- Lifecycle and planning fields: `status`, `schedule: { from?, by?, repeat?, description? }`, `reminder: { at }`, `assignee` (the identity URI of the agent session working on the todo, kept after completion), `upvotes`.
- Fields Ori maintains: `type`, `id`, `createdAt`, `completedAt`, `schedule.laterCount`, `order`.
- Derived state is never stored: review, blocked, scheduled, and overdue states, due dates, `schedule.next`, live session details, and everything in `.ori/cache`. Do not write them.

Review is not a status: setting `review.ask` puts a todo in review. A todo is blocked by `blocked.reason` or by a `blocked.by` todo that is not done or closed. Dates are local `YYYY-MM-DD` calendar dates; `from` must be on or before `by`. A reminder is an ISO time with an offset or `Z`.

IDs are stable UUIDs. They survive moves and renames, and blockers and reminders refer to them. Preserve existing IDs and give every new todo a fresh one, for example from `node -e "console.log(require('node:crypto').randomUUID())"`.

`order` lists exact child names in display order. Children it does not list appear after the listed ones, sorted by name, so a new child needs no `order` change.

`display` says how entries show in the Document layout and is optional: `{ "default": "content", "items": { "plan.md": "content", "photo.png": "content" } }`. `default` applies to the directory's Markdown files; `items` lists only entries that differ from their default, by exact name. A Markdown file follows `default`, which starts as file, and a plain text file or image shows as a file unless listed. Other entries have one way to show, and a file you add follows the default, so list a new text file in `items` as `content` for it to read as text in the page.

`fieldOrder` is optional on a todo or folder: a list of the field names its drawer shows, such as `["status", "description", "schedule"]`. The fields that have a value and are listed come first, in this order, and the fields with a value that it leaves out follow in Ori's order: `status`, `schedule`, `reminder`, `calendar`, `description`, `next`, `url`, `links`, `blocked`, `review`, `assignee`, `upvotes`, then a query's `expression`, `sort`, `group`, `order`, and `filters`. A listed field with no value, and a name that is no field, change nothing and stay in the list. Write it as an array of strings, or delete it for Ori's order, and keep it when you edit the other fields.

## Comments

A comment is `<directory>/<comments folder>/<name>.md`: YAML frontmatter, a blank line, then a Markdown body. Any directory can have comments: progress and handoff on a todo, a decision about a folder. Ori names comments from their creation time and a random suffix; use the same form so names never collide:

```markdown
---
createdAt: 2026-10-20T14:03:11.123Z
summary: Drafted the migration plan
author: https://example.com/agents/run-123
tag: decision
about: README.md
---

What was done, the evidence, and how to verify it.
```

Save that as `<comments folder>/2026-10-20T14-03-11-123Z-1a2b3c4d.md`: the `createdAt` with `:` and `.` replaced by `-`, then 8 random hex characters. `createdAt` is required. `summary` is one line; `author` is your identity URI. `tag` is optional; `decision` marks a durable decision. `about` is optional and is the exact name of one child of the directory that the comment concerns. At least one of summary and body must be nonempty. Unknown frontmatter fields are kept. A comment has no open or resolved state; work that needs doing is a todo or a review ask. Add a comment rather than rewriting one; never rename or delete one, because its file name is its identity.

A comment from Taylor that is newer than your own latest comment in the same directory is unhandled. Reply with a comment to handle it.

## Creating a todo

Make a new directory under the parent, named with a lowercase slug of the title (for example `draft-the-plan`), containing a metadata file with:

```json
{
  "type": "todo",
  "id": "5f0c2f43-0d6e-4c43-9d55-6a3a1f8e2b7a",
  "title": "Draft the plan",
  "status": "ready",
  "createdAt": "2026-10-20T14:03:11.123Z",
  "order": [],
  "description": "One-line summary"
}
```

Add it to the parent's `order` if you want a specific position, or leave it unlisted to appear after listed children. Add `README.md` or a comment beside it as needed.

## Easy to get wrong

Some valid changes touch several fields or files. Use the commands where available, and preserve the full result when editing by hand.

- Completion changes more than status. See [Completion](#completion).
- Schedule dates must be normalized local `YYYY-MM-DD` dates with From on or before By. Valid schedule and reminder edits pass. Preserve unknown fields inside `schedule` too. Quick scheduling and Later have additional semantics described by Ori's scheduling guide.
- Moves and deletes can break references outside the edited directory. See [Moves and references](#moves-and-references).
- Reordering changes `order`, an array of exact child names. Valid reorder edits pass. Unknown children still appear after listed entries.
- Removing unknown or maintained metadata loses information. Keep `createdAt`, stable `id`, `type`, and unknown fields when updating the object. Optional fields can be cleared intentionally; completion itself clears several.

## Completion

```sh
node <path>/ori.mjs complete drawer/my-task --as-of 2026-10-21 --time-zone America/New_York
node <path>/ori.mjs reopen drawer/my-task
```

These commands write plain files using the same completion function as Ori, without an index or SQLite. For a non-repeating todo, completion sets `status: "done"`, records `completedAt` as the current instant, removes reminder, review, and Later count, and keeps the assignee. A repeating todo advances its schedule and reminder in the given time zone, removes completedAt and Later count, clears assignee and review, and stays open. Backlog stays backlog. Clearing an assignee also adds Ori's usual comment. Reopening sets ready and removes completedAt.

`--as-of` controls the local completion date for recurrence, not the completedAt timestamp. Without it, today is calculated in `--time-zone`, or the machine's zone if omitted. Supply the owner's zone when advancing reminders across daylight-saving changes. `--json` prints `{ path, advanced, metadata }`.

Setting a repeating todo to done by hand silently ends the routine and is an error. Restore its original metadata and run `complete`. To deliberately retire a routine, use `status: "closed"` with completedAt and cleared reminder, review, and Later count, keeping the assignee, or remove its repeat while it is open. A complete hand-written non-repeating completion passes; missing usual side effects produce a warning with the command to repair them.

## Moves and references

IDs and comments survive moves unchanged. Fix incoming and outgoing Markdown/wiki links, query paths, the heading URIs in link files, symlink targets, and destination settings to use the new paths. Ori's normal move operation rewrites these for you. A hand-made move with intact references passes. A move that leaves a previously resolving todo reference dangling fails. Remove obsolete references deliberately when deleting a todo.

Checks concern todo data and its references, including saved queries. Unrelated files and symlinks in a mixed home directory are not treated as Ori comments or placements. Existing unresolved links are baseline debt; newly unresolved ordinary links warn, while newly dangling todo symlinks and newly broken references error. Under the root's `.ori/`, only JSON well-formedness is checked; kit integrity is advisory.

## Checking your edit

Use the explicit baseline supplied by your workspace. If you are working independently, record `git rev-parse HEAD` before editing. Run:

```sh
node <path>/ori.mjs check --base <baseline-ref>
```

It needs Node 18 or newer and Git for comparisons. Any Git ref resolving to a commit works with `--base`; Ori does not select one or infer a publication workflow. `--base HEAD` after committing misses transition mistakes because it compares your work with itself. Without `--base`, the check validates the current snapshot and cannot detect lost IDs, metadata, or comment history.

Exit codes: **0** means no errors (warnings may be present), **1** means problems found in the edit, **2** means not checked (for example an unavailable base or unreadable workspace). Findings have stable codes, concrete fixes, and guide links; `--json` prints the structured result. Only introduced problems fail a baseline comparison; pre-existing issues are counted in the one-line summary. Correct an error or restore the named value, rerun the validator, and follow your workspace's own finishing instructions. Check results never authorize or forbid an action.

<!-- ori:generated-reference -->
