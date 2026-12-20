# Agents and sessions

This document owns todo assignment to agents, live session state, starting agents, marking replies read, the review handoff, and comment authorship.

A todo's assignee is one identity URI in its metadata; live details are hydrated and never stored (MOD-11). Assignee and session-link labels read `<title> (opencode/<host>)`. Why: ORI-35.

## Shared rules

**AGT-02 Live state and display.** A session's live state shows on its link and on its assigned todo, so the owner sees which agent needs them without opening anything; an unreachable or missing session shows as such and never hides the todo or link. A reply is an unread chip, not a glyph state: the glyph keeps the state the session returns to once read. Why: ORI-64, ORI-71, ORI-73, ORI-74, ORI-111, ORI-113, ORI-135, ORI-143.

**AGT-03 Assign agent.** Assign agent… searches every link provider that can search and send, so an assignee is always something you can message; a provider that cannot send, such as pull requests, never offers results here. Why: ORI-62, ORI-219.

**AGT-04 Start agent.** Start agent… is a plugin command that creates a session, assigns it to the todo, and sends the todo's handoff in one step. Undo restores the previous assignee but cannot remove the session or recall the handoff, and says so (UND-08).

**AGT-08 Review handoff.** An agent keeps its todo's state current at the end of every turn. When it needs the owner it asks a decision inside the todo (DCN-02) and keeps its assignment, and when only someone else can move the todo forward it sets it blocked (TDO-09); Taylor accepts finished work by completing the todo or answering its decision. Why: ORI-134, ORI-201.

**AGT-09 Comment authorship.** A comment written by an agent records the authoring session and shows its live title; authorship never changes after reassignment or completion. Why: ORI-91, ORI-94, ORI-114.

**AGT-12 Mark read.** Mark read clears a link's unread update without opening it, and tells the provider so its own unread marker clears too; it is not an undo step. Why: ORI-143.

**AGT-14 A session reference records its service.** An assignee, link or comment author that names an OpenCode session also names the service it lives on, as `opencode://session/<id>?service=<service>`, because a session ID is only unique on its own service. Ori's OpenCode integration is connected to every service the workspace lists and answers each reference from the service it names, trying the others only when that service does not have the session; a reference with no service, as older ones are, asks each service once. A client that has no integration of its own, such as a folder on this machine, asks a server that does, so a session on any service shows its live state wherever it is assigned. An unreachable service never hides the todo or link (AGT-02), and what a client opens is the bare `opencode://session/<id>` the OpenCode apps open. Why: ORI-235.
