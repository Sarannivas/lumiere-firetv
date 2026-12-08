#!/usr/bin/env bash
# Builds, installs and launches the app, then keeps the stick awake with remote key presses
# while the app's automatic playback test runs. Usage: bash autotest.sh [seconds] [stick-ip]
set -uo pipefail
SECS="${1:-110}"; IP="${2:-192.168.1.47}"
source ~/vega/env
timeout 15 vega exec vda connect "$IP:5555" 2>&1 | tail -1
# Wake the stick (and dismiss any screensaver) before launching.
timeout 10 vega exec vda shell 'inputd-cli button_press KEY_UP' 2>&1 | tail -1
bash ~/deploy.sh
END=$((SECONDS + SECS))
while [ $SECONDS -lt $END ]; do
  sleep 12
  timeout 10 vega exec vda shell 'inputd-cli button_press KEY_UP' >/dev/null 2>&1
done
vega device is-app-running -a com.personal.streamio.main 2>&1 | tail -1
