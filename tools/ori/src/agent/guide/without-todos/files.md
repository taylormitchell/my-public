# Ori Workspace Files

How to read and edit an Ori workspace with ordinary file tools. An Ori workspace is a directory whose root holds `.ori/settings.json`. Every path below is relative to that root. Ori reads these files directly, so a correct edit needs no import step.

This is the format of a workspace at schema version 5 and above (`schemaVersion` in `.ori/schema.json`), where todos are `<name>.todo.md` files. The Todo app owns those, their `<name>/` folders, `.list.md` and `.decision.md` files, and `.todo/`; `tools.todo.guide({ topic: "fields" })` describes them.

## Layout

- A directory is a folder. Its optional `.ori/meta.json` holds `order` and `display`, and for a folder with a query the `query` expression with optional `sort` and `group`. Never write one with `"type": "todo"`.
- A text item or heading is a Markdown file listed as `content` in `display` (see below), and a link is a `.uri` file.
- Name a new text file from its first words in lowercase, joined with `-`, for example `call-the-bank.md`, and `untitled.md` when it is blank. A blank line in a page is such a file holding one newline. Add `-2`, `-3` when the name is taken. Keep the name when the text changes.
- A link file is `text/uri-list`: one URI line, with lines starting `#` as comments. Write the URI first and a final newline; metadata may follow as `# key: value` lines (`title`, `description`, `selection`, `note`, `shared`), one per line of a value. A link's label is its filename, and `# title` is the page's own title.
- `.ori/comments/` inside any directory holds that directory's comments, one Markdown file each. It is never an entry of the directory.
- The root's `.ori/` holds `settings.json` (the root marker), the schema version, saved views, trash, and cache. In a subdirectory, `.ori/` holds only `meta.json` and `comments/`. Its JSON must be well-formed.

`.ori/meta.json` is one JSON object written as `JSON.stringify(value, null, 2)` plus a final newline. Read it, change only the fields you mean to, and write the whole object back with every other field and the key order intact.

`order` lists exact child names in display order. Children it does not list appear after the listed ones, sorted by name, so a new child needs no `order` change.

`display` says how entries show in the Document layout and is optional: `{ "default": "content", "items": { "plan.md": "content", "photo.png": "content" } }`. `default` applies to the directory's Markdown files; `items` lists only entries that differ from their default, by exact name. A Markdown file follows `default`, which starts as file, and a plain text file or image shows as a file unless listed. Other entries have one way to show, and a file you add follows the default, so list a new text file in `items` as `content` for it to read as text in the page.

## Comments

A comment is `<folder>/.ori/comments/<name>.md`: YAML frontmatter, a blank line, then a Markdown body. Any folder can have comments. Ori names comments from their creation time and a random suffix; use the same form so names never collide:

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

Save that as `.ori/comments/2026-10-20T14-03-11-123Z-1a2b3c4d.md`: the `createdAt` with `:` and `.` replaced by `-`, then 8 random hex characters. `createdAt` is required. `summary` is one line; `author` is your identity URI. `tag` is optional; `decision` marks a durable decision. `about` is optional and is the exact name of one child of the directory that the comment concerns. At least one of summary and body must be nonempty. Unknown frontmatter fields are kept. A comment has no open or resolved state. Add a comment rather than rewriting one; never rename or delete one, because its file name is its identity.

A comment from Taylor that is newer than your own latest comment in the same directory is unhandled. Reply with a comment to handle it.

## Moves and references

Comments survive moves unchanged. Fix incoming and outgoing Markdown and wiki links, query paths, the heading URIs in link files and symlink targets to use the new paths. Ori's normal move operation rewrites these for you.
