# Documents

`tools.ori.document.read` and `tools.ori.document.write` give a stable editable text form of a directory or a supported text file. `document.patch` applies exact sequential replacements.

```js
const document = await tools.ori.document.read({ path: "tools/ori/todos" })
await tools.ori.document.patch({
  path: document.path,
  changes: [{ oldText: "Next step", newText: "Next step: draft the API" }],
})
return document.path
```

In a directory's document, todo lines and symlinks to todos carry the todo's fields as attributes (`status` when not ready, `url`, `next`, `description`, `review`, `blocked`, `blockedby`, `assignee`), and symlinks show their target's title. Edit an attribute to update the field (on the target, for a symlink); an empty value clears it and an omitted attribute is left alone. Omit `path` on a new `<todo title="…" />` or `<symlink target="…" />` line to have Ori name it. Plain lines, including `- [ ] …`, are always text items, one Markdown file in content mode each; `<blank />` is a blank line in the page, an empty file like the rest. A Markdown file of more than one line shown as content reads as `<file path="…" />`.

A directory's document shows what Taylor sees in Ori: entries the workspace filter folds or the hidden rule drops are left out and listed in `filteredPaths` and `hiddenPaths`. Pass `includeFiltered: true` or `includeHidden: true` to see and edit them. Writes never touch left-out entries, which keep their places.

The document of a folder or todo with a query also lists its results in view order as `<result path="..." title="..." />` lines. Move them to arrange the page; they cannot be added, removed, or retitled, because only matching decides them. Change a result by acting on its item, for example completing or rescheduling a todo.

Own entries and results share one `order`: own filenames and slash-prefixed workspace references. Moving document lines changes exact positions in that array. Omitted hidden or filtered entries stay attached to their preceding retained row; use `includeHidden` and `includeFiltered` when their positions also need editing. A saved `group` only regroups this one list for display, so document lines and `reorder` move rows in `order` whatever the group. Clear manual order removes result placements while keeping own-entry order.

`tools.ori.fs.read` and `tools.ori.fs.write` read and replace raw text-file source; pass the read's `contentHash` as `expectedHash` to reject stale writes.

Add a local file (an image, PDF, audio, or any binary) to a folder from a shell with `ori add <file...> --to <folder>`, run in the workspace; it prints the created paths. Ori decides where the bytes live: editable text becomes a plain file, a SQLite database goes to Ori's database home and anything else becomes an ordinary file in the folder, of any size. A file you can write into the workspace directly needs no `ori add`; never run it on a workspace file. Large files stay out of Git by themselves (my-sync) and may not be downloaded on clients; see the app-state skill.

To read a file that shows a cloud glyph, or whose name ends in `.uri` and whose text is a `dropbox:` line, run `ori local <path>` (or `tools.ori.fs.local({ path })`), which returns `localPath`: a real file with the right extension whose bytes you can read, open, or pass to other tools. It also works on ordinary files and returns their own path. Do not write to `localPath`. `fs.read` and `ori read` on such a link return the one-line link text, not the file.

To keep structured data in a database, create one with `ori new-db <name.db> --to <folder>` (or `tools.ori.database.create({ parentPath, name })`), then run SQL with `tools.ori.database.sql({ path, sql, params })` or `ori sql <path> [sql] [--param v]... [--json]`. `path` is the link file, `<name>.db.uri`, and works from any machine; where the file lives is Ori's business. Any statement runs, reads and writes, and writes are not Undo steps. With `params` the SQL is one statement with `?` placeholders; without, it may be a script of several statements, which returns no rows. The result is `{ columns, rows, changes, lastInsertRowid, truncated }`, rows as arrays in column order, a blob as `{ "$blob": byteLength }`, at most 10000 rows. To use a database that already exists, such as one an app owns, link it with `ori link sqlite://<host>/<absolute path> --to <folder>` (host is my-server, my-pc, or my-macbook); every linked database is writable, so be careful with one an app owns. Deleting a link never deletes the database. A link to a Dropbox file or any URL is made the same way, with `ori link <uri> --to <folder> --name <name>`.

Create entries with `tools.ori.file.create({ parentPath, name, body })` and `tools.ori.directory.create`. Creations and moves go to the top of the parent unless placed: pass `heading: "Waiting"` for the top of that heading's section, `relativeTo` (directly below, or with `position: "above"`/`"below"`), or `position: "end"`. Move, copy, rename, and reorder with `tools.ori.move`, `copy`, `rename`, and `reorder`, always using returned paths afterwards.
