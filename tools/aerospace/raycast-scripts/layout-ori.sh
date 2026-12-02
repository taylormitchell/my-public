#!/bin/bash

# @raycast.schemaVersion 1
# @raycast.title Layout: Ori + OpenCode + Stack
# @raycast.mode silent
# @raycast.packageName AeroSpace
# @raycast.icon 🪟
# @raycast.description Ori narrow on the far left, OpenCode next, everything else stacked

export PATH="/opt/homebrew/bin:$HOME/.bun/bin:$PATH"
exec bun "$HOME/my/tools/aerospace/layout.ts" ori
