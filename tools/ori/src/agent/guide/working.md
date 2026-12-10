# Working On A Todo

When Taylor asks you to work on a todo, or a handoff prompt assigns you one, assign this session to it before doing anything else. Then read its comments with `tools.ori.comments.list({ path })`: a comment from Taylor newer than your own latest one is unhandled, and your reply comment handles it. Add a `tag: "decision"` comment for a decision worth keeping.

```js
const todo = await tools.ori.todo.assign({ path: "tools/ori/todos/some-todo" })
return todo.assignee
```

Omit `assignee`: the tool uses the calling OpenCode session's URI. Assignment is singular and replaces the previous assignee; repeating the same assignment is idempotent. When inspecting a todo without taking over its work, do not reassign it.

The todo shows Taylor whose move it is. Keep it current at the end of every turn, not only when the work is finished:

- **Taylor's move**: whenever you hand back to Taylor, ask a decision in the todo (`tools.ori.decisions.create`, the `decisions` topic). This covers accepting finished work, answering a question, trying a build, approving a push, or a step only he can do. Put one question per thing he must decide, with your recommendation as the first option. His answer comes back to your session as a message. When a newer build or a later answer makes it moot, withdraw it with `tools.ori.decisions.withdraw`.
- **Waiting on someone or something else**: set `blocked: { reason }` while nobody can move the todo forward until something other than Taylor happens: CI, a deploy, another person's review or reply. Never use it for what you need from Taylor; that is a decision. Clear it with `blocked: null` as soon as the wait is over, for example when CI fails and you start fixing it, and set it again when you push and wait.
- **Rescheduled**: set `schedule.by` for the next attention date; set both `from` and `by` for a pass that cannot happen earlier.

If you need an answer before you can continue this very turn, ask with the question tool, which shows on the todo as "has a question". When you stop, add a comment with `tools.ori.comments.add` saying what you did and, for finished work, how Taylor can verify it.

The comment tool supplies the calling session's URI as `author` automatically. Leave your assignment in place when you stop, and when the todo is completed or closed: you stay the assignee, so the finished todo leads back to your session. The todo stays in Taylor's view of agent work in progress (`type:todo assigned:true -status:done -status:closed`) until he completes or closes it, reassigns it, or clears it with `tools.ori.todo.update({ path, patch: { assignee: null } })`.
