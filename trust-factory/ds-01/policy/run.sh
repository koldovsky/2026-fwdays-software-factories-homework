#!/usr/bin/env bash
# Design gate for one spec: serve the production build, run the a11y check, stop the server.
# Usage: bash tests/design/run.sh [spec.json]   (default tests/design/DS-01.json)
# Evidence goes to $TF_EVIDENCE_DIR (default /tmp/tf-design/<sha>).
set -u
spec="${1:-tests/design/DS-01.json}"
sha="$(git rev-parse --short HEAD 2>/dev/null || echo nosha)"
out="${TF_EVIDENCE_DIR:-/tmp/tf-design/$sha}"
port="${TF_DESIGN_PORT:-4319}"
[ -d dist ] || npm run build >/dev/null
# Fail closed if the port already answers: otherwise the check would scan another build (lesson from DS-01 run 1).
if curl -s -o /dev/null "http://localhost:$port/"; then
  echo "port $port is already in use: refusing to test a server this run did not start (set TF_DESIGN_PORT)"
  exit 1
fi
setsid node_modules/.bin/vite preview --port "$port" --strictPort >/tmp/tf-design-preview.log 2>&1 &
pid=$!
trap 'kill -- -$pid 2>/dev/null' EXIT
for _ in $(seq 1 40); do curl -sf "http://localhost:$port/" >/dev/null && break; sleep 0.5; done
node tests/design/a11y.mjs "http://localhost:$port" "$spec" "$out"
code=$?
echo "evidence: $out (commit $sha)"
exit $code
