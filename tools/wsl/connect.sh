#!/usr/bin/env bash
# Waits for the Fire TV Stick and connects to it over Wi-Fi. Usage: bash connect.sh <stick-ip> [tries]
IP="${1:?stick IP address}"; TRIES="${2:-12}"
source ~/vega/env
for i in $(seq 1 "$TRIES"); do
  out=$(timeout 15 vega exec vda connect "$IP:5555" 2>&1 | tail -1)
  echo "try $i: $out"
  if echo "$out" | grep -qiE '^connected|already connected'; then break; fi
  sleep 15
done
vega exec vda devices 2>&1 | tail -4
ping -c 2 -W 2 "$IP" | tail -2
