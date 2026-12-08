#!/usr/bin/env bash
# Tries to wake a sleeping stick, then launches the app and reports whether it started.
source ~/vega/env
for key in KEY_WAKEUP KEY_HOME KEY_UP; do echo -n "$key: "; timeout 10 vega exec vda shell "inputd-cli button_press $key" 2>&1 | tail -1; echo; sleep 3; done
vega device launch-app -a com.personal.streamio.main 2>&1 | tail -1
sleep 3
timeout 6 vega exec vda shell "loggingctl log" 2>/dev/null | grep -E "display server not available|Launched|launch.*streamio" | tail -3 | cut -c1-260
