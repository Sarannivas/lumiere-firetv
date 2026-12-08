#!/usr/bin/env bash
# Copies these scripts into the Linux home folder with Windows line endings removed.
for f in /mnt/f/Streamio/stremio-vega/tools/wsl/*.sh; do tr -d "\r" < "$f" > ~/"$(basename "$f")"; done; rm -f ~/.sh
