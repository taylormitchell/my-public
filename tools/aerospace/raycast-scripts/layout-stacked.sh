#!/bin/bash

# @raycast.schemaVersion 1
# @raycast.title Layout: All Stacked
# @raycast.mode silent
# @raycast.packageName AeroSpace
# @raycast.icon 🪟
# @raycast.description Every window stacked full screen

export PATH="/opt/homebrew/bin:$HOME/.bun/bin:$PATH"
exec bun "$HOME/my/tools/aerospace/layout.ts" stacked
