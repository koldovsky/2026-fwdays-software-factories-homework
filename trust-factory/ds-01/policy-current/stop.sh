#!/usr/bin/env bash
# Stop switch: a STOP file in the repository root halts the factory. The gate fails until a human removes it.
if [ -f STOP ]; then
  echo "STOP file present: the factory is halted ($(head -1 STOP 2>/dev/null))"
  exit 1
fi
echo "no STOP file"
