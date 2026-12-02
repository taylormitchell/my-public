---
name: aerospace
description: Inspect, explain, or change Taylor's AeroSpace tiling window manager setup on his Macs, including key bindings, window layouts, the layout tree, and the Raycast extension. Use when Taylor asks about AeroSpace windows, workspaces, containers, accordions, or bindings.
---

# AeroSpace

`~/my/tools/aerospace/` owns the setup:

- `aerospace.toml` is the config and the source of truth for bindings. Read it instead of restating bindings from memory.
- `stack-layout.sh [--app <name>]` arranges the focused workspace as one window on the left (the focused window, or the named app's first window) and every other window in a `v_accordion` on the right. Service mode `a` runs it with `--app OpenCode`; service mode `s` uses the focused window.
- `layout-toggle.ts` toggles the focused workspace between every window stacked full screen (`h_accordion` root) and OpenCode at 25% of the monitor width on the left with every other window in a `v_accordion` on the right. It does the split itself instead of calling `stack-layout.sh`, looking up the screen width before any move so the resize lands without a visible 50/50 step. It picks the split when the root is an accordion and the stack otherwise. Without an OpenCode window, the focused window goes on the left. Bound to `alt-backslash`.
- `layout.ts opencode|ori|stacked` arranges the focused workspace into a named layout: OpenCode at 25% with the rest stacked on the right; Ori far left at 336px (the Safari web app's minimum width), OpenCode next, the rest stacked; or everything stacked full screen. `raycast-scripts/` wraps each mode as a Raycast script command ("Layout: …"), which is how Taylor switches layouts, since he won't remember key bindings. Raycast must have `raycast-scripts/` added as a script command directory.
- `layout-tree.ts [workspace]` prints the workspace tree.
- `raycast/` is the Raycast extension source (see Gotchas).
- An `on-window-detected` rule sends Chrome for Testing windows (agents' headed agent-browser sessions) to workspace 11 on the laptop screen, then switches the workspace back so they don't take focus.

`tools/host-config` symlinks `~/.aerospace.toml` to `aerospace.toml` on both Macs. It refuses to replace a regular file, so if bindings seem missing, check that `~/.aerospace.toml` is a symlink. `tools/keys/data/keys.json` mirrors the main-mode bindings for the cross-app key registry; update it when a main binding changes.

## Hosts

AeroSpace runs on `my-macbook` (personal, reachable with `ssh taylormitchell@my-macbook`, intermittently online). Over SSH, put `/opt/homebrew/bin` and `~/.bun/bin` on `PATH`.

`auto-reload-config` is on, so a config change that reaches a Mac through `my-sync` applies by itself. AeroSpace watches the file through an open descriptor. If the file goes missing at the moment it reloads, such as when `~/.aerospace.toml` dangles while the repo moves, it falls back to the built-in default config, whose auto-reload is off, and stays there. Bindings that don't work usually mean this happened. Run `aerospace reload-config` (or Taylor presses service mode then `esc`), then confirm the binding is live with `aerospace config --get mode.<mode>.binding --json`.

## Model

Each workspace is a tree. Windows are leaves; containers group them. Every container has a layout (`tiles` or `accordion`) and an orientation (`h` or `v`), named together as `h_tiles`, `v_tiles`, `h_accordion`, `v_accordion`. Normalization is on: single-child containers are flattened, and a nested container always runs perpendicular to its parent, so `join-with` inside an `h_tiles` root makes a vertical stack. `accordion-padding` is 0, so hidden accordion windows are fully covered.

Common operations: `move <dir>` swaps within a container and leaves it at the edge; `join-with <dir>` groups the focused window with its neighbour; `layout accordion horizontal vertical` and `layout tiles horizontal vertical` act on the focused window's container; `flatten-workspace-tree` resets.

## Inspecting the tree

AeroSpace 0.21 has no tree command (upstream issue nikitabobko/AeroSpace#16). `list-windows` exposes only `%{window-parent-container-layout}` and `%{workspace-root-container-layout}`, so `layout-tree.ts` adds frames from `CGWindowListCopyWindowInfo` and infers one level of nesting. Order inside an accordion is arbitrary because every child shares one frame. Say the tree is inferred when reporting it.

## Gotchas

- Match the OpenCode window by app name (`OpenCode`). It is a Chrome app whose bundle ID differs per Mac.
- Plain `alt-<letter>` types special characters on macOS, so letter workspaces have no `alt-<letter>` bindings.
- The personal Mac runs macOS 15, and Raycast 2 needs macOS 26, so the store version of the Raycast AeroSpace extension won't install. `raycast/` is a vendored copy of the last Raycast 1 compatible version (raycast/extensions commit `0d9b5ee1d0`, store screenshots dropped). Import it on a Mac with `npm install && npx ray develop` in that directory; stop the dev server once it prints `built extension successfully`, and the extension stays installed. It lists every binding, including service mode, and runs them by simulated keystrokes.
