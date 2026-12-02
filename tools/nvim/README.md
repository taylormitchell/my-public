# Neovim Config

This directory is the authoritative shared Neovim config. `~/.config/nvim` points here.

## Appearance

The VS Code theme follows the terminal's light/dark background. On macOS, the shared `mosh` shell function passes the system appearance at connection time using `TERMINAL_BACKGROUND`. Neovim and the Bash `opencode` wrapper read it from tmux when launching, including from existing shells. Existing apps retain their appearance until restarted.

## Editor pane

After the tmux config is reloaded, `Ctrl-Space e` opens or hides an editor pane beside OpenCode. Hiding moves the same pane into an unattached storage session. Reopening returns the same Neovim process and LSP clients to the original window.

`Space eq` hides a managed pane from inside Neovim. Ordinary `:q` or killing the pane still exits the editor and its clients.

If its home window/session closes, cleanup quits an unmodified helper-owned hidden editor. Unsaved buffers are preserved. `~/my/tools/terminal/editor-pane list` finds these orphaned panes even after the home window is gone; `~/my/tools/terminal/editor-pane recover "$TMUX_PANE" %N` returns the selected orphan to a new home. `~/my/tools/terminal/editor-pane cleanup` retries safe cleanup. Unowned editors are excluded.

`Ctrl-Space Ctrl-e` prepares the editor in the background without changing the visible panes. It prewarms the last recorded source project matching the current directory or exact Git worktree. It never falls back to a different checkout. Opening it later with `Ctrl-Space e` reuses that process.

Explicit startup preparation suppresses the separate automatic startup selection, so it chooses one project even at a monorepo root.

## Types

`Space th` opens an expanded TypeScript type popup at the cursor. Functions show input and output types; variables show their inferred or declared object shape. `+` expands nested aliases, `-` collapses, and `q` or Escape closes the popup.

Closing the float through cursor movement or another editor action also invalidates/cancels its pending reply. Late replies cannot reopen it or take focus.

This uses native TS7 hover verbosity or the installed `typescript-language-server` quickinfo API with TypeScript 5.9+. TS7's extension is experimental. Expansion stops where the server stops; it is not a general evaluation of every possible type. No extra hover plugin is needed.

`K`, `gd`, and `gy` retain their existing meanings. `Space ts` shows call parameters when the attached server supports signature help. Ruby `Space th` uses the server's ordinary hover; it does not expand a Ruby class into an object shape.

## Warmth and diagnostics

On an empty startup, one recent TypeScript project is prewarmed only when it matches the directory or exact repository/worktree root. Set `vim.g.lsp_prewarm = false` to disable that behavior. Ruby startup prewarming is explicit because indexing large Ruby monorepos is slow.

`:LspWarm /exact/path/to/file` loads a hidden buffer and starts its normal project-specific clients. `:LspWarmLast` warms the most recently recorded matching TypeScript/Ruby project. The latest ten roots and file paths are stored in `~/.local/state/nvim/recent-lsp-projects.json`; there are no buffer bodies in that file.

`:LspContext` shows attached clients, roots and relevant capabilities. `~/.local/state/nvim/lsp-context.jsonl` records startup, initialization, attachment checks, environment checks, inspection requests/responses, exits and hashed error notifications. Vim error-state observations can include suppressed plugin cleanup errors; they are evidence of state, not proof of a user-visible failure. Logs rotate at 1 MiB with one previous file. Request bodies, response contents, command text and environment values are excluded.

`bun run ~/my/tools/nvim/observe.ts --minutes 120` starts a bounded log observer. It uses file events plus a two-second catch-up sweep, reads at most 64 KiB per source per pass, and stops after the requested duration (maximum four hours). `observer-status.json` records its PID/deadline. `observed-errors.jsonl` contains categories/hashes and context metadata, with the same rotation limit. Existing editor instances keep their old hooks until their next ordinary launch; their existing LSP/editor logs can still be observed.

Only bytes present in the startup snapshot are baseline. Logs created afterward, new appends and rotated/truncated files are fresh. Producer and observer share the approved metadata contract in `lsp-context-fields.json`; unknown body/message fields are excluded.

## Local composition

The optional directory `~/.config/nvim-local` may provide an `init.lua` returning `setup()`, `lsp(capabilities)`, and `project_name(cwd)` hooks. Its Lua modules are added to the runtime path. Without it, shared configuration works independently.

Shared TypeScript, editor UI, pane lifecycle and diagnostics stay here.

`testdata/markdown-folds.md` is the manual fixture for folding configured in `lua/config/options.lua` and `queries/markdown/folds.scm`.
