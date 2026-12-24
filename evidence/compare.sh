#!/usr/bin/env bash
# The public checks on three versions of the game. Needs Node 22+ and Google Chrome; no Assay, no model, no secrets.
#   bash evidence/compare.sh
# attempt-1: the maker's first version, rejected by Assay     expected: browser 13/14
# accepted:  the maker's second version, in tic-tac-toe/      expected: 14/14
# defect:    accepted + defect-late-reply.patch               expected: 14/14, so only the hidden check sees it
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
for v in attempt-1 accepted defect; do cp -r "$ROOT/tic-tac-toe" "$W/$v"; done
cp "$ROOT"/evidence/attempt-1/* "$W/attempt-1/app/"
(cd "$W/defect" && GIT_CEILING_DIRECTORIES="$W" git apply "$ROOT/evidence/defect-late-reply.patch")
check() {
  local v=$1 t out
  for t in offline unit browser; do
    out=$(cd "$W/$v" && node "tests/$t.cjs" 2>"$W/$v.err") || true
    printf '%-10s %-8s ' "$v" "$t"
    node -e 'const r=JSON.parse(process.argv[1]);if(r.external)console.log(r.external.length?"FAIL":"pass");else{const f=r.cases.filter(c=>c.status!=="pass");console.log(`${r.cases.length-f.length}/${r.cases.length}`,f.map(c=>"FAIL "+c.id).join(" "))}' "$out"
  done
}
pids=(); for v in attempt-1 accepted defect; do check "$v" >"$W/$v.txt" & pids+=($!); done
for p in "${pids[@]}"; do wait "$p"; done
cat "$W/attempt-1.txt" "$W/accepted.txt" "$W/defect.txt"
