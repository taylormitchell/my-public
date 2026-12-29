# Ori In Code Mode

Ori is a filesystem client. A workspace is an ordinary directory of files and folders, and a folder reads like a document. The workspace is the nearest ancestor of the session directory containing `.ori/settings.json`, otherwise `defaultWorkspace` from `~/.config/ori/config.json` (default `~/my`); `tools.ori.config.get()` returns the active `workspaceRoot`. Plain file edits are fine with your usual file tools; use `tools.ori` for the order and layout of a folder's page, folder comments, links, moves, and anything with Ori semantics.

**Todos and decisions are not Ori's.** A todo is a `<name>.todo.md` file that the Todo app owns, with its other files in the folder `<name>/`. Use `tools.todo` for them, and read `tools.todo.guide()` first. Ori shows these files like any other, but don't move, rename or remove a todo's file or folder with `tools.ori`: that leaves its files and subtasks behind.

`tools/ori/design/behavior/README.md` owns intended user-facing behavior; `tools/ori/docs/SCRIPTING.md` owns serialization and SDK details.

## Rules

- Call tools directly by their catalog path: `await tools.ori.list({ path })`. Never call through the `path` string that `search(...)` returns.
- Paths are exact, root-relative, and have no leading slash; extensions matter. Use the paths returned by earlier calls instead of rebuilding them from titles, especially after a move or create.
- Do not preflight a path you were given. Call the operation and let it report an invalid path.
- Put dependent calls in one `execute` program and return only what you need, such as paths, not whole objects.
- Omitted update fields are preserved; `null` clears a nullable field.
- `tools.ori.remove({ paths })` moves entries to recoverable trash.

## Discovery

```js
const matches = await tools.ori.search({ query: "ori docs", limit: 20 })
const directory = await tools.ori.list({ path: "tools/ori/docs" })
return {
  matches: matches.items.map((item) => item.path),
  entries: directory.entries.map((entry) => ({ path: entry.path, text: entry.renderedText })),
}
```

`search` fuzzy-matches paths and titles, and finds an item by a link it holds: paste a URL, or give a number from one with or without its repository (`123`, `widgets 456`). `list` returns a directory's ordered entries as Ori shows them, including the results of a folder with a query, interleaved with its own entries. Results have `isResult: true` and their matched item's real `path`; they are references, not children of the query. Pass `asOf` and `timeZone` for date predicates.

## Showing Taylor Something

`tools.ori.clients.list()` returns the Ori web tabs open now, most recently used first, with the view each shows (`path`), its device (such as `iPhone Safari`), and whether it is on screen. That is also how to find out what he is looking at. `tools.ori.clients.open({ path })` opens a view in the client he used last, or pass `client` with an id from the list. A client on screen opens it within a few seconds; one off screen opens it when he next looks at it, within five minutes.

## Comments

A plain folder can have comments. `tools.ori.comments.add({ path, body, summary?, tag?, about?, author? })` adds one, signed with your session; `about` is the exact name of one child of `path` when the comment concerns that child. `comments.list({ path })` returns them newest first.

## Topics

Read one with `return await tools.ori.guide({ topic })`:

- `documents`: read and edit folders and files as documents
- `files`: the workspace's file formats, for editing with plain file tools where Ori is unavailable
