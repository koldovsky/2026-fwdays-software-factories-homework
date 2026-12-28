#!/bin/sh
# The factory drops USER from the agent's environment. On macOS, Claude Code
# needs it to find its login in the keychain. Nothing else is added here.
USER="$(id -un)" exec claude "$@"
