#!/usr/bin/env bash
# Connects to the Fire TV Stick over Wi-Fi, installs the app and launches it.
# Usage: bash 03-install-on-stick.sh <stick-ip-address>
set -euo pipefail
IP="${1:?Give the stick's IP address, e.g. 192.168.1.50}"
source ~/vega/env
VPKG=~/work/streamio/build/armv7-release/streamio_armv7.vpkg

vega exec vda connect "$IP:5555"
vega exec vda devices
vega device install-app --packagePath "$VPKG"
vega device launch-app -a com.personal.streamio.main
echo "Installed and launched. Look at the TV."
