# Navigation, history, and zoom

This document owns pages and their addresses, Open, routes, Up, Back and Forward, Reveal in folder, section zoom, restoration, launch targets, and destinations. What each page shows is owned by [opened-views.md](../features/opened-views.md).

## State, identity, and defaults

A page's address is an item path plus, for a section page, the heading's path. A route is how the user got there. History is a session-scoped list of visited pages, each with its route and last focus and scroll anchor; it is separate from undo history.

## Shared rules

**NAV-01 Page kinds.** A directory page shows a folder, todo, query, or the root; a section page one heading's section of a directory; a file page a named file; a link details page a link entry's summary. A symlink is never a page: opening it shows its target's page.

**NAV-02 Open.** Open navigates to the target's page and adds one history entry. A link entry is followed as [links-and-symlinks.md](../features/links-and-symlinks.md) specifies. Opening a text is not navigation; its activation is Edit text. Open behaves the same from everywhere except for the route it builds (NAV-03). Why: DEC-04.

**NAV-03 Routes.** Opening an entry from the current page extends the current route by that entry, including section scopes in effect. Opening through a symlink adds a route alias: the location shows the link's placement and then the target, marked as having crossed a link. Opening a query result extends the route through the query as if a symlink were placed there, so Up returns to the query. Opening from item search, an inline item link, a destination command, an address, or a heading link starts a physical route equal to the target's path, and so does Open at its location (Enter), which opens an entry, symlink, or query result at its own path. A route changes only what Up does and what the location shows (PRE-11), never what the page shows. Why: ORI-17, DEC-04.

**NAV-04 Up.** Up leaves the innermost scope of the current page and adds one history entry. From a section page it opens the section that structurally encloses the heading (MOD-09), or the unscoped directory, with the heading focused, whether the section was reached by zooming or by a heading link. From a directory or file page it opens the previous route level (the link's directory after a route alias), with the entry the user came from focused. Up is unavailable at the root with no section scope, and is never the same command as Back. Why: DEC-05, ORI-17.

**NAV-05 Back and Forward.** Back returns to the previous history entry and Forward undoes a Back, each restoring the page's address, route, scroll position, and focus anchor (NAV-10). Back is unavailable with no earlier entry. Typing, saving, expanding, folding, scrolling, selecting, refreshing, and Undo never add history entries. Why: DEC-05, ORI-17.

**NAV-06 Reveal in folder.** Reveal in folder opens the physical parent of a target with the target focused, starting a physical route. On an entry row in an inline expansion it opens the expanded container; on a result row, the result item's parent. On a symlink row, Reveal target in folder does the same for the target. On the opened page, or on an entry of it where revealing would only reopen the same page, it reveals the opened item in its physical parent, ignoring any route alias. It is unavailable for the root. Why: DEC-04, ORI-17, ORI-70, ORI-83.

**NAV-07 Section zoom.** Zoom into section opens a section page of a heading and adds one history entry. It never changes the stored fold. The page shows the heading as its identity line and only its section as contents; zooming into a subsection adds a nested scope. Zooming into a heading inside an inline-expanded container, including a query, opens that container's section page with a route through the container, so Up returns to the container and Back to the originating page. Zooming into a heading result opens its source directory's section with a physical route. Plain texts cannot be zoomed.

**NAV-08 Stable section addresses.** A section page is addressed by its directory and heading path, never by label or ordinal, so editing the label keeps the page. If the text stops being a heading, the page falls back to the unscoped directory focused on that text; if the heading is removed or moved elsewhere, to the nearest surviving enclosing scope or directory with a notice. Fallbacks replace the current history entry, and Back to an invalid section address applies the same fallback.

**NAV-09 Addresses outside the session.** Every page's address can be reopened directly, so a reload, bookmark, or shared link reopens the same page. A route alias is not part of an address: opening an address from outside the session's history starts a physical route, while Back, Forward, and reloading the same history entry keep the route the user took. Why: ORI-77.

**NAV-10 Restoration.** Returning through Back, Forward, or Up restores scroll position and focus anchor: the same represented row if it still exists, otherwise the nearest surviving row after it, then before it, then the header. A page opened for the first time starts at its top.

**NAV-11 The opened item changes path.** When this client renames or moves the opened item or an ancestor, the page follows it and history entries under the old path are remapped. When the opened item disappears because of a change elsewhere, the page moves to its nearest surviving ancestor and shows a notice naming what disappeared.

**NAV-12 Leaving with an active editor.** Navigation first resolves any active editor ([editing.md](editing.md)): inline editors commit (an empty text creation draft follows EDT-06), document editors ask Save, Discard, or Stay. If the commit fails or the user chooses Stay, the client stays on the current page with the editor open and records nothing.

**NAV-13 Destinations.** Every client offers Go to workspace root, Go to todos, Go to saved views, and Go to notes, which open the configured destinations with physical routes.

**NAV-14 Launch.** A client opens the page its launch target names, falling back to the root; an invalid or vanished target is reported (PA-19).

**NAV-15 Loading and failure.** A navigation keeps showing the current page until the destination has loaded enough to display, with loading feedback if slow. A failed load leaves the user on the current page with a message and records no history.

**NAV-16 Open from elsewhere.** An agent, a script, or the CLI can see the clients running now and ask one to open a page. Each running client reports the page it shows, its device, whether it is on screen, and when the owner last used it. A request names a client, or goes to the one used most recently. The client runs Open with a physical route, so Back returns to the page it left, and resolves an active editor first (NAV-12). A client on screen opens the page within a few seconds; one off screen opens it when next on screen, unless five minutes pass and the request lapses. It changes nothing in the workspace, is not an undo step, and never affects another client. A request for a path that does not exist is refused. Why: ORI-154.

**NAV-17 Copy path.** A tab and each path segment of the location offer Copy path in their menus (right-click). It copies the repo-relative path of the page the tab shows, or of the folder or item the segment opens, as text, and says "Copied path". The workspace root has the empty path, which copies as `.`. A zoomed section's segment and the Trash tab have no path and no menu. It is not an undo step. Why: ORI-199.

**NAV-18 Open to the Right.** Where pages show in split panes, a row's menu and command search offer Open to the Right (Obsidian's name; VS Code says Open to the Side). It opens what Open opens for that row, a link or symlink going to its target, in the pane to the right of the focused one, and moves the focus there. With no pane to the right it splits one off; with one it replaces the page of that pane's open tab, as a navigation, so Back there returns to what it showed. A heading or a field has no page to open and does not offer it. Clients without panes do not offer it (PA-61). Why: ORI-216, NAV-05.

## Client profiles

### TUI

- NAV-14: The TUI opens, in order of precedence: an explicit path argument (an invalid one is an error that names it); the last location when asked to continue (falling back to the root with a notice); the working directory when inside the workspace; otherwise the root.
- NAV-04, NAV-05, NAV-06: History is in-app, and Backspace is Back. The location line shows the route.
- NAV-10: A page opened for the first time focuses its first contents row; an empty page focuses its header.
- NAV-16: A TUI is always on screen and counts as used for two seconds after a key. While an inline editor or draft is open it waits, and opens the page once the editor closes.

### Web

- NAV-05: The browser's history is the history. Browser Back and swipe-back are Back, and `[` and `]` drive the same history from the cursor row and wherever the page has focus; they do nothing inside a text field, a dialog, or the sidebar (ORI-81, ORI-147).
- NAV-04: Each segment of the location opens that route level directly, which equals repeated Up and focuses the entry the user came from.
- NAV-06: The opened item's physical parent is reached with Reveal in folder in the header menu. On a physical route the location already shows it.
- NAV-09: The opened item's path is the URL's path (`/notes/trip` opens `notes/trip`, the root is `/`), and a zoomed heading is in the query. A link in the older `/?path=…` form opens the same page and replaces itself with the path form (ORI-77).
- NAV-16: A tab counts as used while it is on screen and has focus, and names its device by system and browser, such as `iPhone Safari`. A reload starts a new running client.
- NAV-14: The web client opens the address in its URL. An invalid address opens the root with a notice and corrects the URL. With no address, it opens the last page this browser showed for the service, or the root with a notice if that page no longer exists (ST-10).

### Web desktop

- NAV-04, NAV-05, ORI-59, ORI-186: Without the design flag the top bar has no Back button; browser Back is Back and the location segments are Up. With it, a Back and a Forward button sit left of the location, follow the focused tab's history, and are dim at either end.
- NAV-06, ORI-70, ORI-148, ORI-95: When the route crossed a symlink, an opened todo's drawer starts with Location, which runs Reveal in folder (DIS-13). The current segment opens the Location popover, which lists the route and where the opened item lives.
- NAV-13, ORI-86, ORI-151, ORI-171: A left sidebar is the persistent navigation: a collapse button; Search and New item; Favourites; and Trash and Settings. It shows no workspace name or tree.
- NAV-13: Whether the sidebar is shown is remembered per browser; with no saved choice it starts hidden in windows narrower than 1000px. The Toggle sidebar shortcut hides and shows it. When hidden, the top bar shows a button to bring it back, and a shortcut shows it and focuses Favourites from anywhere, including text fields.
- NAV-02, ORI-60: Favourites lists the workspace settings' favourites in order, with a dim "Right-click an item to add it" hint while empty. A row shows what its path shows (a symlink shows its target's title and icon); a favourite that no longer resolves shows dim and cannot be opened. Choosing a row opens it as a row in the page would and leaves the page's expansion alone.
- NAV-02, ORI-60: Favourites is one keyboard tab stop; arrows move between rows and Escape returns to the page's row cursor. A row's menu has Open, Move up, Move down, and Remove from favourites. A hover × removes it, dragging within Favourites reorders, Delete or Backspace removes the focused row, and Alt+Shift with Up or Down moves it. Dragging a page row into Favourites is not offered.
- NAV-05, NAV-09, ORI-172, ORI-179: With the design flag on, the main area holds tabs and split panes. Each pane has a tab strip, drawn as Obsidian's: the open tab has the page's colour and joins it, the others sit bare on the strip, nothing is outlined in the accent colour, and a pane that is not focused dims its open tab's text; each tab has its own page and Back and Forward (the buttons left of the location, ORI-186), and the URL is the focused tab's page. A Control or Command click on a row, an Open control, crumb, or favourite opens it in a new tab, and an Alt click is Open to the Right (NAV-18); Cmd or Ctrl+Enter on a row completes it, so the shortcut for it is the row menu or command search. Tabs drag along a strip, into another pane, or to a pane's edge to split it. A pane that is not focused shows its page live and takes input after a click focuses it. The layout comes back on reload. Without the flag the main area shows one page, and a Control or Command click on a row opens it in a new browser tab (ORI-176).
- NAV-17, ORI-199: With the design flag on, right-clicking a tab or a location segment opens a menu with Copy path. Without it the location has no tabs and its segments have the same menu.

### Web phone

- NAV-05, ORI-95: Swipe-back and browser Back are Back; the top bar has no Back button.
- NAV-04, PRE-11, ORI-110: The top bar has two lines. The first is the route above the opened item, small and dim, keeping the root and the two nearest levels with the middle shown as …; tapping it opens the Location sheet, which lists the route's levels, each opening as its segment does (Up). The second is the opened item's name, after a todo's completion control or a section's level marker and with the link marker when reached through a symlink; tapping it opens the item's actions, and for a todo an info button opens its details (ORI-99, ORI-107).
- NAV-06, ORI-84, ORI-95: When the route crossed a symlink, the Location sheet also lists where the opened item lives: the root, each folder above the item, and the item. A folder there opens with a physical route and focus on the next level down.
- NAV-13, ORI-152: A sidebar button at the top left of the top bar opens the sidebar as a drawer over the page with the desktop sidebar's contents; choosing anything, its close button, the backdrop, or Escape closes it. A bottom bar holds the search pill, which opens the search panel (CMD-06), and New item at its right; it hides while a text field is focused or rows are selected (ORI-177).
