# Agents and sessions

This document owns todo assignment to agents, live session state, assigning, starting, messaging, and clearing agents, opening and copying sessions, an agent's actions, marking replies read, session link entries, the review handoff, and comment authorship.

A todo's assignee is one identity URI in its metadata (MOD-10): a server and a session of OpenCode. Live details are hydrated and never stored (MOD-11). Agent servers are configured in workspace settings (WSP-03).

OpenCode session identities use `opencode://session/<session>`; the older `opencode://<server>/session/<session>` and `opencode-session://<server>/<session>` forms identify the same session for assignment, review links, comment authorship, and query matching. Ori finds the session by asking each configured server. Why: ORI-50, ORI-101.

Assignee and session-link labels are `<title> (opencode/<host>)`, for example `Fix login (opencode/my-pc)`, except where Client profiles record otherwise. Without a title an assignee uses its identity URI and a session link its filename. Copy title commands copy the title alone. Why: ORI-35.

## Shared rules

**AGT-01 One assignee.** A todo has at most one assignee. Assigning replaces any previous one; assigning the same identity changes nothing. Each assignment change, including by Undo or Redo, appends a comment without an author (COM-01); Undo never removes these (UND-06). A todo keeps its assignee when completed, closed, or reopened, and while review, blocked, or scheduled. Completing a repeating todo clears the assignee as it advances, since that is new work. Why: ORI-113.

**AGT-02 Live state and display.** For a reachable session, Ori shows its state (working, watching, needs permission, has a question, replied, failed, idle, or unknown) and a short activity description. A session is working while any subagent session runs. An otherwise idle session with a shell command still running is watching, such as a script watching a pull request. An idle or watching session has replied when it finished a turn after the owner last viewed it in an OpenCode app; viewing it there returns it to idle or watching. A subagent session never shows replied. A working session's activity is what its running tool is doing, such as `Running bun test`; a watching session's is `Watching` and the command; a replied session's is `Replied`.

A session link's glyph shows the session's state, and a todo's glyph shows its agent's state by the priority in TDO-02. Replied is the exception: the glyph shows the state the session returns to once read, and the reply is a chip (PRE-04) on a session link and on an open todo assigned to the session. Hovering the reply chip names the session's activity, and clicking it opens the session as the Assignee field does. A done or closed todo shows no agent state or activity, though its assignee stays reachable (AGT-01). An unreachable session shows as unavailable and one missing from a reachable server as missing; neither hides the todo or link. Why: ORI-64, ORI-71, ORI-73, ORI-74, ORI-111, ORI-113, ORI-135, ORI-143.

**AGT-03 Assign agent.** Assign agent… opens the session chooser of recent sessions across configured servers, searchable by title. Each session is one line: a state dot, the title, and the server, with the directory only when it differs from most. Working or needs-you sessions come first, then the most recent. Choosing one assigns it. Why: ORI-62.

**AGT-04 Start agent.** Start agent… opens the chooser of agents each configured server offers. Choosing one creates a session on that server, assigns it to the todo, and sends the standard handoff: one line saying it was sent from Ori and naming the todo, plus its next action when recorded. Undo restores the previous assignee but cannot remove the session or recall the handoff, and says so (UND-08). It is unavailable when no servers are configured.

**AGT-05 Clear assignee.** Clear assignee removes the assignment without completing the todo, on the todo and on its Assignee field.

**AGT-06 Open and copy sessions.** Open session opens the session's own interface: the OpenCode app for an OpenCode session. Open session in browser opens the session's page in a browser. Copy session title, Copy session ID, Copy session URI, and Copy agent title copy those values. Why: ORI-63.

**AGT-07 Session links.** Link to session opens the session chooser and places a session link entry at the insertion point (PLC-02), with a system-derived filename, as one Undo step. The Assignee field's Link agent session… places a link inside the todo without assigning; Assign agent… assigns (AGT-03). A session link row shows the live title (else its filename) and state; expanding it shows the live summary (DIS-02); opening it opens the session (AGT-06). Moving, renaming, copying, or removing the link never affects the session. Why: ORI-61.

**AGT-08 Review handoff.** An agent keeps its todo's state current at the end of every turn. When it hands back to the owner, to accept finished work, try a build, answer a question, or approve a step such as a push, it asks a decision inside the todo (DCN-02), keeps its assignment, and withdraws the decision when a newer one or a later answer makes it moot. The owner's answer reaches the agent's session as a message (DCN-04). While nobody can move the todo forward until someone other than the owner acts, it sets the todo blocked (TDO-09). Taylor accepts finished work by completing the todo (AGT-01) or by answering its decision. Agent-owned routine todos may be completed by their automation when they hold no open decision. A legacy review ask (TDO-10) still shows until it is cleared. Why: ORI-134, ORI-201.

**AGT-09 Comment authorship.** A comment written by an agent records the authoring session as its author and shows its live title, or its identity when the title is unavailable. A comment with no author, written by the owner or by Ori, shows none. Authorship never changes after reassignment or completion, wherever it shows (QRY-15). Why: ORI-91, ORI-94, ORI-114.

**AGT-11 Message agent.** Message agent… opens a short form for one message about any item. Its target is a todo's assignee or a session link's session, else a new session; the target shows the session's title and state, can be changed to a new or any recent session (AGT-03), and opens the session it names. The message may be empty only when the target is a new session, which then receives the handoff alone: Start agent's handoff (AGT-04) for a todo it now holds, or one line naming the item otherwise. Sending closes the form without waiting for a reply and confirms where it went with a way to open that session. A message to the assigned session, or to a session link's session, is the owner's text alone; a message to any other session starts with one line saying it was sent from Ori and naming the item by its path, and saying the session now holds the todo when sending assigns it. Only a todo is assigned: one with no assignee is assigned to the session that receives the message; one with an assignee keeps it (AGT-01). Undo restores the previous assignee but cannot recall the message or remove a new session, and says so (UND-08). Why: ORI-115, ORI-130, ORI-132, ORI-138.

**AGT-12 Mark reply read.** Mark reply read marks a session's unread reply as read without opening it, on a session link or an assigned todo whose session has replied, and only while a reply is unread. It records the reply as viewed, so OpenCode's own unread marker clears too. The reply chip leaves every row at once; it is not an undo step. Why: ORI-143.

**AGT-13 Agent actions.** Where an assigned agent shows as a control of its own (the agent chip of PRE-04, the Assignee field), activating it runs the agent's main action, and its secondary action opens a menu of every action, the main action first. An OpenCode session offers Open in OpenCode (main), Open session in browser where the client reaches its server (EDT-10), Message agent…, and Copy link. Mark reply read follows the message command while a reply is unread (AGT-12). Copy link copies the link the main action opens. Open agent runs the main action on a session link or an assigned todo. None of these is an undo step. Why: ORI-144, ORI-168.

## Context variants

A todo assigned to an identity that is not an OpenCode session shows its URI without live state and has no session commands. A query can match assignment but not live state (QRY-01); Group by Agent groups a page by it (LAY-20). If starting a session or sending a message fails, nothing is assigned and the message names the server and reason; if assignment fails after a session was created, the message names the session.

## Client profiles

### TUI

- AGT-03 to AGT-07: Every command is in the command bar. Copy agent title is `ya`.
- AGT-11: Message agent… opens a one-line input whose option names the default target; Enter sends. Session details… shows the assigned session's title, availability, state, activity, and directory on the status line.
- AGT-02: Watching is `◎`. The reply chip is `↩ Replied`, shown at any width; wide rows of open todos and session links show compact activity text of the state behind an unread reply. Why: ORI-135, ORI-143.
- AGT-12, AGT-13: The command bar offers Mark reply read, Open in OpenCode, and Copy link on a session link or assigned todo where they apply (OD-17). Why: ORI-143, ORI-144.
- AGT-06: Open session attaches the OpenCode terminal interface; the TUI suspends while attached, then resumes and refreshes. Open session in browser opens the web interface with the system opener (LNK-08).

### Web

- AGT-03 to AGT-06: The assignment commands, Open session, and the copy commands are on the Assignee field and its menu, and in command search on a todo's row or page. A todo's row and header menus carry only Message agent… (CMD-02). Why: ORI-132.
- AGT-11: Message agent… is in every item's action sheet, showing its target's title (or New session). The form's target is a pill with an open-session button beside it; Cmd/Ctrl+Enter sends, and a toast confirms the session with an Open action. Why: ORI-115, ORI-132.
- AGT-02: A session link's icon shows a spinner while working, `!` when it needs permission or has a question, × when it failed, and the plain link icon otherwise. A todo's checkbox shows its agent's state inside a plain box: a spinning ring in the working color while working (slower while watching), `!` (needs permission) or `?` (has a question) in the accent color, and × in the danger color when failed. An idle, unreachable, or missing session leaves the todo's own state. Hovering the checkbox names the state and its activity, such as "Agent working: Running bun test". On a phone the row opens the session itself, so the reply chip is a label there. Why: ORI-64, ORI-74, ORI-111, ORI-135, ORI-143.
- AGT-12: Mark reply read is in the row and header menus after Message agent…, and under More on a phone. Why: ORI-143.
- AGT-02, AGT-06, AGT-13: The Assignee field shows an assignee with a live title as a pill of the session's state and title without the `(opencode/<host>)` suffix, otherwise the identity URI as a link. Activating either runs the main action: the identity URI with the system's handler (the desktop app for OpenCode). Its secondary action (right-click or long press) opens the agent's actions menu followed by the assignment commands. An assignee that is not a session, and an empty field, open Message agent… and those commands. Why: ORI-54, ORI-144.
- AGT-06: Open session opens the session's `opencode://` link, which the OpenCode desktop and iOS apps handle (platform-adaptations.md). Why: ORI-63.
- AGT-07: Link to session is a slash option on every empty line, in the row menu's Insert submenu, and in command search, which places the link below the cursor row, else at the page's top. Why: ORI-61.

### Web desktop

- AGT-03: The session chooser is a search palette, with the full directory and activity on hover. Why: ORI-62.
- AGT-11: A session link's Message agent… is aimed at that session and Send needs text. A todo's row and header menus lead with Message agent… without naming the session (CMD-02). Why: ORI-137, ORI-138.
- AGT-13: Right-clicking the agent chip opens the agent's actions menu instead of the row's menu, without the assignment commands, which stay on the Assignee field (CMD-02). Why: ORI-112, ORI-144.

### Web phone

- AGT-03: The session chooser is a full-screen search. Why: ORI-62.
- AGT-11: Message agent… is the first row of every item's action sheet and its page's header menu, and the keyboard opens with the form. Why: ORI-115, ORI-130.
