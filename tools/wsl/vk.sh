#!/usr/bin/env bash
# Runs a command with a keyring available. WSL has no desktop password store, and
# `vega devmode` needs one to save its login. Usage: bash vk.sh vega devmode login
source ~/vega/env
exec dbus-run-session -- bash -c 'echo -n "" | gnome-keyring-daemon --unlock --components=secrets >/dev/null 2>&1; exec "$@"' _ "$@"
