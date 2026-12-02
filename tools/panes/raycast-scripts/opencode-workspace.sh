#!/bin/bash

# @raycast.schemaVersion 1
# @raycast.title Panes: OpenCode Workspace
# @raycast.mode silent
# @raycast.packageName Panes
# @raycast.icon 🪟
# @raycast.description New workspace holding the OpenCode window, opened on a new session

curl -sf -X POST http://127.0.0.1:7383/commands/run -H 'content-type: application/json' -d '{"name":"OpenCode workspace"}' >/dev/null \
  || echo "Panes is not running"
