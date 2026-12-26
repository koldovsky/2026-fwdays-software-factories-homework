#!/usr/bin/env bash
# Maintainability: no circular imports between modules (madge). A cycle fails and prints its path.
set -u
out="$(node_modules/.bin/madge --circular --no-spinner --extensions ts,tsx --ts-config tsconfig.json --exclude 'node_modules|dist' . 2>&1)"
code=$?
printf '%s\n' "$out" | grep -v '^$'
if [ $code -eq 0 ]; then echo "structure: no circular import"; exit 0; fi
printf '%s\n' "$out" | grep -q 'circular dependenc' && exit 1
echo "structure: madge did not run (exit $code)"; exit 2
