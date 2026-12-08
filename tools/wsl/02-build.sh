#!/usr/bin/env bash
# Copies the web UI and shell into the Vega project (~/work/streamio) and builds the .vpkg files.
# Usage: bash 02-build.sh            (run inside WSL Ubuntu)
set -euo pipefail
SRC=/mnt/f/Streamio/stremio-vega
PROJ=~/work/streamio
source ~/vega/env

cd "$PROJ"
# Keep the template's splash-screen files in assets/, replace only the web app files.
rm -f assets/index.html assets/app.js assets/styles.css assets/config.js assets/*.png
cp "$SRC/web/index.html" "$SRC/web/app.js" "$SRC/web/styles.css" "$SRC/web/config.js" "$SRC/web/"*.png assets/
rm -f assets/test.m3u8
sed 's/\r$//' "$SRC/vega-shell/App.tsx" > src/App.tsx
sed 's/\r$//' "$SRC/vega-shell/PlayerView.tsx" > src/PlayerView.tsx
# App name and launcher icon (512x512 PNG made by tools/brand.sh). The package id stays the same so
# the installed app is updated in place and keeps its sign-in and watch progress.
mkdir -p assets/image
cp "$SRC/brand/icon.png" assets/image/icon.png
sed -i 's/^title = .*/title = "Lumière"/' manifest.toml
grep -q '^icon = ' manifest.toml || sed -i '/^title = /a icon = "@image/icon.png"' manifest.toml
# Vega blocks plain-http traffic unless the manifest allows it. Stream addons, debrid links and the
# home streaming server commonly use http, so allow it for this personal app.
grep -q 'network-traffic-policy' manifest.toml || printf '\n[network-traffic-policy.cleartext]\nallowed-domains = ["*"]\n' >> manifest.toml

[ -d node_modules ] || npm install
# The native shell saves playlists for the player with this package.
grep -q kepler-file-system package.json || npm install --save @amazon-devices/kepler-file-system@0.0.9
npm run build:app

echo "--- built packages ---"
find build -name '*.vpkg' -exec ls -la {} \;
mkdir -p "$SRC/dist"
find build -name '*.vpkg' -path '*release*' -exec cp {} "$SRC/dist/" \;
ls -la "$SRC/dist"
