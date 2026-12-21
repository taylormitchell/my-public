# Todos

This document owns the intent behind todos: states, completion, blocked and review. Comments belong to comments.md.

A todo is a typed directory with a title, a status (ready by default), a todo ID, and optional fields.

## Shared rules

**TDO-01 Statuses.** A todo's stored status is ready, active, backlog, done, or closed. Done means completed; closed means finished without being done. Review, blocked, and scheduled are derived, never stored.

**TDO-02 Display state and priority.** A todo's glyph shows one state, answering whose move it is: needs permission, has a question, and a review ask are the owner's move; working, watching, and blocked are not. Blocked outranks a review ask, a working, watching or failed assigned agent and a link provider's state; needs permission and has a question outrank blocked. An unread reply is not a state: the glyph shows the state the agent returns to once read, and a chip says it is the owner's move. The screen tree's glyph node is the one definition of the glyph: it names the state (the agent's in place of the todo's own when it shows), the provider's mark and the tooltip, and every client draws that node and chooses nothing. Why: ORI-43, ORI-64, ORI-111, ORI-134, ORI-135, ORI-143, ORI-157, ORI-223, ORI-243.

**TDO-03 Complete and Reopen.** Complete accepts the work: it clears the reminder and the review ask and keeps the assignee. A repeating todo is not marked done; it advances to its next occurrence and stays open. Undo restores everything the completion changed. On a symlink to a todo, Complete, Reopen and every edit of its fields act on the todo the link points to. A secondary press on a todo's glyph opens only its status choices; on the rest of the row it opens the row's menu. Why: ORI-04, ORI-113, ORI-230, ORI-52, ORI-127, ORI-242.

**TDO-06 Description.** The description is a short summary. Longer prose belongs in a `README.md` inside the todo.

**TDO-09 Blocked.** Blocked means nobody can move the todo forward until someone or something other than the owner acts, such as CI, a deploy, or another person's review. What the owner should do is a review ask (TDO-10). A todo that waits on another todo stays blocked until that one is done or closed, or no longer exists, in every client. Why: ORI-62, ORI-134, ORI-243.

**TDO-10 Review ask.** A review ask says it is the owner's move: one line saying what Taylor should do next, such as accepting finished work, answering a question, or approving a push. Completing the todo accepts the work and clears the ask. Why: ORI-44, ORI-134.

**TDO-13 Nesting.** Subtodos are independent: completing a parent never completes its children, and a child's state never changes its parent's.

**TDO-15 Retired tags and checklists.** Tags and checklist items are retired: no client shows, edits, sorts, groups, filters, or searches by them. Their stored values are legacy fields that Ori never deletes or rewrites. Why: ORI-13, DEC-41.

**TDO-16 Ownership.** A todo may have a free-form owner string. Ownership persists across completion and is separate from the session assignee.
