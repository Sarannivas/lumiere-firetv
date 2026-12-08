#!/usr/bin/env bash
# Relaunches the app and prints its recent log lines. Usage: bash applog.sh [seconds]
source ~/vega/env
vega device terminate-app -a com.personal.streamio.main >/dev/null 2>&1
vega device launch-app -a com.personal.streamio.main 2>&1 | tail -1
timeout "${1:-25}" vega exec vda shell "loggingctl log -f" 2>/dev/null | grep -iE "streamio|ReactNativeJS|webview.*(error|console)|Invariant|TypeError|ReferenceError|undefined is not|crash|fatal" | grep -viE "telemetry|metrics" | cut -c1-330 | tail -60
