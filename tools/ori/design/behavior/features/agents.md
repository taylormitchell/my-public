# Agents and sessions

This document owns todo assignment to agents, live session state, assigning, starting, messaging, and clearing agents, opening and copying sessions, an agent's actions, marking replies read, session link entries, the review handoff, and comment authorship.

A todo's assignee is one identity URI in its metadata (MOD-10): a server and a session of OpenCode. Live details are hydrated and never stored (MOD-11). Agent servers are configured in workspace settings (WSP-03).

OpenCode session identities use `opencode://session/<session>`; the older `opencode://<server>/session/<session>` and `opencode-session://<server>/<session>` forms identify the same session for assignment, review links, comment authorship, and query matching. Ori finds the session by asking each configured server. Why: ORI-50, ORI-101.

Assignee and session-link labels are `<title> (opencode/<host>)`, for example `Fix login (opencode/my-pc)`, except where Client profiles record otherwise. Without a title an assignee uses its identity URI and a session link its filename. Copy title commands copy the title alone. Why: ORI-35.

## Shared rules

**AGT-01 One assignee.** A todo has at most one assignee. Assigning replaces any previous one; assigning the same identity changes nothing. Each assignment change, including by Undo or Redo, appends a comment without an author (COM-01); Undo never removes these (UND-06). A todo keeps its assignee when completed, closed, or reopened, and while review, blocked, or scheduled. Completing a repeating todo clears the assignee as it advances, since that is new work. Why: ORI-113.

**AGT-02 Live state and display.** For a reachable session, Ori shows its state (working, watching, needs permission, has a question, replied, failed, idle, or unknown) and a short activity description. A session is working while any subagent session runs. An otherwise idle session with a shell command still running is watching, such as a script watching a pull request. An idle or watching session has replied when it finished a turn after the owner last viewed it in an OpenCode app; viewing it there returns it to idle or watching. A subagent session never shows replied. A working session's activity is what its running tool is doing, such as `Running bun test`; a watching session's is `Watching` and the command; a replied session's is `Replied`.

A session link's glyph shows the session's state, and a todo's glyph shows its agent's state by the priority in TDO-02. Replied is the exception: the glyph shows the state the session returns to once read, and the reply is an unread chip (PRE-04) on a session link and on an open todo assigned to the session, a dot unless the display settings say otherwise (MOD-15). Hovering the unread chip names the session's activity, and clicking it opens the session as the Assignee field does. A done or closed todo shows no agent state or activity, though its assignee stays reachable (AGT-01). An unreachable session shows as unavailable and one missing from a reachable server as missing; neither hides the todo or link. Why: ORI-64, ORI-71, ORI-73, ORI-74, ORI-111, ORI-113, ORI-135, ORI-143.

**AGT-03 Assign agent.** Assign agent… opens one search across every link provider that can search and send, such as recent agent sessions, by title; an assignee is something you can message, so a provider that cannot send, such as pull requests, never offers results here. Each result is one line: a state dot, the title, and where it lives. Working or needs-you results come first, then the most recent. Choosing one assigns it. Why: ORI-62, ORI-219.

**AGT-04 Start agent.** Start agent… is a command a plugin adds, for no selection or one todo, and asks its input in a form: for OpenCode, the server, the agent (optional), and a prompt that is the todo's standard handoff when empty and required with no todo. Submitting creates a session on that server, assigns it to the todo, and sends the handoff: one line saying it was sent from Ori and naming the todo, plus its next action when recorded. Undo restores the previous assignee but cannot remove the session or recall the handoff, and says so (UND-08). Its form offers no server when none is configured.

**AGT-05 Clear assignee.** Clear assignee removes the assignment without completing the todo, on the todo and on its Assignee field.

**AGT-06 Open and copy sessions.** Open link opens a link where its provider says: the OpenCode app for an OpenCode session, and in a terminal client the terminal interface when the provider gives how to open it there. Link details… shows everything the provider says (VW-08). Copy link copies the link's URI and Copy agent title the assignee's title. Why: ORI-63.

**AGT-07 Linking from a provider.** Link from… searches every link provider that can search and places a link entry for the chosen result at the insertion point (PLC-02), with a system-derived filename, as one Undo step. The Assignee field's Assign agent… assigns instead (AGT-03). A link row shows the provider's live title (else its filename) and state; expanding it shows the live summary (DIS-02); opening it opens where the provider says (AGT-06). Moving, renaming, copying, or removing the link never affects the linked thing. Why: ORI-61.

**AGT-08 Review handoff.** An agent keeps its todo's state current at the end of every turn. When it hands back to the owner, to accept finished work, try a build, answer a question, or approve a step such as a push, it asks a decision inside the todo (DCN-02), keeps its assignment, and withdraws the decision when a newer one or a later answer makes it moot. The owner's answer reaches the agent's session as a message (DCN-04). While nobody can move the todo forward until someone other than the owner acts, it sets the todo blocked (TDO-09). Taylor accepts finished work by completing the todo (AGT-01) or by answering its decision. Agent-owned routine todos may be completed by their automation when they hold no open decision. A legacy review ask (TDO-10) still shows until it is cleared. Why: ORI-134, ORI-201.

**AGT-09 Comment authorship.** A comment written by an agent records the authoring session as its author and shows its live title, or its identity when the title is unavailable. A comment with no author, written by the owner or by Ori, shows none. Authorship never changes after reassignment or completion, wherever it shows (QRY-15). Why: ORI-91, ORI-94, ORI-114.

**AGT-11 Message assignee.** Message assignee… opens a short form for one message to a todo's assignee or to a link's thing, where its provider can send. The form shows the target's title and state, and Send needs text. Sending closes the form without waiting for a reply. The message is the owner's text alone. Undo cannot recall the message (UND-08). Why: ORI-115, ORI-130, ORI-132, ORI-138.

**AGT-12 Mark read.** Mark read marks a link's unread update, such as an agent's reply, as read without opening it, on a link or an assigned todo whose provider reports one, and only while it is unread. It tells the provider, so the provider's own unread marker clears too. The chip leaves every row at once; it is not an undo step. Why: ORI-143.

**AGT-13 Agent actions.** Where an assigned agent shows as a control of its own (the agent chip of PRE-04, the Assignee field), activating it runs the agent's main action, and its secondary action opens a menu of every action, the main action first: Open link where the provider says where it opens, Message assignee… where it can send, Mark read while an update is unread (AGT-12), Link details… (VW-08), and Copy link; a plugin's commands for the item, such as Open in terminal, follow. Copy link copies the link's URI. Open agent runs the main action on a link or an assigned todo. None of these is an undo step. Why: ORI-144, ORI-168.

## Context variants

A todo assigned to an identity that is not an OpenCode session shows its URI without live state and has no session commands. A query can match assignment but not live state (QRY-01); Group by Agent groups a page by it (LAY-20). If starting a session or sending a message fails, nothing is assigned and the message names the server and reason; if assignment fails after a session was created, the message names the session.

## Client profiles

### TUI

- AGT-03 to AGT-07: Every command is in the command bar, and a plugin command asks its input one field at a time in the bar. Copy agent title is `ya`.
- AGT-11: Message assignee… opens a one-line input whose summary names the target; Enter sends. Link details… lists every field of the details as a chooser; choosing a row with a URL opens it.
- AGT-02: Watching is `◎`. The unread chip is `•`, or `↩ Unread` with the Label display setting, in amber, shown at any width; wide rows of open todos and session links show compact activity text of the state behind an unread reply. Why: ORI-135, ORI-143, ORI-222.
- AGT-12, AGT-13: The command bar offers Mark read, Open link, Link details…, and Copy link on a link or assigned todo where they apply (OD-17). Why: ORI-143, ORI-144.
- AGT-06: Open link attaches the OpenCode terminal interface when the provider gives how; the TUI suspends while attached, then resumes and refreshes. A plugin command's terminal effect does the same. Otherwise Open link opens where the provider says, for an OpenCode session its `opencode://` link, with the system opener (LNK-08).

### Web

- AGT-03 to AGT-06: The assignment commands, Open link, and the copy commands are on the Assignee field and its menu, and in command search on a todo's row or page. A todo's row and header menus lead with Message assignee… and list the plugin commands that apply, such as Start agent… (CMD-02). Why: ORI-132.
- AGT-11: Message assignee… shows in an action sheet when the item has an assignee or is a link whose provider can send, with the target's title as its hint. Cmd/Ctrl+Enter sends. Why: ORI-115, ORI-132.
- AGT-02: A session link's icon shows a spinner while working, `!` when it needs permission or has a question, × when it failed, and the plain link icon otherwise. A todo's checkbox shows its agent's state inside a plain box: a spinning ring in the working color while working (slower while watching), `!` (needs permission) or `?` (has a question) in the accent color, and × in the danger color when failed. An idle, unreachable, or missing session leaves the todo's own state. Hovering the checkbox names the state and its activity, such as "Agent working: Running bun test". On a phone the row opens the session itself, so the reply chip is a label there. Why: ORI-64, ORI-74, ORI-111, ORI-135, ORI-143.
- AGT-12: Mark read is in the row and header menus after Message assignee…, and under More on a phone. Why: ORI-143.
- AGT-02, AGT-06, AGT-13: The Assignee field shows an assignee with a live title as a pill of the session's state and title without the `(opencode/<host>)` suffix, otherwise the identity URI as a link. Activating either runs the main action: where the provider says it opens, else the identity URI with the system's handler (the desktop app for OpenCode). Its secondary action (right-click or long press) opens the agent's actions menu followed by the assignment commands and the plugin commands that apply. An assignee no provider recognises, and an empty field, open the assignment commands. Why: ORI-54, ORI-144.
- AGT-06: Open link opens where the provider says, for an OpenCode session its `opencode://` link, which the OpenCode desktop and iOS apps handle (platform-adaptations.md). Why: ORI-63.
- AGT-07: Link from… is a slash option on every empty line, in the row menu's Insert submenu, and in command search, which places the link below the cursor row, else at the page's top. Why: ORI-61.

### Web desktop

- AGT-03: The session chooser is a search palette, with the full directory and activity on hover. Why: ORI-62.
- AGT-11: A todo's row and header menus lead with Message assignee… without naming the session (CMD-02). Why: ORI-137, ORI-138.
- AGT-13: Right-clicking the agent chip opens the agent's actions menu instead of the row's menu, without the assignment commands, which stay on the Assignee field (CMD-02). Why: ORI-112, ORI-144.

### Web phone

- AGT-03: The session chooser is a full-screen search. Why: ORI-62.
- AGT-11: Message assignee… and the plugin commands are under More on a phone, and the keyboard opens with the form. Why: ORI-115, ORI-130.
