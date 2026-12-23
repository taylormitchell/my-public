#!/usr/bin/env bash
set -euo pipefail
export PATH="/opt/homebrew/bin:$HOME/.bun/bin:$PATH"
cd "$(dirname "$0")"

# Swift 6.3 and 6.4 can drop a value written before an `await` in optimized async code
# (https://github.com/swiftlang/swift/issues/94708). This turns off the LLVM pass at fault.
# Remove it once Swift has the fix (6.5 according to the issue).
swift build -c release -Xswiftc -Xllvm -Xswiftc -dse-memoryssa-scanlimit=0
binary="$(swift build -c release --show-bin-path)/Panes"
app="$HOME/Applications/Panes.app"

running=0
if pgrep -x Panes >/dev/null; then
  running=1
  osascript -e 'tell application id "tech.taylors.panes" to quit' || pkill -x Panes
  while pgrep -x Panes >/dev/null; do sleep 0.2; done
fi

rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$binary" "$app/Contents/MacOS/Panes"
cp api/openapi.json "$app/Contents/Resources/openapi.json"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>tech.taylors.panes</string>
  <key>CFBundleName</key><string>Panes</string>
  <key>CFBundleDisplayName</key><string>Panes</string>
  <key>CFBundleExecutable</key><string>Panes</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
PLIST

identity="$(security find-identity -v -p codesigning | awk '/Apple Development/ { print $2; exit }')"
if ! codesign --force --sign "$identity" --identifier tech.taylors.panes "$app"; then
  echo "warning: signing with the Apple Development identity failed (keychain locked, as over SSH); signed ad hoc." >&2
  echo "warning: rebuild from a local terminal, or the Accessibility grant will not survive rebuilds." >&2
  codesign --force --sign - --identifier tech.taylors.panes "$app"
fi
codesign --verify "$app"
codesign -dv "$app" 2>&1 | grep -E "Identifier|Signature|Authority=Apple Development"

if [ "$running" = 1 ]; then open "$app"; fi
echo "Built $app"
