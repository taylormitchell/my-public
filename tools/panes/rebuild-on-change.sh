#!/usr/bin/env bash
# Run by the tech.taylors.panes-rebuild LaunchAgent: rebuilds and relaunches Panes.app whenever its source changes.
# It runs in the login session, where the keychain is unlocked, so builds keep the Apple Development signature.
set -uo pipefail
export PATH="/opt/homebrew/bin:$HOME/.bun/bin:/usr/bin:/bin:/usr/sbin:/sbin"
cd "$(dirname "$0")"

stamp="$HOME/Library/Application Support/Panes/built-fingerprint"
mkdir -p "$(dirname "$stamp")"

fingerprint() {
  find Sources Package.swift api build-app.sh -type f -exec stat -f '%m %z %N' {} + 2>/dev/null | sort | md5
}

seen=""
while true; do
  current="$(fingerprint)"
  if [ "$current" != "$(cat "$stamp" 2>/dev/null)" ]; then
    if [ "$current" = "$seen" ]; then
      echo "$(date '+%F %T') source changed, rebuilding"
      if bash build-app.sh; then
        echo "$current" > "$stamp"
      else
        echo "$current" > "$stamp"
        osascript -e 'display notification "Build failed; see ~/Library/Logs/Panes/rebuild.log" with title "Panes"'
      fi
    fi
    seen="$current"
  fi
  sleep 2
done
