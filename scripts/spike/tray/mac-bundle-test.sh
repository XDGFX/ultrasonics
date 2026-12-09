#!/usr/bin/env bash
# Spike: compile a script, wrap it as an .app, launch it through LaunchServices, then send it the
# quit Apple event the Dock's Quit sends. Usage: mac-bundle-test.sh <script.ts> <name> [--self-test]
set -u
src="$1"; name="$2"; shift 2
work="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/tray-spike"
mkdir -p "$work"
app="$work/$name.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
bun build --compile "$src" --outfile "$app/Contents/MacOS/$name" >/dev/null || exit 1
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>$name</string>
  <key>CFBundleIdentifier</key><string>org.ultrasonics.spike.$name</string>
  <key>CFBundleName</key><string>$name</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.0.1</string>
  ${LSUI:+<key>LSUIElement</key><true/>}
</dict></plist>
PLIST
du -sh "$app" | sed 's/^/BUNDLE SIZE /'
out="$work/$name.log"
rm -f "$out"
open -n --stdout "$out" --stderr "$out" "$app" --args "$@"
sleep 4
echo "--- processes"
pgrep -fl "$name.app" || echo "(none)"
echo "--- lsappinfo (is it a registered app?)"
lsappinfo info -only name,pid,type "org.ultrasonics.spike.$name" 2>&1 | head -5
echo "--- quit Apple event"
start=$(date +%s)
osascript -e "with timeout of 20 seconds" -e "tell application id \"org.ultrasonics.spike.$name\" to quit" -e "end timeout" 2>&1
echo "osascript exit $? after $(( $(date +%s) - start ))s"
sleep 3
echo "--- still running?"
pgrep -fl "$name.app" || echo "(gone)"
echo "--- app log"
cat "$out"
pkill -f "$name.app/Contents/MacOS" 2>/dev/null
exit 0
