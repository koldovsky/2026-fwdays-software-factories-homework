#!/usr/bin/env bash
# Two decisions of Assay under the same rules: a planted defect is REJECTED, the accepted version is ACCEPTED.
# No model is called. The hidden cases (the vault) are not in this repository, so only their holder can run this.
#
#   KEY=~/.ssh/assay PRINCIPAL=you@example.org GAME=~/htdocs/tic-tac-toe VAULT=<folder with acceptance.json> \
#     bash evidence/two-decisions.sh <empty work folder>
#
# KEY is the private key of the person who approves the requirement. Everything is made below the work folder.
set -euo pipefail
: "${KEY:?}" "${PRINCIPAL:?}" "${GAME:?}" "${VAULT:?}"
HERE=$(cd "$(dirname "$0")" && pwd)
W=${1:?work folder}; mkdir -p "$W"; W=$(cd "$W" && pwd)
[ -z "$(ls -A "$W")" ] || { echo "the work folder is not empty: $W" >&2; exit 1; }
export ASSAY_HOME="$W/home"
GOOD=1c86bfca00d3137e29cd356c6678d42cb3786d4f        # attempt 2 of the maker, accepted in the first run
masked() { sed -uE "s/hc-[a-z0-9-]+/(hidden case)/g; s#$W#\$W#g; s#$KEY#\$KEY#g; s#$VAULT#\$VAULT#g"; }   # what may be published
main() {
step() { printf '\n== %s\n' "$*"; sleep "${PAUSE:-0}"; }
expect() {                                             # expect <exit code> <command...>
  local want=$1 got=0; shift
  printf '$ %s\n' "$*"
  "$@" || got=$?
  [ "$got" = 0 ] || printf '(exit %s)\n' "$got"
  [ "$got" = "$want" ] || { echo "expected exit $want, got $got" >&2; exit 1; }
}
as_me() { git -C "$W/repo" -c user.name=homework -c user.email=homework@example.invalid -c commit.gpgsign=false "$@"; }

step "Who may approve, and the hidden cases outside the repository"
assay init >/dev/null
expect 0 assay trust set --signer "$PRINCIPAL=$KEY.pub" --role "requirement-owner=$PRINCIPAL" --role "budget-owner=$PRINCIPAL"
expect 0 assay vault install tic-tac-toe "$VAULT"
git clone -q "$GAME" "$W/repo"
git -C "$W/repo" checkout -q --detach "$GOOD~1"

step "A person signs exactly this requirement"
expect 0 assay approve "$W/repo/.assay/intents/XO-1.yaml" --key "$KEY" --principal "$PRINCIPAL"
as_me add .assay; as_me commit -q -m "XO-1 approved by a person"
CONTROL=$(git -C "$W/repo" rev-parse HEAD)

step "The requirement is changed after the signature: the old approval is void"
sed -i 's/attempts: 3/attempts: 9/' "$W/repo/.assay/intents/XO-1.yaml"
as_me commit -q -a -m "More attempts, not approved"
expect 2 assay admit XO-1 --repo "$W/repo"
git -C "$W/repo" checkout -q --detach "$CONTROL"

step "Two candidates: the accepted version, and the same with a planted defect"
as_me cherry-pick "$GOOD" >/dev/null; as_me branch good
as_me apply "$HERE/defect-late-reply.patch"
as_me commit -q -a -m "Planted defect: a late reply is not cancelled"; as_me branch defect
git -C "$W/repo" --no-pager diff --stat good defect
git -C "$W/repo" checkout -q --detach "$CONTROL"

step "Both are admitted under the same approval and the same hidden cases"
# Each admission measures the untouched base first; the two are independent and run side by side.
(expect 0 assay admit XO-1 --repo "$W/repo") >"$W/admit1.txt" 2>&1 & a=$!
(expect 0 assay admit XO-1 --repo "$W/repo") >"$W/admit2.txt" 2>&1 & b=$!
bad=0; wait $a || bad=1; wait $b || bad=1
cat "$W/admit1.txt" "$W/admit2.txt"; [ $bad = 0 ] || exit 1
R1=$(sed -n 's/^admitted \(r-[0-9]*\).*/\1/p' "$W/admit1.txt"); R2=$(sed -n 's/^admitted \(r-[0-9]*\).*/\1/p' "$W/admit2.txt")

# The two checks run side by side and are shown one after the other.
(expect 1 assay check $R1 --repo "$W/repo" --candidate defect) >"$W/defect.txt" 2>&1 & a=$!
(expect 0 assay check $R2 --repo "$W/repo" --candidate good) >"$W/good.txt" 2>&1 & b=$!
bad=0; wait $a || bad=1; wait $b || bad=1
step "The planted defect: public checks are green, the hidden one is not"; cat "$W/defect.txt"
step "The accepted version: the same rules"; cat "$W/good.txt"
[ $bad = 0 ] || exit 1

step "What a maker would be told about the defect: class and count, no case"
expect 0 assay feedback $R1 | tail -n +2 | python3 -c '
import json, sys
print(json.dumps(next(c for c in json.load(sys.stdin)["checks"] if c["visibility"] == "hidden"), indent=1))'

step "The ledger was not edited"
expect 0 assay verify-ledger
{ assay log r-000001; echo; assay log $R1; echo; assay log $R2; } | masked >"$W/events.txt"
}
main 2>&1 | masked | tee "$W/output.txt"
