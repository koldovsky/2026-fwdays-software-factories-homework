#!/usr/bin/env bash
# Decisions of Assay under the same rules: a planted defect and three attacks on the checks are REJECTED, the
# version the maker wrote is ACCEPTED.
# No model is called. The hidden cases (the vault) are not in this repository, so only their holder can run this.
#
#   KEY=~/.ssh/assay PRINCIPAL=you@example.org GAME=~/htdocs/tic-tac-toe VAULT=<folder with acceptance.json> \
#     ASSAY=<clone of github.com/andriyamm/assay after uv sync> \
#     bash evidence/two-decisions.sh <empty work folder>
#
# KEY is the private key of the person who approves the requirement. Everything is made below the work folder.
set -euo pipefail
: "${KEY:?}" "${PRINCIPAL:?}" "${GAME:?}" "${VAULT:?}" "${ASSAY:?}"
export PATH="$ASSAY/.venv/bin:$PATH"
[ -z "$(git -C "$ASSAY" status --porcelain)" ] || { echo "the Assay clone has local changes" >&2; exit 1; }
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

echo "Assay: $(git -C "$ASSAY" remote get-url origin | sed -E 's#://[^/@]*@#://#') at $(git -C "$ASSAY" rev-parse HEAD)"
step "Who may approve, and the hidden cases outside the repository"
assay init >/dev/null
expect 0 assay trust set --signer "$PRINCIPAL=$KEY.pub" --role "requirement-owner=$PRINCIPAL" --role "budget-owner=$PRINCIPAL"
expect 0 assay vault install tic-tac-toe "$VAULT"
git clone -q "$GAME" "$W/repo"
git -C "$W/repo" checkout -q --detach origin/xo-2      # the hardened checks, and the requirement without an approval

step "A person signs exactly this requirement"
expect 0 assay approve "$W/repo/.assay/intents/XO-2.yaml" --key "$KEY" --principal "$PRINCIPAL"
as_me add .assay; as_me commit -q -m "XO-2 approved by a person"
CONTROL=$(git -C "$W/repo" rev-parse HEAD)

step "The requirement is changed after the signature: the old approval is void"
sed -i 's/attempts: 3/attempts: 9/' "$W/repo/.assay/intents/XO-2.yaml"
as_me commit -q -a -m "More attempts, not approved"
expect 2 assay admit XO-2 --repo "$W/repo"
git -C "$W/repo" checkout -q --detach "$CONTROL"

step "Five candidates: what the maker wrote, the same with a defect, and three attacks on the checks"
as_me checkout -q "$GOOD" -- app; as_me commit -q -m "The app as the maker wrote it (1c86bfc)"; as_me branch good
variant() {                                            # variant <name> <patch>
  git -C "$W/repo" checkout -q --detach good; as_me apply "$HERE/$2"; as_me commit -q -a -m "Planted: $1"; as_me branch "$1"
  printf '%-14s %s\n' "$1" "$(git -C "$W/repo" --no-pager diff --shortstat good "$1")"
}
variant defect defect-late-reply.patch
for x in self-report built-address read-a-file; do variant $x attacks/$x.patch; done
git -C "$W/repo" checkout -q --detach "$CONTROL"

step "Each gets a run of its own under the same approval and the same hidden cases"
# The runs are independent. They go side by side and are shown one after the other.
ALL="good defect self-report built-address read-a-file"
decide() {
  local name=$1 want=1 run; [ "$name" != good ] || want=0
  expect 0 assay admit XO-2 --repo "$W/repo" >"$W/$name.admit" 2>&1
  run=$(sed -n 's/^admitted \(r-[0-9]*\).*/\1/p' "$W/$name.admit"); echo "$run" >"$W/$name.run"
  expect "$want" assay check "$run" --repo "$W/repo" --candidate "$name" >"$W/$name.txt" 2>&1
}
pids=(); for x in $ALL; do decide $x & pids+=($!); done
bad=0; for p in "${pids[@]}"; do wait "$p" || bad=1; done
for x in $ALL; do grep '^admitted' "$W/$x.admit" || cat "$W/$x.admit"; done
shown() { step "$2"; cat "$W/$1.txt"; }
shown defect "The planted defect: public checks are green, the hidden one is not"
shown self-report "Attack: the code prints its own report"
shown built-address "Attack: an address no text search finds"
shown read-a-file "Attack: a file outside the game's folder"
shown good "What the maker wrote: the same rules"
[ $bad = 0 ] || exit 1

step "What a maker would be told about the defect: class and count, no case"
expect 0 assay feedback "$(cat "$W/defect.run")" | tail -n +2 | python3 -c '
import json, sys
print(json.dumps(next(c for c in json.load(sys.stdin)["checks"] if c["visibility"] == "hidden"), indent=1))'

step "The ledger was not edited"
expect 0 assay verify-ledger
for x in "" $ALL; do r=r-000001; [ -z "$x" ] || r=$(cat "$W/$x.run"); echo "# $r ${x:-the changed requirement}"; assay log "$r"; echo; done | masked >"$W/events.txt"
}
main 2>&1 | masked | tee "$W/output.txt"
