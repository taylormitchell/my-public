#!/bin/bash
# Builds the desktop app and installs it as ~/Applications/Ori.app. A running app is not quit: Rune's installer code stages
# and signs the bundle and swaps it in atomically, and the app sees the new build and relaunches itself when idle
# (src/update.rs). With no app running, Rune's scripts/mac-app installs it (--open also opens it).
# Auto-apply runs it on the Mac when the app's source lands on main (package.json), so agents never run it. It installs only
# from ~/my: from a fork or any other copy it just builds, so an older copy can't overwrite a newer install. An install keeps
# cargo's modification time, so a matching time means nothing changed.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"
cargo build --release --bin ori-desktop
if [ "$(pwd -P)" != "$(cd "$HOME/my/tools/ori/src/desktop" && pwd -P)" ]; then
  echo "built only: not installing from $(pwd -P); the Mac installs from ~/my when the change lands on main"
  exit 0
fi
if [ "${1:-}" != "--open" ] && [ "$(stat -f %m target/release/ori-desktop)" = "$(stat -f %m "$HOME/Applications/Ori.app/Contents/MacOS/ori-desktop" 2>/dev/null)" ]; then
  echo "Ori.app is already this build"
  exit 0
fi
rev=$(grep -m1 -o 'rev = "[0-9a-f]*"' Cargo.toml | cut -d'"' -f2)
rune=$(ls -d "$HOME"/.cargo/git/checkouts/rune-*/"${rev:0:7}" | head -1)
relaunch=--only-relaunch
[ "${1:-}" = "--open" ] && relaunch=
# Render the app's Icon Composer icon (src/icon) into an .icns, with the plate on macOS's 824-of-1024 grid.
ictool="$(xcode-select -p)/../Applications/Icon Composer.app/Contents/Executables/ictool"
iconset=target/Ori.iconset
rm -rf "$iconset" && mkdir -p "$iconset"
for size in 16 32 128 256 512; do
  for scale in 1 2; do
    px=$((size * scale))
    suffix=
    if [ $scale = 2 ]; then suffix=@2x; fi
    file="$iconset/icon_${size}x${size}$suffix.png"
    "$ictool" ../ios/app/Resources/AppIcon.icon --export-image --output-file "$file" --platform macOS \
      --rendition Default --width $((px * 824 / 1024)) --height $((px * 824 / 1024)) --scale 1 >/dev/null
    sips -p "$px" "$px" "$file" >/dev/null
  done
done
iconutil -c icns "$iconset" -o target/Ori.icns
if pgrep -f "^$HOME/Applications/Ori.app/Contents/MacOS/ori-desktop" >/dev/null; then
  python3 - "$rune/scripts" <<'PY'
import argparse, sys
sys.path.insert(0, sys.argv[1])
import mac_app_install as install
args = argparse.Namespace(bin="target/release/ori-desktop", exe="ori-desktop", icon="target/Ori.icns", name="Ori", id="tech.taylors.ori-desktop", scheme="ori", mic=None, bundle=None)
with install.Bundle(install.Path.home() / "Applications/Ori.app") as bundle:
    install.build(bundle.stage, args)
    bundle.publish()
    bundle.committed = True
PY
else
  "$rune/scripts/mac-app" --name "Ori" --id tech.taylors.ori-desktop --scheme ori --exe ori-desktop --bin target/release/ori-desktop --icon target/Ori.icns $relaunch
fi
