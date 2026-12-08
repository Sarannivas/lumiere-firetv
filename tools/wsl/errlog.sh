#!/usr/bin/env bash
# Prints error lines and stream-selection lines from the saved stick log ~/dev.log.
grep -E "com.personal.streamio" ~/dev.log | grep -iE "local0.err|WARN|error|fail|not-linked|no decoder|caps|stream.?collection|select|audio.*track|language|subtitle|playlist|variant|rendition" | grep -viE "telemetry|metric|removeEventListener|EME" | cut -c60-330 | awk "!seen[substr(\$0,25)]++" | head -${1:-70}
