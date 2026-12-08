#!/usr/bin/env bash
# Renders the app icon and logo from brand/*.html to PNG with headless Edge (run in Git Bash on Windows).
set -euo pipefail
cd "$(dirname "$0")/../brand"
EDGE="/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
W=$(cygpath -w "$PWD")
shot() { # html, png, width, height
  "$EDGE" --headless=new --disable-gpu --hide-scrollbars --default-background-color=00000000 \
    --window-size="$3,$4" --screenshot="$W\\$2" "file:///$(echo "$W\\$1" | tr '\\' '/')" 2>/dev/null
}
shot icon.html icon.png 512 512
shot logo.html logo.png 720 240
ls -la icon.png logo.png
