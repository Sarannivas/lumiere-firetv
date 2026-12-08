#!/usr/bin/env bash
# Like playtest.sh, but also saves the stick log to ~/dev.log while the keys are pressed.
source ~/vega/env
(timeout "${LOGSECS:-70}" vega exec vda shell "loggingctl log -f" > ~/dev.log 2>/dev/null &)
bash ~/playtest.sh "$@"
sleep 2
grep -iE "w3cmedia|gst|hls|m3u8|mediaplayer|media.*(error|fail)|audio.*(error|fail)|ReactNativeJS" ~/dev.log | grep -viE "telemetry|metric" | cut -c17-300 | awk "!seen[substr(\$0,60)]++" | tail -45
