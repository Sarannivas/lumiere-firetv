#!/usr/bin/env bash
# Presses remote keys without relaunching the app. Usage: bash keys.sh KEY_DOWN wait:3 shot:name ...
source ~/vega/env
for a in "$@"; do case "$a" in
  wait:*) sleep "${a#wait:}";;
  shot:*) bash ~/shot.sh "${a#shot:}";;
  *) timeout 10 vega exec vda shell "inputd-cli button_press $a" >/dev/null 2>&1; echo "pressed $a"; sleep 1.2;;
esac; done
