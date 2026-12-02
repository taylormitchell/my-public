#!/usr/bin/env bash
# One window on the left; every other tiled window on the workspace stacked (v_accordion) on the right.
# The left window is the focused one, or the first window of the app named by --app.
set -euo pipefail

app=""
if [[ "${1:-}" == "--app" ]]; then
  app="${2:?--app needs an app name}"
fi

ws=$(aerospace list-workspaces --focused)

if [[ -n "$app" ]]; then
  main=$(aerospace list-windows --workspace "$ws" --format '%{window-id}|%{app-name}' | awk -F'|' -v app="$app" '$2 == app { print $1; exit }')
else
  main=$(aerospace list-windows --focused --format '%{window-id}' 2>/dev/null || true)
fi

if [[ -z "$main" ]]; then
  echo "No ${app:-focused} window on workspace $ws" >&2
  exit 1
fi

aerospace flatten-workspace-tree --workspace "$ws"
aerospace layout --window-id "$main" tiling >/dev/null 2>&1 || true
aerospace layout --window-id "$main" v_accordion >/dev/null 2>&1 || true
aerospace move --window-id "$main" --boundaries-action create-implicit-container left
aerospace layout --window-id "$main" h_tiles >/dev/null 2>&1 || true
aerospace balance-sizes --workspace "$ws"
aerospace focus --window-id "$main"
