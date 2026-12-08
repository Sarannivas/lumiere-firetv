#!/usr/bin/env bash
# Relaunches the app and presses remote keys in order. Usage: bash playtest.sh wait:20 KEY_DOWN KEY_ENTER wait:5 ...
source ~/vega/env
k() { timeout 10 vega exec vda shell "inputd-cli button_press $1" >/dev/null 2>&1; echo "pressed $1"; sleep 1.2; }
vega device terminate-app -a com.personal.streamio.main >/dev/null 2>&1
k KEY_UP
vega device launch-app -a com.personal.streamio.main 2>&1 | tail -1
for a in "$@"; do case "$a" in wait:*) sleep "${a#wait:}";; nolaunch) ;; *) k "$a";; esac; done
