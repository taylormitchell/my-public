#!/bin/bash

# @raycast.schemaVersion 1
# @raycast.title Layout: OpenCode + Stack
# @raycast.mode silent
# @raycast.packageName AeroSpace
# @raycast.icon 🪟
# @raycast.description OpenCode on the left, everything else stacked on the right

export PATH="/opt/homebrew/bin:$HOME/.bun/bin:$PATH"
exec bun "$HOME/my/tools/aerospace/layout.ts" opencode
