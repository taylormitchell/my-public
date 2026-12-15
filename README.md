# my-public

A read-only mirror of some tools and configs from my private monorepo. Every commit here is generated from the monorepo by a sync job, so the history is only snapshots. The code assumes my machines and paths (`~/my/tools/...`), and pull requests can't be merged here. Issues are welcome.

- [`tools/ori`](tools/ori): Ori, my todo and notes app over plain folders, with web, terminal, macOS and iOS clients and a Rust core. Start with [docs/PRODUCT.md](tools/ori/docs/PRODUCT.md) and [docs/ARCHITECTURE.md](tools/ori/docs/ARCHITECTURE.md).
- [`tools/panes`](tools/panes): Panes, a macOS window manager.
- [`tools/opencode-desktop`](tools/opencode-desktop): an OpenCode plugin that lets links and agents drive the desktop app.
- [`tools/opencode-kit/src/coordinate`](tools/opencode-kit/src/coordinate): a CLI for coordinating OpenCode worker sessions.
- Configs: [AeroSpace](tools/aerospace), [Neovim](tools/nvim), [terminal](tools/terminal) (zsh, tmux), [herdr](tools/herdr), [Karabiner](tools/karabiner).

Install with `bun install` in `tools/`, then `bun run up` in `tools/ori`. Ori downloads the prebuilt Rust engine for its current source, which the "Ori engine" workflow publishes for macOS and Linux a few minutes after the source changes, so pulling a new version needs only a restart; `bun core/scripts/build-node.ts` in `tools/ori` builds it instead (needs `cargo`). Some of the monorepo is left out: Ori's server-only jobs (reminders, calendar sync, deploys) and its Google Calendar and Dropbox adapters, which are stubs here that report they're unavailable.
