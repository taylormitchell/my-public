# Ori In Code Mode

Ori is a filesystem client. A workspace is an ordinary directory of files and folders, with first-class todos and folders that read like documents. The workspace is the nearest ancestor of the session directory containing `.ori/settings.json`, otherwise `defaultWorkspace` from `~/.config/ori/config.json` (default `~/my`); `tools.ori.config.get()` returns the active `workspaceRoot`. Plain file edits are fine with your usual file tools; use `tools.ori` for todos, comments, session links, moves, and anything with Ori semantics.

This guide owns current operator recipes. `tools/ori/design/behavior/README.md` owns intended user-facing behavior; `tools/ori/docs/SCRIPTING.md` owns serialization and SDK details.

## Rules

- Call tools directly by their catalog path: `await tools.ori.todo.get({ path })`. Never call through the `path` string that `search(...)` returns.
- Paths are exact, root-relative, and have no leading slash; extensions matter. Use the paths returned by earlier calls instead of rebuilding them from titles, especially after a move or create.
- Do not preflight a path you were given. Call the operation and let it report an invalid path.
- Put dependent calls in one `execute` program and return only what you need, such as paths and statuses, not whole objects.
- Omitted update fields are preserved; `null` clears a nullable field.
- `tools.ori.remove({ paths })` moves entries to recoverable trash.

## Discovery

```js
const matches = await tools.ori.search({ query: "areas/dev/ori", limit: 20 })
const directory = await tools.ori.list({ path: "tools/ori/todos" })
return {
  matches: matches.items.map((item) => item.path),
  entries: directory.entries.map((entry) => ({ path: entry.path, text: entry.renderedText })),
}
```

`search` fuzzy-matches paths and titles, and finds an item by a link it holds: paste a URL, or give a number from one with or without its repository (`123`, `widgets 456`). `list` returns a directory's ordered entries as the TUI shows them, including the results of a folder or todo with a query, interleaved with its own entries. Results have `isResult: true` and their matched item's real `path`; they are references, not children of the query. Pass `asOf` and `timeZone` for date predicates.

## Showing Taylor Something

`tools.ori.clients.list()` returns the Ori web tabs and TUIs open now, most recently used first, with the view each shows (`path`), its device (such as `iPhone Safari`), and whether it is on screen. That is also how to find out what he is looking at. `tools.ori.clients.open({ path })` opens a view in the client he used last, or pass `client` with an id from the list. A client on screen opens it within a few seconds; one off screen opens it when he next looks at it, within five minutes.

## Topics

Read one with `return await tools.ori.guide({ topic })`:

- `todos`: create, update, comment, move, complete, statuses, schedules, reminders
- `working`: required steps when you are asked to work on a todo
- `decisions`: ask Taylor a decision and get his answer back as a message
- `documents`: read and edit folders and files as documents
- `files`: the workspace's file formats by schema version (`.ori.json` and `log/`, or `.ori/meta.json` and `.ori/comments/`), for editing with plain file tools where Ori is unavailable
