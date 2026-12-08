#!/usr/bin/env bash
# Prints the player lines that follow the last "setSrcUri" in the saved stick log ~/dev.log.
n=$(grep -n "setSrcUri" ~/dev.log | tail -1 | cut -d: -f1)
tail -n +"${n:-1}" ~/dev.log | grep -E "MEDIA_PLAYERV2|GSTLOG|W3CMEDIA" | grep -vE "ParamsBundle|MPB UNF callback|EventListener" | cut -c75-330 | awk "!seen[substr(\$0,1,90)]++" | head -${1:-40}
