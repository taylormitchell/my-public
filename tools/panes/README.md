# Panes

A macOS menu bar window manager that holds a declared layout and makes windows respect it. Several workspaces, one screen (the main display's visible frame, no gaps).

## Model

The screen shows one workspace at a time. A workspace has a name, a stable id, its own pane tree and its own focused pane; the list is ordered. Pane ids are unique across all workspaces. A window may sit in a pane of several workspaces (such as OpenCode pinned in the left pane of each) but in at most one pane per workspace. A window is visible when it is in a pane of the current workspace; every other managed window is parked. Pane and layout operations act on the current workspace, and `setLayout` can arrange another one by id. Switching applies the new workspace's frames and parks everything else in one commit, then focuses the top window of its focused pane. A parked window that is in another workspace and gets focused by other means switches to that workspace; a window in no workspace goes to the focused pane as before. Unassigning removes a window from the current workspace only; deleting a workspace unassigns the windows no other workspace holds, and the last one cannot be deleted. A new workspace is one empty pane named "Workspace N", N being its position when created (the next free number if that name is taken). A saved single-tree state.json loads as one workspace named Main.

A workspace's screen is a tree of splits. A split divides its space between its children, left to right (`horizontal`) or top to bottom (`vertical`), by fractions that sum to 1. A leaf is a pane: a stack of windows that share one frame, top window visible. The tree is normalized after every change: a split with one child collapses into it, and a child split with the same axis as its parent is inlined. There is always at least one pane. Pane ids are stable integers, never reused. Wherever a pane number is shown to the user (pane mode, the configuration window) it is the pane's position in tree order, 1-based, left to right and top to bottom; the API and CLI use ids.

- Startup default without saved state: a horizontal split of pane 0 (25%, windows of `leftApps`) and pane 1 (75%, the rest). Saved state in `~/Library/Application Support/Panes/state.json` wins when it decodes; an old-shape file is ignored.
- Unassigned windows are the managed windows in no workspace that Panes parked, or that are minimized or whose app is hidden. macOS can only hide whole apps, so Panes unassigns a window by parking it, as AeroSpace does for hidden workspaces: it moves the window, keeping its size, so that 1pt of its top-left corner is on screen at the bottom right of the main visible frame. Apps that clamp the position stay where they land. A parked window is tracked explicitly in the model (`parked`, saved in state), so the scan does not take it for a reappearing window just because it reports visible. A parked window returns to the top of the focused pane when it is focused by other means (Cmd-Tab, the Dock, an app raising it), except a window that was the focused window of its app when it was parked, which stays parked until assigned. A window the user minimized or hid that reappears returns to its remembered pane if that pane still exists, else to the focused pane. Unassigning explicitly forgets the pane. Assigning an unassigned window moves it into its pane, un-minimizes it and unhides its app. Windows minimized by an older build stay unassigned. If the user minimizes or hides a parked window, it becomes an ordinary minimized one.
- Quitting Panes (menu, SIGTERM, SIGINT) moves every parked window back on screen, centred in the main visible frame at its current size. At startup, windows saved as parked stay parked; a window sitting at the park position that saved state does not know is placed like any new window.
- A new window goes on top of the focused pane. Empty panes stay until removed. Focusing a window makes its pane focused and raises it in its stack.
- Activating an app (Cmd-Tab, clicking its Dock icon; not clicking one of its windows, and not Panes focusing a window) brings that app forward in every pane of the current workspace: each pane holding one of its windows puts the app's frontmost window (in the window server's front-to-back order, so the most recently used one) on top of its stack, and the pane holding the app's focused window is focused. Panes without a window of the app keep their top window, which is raised again so nothing covers it. Windows of the app parked in other workspaces stay parked; the Cmd-Tab redirect rules for parked windows still apply.
- Dialogs, sheets, panels, fixed-size and full-screen windows float, as do apps in `floatApps` / `floatBundleIds`.
- A mouse drag of a managed window is read on mouse-up as intent. Moved without resizing, it drops where the cursor is: in the middle of another pane it goes on top of that pane's stack; near an edge of a pane, including its own pane when that pane holds other windows, it splits that pane and takes the half next to that edge, side by side with (or above or below) what was there (`dropTarget`, `drop`). The left and right zones are the outer quarter of the pane's width (`Model.dropSideFraction`); the top and bottom zones are much narrower, 40pt or a tenth of the pane's height if smaller (`dropEndPoints`, `dropEndFraction`), because stacking panes vertically is rare and the cursor sits near a window's top while dragging it by the title bar. An edge drop always splits the target pane itself, never its parent: the window takes half of that pane's space and the other panes keep their sizes (when the parent split runs the same way, normalizing makes the new pane a sibling in that parent). While the window is being dragged, a translucent accent fill with a 3pt accent ring (inset 4pt, 10pt corners, as in pane mode) covers exactly the frame it will take: the whole pane for a stack drop, the half for an edge drop. It updates as the cursor moves and is hidden when the drop would do nothing (own pane's middle, own pane's edge when the window is alone there, a zoomed workspace). The highlight is display only; the model changes on mouse-up. Resized: each edge that moved drags the divider of the split that owns that edge (the nearest enclosing split on that axis where the pane is not already at that end). Then every window snaps back to the layout.

Config is `config.json` in this folder: `leftApps`, `leftFraction`, `floatApps`, `floatBundleIds`. A missing file means defaults. It is read at startup.

### Model API (`Sources/PanesCore/Model.swift`)

All pure value-type operations; mutating ones throw `ModelError` for unknown ids.

- Types: `PaneID`, `WindowID` (Int), `Axis` (`horizontal`, `vertical`), `Direction` (`left right up down`), `Pane { id, windows }`, `Split { axis, children: [Node], fractions }`, `Node` (`.pane`, `.split`), `Rect`.
- Workspaces: `workspaces`, `current`, `elsewhere` (windows only in other workspaces), `containingWorkspaces(of:)`, `createWorkspace(name:root:)`, `switchWorkspace(_:)`, `cycleWorkspace(step:)`, `renameWorkspace(_:name:)`, `moveWorkspace(_:to:)`, `deleteWorkspace(_:)`, `arrange(root:workspace:)`. `root`, `panes`, `focusedPane` and the edit operations below refer to the current workspace. `WindowManager` wraps them as `switchWorkspace(_:)`, `switchWorkspace(number:)`, `cycleWorkspace(step:)`, `newWorkspace()`, `renameWorkspace(_:name:)`, `moveWorkspace(_:to:)`, `deleteWorkspace(_:)`.
- Read: `root: Node`, `panes: [Pane]` (tree order), `pane(_:)`, `paneID(containing:)`, `unassigned: [WindowID]`, `floating`, `windows`, `focusedPane`, `focusedWindow`, `node(at path: [Int])`, `path(of pane:)`, `rect(at path:in:)`, `dividers(in:) -> [SplitDivider]` (path, index, axis, position, span).
- Geometry: `paneFrames(in: Rect) -> [PaneID: Rect]`, `windowFrames(in:) -> [WindowID: Rect]`, `neighbour(of:direction:) -> PaneID?`.
- Edit: `split(pane:axis:before:) -> PaneID`, `dropTarget(for:x:y:in:) -> DropTarget?` (pane, zone `stack` or `edge(Direction)`, frame), `drop(_:on:)`, `remove(pane:)`, `assign(windows:to:)`, `unassign(windows:)`, `unassignAll()`, `setFractions(at path: [Int], _ fractions: [Double])`, `moveEdge(of:_:to:in:)`, `moveDivider(at:index:to:in:)`, `arrange(root: NodeSpec)`.
- Focus: `focus(_:)`, `reveal(_:)`, `toggleZoom()`, `zoomedPane`, `shownPanes` (restores an unassigned window, then focuses).

The model only records intent. `WindowManager.commit` makes the screen match, in this order: un-minimize and unhide windows the model has assigned, set frames (skipping windows already within 2pt of their target; size, then position, then size again, because apps clamp a size that does not fit at the old position), park, raise each shown pane's top window with the focused one last, focus the target, save state, redraw the UI.

Reconciling runs on Accessibility notifications (window created, focus changed, destroyed, moved, resized, minimized, title changed), debounced 50ms, and on a 5 second timer. It never commits while the mouse button is down; on mouse-up a moved or resized window is read as a drag (see above) and the layout snaps back. After an app activation every shown pane's top window (after the activation rule above) is raised again. A window the Accessibility scan misses but the window server still lists keeps its place. Panes pauses on sleep, screen sleep and lock, and resumes 2 seconds after the last wake or unlock notification.

### Zoom

Zoom (⌥\\, or `z` in pane mode) is a per-workspace mode, like tmux prefix-z that stays on: while it is on, the focused pane fills the screen (its windows get the whole visible frame) and every other pane's windows are parked, so nothing shows through. It follows focus: Cmd-Tab, a click, the Dock, the focus hotkeys, pane-mode keys or the API focusing a window or pane elsewhere makes that pane the full-screen one, and the rest stay parked. New windows go to the focused pane, so they fill the screen too. Removing the focused pane keeps zoom on the pane that takes its place. Edits that add panes (split, moving a window past the screen edge, `setLayout`) turn zoom off so you can see the new layout. Pressing the key again turns it off; the tree is never edited by zoom, so the split comes back exactly, with focus on the pane you ended in. `Workspace.zoomedPane` is saved in state (non-null means zoom is on) and each workspace keeps its own. Pane mode draws only the zoomed pane, full screen, with a ZOOMED badge next to its number.

### Configuration window

`Sources/Panes/ConfigWindow.swift` (floating window controller) and `ConfigView.swift` (SwiftUI). It redraws on every `WindowManager.commit` and edits only through `WindowManager.perform`. Left: a miniature of the pane tree at the screen's aspect ratio, each tile listing its windows with app icons (top window in bold), the focused pane with the accent fill and a thick ring; right-click a pane to split, remove or unassign it, drag dividers to resize, drag windows between panes. Right: every managed window grouped by app with its pane badge; select several and drag them onto a pane, or onto the strip at the bottom to unassign them. Double-click a row to focus that window. `setLayout` / `arrange` pulls an unassigned window back when a pane lists its id or app; `rest` never does.

### Pane mode

`Sources/Panes/OverlayWindow.swift` (the `PaneMode` controller and its borderless panel over the main visible frame), `OverlayView.swift` (panes, help card) and `WorkspaceBar.swift` (SwiftUI). It shows the panes at their real positions with numbers (their position in the tree, 1-9) over a dim wash, and takes keyboard focus: Panes activates and `WindowManager.holdsFocus` stops it focusing other windows while the mode is open. On exit the window that was focused before gets focus again, or the top window of the focused pane if the focus moved to another pane. Panes losing focus (Cmd-Tab) closes it without refocusing.

Keys: `h j k l` or arrows move focus to the neighbouring pane, `|` or `\` split right, `-` split down, `x` close the pane, `z` zoom or unzoom the pane, `1`-`9` focus pane N, `w` (or Tab) open or close the workspace bar, Space open the command bar, Esc or ⌃Space exit. `?` (or the "? help" button under the workspace label) opens a help card listing every binding in two columns (Panes, Workspace bar); each key chip in it is a button that runs its action (focus is four chips h j k l, numbers are one chip per existing pane or workspace), and Esc closes it. Esc is layered: it closes the command input, the command bar, the inline rename or the help card, innermost first, and exits pane mode only when none is open. Click a pane to focus it, drag a divider to resize (previewed live, applied on release), right-click a pane for split right, split down or close, or use the two buttons that appear on hover.

The workspace bar is closed when pane mode opens. `w` (or Tab) opens it and gives it the keys; `w` or Tab again closes it and returns the keys to the panes, and the panes stay washed out while it is open. It is full width, flush against the bottom edge, 72pt tall, semi-transparent with a top hairline. One compact item per workspace (a mini map of its panes with its focused pane lighter, number, name; the current one in the accent colour with a thick ring) sits left-aligned in a row that scrolls sideways when it overflows, with a dashed "+ New" at the end; opening the bar scrolls the current workspace into view. In the bar, `h`/`k`/left and `l`/`j`/right switch workspace live (the windows rearrange at once), `1`-`9` jump, Enter exits pane mode, `n` new, `r` rename (inline field, Enter saves), `x` close (not the last; same key as closing a pane), Esc exits pane mode. Click an item to switch and exit pane mode, right-click for Rename / Close Workspace, double-click a name to rename, "+ New" adds one and stays in pane mode; clicking a pane closes the bar. Leaving pane mode by any route (Enter, Esc, ⌃Space, clicking a workspace) onto a different workspace than the one it opened on focuses the top window of that workspace's focused pane and shows a "Workspace N: name" toast for about a second and a half; leaving on the same workspace restores focus as above, with no toast.

Space opens the command bar from the panes or the workspace bar: a dark rounded card near the top of the screen with a text field and a list of options under it. Options are every workspace (with "Workspace N", the current one ticked), every pane-mode action with its key (split right, split down, close pane, new workspace, rename workspace, close workspace, workspaces, help), and, when the query is not empty and is not exactly a workspace name, `New workspace “query”` last. Typing filters (`rankCommands` in PanesCore) by a case-insensitive fuzzy subsequence match on the title, ranked prefix matches first, then word-start matches, then the rest, with workspaces before actions on ties. Up/Down or ⌃N/⌃P move the selection, Enter runs it, Esc closes the command bar and stays in pane mode, click runs an option and hover highlights it. A workspace switches and exits pane mode like clicking it in the bar; `New workspace “query”` creates it with that name and switches to it, staying in pane mode; actions behave like their keys, and rename opens the bar's inline rename.

## Shortcuts

| Action | Shortcut |
| --- | --- |
| split-pane / split-pane-down | ⌥⇧\ / ⌥⇧- |
| merge-pane | ⌃⌥M |
| focus-pane-left / right / up / down | ⌃⌥H / L / ↑ / ↓ |
| focus-next-in-pane / focus-prev-in-pane | ⌃⌥J / ⌃⌥K |
| move-window-left / right / up / down | ⌥⇧H / L / K / J |
| grow-pane / shrink-pane | ⌥. / ⌥, |
| toggle-float | ⌃⌥F |
| unassign-window | ⌃⌥U |
| open-config | ⌃⌥P (opens the configuration window; also "Configure Panes…" at the top of the status menu) |
| pane-mode | ⌃Space (pane mode; also "Pane Mode" in the status menu) |
| switch-workspace-1 … 9 | ⌃⌥1 … ⌃⌥9 (the Nth workspace in the list) |
| next-workspace / prev-workspace | ⌃⌥] / ⌃⌥[ |
| new-workspace | none (`n` in the workspace bar, the command bar, the API) |
| zoom | ⌥\ (also `z` in pane mode) |
| retile | ⌃⌥R |

`Sources/Panes/Actions.swift` is the single registry behind the hotkeys, the menu and the API.

The menu bar menu (`StatusMenu.swift`) holds only the essentials: Configure Panes…, Pane Mode, the workspaces (checkmark on the current one, ⌃⌥N shortcuts, click to switch) and Quit Panes, plus "Grant Accessibility access" while Panes is not trusted. Windows and actions live in pane mode, the command bar and the configuration window.

## Build and run

```
bun run build    # bash build-app.sh -> ~/Applications/Panes.app
bun run test     # swift test (PanesCore behavior tests); skips on hosts without swift, such as my-pc
```

Run the build from a local terminal. Over SSH the keychain is locked, signing with the Apple Development identity fails and the script falls back to an ad hoc signature, which makes macOS forget the Accessibility grant on every rebuild. A running Panes is quit and relaunched by the build.

AeroSpace must be off while Panes runs: `aerospace enable off`.

Panes opens at login: on its first launch it registers itself as a login item (`SMAppService.mainApp`), once, so turning it off in System Settings > General > Login Items sticks. Rebuilds keep the registration because the bundle path, identifier and signing team stay the same. Each launch logs the status as a `login-item` line.

On first launch Panes asks for Accessibility access (System Settings > Privacy & Security > Accessibility) and starts managing windows once it is granted.

## API

`http://127.0.0.1:7383`, loopback only, described by `api/openapi.json` and served at `GET /openapi.json`. Requests with an `Origin` header are refused so web pages cannot call it. The MCP server (`mcp/server.ts`) and the CLI (`cli/panes.ts`, `panes state`, `split`, `remove`, `assign`, `unassign`, `fractions`, `focus`, `layout [--workspace id]`, `workspaces`, `ws new|switch|rename|move|rm`) map one to one onto it.

## Scripted commands

Each `commands/*.ts` file whose leading `//` comment lines hold `// @name <title>` is a command: it shows in the command bar (Space in pane mode) after the workspaces, and in `panes commands`, `GET /commands` and the MCP `list_commands`. Optional headers: `// @input <prompt label>` (the bar asks for a value after you pick the command; the script gets it as `process.argv[2]`) and `// @description <text>`. Running one leaves pane mode, then starts `~/.bun/bin/bun commands/<file>.ts [input]` in the background with `tools/panes` as the working directory. Output goes to `~/Library/Logs/Panes/commands.log`, a failure shows a macOS notification, and a `command` line goes to the log below. Run one from outside with `panes run-command <name> [input]`, `POST /commands/run` or the MCP `run_command`. The command bar re-reads the folder each time it opens, so an agent adds a command by writing a file.

Scripts call the API through the typed client: `import { panes } from "../lib/client"`, then `panes.state()`, `panes.createWorkspace({ name, root })`, `panes.switchWorkspace(idOrName)`, `panes.setLayout({ root })`, `panes.assign`, `panes.split`, `panes.unassign`, `panes.runAction`, `panes.focus`. See `commands/opencode-workspace.ts`.

`raycast-scripts/` wraps commands as Raycast script commands that call `POST /commands/run`, so Raycast runs the same script. Raycast must have `tools/panes/raycast-scripts/` added as a script command directory.

## Log

`~/Library/Logs/Panes/panes.log` (JSON lines, renamed to `panes.log.1` over 5 MB; `panes log -n 100` on the Mac, or `tail -f`) records what changes, not every scan: start and quit, pause and resume around sleep, lock and screen sleep, windows added, removed, moved between workspaces or panes, kept because the window server still lists them, parked and unparked, workspace changes, focus redirects and reveals, drag results, hotkey actions, non-GET API calls, and Accessibility errors per app (at most once a minute). A `reconcile` line summarizes a scan that changed anything.

## Known issues to test

- App activation (`Model.activate`) is best effort: it relies on telling an app activation (Cmd-Tab, the Dock) apart from a click on one window (a mouse-down inside one of the app's windows in the second before) and from activations Panes itself caused by focusing a window.
- Global shortcuts use Carbon `RegisterEventHotKey`. Option-only combinations were restricted in macOS 15.0 and later relaxed; if some do not fire, that is why.
- Windows on other Spaces are not visible to Accessibility and are forgotten until they return.
- A 5 second timer also reconciles, to catch windows whose events were missed.

## Reporting issues

File problems as issues on the [my-public](https://github.com/taylormitchell/my-public/issues) repo.
