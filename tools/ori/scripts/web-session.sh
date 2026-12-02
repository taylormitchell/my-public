#!/usr/bin/env bash
set -euo pipefail
export TERM=xterm-256color

if [[ "${1:-}" == "inside" ]]; then
  cd "$HOME/my"
  exec /bin/bash -lic 'ori; exec /bin/bash -l'
fi

exec tmux new-session -A -s ori "$0 inside"
