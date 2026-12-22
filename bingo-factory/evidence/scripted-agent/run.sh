#!/bin/sh
# Tests attempts, STOP and approval with a scripted agent, in temporary copies. No model, no real token.
set -eu
cd "$(dirname "$0")/../.."
for m in defect slow; do docker build -q -t "scripted-$m" --build-arg MODE=$m -f evidence/scripted-agent/Dockerfile . >/dev/null; done
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir "$T/env"; (umask 077; echo CLAUDE_CODE_OAUTH_TOKEN=not-a-real-token > "$T/env/agent.env")
export FACTORY_ENV_FILE="$T/env/agent.env"
copy() { mkdir -p "$T/$1"; cp -R . "$T/$1/f"; rm -rf "$T/$1/f/runs" "$T/$1/f/STOP"
  sed "s/\"agent\": \"factory-agent\"/\"agent\": \"$2\"/" config.json > "$T/$1/f/config.json"; }
copy limit scripted-defect; copy stop scripted-slow; copy approval scripted-defect
echo "== The agent keeps delivering a known defect"
(cd "$T/limit/f"; node factory.mjs run || true; cat runs/*/report.json)
echo "== STOP while the agent works"
(cd "$T/stop/f"; (sleep 4; touch STOP) & cd "$T/stop/f"; node factory.mjs run || true; cat runs/*/report.json; echo "Run again with STOP present:"; node factory.mjs run 2>&1 || true)
echo "== The requirement changes after approval"
(cd "$T/approval/f"; echo "- R10. Diagonals count too." >> task/task.md; node factory.mjs run 2>&1 || true)
echo "== Containers left running"
docker ps --format '{{.Names}}' | grep '^factory-' || echo none
