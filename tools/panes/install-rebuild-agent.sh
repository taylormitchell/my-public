#!/usr/bin/env bash
# Installs the LaunchAgent that runs rebuild-on-change.sh. Run once on the Mac; safe to rerun.
set -euo pipefail
cd "$(dirname "$0")"

label=tech.taylors.panes-rebuild
plist="$HOME/Library/LaunchAgents/$label.plist"
logs="$HOME/Library/Logs/Panes"
mkdir -p "$(dirname "$plist")" "$logs"

cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$PWD/rebuild-on-change.sh</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$logs/rebuild.log</string>
  <key>StandardErrorPath</key><string>$logs/rebuild.log</string>
</dict>
</plist>
PLIST

domain="gui/$(id -u)"
launchctl bootout "$domain/$label" 2>/dev/null || true
launchctl bootstrap "$domain" "$plist"
echo "Installed $label; log: $logs/rebuild.log"
