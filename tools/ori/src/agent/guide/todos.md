# Todos

A todo is a directory with Ori metadata. Todos live anywhere in the workspace, as close as they can sit to the thing they're about; in `~/my`, the Repo section of `tools/agent/instructions/global.md` has the placement rules, and quick capture with no home goes in `drawer/`. Find todos with a `type:todo` query or `search` rather than browsing one folder.

```js
const todo = await tools.ori.todo.create({
  parentPath: "areas/dev",
  title: "Research topic",
  description: "Determine the recommendation and document the evidence.",
})
const comment = await tools.ori.comments.add({
  path: todo.path,
  summary: "Research started",
  body: "Established scope and began gathering evidence.",
})
return { todo: todo.path, comment: comment.path }
```

```js
const todo = await tools.ori.todo.get({ path: "tools/ori/todos/review-proposal" })
await tools.ori.todo.update({ path: todo.path, patch: { review: { ask: "Review the draft and decide whether to revise the API section." } } })
const moved = await tools.ori.move({ path: todo.path, parentPath: "tools/ori/todos/proposals" })
return { oldPath: moved.oldPath, path: moved.item.path }
```

New and moved todos go to the top of their parent unless placed. On a page with headings, pass `heading: "Do next"` to put a todo at the top of that section, `relativeTo` to put it directly below a sibling (or `position: "above"`), or `position: "end"`.

## Statuses

Manual statuses are `ready`, `active` (in progress), `backlog`, `done`, and `closed`. Set `active` when Taylor has started a todo himself; on an open todo, an assignee already shows that an agent is working on it.

Review is derived from `review.ask`, like blocked from `blocked.reason`. Write `review: { ask, url }` directly (`ask` is a one-line instruction for Taylor, trimmed and nonempty) and never set `status: "review"`. Set `url` to the thing to review, so Taylor can open it from the review pill: a draft PR, an issue, a doc, or an `opencode://session/<session>` link, usually your own session from `tools.ori.todo.get`'s assignee. `review: null` clears the ask. Queries `review:true` and `status:review` match derived review state.

Never complete a human-owned todo on Taylor's behalf; completing is his acceptance. Responsible automation may complete agent-owned routine todos when no review ask is set. Completing or closing a todo clears its review ask and reminder and keeps its assignee and owner, so a finished todo still leads back to the session that did the work; reopening keeps the assignee too. Completing a repeating todo instead advances it to its next occurrence, advances its reminder with its schedule, and clears the assignee, since the next occurrence is new work; the assignment comment records who held it.

## Blocking, Assignment, And Ownership

- `blocked: { reason }` records a text blocker. To block on another todo, use `blocked: { by: blocker.id }` with the stable ID from `tools.ori.todo.get`, not its path. `blocked: null` clears it.
- Query `assigned:true` matches todos with an assignee, including done and closed todos, which keep theirs; add `-status:done -status:closed` to find work in progress. `todo.get` returns the assignee URI; list and query items return an assignee object hydrated with live session state from OpenCode.
- Comment `author` is the writer's identity, independent of the current assignee. Pass `author: null` for human or generated comments. Assignment changes produce system comments with no author.
- `owner` is a free-form nullable string, separate from the session assignee. Set `owner` on create or `patch.owner` on update; `null` clears it. Query `owner:nightly-checks` matches an owner; `type:todo owned:false` finds todos with none.

## Schedules And Reminders

- `schedule: { from?, by?, repeat?, description? }` expresses availability and surfacing: `from` means cannot act before; `by` is a soft attention date that puts the todo on Due today. Set both to the same date for On. From must be on or before By. From-only never becomes due without a reminder.
- `tools.ori.todo.scheduleLater({ path })` moves By (both ends for On, From for from-only) by one, then two, then four days after the later of today and its current date. Explicit scheduling resets the counter. Today/Tomorrow set On; This weekend sets Saturday to Sunday; Next week sets By the next Monday after today. Use `schedule.next` for upcoming filter/sort/group, and `schedule.from>=today-7d schedule.from<=today` to find recently available work.
- `reminder: { at: "<ISO datetime with offset or Z>" }` sets a one-shot push reminder; `reminder: null` cancels it. Non-repeating completion clears it; repeats advance both schedule ends and reminder by the same calendar days. A reminder before From can still put a non-actionable todo on Due today.

## Calendar Events

A todo can be time-blocked by Google Calendar events in `events`. While any event starts today or later the todo is `booked:true`, and Due today leaves it out until the day after.

- `tools.ori.todo.blockTime({ path, start, end })` creates an event titled like the todo on the primary calendar and links it. `start` and `end` are ISO datetimes with an offset. Confirm with Taylor before creating events he did not ask for.
- `tools.ori.todo.linkEvent({ path, event })` links an existing timed event from its Google Calendar link or event ID.
- Either one schedules an unscheduled todo On the event's date and leaves an existing schedule alone. `todo.update` with `patch.events` unlinks without touching the calendar.
- A job on my-server refreshes upcoming events every fifteen minutes, so moved events update and deleted ones unlink.

## Comments

Any directory can have comments, and a todo's comments are its thread. Keep progress, blockers, and handoff context there. `tools.ori.comments.add({ path, body, summary?, tag?, about?, author? })` adds one; `summary` is an optional one-liner, `tag: "decision"` marks a durable decision, and `about` is the exact name of one child of `path` when the comment concerns that child. `tools.ori.comments.list({ path, limit?, offset? })` returns `{ total, entries }` newest first, and `comments.get` and `comments.update` take a comment's own path.

A comment has no open or resolved state. Work that needs doing is a todo or a review ask. A comment from Taylor that is newer than your own latest comment in the thread is unhandled: read it, act on it, and reply with a comment to handle it.
