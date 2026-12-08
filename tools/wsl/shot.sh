#!/usr/bin/env bash
# Captures the stick's screen into tools/shots/<name>.png. Usage: bash shot.sh name
source ~/vega/env
N="${1:-shot}"
timeout 30 vega exec vda shell "rm -f /tmp/s.png; gwsi-tool-screenshooter2 /tmp/s.png >/dev/null 2>&1" >/dev/null 2>&1
mkdir -p /mnt/f/Streamio/stremio-vega/tools/shots
timeout 25 vega exec vda pull /tmp/s.png "/mnt/f/Streamio/stremio-vega/tools/shots/$N.png" >/dev/null 2>&1
ls -la "/mnt/f/Streamio/stremio-vega/tools/shots/$N.png" | awk '{print $5, $9}'
