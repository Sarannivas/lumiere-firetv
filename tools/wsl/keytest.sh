#!/usr/bin/env bash
# Relaunches the app (with STREAMIO_TEST_PLAY set it starts a video) and presses remote keys
# to check seek, pause and Back in the native player. Usage: bash keytest.sh
source ~/vega/env
k() { echo -n "$1: "; timeout 10 vega exec vda shell "inputd-cli button_press $1" 2>&1 | tail -1; echo; }
vega device terminate-app -a com.personal.streamio.main >/dev/null 2>&1
k KEY_UP
vega device launch-app -a com.personal.streamio.main 2>&1 | tail -1
sleep 16
k KEY_RIGHT; k KEY_RIGHT
sleep 7
k KEY_ENTER
sleep 7
k KEY_ENTER
sleep 6
k KEY_BACK
sleep 4
k KEY_DOWN
