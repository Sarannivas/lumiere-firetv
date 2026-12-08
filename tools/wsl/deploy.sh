#!/usr/bin/env bash
# Builds the app, installs it on the stick and relaunches it. Usage: bash deploy.sh [stick-ip]
set -uo pipefail
IP="${1:-192.168.1.47}"
bash ~/02-build.sh > ~/build.log 2>&1; echo "build_exit=$?"
grep -nE 'error TS|Error:|build-vega completed' ~/build.log | tail -4 | cut -c1-200
source ~/vega/env
timeout 15 vega exec vda connect "$IP:5555" 2>&1 | tail -1
vega device terminate-app -a com.personal.streamio.main 2>&1 | tail -1
vega device install-app --packagePath ~/work/streamio/build/armv7-release/streamio_armv7.vpkg 2>&1 | tail -1
vega device launch-app -a com.personal.streamio.main 2>&1 | tail -1
