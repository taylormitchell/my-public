// Generated from OpenAPI operation IDs and summaries.
export interface OriOperation { path: string; operationId: string; summary: string }
export const ORI_OPERATIONS = [
  {
    "path": "changes.poll",
    "operationId": "ori.changes.poll",
    "summary": "Check for workspace changes from other clients"
  },
  {
    "path": "clients.list",
    "operationId": "ori.clients.list",
    "summary": "List the Ori clients running now and the view each shows"
  },
  {
    "path": "clients.open",
    "operationId": "ori.clients.open",
    "summary": "Open a view in a running Ori client"
  },
  {
    "path": "clients.report",
    "operationId": "ori.clients.report",
    "summary": "Report the view a running client shows, and receive the commands agents sent it"
  },
  {
    "path": "comments.add",
    "operationId": "ori.comments.add",
    "summary": "Add a comment to a directory"
  },
  {
    "path": "comments.get",
    "operationId": "ori.comments.get",
    "summary": "Read one comment"
  },
  {
    "path": "comments.list",
    "operationId": "ori.comments.list",
    "summary": "List a directory's comments, newest first"
  },
  {
    "path": "comments.update",
    "operationId": "ori.comments.update",
    "summary": "Edit a comment's summary or body"
  },
  {
    "path": "config.get",
    "operationId": "ori.config.get",
    "summary": "Get ori base paths"
  },
  {
    "path": "copy",
    "operationId": "ori.copy",
    "summary": "Copy an ori item into a directory"
  },
  {
    "path": "database.create",
    "operationId": "ori.database.create",
    "summary": "Create an empty SQLite database and a link file for it in a folder"
  },
  {
    "path": "database.sql",
    "operationId": "ori.database.sql",
    "summary": "Run SQL on a linked SQLite database, reading or writing"
  },
  {
    "path": "decisions.create",
    "operationId": "ori.decisions.create",
    "summary": "Ask Taylor a decision: write a `<slug>.decision.md` file, by default at the top of the todo it is about"
  },
  {
    "path": "decisions.get",
    "operationId": "ori.decisions.get",
    "summary": "Read a decision: its status, questions, options, ticks and notes; `frontmatter` holds answeredAt, deliveredAt and deliveryError"
  },
  {
    "path": "decisions.update",
    "operationId": "ori.decisions.update",
    "summary": "Answer, send, reopen or withdraw a decision; each change is written to its file"
  },
  {
    "path": "decisions.withdraw",
    "operationId": "ori.decisions.withdraw",
    "summary": "Withdraw a decision that no longer needs an answer, naming why and the decision that replaces it"
  },
  {
    "path": "directory.create",
    "operationId": "ori.directory.create",
    "summary": "Create a directory"
  },
  {
    "path": "display.set",
    "operationId": "ori.display.set",
    "summary": "Show entries as content or as files in Document, stored in each entry's directory"
  },
  {
    "path": "display.setDefault",
    "operationId": "ori.display.setDefault",
    "summary": "Set a directory's default display for its Markdown files"
  },
  {
    "path": "document.patch",
    "operationId": "ori.document.patch",
    "summary": "Apply exact sequential changes to an editable document"
  },
  {
    "path": "document.read",
    "operationId": "ori.document.read",
    "summary": "Read a stable editable document representation"
  },
  {
    "path": "document.write",
    "operationId": "ori.document.write",
    "summary": "Replace an editable document representation"
  },
  {
    "path": "facets",
    "operationId": "ori.facets",
    "summary": "Count distinct values of the facet fields"
  },
  {
    "path": "fieldOrder.set",
    "operationId": "ori.fieldOrder.set",
    "summary": "Set the order a folder's or todo's drawer lists its fields in, stored in its metadata"
  },
  {
    "path": "file.convertToTodos",
    "operationId": "ori.file.convertToTodos",
    "summary": "Convert selected nonblank text items to todos as one action"
  },
  {
    "path": "file.create",
    "operationId": "ori.file.create",
    "summary": "Create a file"
  },
  {
    "path": "file.createMany",
    "operationId": "ori.file.createMany",
    "summary": "Create directory text items"
  },
  {
    "path": "file.replaceBlank",
    "operationId": "ori.file.replaceBlank",
    "summary": "Replace a blank text item with a staged entry type"
  },
  {
    "path": "file.shiftMany",
    "operationId": "ori.file.shiftMany",
    "summary": "Shift selected text items as one action"
  },
  {
    "path": "fs.add",
    "operationId": "ori.fs.add",
    "summary": "Add a file to a folder from the raw request body: editable text becomes a workspace file, a SQLite database goes to Ori's database home with a link file in the folder, anything else becomes a plain workspace file of any size"
  },
  {
    "path": "fs.image",
    "operationId": "ori.fs.image",
    "summary": "Read an image file's bytes, for showing it as content"
  },
  {
    "path": "fs.local",
    "operationId": "ori.fs.local",
    "summary": "Find a file's real bytes on this machine"
  },
  {
    "path": "fs.read",
    "operationId": "ori.fs.read",
    "summary": "Read bounded text file source"
  },
  {
    "path": "fs.write",
    "operationId": "ori.fs.write",
    "summary": "Replace editable text file source"
  },
  {
    "path": "get",
    "operationId": "ori.get",
    "summary": "Get an ori item"
  },
  {
    "path": "health.check",
    "operationId": "health.check",
    "summary": "health.check"
  },
  {
    "path": "history.close",
    "operationId": "ori.history.close",
    "summary": "Close the current client's undo history"
  },
  {
    "path": "history.latest",
    "operationId": "ori.history.latest",
    "summary": "Read the latest action receipt for this client"
  },
  {
    "path": "history.open",
    "operationId": "ori.history.open",
    "summary": "Open server-bound undo history"
  },
  {
    "path": "history.redo",
    "operationId": "ori.history.redo",
    "summary": "Redo one server-captured action"
  },
  {
    "path": "history.release",
    "operationId": "ori.history.release",
    "summary": "Release receipts no longer retained by this client"
  },
  {
    "path": "history.undo",
    "operationId": "ori.history.undo",
    "summary": "Undo one server-captured action"
  },
  {
    "path": "index.rebuild",
    "operationId": "ori.index.rebuild",
    "summary": "Rebuild the persisted index from scratch"
  },
  {
    "path": "index.refresh",
    "operationId": "ori.index.refresh",
    "summary": "Incrementally refresh the persisted index"
  },
  {
    "path": "index.status",
    "operationId": "ori.index.status",
    "summary": "Get the persisted index status"
  },
  {
    "path": "link.clip",
    "operationId": "ori.link.clip",
    "summary": "Save a web page, or any other link URI such as `sqlite://<host>/<path>` or `dropbox:/<path>`, as a link entry at the top of a directory; the `title` becomes the link file's name without `.uri`; accepts a JSON body sent as text/plain so bookmarklets can post it"
  },
  {
    "path": "link.clipPage",
    "operationId": "ori.link.clipPage",
    "summary": "Save a web page as a link entry from query parameters and return a page that closes itself, for bookmarklets on sites whose CSP blocks fetch"
  },
  {
    "path": "link.markRead",
    "operationId": "ori.link.markRead",
    "summary": "Mark a link's unread update read"
  },
  {
    "path": "link.search",
    "operationId": "ori.link.search",
    "summary": "Search the things link providers can find"
  },
  {
    "path": "link.send",
    "operationId": "ori.link.send",
    "summary": "Send text to a link's thing"
  },
  {
    "path": "list",
    "operationId": "ori.list",
    "summary": "List a directory's children in order; for a saved query, also its results, marked isResult"
  },
  {
    "path": "listing.update",
    "operationId": "ori.listing.update",
    "summary": "Update a folder's or todo's query, sort, or group"
  },
  {
    "path": "live",
    "operationId": "ori.live",
    "summary": "Re-read items with their live details asked again"
  },
  {
    "path": "migrations.preview",
    "operationId": "ori.migrations.preview",
    "summary": "Preview pending migrations"
  },
  {
    "path": "migrations.run",
    "operationId": "ori.migrations.run",
    "summary": "Run workspace migrations"
  },
  {
    "path": "migrations.status",
    "operationId": "ori.migrations.status",
    "summary": "Check workspace schema version"
  },
  {
    "path": "move",
    "operationId": "ori.move",
    "summary": "Move or reposition an ori item"
  },
  {
    "path": "moveAndLeaveLinks",
    "operationId": "ori.moveAndLeaveLinks",
    "summary": "Move entries and leave symlinks in their original positions"
  },
  {
    "path": "moveAndLink",
    "operationId": "ori.moveAndLink",
    "summary": "Move some entries into a directory and link other items there, in the order given, as one action"
  },
  {
    "path": "moveMany",
    "operationId": "ori.moveMany",
    "summary": "Move items as one ordered group"
  },
  {
    "path": "opencode.agents",
    "operationId": "ori.opencode.agents",
    "summary": "List the agents a configured OpenCode server can start"
  },
  {
    "path": "opencode.messageAgent",
    "operationId": "ori.opencode.messageAgent",
    "summary": "Send a message to an agent session about an item"
  },
  {
    "path": "opencode.sessions.search",
    "operationId": "ori.opencode.sessions.search",
    "summary": "Search configured OpenCode sessions"
  },
  {
    "path": "opencode.sessions.view",
    "operationId": "ori.opencode.sessions.view",
    "summary": "Mark an OpenCode session's reply read"
  },
  {
    "path": "paste",
    "operationId": "ori.paste",
    "summary": "Paste multiple entries into a directory"
  },
  {
    "path": "plugins.command.options",
    "operationId": "ori.plugins.command.options",
    "summary": "Resolve a plugin command's choice field"
  },
  {
    "path": "plugins.command.run",
    "operationId": "ori.plugins.command.run",
    "summary": "Run a plugin command"
  },
  {
    "path": "plugins.commands",
    "operationId": "ori.plugins.commands",
    "summary": "List the commands plugins add, and the link providers"
  },
  {
    "path": "query.clearOrder",
    "operationId": "ori.query.clearOrder",
    "summary": "Clear a query's manual result order"
  },
  {
    "path": "query.create",
    "operationId": "ori.query.create",
    "summary": "Create a folder with a query"
  },
  {
    "path": "query.evaluate",
    "operationId": "ori.query.evaluate",
    "summary": "Evaluate a temporary query expression"
  },
  {
    "path": "query.get",
    "operationId": "ori.query.get",
    "summary": "Evaluate a saved ori query"
  },
  {
    "path": "query.remove",
    "operationId": "ori.query.remove",
    "summary": "Remove a folder's or todo's query"
  },
  {
    "path": "remove",
    "operationId": "ori.remove",
    "summary": "Move entries into recoverable trash"
  },
  {
    "path": "rename",
    "operationId": "ori.rename",
    "summary": "Rename or retitle an ori item"
  },
  {
    "path": "reorder",
    "operationId": "ori.reorder",
    "summary": "Reorder an item in its listing or query host"
  },
  {
    "path": "reorderMany",
    "operationId": "ori.reorderMany",
    "summary": "Reorder items as one ordered group"
  },
  {
    "path": "search",
    "operationId": "ori.search",
    "summary": "Fuzzy-search ori items by path and title, and find items by the links they hold"
  },
  {
    "path": "settings.update",
    "operationId": "ori.settings.update",
    "summary": "Update workspace settings without replacing unknown settings"
  },
  {
    "path": "symlink.create",
    "operationId": "ori.symlink.create",
    "summary": "Create a symlink"
  },
  {
    "path": "telemetry.commands",
    "operationId": "ori.telemetry.commands",
    "summary": "Record counts of commands run, by surface, on this machine"
  },
  {
    "path": "telemetry.interactions",
    "operationId": "ori.telemetry.interactions",
    "summary": "Record interaction timing summaries on this machine"
  },
  {
    "path": "todo.assign",
    "operationId": "ori.todo.assign",
    "summary": "Assign an agent to a todo"
  },
  {
    "path": "todo.blockTime",
    "operationId": "ori.todo.blockTime",
    "summary": "Create a Google Calendar event for a todo and link it"
  },
  {
    "path": "todo.complete",
    "operationId": "ori.todo.complete",
    "summary": "Complete or reopen a todo"
  },
  {
    "path": "todo.completeMany",
    "operationId": "ori.todo.completeMany",
    "summary": "Complete or reopen multiple todos"
  },
  {
    "path": "todo.create",
    "operationId": "ori.todo.create",
    "summary": "Create a typed todo"
  },
  {
    "path": "todo.get",
    "operationId": "ori.todo.get",
    "summary": "Get a normalized todo"
  },
  {
    "path": "todo.linkEvent",
    "operationId": "ori.todo.linkEvent",
    "summary": "Link an existing Google Calendar event to a todo"
  },
  {
    "path": "todo.logs.append",
    "operationId": "ori.todo.logs.append",
    "summary": "Append a todo log entry"
  },
  {
    "path": "todo.logs.list",
    "operationId": "ori.todo.logs.list",
    "summary": "List a todo's log entries"
  },
  {
    "path": "todo.scheduleLater",
    "operationId": "ori.todo.scheduleLater",
    "summary": "Schedule a todo later with exponential backoff"
  },
  {
    "path": "todo.scheduleMany",
    "operationId": "ori.todo.scheduleMany",
    "summary": "Schedule selected todos today, tomorrow, or later as one action"
  },
  {
    "path": "todo.startAgent",
    "operationId": "ori.todo.startAgent",
    "summary": "Start an agent and assign it to a todo"
  },
  {
    "path": "todo.statuses",
    "operationId": "ori.todo.statuses",
    "summary": "Get every indexed todo's status by todo ID"
  },
  {
    "path": "todo.update",
    "operationId": "ori.todo.update",
    "summary": "Patch todo metadata"
  },
  {
    "path": "todo.updateMany",
    "operationId": "ori.todo.updateMany",
    "summary": "Apply one metadata patch to selected todos as one action"
  },
  {
    "path": "trash.deletePermanently",
    "operationId": "ori.trash.deletePermanently",
    "summary": "Permanently delete recorded trash entries"
  },
  {
    "path": "trash.list",
    "operationId": "ori.trash.list",
    "summary": "List recoverable entries in workspace trash"
  },
  {
    "path": "trash.pasteCut",
    "operationId": "ori.trash.pasteCut",
    "summary": "Move a cut entry from trash or duplicate it from its current location"
  },
  {
    "path": "trash.pasteCutMany",
    "operationId": "ori.trash.pasteCutMany",
    "summary": "Paste selected cut entries as one action in display order"
  },
  {
    "path": "trash.preview",
    "operationId": "ori.trash.preview",
    "summary": "Preview a text entry in trash"
  },
  {
    "path": "trash.restore",
    "operationId": "ori.trash.restore",
    "summary": "Restore trash entries to their original paths"
  },
  {
    "path": "view.drop",
    "operationId": "ori.view.drop",
    "summary": "Drop rows on a group: write the group's value and place them as one action"
  },
  {
    "path": "view.move",
    "operationId": "ori.view.move",
    "summary": "Move rows by why they are on their page: move each entry that lives there, or link each other row at the destination and take its query match's fact away, as one action"
  },
  {
    "path": "view.remove",
    "operationId": "ori.view.remove",
    "summary": "Remove rows from their page: delete each link or item, or take a fact away from each query match, as one action"
  },
  {
    "path": "viewState.get",
    "operationId": "ori.viewState.get",
    "summary": "Read shared disclosure preferences"
  },
  {
    "path": "viewState.update",
    "operationId": "ori.viewState.update",
    "summary": "Update shared disclosure preferences"
  }
] satisfies readonly OriOperation[];
