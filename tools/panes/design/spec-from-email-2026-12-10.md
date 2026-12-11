# Panes spec (write-up received 2026-12-10)

The full description below is the target behaviour; the app should match it.

Hey,

Here's a write-up of Panes, the macOS window manager I built for myself,
with enough detail that you could rebuild the UI/UX from scratch if you
want to. The code is public: tools/panes in my-public
<https://github.com/taylormitchell/my-public/tree/main/tools/panes> (repo:
https://github.com/taylormitchell/my-public). The README
<https://github.com/taylormitchell/my-public/blob/main/tools/panes/README.md>
is basically the spec, and the whole model is in
Sources/PanesCore/Model.swift
<https://github.com/taylormitchell/my-public/blob/main/tools/panes/Sources/PanesCore/Model.swift>
.

The short version: Panes is tmux for macOS windows. You hold a declared
layout (a tree of splits whose leaves are panes, each pane a stack of
windows) and Panes makes the real windows match it. One chord, ⌃Space,
opens "pane mode", a full-screen overlay where single keys split, close,
focus, zoom and switch workspaces. Hotkeys, the menu bar, a config window
and a local API all edit the same model.
1. The model

Get this right and most of the rest falls out of it.

   - *Workspace*: a name, a stable id, its own pane tree, its own focused
   pane and an optional zoomed pane. Workspaces are an ordered list and the
   screen shows one at a time.
   - *Split*: an axis (horizontal is left to right, vertical is top to
   bottom), children, and fractions that sum to 1.
   - *Pane* (a leaf): a stable integer id, never reused and unique across
   all workspaces, plus an ordered stack of window ids. Every window in a pane
   gets the pane's frame. The first one is on top and visible.
   - *Normalize after every edit*: a split with one child collapses into
   that child, and a child split with the same axis as its parent is inlined
   into it (fractions multiplied through). There's always at least one pane.
   This keeps the tree as flat as the layout looks, so splitting right twice
   gives you three columns rather than a nested pair.
   - *Frames*: walk the tree dividing the main display's visible frame
   (below the menu bar, above the Dock) by the fractions. No gaps, no borders,
   rounded to whole points.
   - *Default*: with no saved state you get two panes at 25% / 75%. Windows
   of the apps in leftApps (OpenCode for me) start on the left, everything
   else on the right.

The model is a pure value type with no AppKit in it, so it's all
unit-testable. It only records intent. A separate commit step makes the
screen match it (section 10).
2. Where windows go

These rules are what make it feel predictable:

   - A new window goes on top of the focused pane.
   - Focusing a window by any means (click, Cmd-Tab, the Dock) makes its
   pane the focused pane and raises it to the top of that pane's stack.
   - Empty panes stay until you remove them. They're placeholders you fill
   later.
   - Removing a pane puts its windows on top of the previous sibling's
   stack (the next one if it was first), and that sibling takes the space.
   - Dialogs, sheets, panels, windows that can't be resized, full-screen
   windows, and apps on a float list float: they're in no pane and Panes
   leaves them alone. You can toggle floating per window.
   - A window can be in several workspaces (OpenCode pinned in the left
   pane of each) but in at most one pane per workspace.

3. Hiding windows: parking

macOS can only hide whole apps, and minimizing animates and fills the Dock.
So Panes "parks" a window instead: it moves it, keeping its size, so that
1pt of its top-left corner sits at the bottom right of the screen
(AeroSpace uses the same trick). Anything not in the current workspace,
anything unassigned, and anything behind a zoomed pane is parked.

   - Track parked windows explicitly in the model. A parked window still
   reports itself as visible, so otherwise the next scan thinks it reappeared.
   - If a parked window gets focused some other way (Cmd-Tab, the Dock, the
   app raising it), bring it back: switch to its workspace if it lives in one,
   otherwise put it on top of the focused pane.
   - If you Cmd-Tab to an app whose focused window is parked but it has
   another window on screen, redirect focus to the visible one instead of
   dragging the parked one back. And a window that was its app's focused
   window at the moment it was parked stays parked until you assign it, or
   apps re-focusing their last window would keep yanking it back.
   - A window the user minimized or hid remembers its pane and goes back
   there when it reappears.
   - On quit (menu, SIGTERM, SIGINT), move every parked window back to the
   middle of the screen. Otherwise a quit leaves windows stranded in the
   corner.

4. Workspaces

   - Switching is one commit: apply the new workspace's frames, park
   everything else, focus the top window of its focused pane. Windows
   rearrange in place, no Spaces animation.
   - Each workspace keeps its own focused pane and zoom, so coming back
   puts you exactly where you were.
   - New workspaces start as one empty pane named "Workspace N".
   - Deleting a workspace unassigns the windows no other workspace holds.
   You can't delete the last one.

5. Focus and navigation

   - Directional focus is geometric, not tree-based. Lay the panes out in a
   unit square; a candidate neighbour has to share the edge you're crossing
   and overlap you on the other axis, and the one with the most overlap wins.
   That's what makes h/j/k/l go where your eyes expect in uneven layouts.
   - The global focus hotkeys wrap at the screen edge (to the farthest pane
   the other way) and skip empty panes. Inside pane mode they don't wrap and
   can land on empty panes, because there you're editing the layout.
   - Each pane's stack cycles forward and back (⌃⌥J / ⌃⌥K), so a stack acts
   like tabs without a tab bar.
   - Pane numbers 1-9 are positions in tree order (left to right, top to
   bottom), not ids, so they always read naturally on screen.

6. Moving and resizing

   - *Move window* (⌥⇧H/J/K/L): the focused window goes on top of the
   neighbouring pane. Past the screen edge it gets a new pane along that edge,
   taking half of the outermost child.
   - *Split* (⌥⇧\ right, ⌥⇧- down): the hotkey moves the focused window
   into the new half. In pane mode, split creates an empty pane and focuses it
   instead.
   - *Grow/shrink* (⌥. / ⌥,): 50pt along the parent split, taken from the
   neighbour. Nothing goes below 5% of its split.
   - *Mouse*: a drag is read as intent rather than reverted. On mouse-up,
   if a managed window moved without resizing and the cursor is over another
   pane, it drops on top of that pane's stack. If it was resized, each edge
   that moved drags the divider of the split that owns that edge (walk up the
   tree to the nearest split on that axis where the pane isn't already at that
   end). Then everything snaps back to the grid.
   - Never commit while the mouse button is down. Fighting a drag in
   progress feels awful.

7. Zoom

Like tmux's prefix-z. ⌥\ (or z in pane mode) makes the focused pane fill
the screen and parks every other pane's windows so nothing shows through.
The same key restores the split exactly, because the tree is never edited:
zoom is a view, not a layout change. It's saved per workspace. It also ends
by itself when focus moves to a window in another pane, when the tree
changes, or when the zoomed pane goes away. New windows land in the zoomed
pane.
8. Pane mode (the main UI)

⌃Space opens it, and it's what makes Panes nice to use. Instead of
remembering twenty ⌃⌥ chords, you press one chord and then single keys.

What you see:

   - A borderless panel over the whole visible frame, above normal windows,
   dark appearance, with a 25% black wash.
   - Every pane drawn at its real position, inset 4pt with 10pt corners.
   Unfocused panes have a 10% white fill and a 1pt 50% white stroke. The
   focused pane has a 22% accent fill and a 3pt accent stroke.
   - A big number in each pane (96pt semibold, scaling down to 30% in small
   panes, soft shadow) and a ZOOMED capsule next to it when zoomed. When
   zoomed, only that pane is drawn.
   - At the top, a capsule with the current workspace ("2 Research", 28pt
   semibold on a blurred dark material) and a small "? help" link under it.
   - Hovering a pane shows two small split buttons; right-click gives Split
   Right / Split Down / Close Pane; clicking focuses it.
   - Dividers have a 12pt invisible hit area. On hover or drag a 4pt accent
   capsule appears and the cursor changes to a resize cursor. A drag previews
   live in the overlay (on a copy of the model) and only moves the real
   windows on release, so they don't thrash through dozens of resizes.

Keys:

   - h j k l or arrows: focus the neighbouring pane
   - | or \: split right; -: split down
   - x: close the pane (a "Last pane" toast if it's the only one)
   - z: zoom or unzoom
   - 1-9: focus pane N
   - w or Tab: open the workspace bar
   - Space: open the command bar
   - ?: help card
   - Esc or ⌃Space: exit

What makes it feel right:

   - Edits are live. Pressing | splits the real screen underneath and the
   windows move right away. The overlay is a lens on the real layout, not a
   separate editor with a save button.
   - While pane mode is open, Panes holds focus and won't focus other
   windows, so keys can't leak into an app.
   - Esc is layered: it closes the innermost thing first (command input,
   command bar, rename, help) and only exits pane mode when nothing's left.
   - On exit, focus goes back to the window you were in if you didn't
   change panes, otherwise to the top window of the newly focused pane. If you
   Cmd-Tab away, it closes without refocusing anything.
   - The help card lists every binding in two columns (Panes, Workspace
   bar), and every key chip in it is a button that runs the action, so it
   doubles as clickable UI.

9. Workspace bar and command bar

*Workspace bar.* w (or Tab) in pane mode slides it up from the bottom
(0.15s ease-out) and gives it the keys. The panes behind it desaturate and
drop to 35% opacity, so you can see which layer has your keys. w or Tab
again hands the keys back to the panes.

   - Full width, flush with the bottom, 72pt tall, blurred and
   semi-transparent with a 1px top hairline.
   - One compact item per workspace: a 64x38 mini map of its pane tree
   (focused pane brighter), its number in a monospaced font, and its name. The
   current one gets the accent fill and a 3pt ring, the same treatment as a
   focused pane. A dashed "+ New" sits at the end. The row scrolls sideways
   when it overflows and keeps the current one in view.
   - h/k/left/up and l/j/right/down switch workspace live (the real windows
   rearrange as you go), 1-9 jumps, Enter exits pane mode, n makes a new one,
   r renames inline (Enter saves), x closes the workspace (same key as closing
   a pane), Esc exits.
   - Mouse: click switches and exits, double-click a name to rename,
   right-click for Rename / Close Workspace.
   - When you exit onto a different workspace, the overlay clears, focus
   goes to the top window of its focused pane, and a small "Workspace 3:
   Bills" toast lingers for about a second and a half.

*Command bar.* Space opens a dark rounded card (520pt wide, 14pt corners,
big soft shadow) near the top of the screen, with a text field ("Go to a
workspace or run a command") and a list under it.

   - Options: every workspace (subtitle "Workspace N", the current one
   ticked), every scripted command, and every pane-mode action with its key
   shown as a chip, so the bar teaches you the shortcuts. If the query isn't
   an existing workspace name, New workspace "query" goes last.
   - Matching is case-insensitive: prefix matches first, then word-start
   matches, then fuzzy subsequence matches. Ties keep list order, which puts
   workspaces before actions.
   - Up/Down or ⌃N/⌃P move, Enter runs, hover selects, click runs, and Esc
   closes the bar but stays in pane mode.
   - Scripted commands: any commands/*.ts file with a // @name header shows
   up (an optional // @input asks for a value first, // @description
   becomes the subtitle). The folder is re-read each time the bar opens, so an
   agent can add a command just by writing a file.

10. Everything else

Global hotkeys:
Action Shortcut
Pane mode ⌃Space
Split right / down ⌥⇧\ / ⌥⇧-
Remove (merge) pane ⌃⌥M
Focus pane left / right / up / down ⌃⌥H / ⌃⌥L / ⌃⌥↑ / ⌃⌥↓
Cycle the pane's stack ⌃⌥J / ⌃⌥K
Move window ⌥⇧H / J / K / L
Grow / shrink pane ⌥. / ⌥,
Zoom ⌥\
Toggle floating ⌃⌥F
Unassign (park) window ⌃⌥U
Workspace 1-9 ⌃⌥1 … ⌃⌥9
Next / previous workspace ⌃⌥] / ⌃⌥[
Config window ⌃⌥P
Retile ⌃⌥R

   - One action registry (name, title, description, shortcut, run) backs
   the hotkeys, the menu and the API, so they can't drift apart.
   - *Menu bar menu*: Configure Panes… and Pane Mode at the top, then the
   workspaces (checkmark on the current one, with their ⌃⌥N shortcuts), then
   each pane described by position, like "Pane 3 (top right 38%)", with its
   windows, then Unassigned, Floating, every action and Quit. It's rebuilt
   every time it opens.
   - *Config window* (⌃⌥P): on the left, a miniature of the tree at the
   screen's aspect ratio, with each pane tile listing its windows and app
   icons (top window in bold). Drag dividers, right-click to split, remove or
   unassign, drag windows between panes. On the right, every window grouped by
   app with a pane badge; select several and drag them onto a pane, or onto a
   "Drop here to unassign" strip.
   - *API*: HTTP on 127.0.0.1:7383 (it refuses any request with an Origin
   header, so web pages can't drive it), with a CLI and an MCP server that map
   one to one onto it. The interesting call is setLayout, which takes a
   declarative tree and sorts the windows into it. Children without a fraction
   share what's left; windows (ids) win over apps; rest: true catches
   already-placed windows that match nothing else:

{ "root": { "split": "horizontal", "children": [
  { "fraction": 0.25, "node": { "pane": { "apps": ["OpenCode"] } } },
  { "node": { "split": "vertical", "children": [
    { "node": { "pane": { "apps": ["Google Chrome"], "rest": true } } },
    { "fraction": 0.35, "node": { "pane": { "apps": ["Ghostty"] } } }
  ] } }
] } }

*The commit loop*, which is where most of the robustness lives:

   - Commit order: un-minimize and unhide anything assigned, set frames
   (skipping windows already within 2pt of their target), park, raise each
   pane's top window with the focused one last, focus the target, save state,
   redraw the UI.
   - Set size, then position, then size again, because apps clamp a size
   that doesn't fit at the old position.
   - Reconcile on Accessibility notifications (window created, focus
   changed, destroyed, moved, resized, minimized, title changed), debounced
   50ms, plus a 5 second timer as a safety net for missed events.
   - Activating an app raises all its windows, which can cover another
   pane's top window, so after an activation re-raise every pane's top window
   and restore focus.
   - If the Accessibility scan misses a window but the window server still
   lists it, keep it. A transient timeout shouldn't make a window forget its
   pane.
   - Pause around sleep and screen lock, and resume a couple of seconds
   after wake.
   - Save state to disk on every commit, so a relaunch brings back every
   workspace.

11. The design principles

If I had to boil down why it feels good:

   - *One model, many views.* Pane mode, the config window, the menu,
   hotkeys and the API all go through the same perform-then-commit path, so
   there's one source of truth.
   - *Declare intent, then reconcile.* The model never reads the layout off
   the screen. The screen is made to match the model, and user drags are
   turned into model edits.
   - *One chord in, single keys inside, Esc out.* Modal but shallow, with
   tmux and vim keys, and the keys shown wherever you'd look for them (help
   card, chips in the command bar).
   - *Live edits*, with previews only where live would thrash (divider
   drags).
   - *Views aren't edits.* Zoom and switching workspaces never change a
   tree, so undoing them is exact.
   - *Never lose a window.* Parking keeps size, quitting restores,
   minimized windows remember their pane, and missing-but-alive windows are
   kept.
   - *Stable identities.* Pane ids are never reused, and workspace ids
   survive renames and reordering.
   - *One visual language.* Dark, translucent, the system accent colour,
   and "focused or current = accent fill plus a thick ring" everywhere (panes,
   workspace items, config tiles). Short 0.15s ease-out animations, and toasts
   instead of dialogs.
   - *Keyboard first*, but every keyboard action has a mouse equivalent.

12. If you build it

The order I'd go in:

   1. The pure model with tests: tree, normalize, frames, geometric
   neighbours, split, remove, assign, move.
   2. The commit loop over the Accessibility API: scan windows, set frames,
   park.
   3. An action registry and global hotkeys.
   4. Pane mode.
   5. Workspaces and the workspace bar.
   6. The command bar, API and CLI.

Gotchas: it needs Accessibility permission; macOS 15 restricted some
Option-only Carbon hotkeys; windows on other macOS Spaces are invisible to
Accessibility; and it can't run alongside another tiling window manager (I
turn AeroSpace off).

There's also design/ideas/index.html
<https://github.com/taylormitchell/my-public/blob/main/tools/panes/design/ideas/index.html>
in the repo: eleven small clickable mocks of directions I considered, like
pane tab strips, preset layouts, a workspace sidebar, attention rings for
agents that need you, a choose-tree overview and workspace templates. Pane
mode, zoom, numbered panes and the command bar came out of those; the rest
are still ideas. Clone it and open the file in a browser to poke at them.

