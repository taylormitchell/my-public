# Open owner decisions

These questions need the owner's preference. The current default applies until one is decided. When a question is decided, move its entry to the month file of its date with status "resolved by <ID>" and update the index in [README.md](README.md).

## OD-12 Group by in the TUI

2026-11-04 (date approximate) · Open, from ORI-68 · Contracts: PA-39

Question: The TUI has no Group by, and nothing about a terminal prevents one, so this is not a platform adaptation. Should the TUI gain Group by on its List, and does a device's choice stay per client?

Current default: The TUI shows a query's stored group and groups nothing else; PA-39 marks this provisional.

## OD-24 Show details and the link details view are not built

2026-11-15 · Open, raised during the links conformance run · Contracts: LNK-03, LNK-06, VW-08, NAV-01, J-LNK-06, J-LNK-14

Question: LNK-06 and VW-08 say Show details is always available on a link entry and opens a link details view (stored URI, hydrated details, availability). Neither client has the command or the view: the web row sheet and the TUI command bar find nothing named Show details. Is the view still wanted, and in what shape, or should the contracts drop it for link entries that open fine?

Current default: Opening a link entry follows its URI, and an unavailable heading link reports why in a status message or toast, without the Show details offer.

## OD-15 Message agent and Start agent across clients

2026-11-11 · Open, from ORI-132 · Contracts: AGT-04, AGT-11, CMD-01

Question: Message agent… to a new session starts a session with the server's default agent, while Start agent… on the Assignee field and in the TUI opens the agent chooser. Should Start agent… everywhere become the message form with an optional agent choice, so there is one way to start a session from a todo?

Current default: Message agent… opens the message form with the server's default agent; Start agent… on the Assignee field and in the TUI's command bar opens the agent chooser and sends the standard handoff.

## OD-16 Replied for subagents and after a viewed hand-back

2026-11-11 · Open, from ORI-134, ORI-135, and ORI-143 · Contracts: AGT-02, TDO-02

Question: A todo assigned to a subagent session never shows replied, though the primary session that started it may hold an unread reply to the owner. Should a subagent assignee show its primary session's replied state? And a review ask a watching agent set shows behind Watching, with its unread reply beside it as a chip since ORI-143; should a review ask outrank watching, as it does idle?

Current default: Only a primary session shows replied. Working, watching, and failed outrank the review ask; the ask stays a standing pill on the row.

## OD-17 Agent actions in the TUI

2026-11-13 · Open, from ORI-144 · Contracts: AGT-06, AGT-13

Question: The web names an agent's actions Open in OpenCode and Copy link, with a main action first. The TUI's command bar has the same commands, and it also keeps Open session, Open session in browser, and the Copy session commands, which overlap them. Should Open session and Open session in browser give way to the new names on both clients?

Current default: Both sets of commands exist side by side.

## OD-35 Where a folder or file opened through a symlink shows where it lives

2026-11-15 · Open, from ORI-148 · Contracts: NAV-06, DIS-13

Question: A todo opened through a symlink shows Location in its drawer (DIS-13), and the top bar no longer shows the physical parent for any item. A folder or file opened through a symlink has no such row. Should every item's page show where it lives when the route crossed a link, and in what place for a file that has no drawer?

Current default: Such a folder or file shows where it lives in the top bar's Location popover and through Reveal in folder in the header menu.
