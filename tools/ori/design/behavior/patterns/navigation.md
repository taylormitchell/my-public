# Navigation, history, and zoom

This document owns the intent behind pages, Open, routes, Up, Back and Forward, Reveal in folder, and section zoom. What each page shows is owned by [opened-views.md](../features/opened-views.md).

A page's address is an item path plus, for a section page, the heading's path. A route is how the user got there. History is a session-scoped list of visited pages and is separate from undo history.

## Shared rules

**NAV-01 Page kinds.** A symlink is never a page: opening it shows its target's page.

**NAV-02 Open.** Open navigates and adds one history entry. Opening a text is not navigation; its activation is Edit text. Why: DEC-04.

**NAV-03 Routes.** A route changes only what Up does and what the location shows, never what the page shows. Every way of opening an item keeps the way the user came: a click, Open, Enter, and opening to the side or in a new tab, from a row reached through a symlink, a query result, or a folder that is a symlink, so the location reads through the link or view and Up returns there. Opening from search, an address, or a Location link starts a physical route. Why: ORI-17, DEC-04, ORI-231.

**NAV-04 Up.** Up leaves the innermost scope of the current page and focuses what the user came from. It is never the same command as Back. Why: DEC-05, ORI-17.

**NAV-05 Back and Forward.** Back and Forward restore the page the user was on. Typing, saving, expanding, folding, scrolling, selecting, refreshing, and Undo never add history entries. Why: DEC-05, ORI-17.

**NAV-06 Reveal in folder.** Reveal in folder is how the user gets from a route alias, a link, or a query result to the folder where the item physically lives, with the item focused. A page opened through a link also lists where it lives: its Location row, whose value is a link that opens the item itself at its physical path, and the Location menu its current location segment opens, on every client that has them. Why: DEC-04, ORI-17, ORI-70, ORI-83, ORI-230, ORI-231.

**NAV-07 Section zoom.** Zoom into section opens a heading's section as a page and never changes the stored fold.

**NAV-08 Stable section addresses.** A section page is addressed by its heading path, never by label or ordinal, so editing the label keeps the page. When the heading is gone the page falls back to the nearest enclosing scope with a notice instead of failing.

**NAV-09 Addresses outside the session.** A reload, bookmark, or shared link reopens the same page. A route alias is not part of an address. Why: ORI-77.

**NAV-10 Restoration.** Returning through Back, Forward, or Up restores scroll position and focus to the same row, or the nearest surviving one.

**NAV-15 Loading and failure.** A navigation keeps showing the current page until the destination can display, and a failed load leaves the user where they were with a message.

**NAV-16 Open from elsewhere.** An agent, script, or the CLI can ask a running client to open a page. It changes nothing in the workspace, is not an undo step, and never affects another client. A link handed to a client from outside it opens in a new tab where the client has tabs, focused, and leaves the tab the user was on as it was. Why: ORI-154, ORI-239.
