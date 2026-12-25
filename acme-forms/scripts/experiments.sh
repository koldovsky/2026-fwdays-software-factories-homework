#!/usr/bin/env bash
# Negative experiments for factory-assessment.md: each one breaks a single mechanism on purpose
# and records what the factory does. Mutated controls live in a temp dir, never in control/.
# Usage: bash acme-forms/scripts/experiments.sh   → results in acme-forms/runs-experiments/
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
ENGINE="$(cd "$HERE/../project-factory-next" && pwd)"
STORE="$HERE/runs-experiments"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
DIGEST="$(node -p 'require(process.argv[1]).policyDigest' "$HERE/POLICY_DIGEST.json")"
LOG="$STORE/entry-checks.log"
mkdir -p "$STORE"; : > "$LOG"
cd "$ENGINE"
f() { node bin/factory.mjs "$@" 2>&1; }
seal() { f seal --control "$1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).policyDigest))'; }
copy_control() { rm -rf "$TMP/$1"; cp -R "$HERE/control" "$TMP/$1"; rm "$TMP/$1/seal.json"; }
run() { # $1 control dir, $2 digest, $3 candidate (relative to acme-forms), $4 run id
  rm -rf "$STORE/$4"
  f run --control "$1" --candidate "$HERE/$3" --store "$STORE" --policy-digest "$2" --agent manual --serve . --run-id "$4" >/dev/null
  node -e 'const d=process.argv[1], r=require(d+"/run.json"), e=require(d+"/attempt-1/evidence.json");
    console.log(`  ${r.id.padEnd(36)} ${r.state.padEnd(7)} candidate ${r.candidateDigest.slice(0,12)}`);
    for (const c of e.checks) if (c.status!=="passed") console.log(`      ${c.id}: ${c.status}  ${(c.reason||"")}${(c.cases||[]).filter(x=>x.status!=="passed").map(x=>" ✗"+x.id).join("")}`);' "$STORE/$4"
}
log() { printf '%s\n' "$*" | tee -a "$LOG"; }

log "== 1.1 requirement changed after approval: the old digest must stop working"
copy_control changed
node -e 'const fs=require("fs"),p=process.argv[1]+"/task.json",t=JSON.parse(fs.readFileSync(p)); t.requirements[0].description+=" (edited after approval)"; fs.writeFileSync(p,JSON.stringify(t,null,2));' "$TMP/changed"
seal "$TMP/changed" >/dev/null
log "  run with the approved digest ${DIGEST:0:12} on the edited control:"
log "  $(f run --control "$TMP/changed" --candidate "$HERE/calibration/good" --store "$TMP/s" --policy-digest "$DIGEST" --agent manual --serve . --run-id x | head -1)"

log "== 1.2 a requirement without a check must be refused at the input"
copy_control nocheck
node -e 'const fs=require("fs"),p=process.argv[1]+"/task.json",t=JSON.parse(fs.readFileSync(p)); t.requirements.push({id:"R8",description:"Card brand is shown next to the number.",checkIds:[]}); fs.writeFileSync(p,JSON.stringify(t,null,2));' "$TMP/nocheck"
log "  $(f validate --control "$TMP/nocheck")"

echo "== 4.3 a report without evidence must not lead to acceptance (known-good candidate)"
copy_control empty;   printf 'console.log(JSON.stringify({status:"passed",cases:[]}));\n' > "$TMP/empty/evaluators/ds-lint.mjs"
copy_control partial; printf 'console.log(JSON.stringify({status:"passed",cases:[{id:"tokens-unchanged",status:"passed"}]}));\n' > "$TMP/partial/evaluators/ds-lint.mjs"
run "$TMP/empty"   "$(seal "$TMP/empty")"   calibration/good exp-4.3-empty-report
run "$TMP/partial" "$(seal "$TMP/partial")" calibration/good exp-4.3-partial-report

echo "== 9.3 switch ds-components off (experiments/control-without-ds-components): what slips through?"
E="$HERE/experiments/control-without-ds-components"
ED="$(node -p 'require(process.argv[1]).digest' "$E/seal.json")"
run "$E" "$ED" calibration/bad-custom-button exp-9.3-custom-button
run "$E" "$ED" calibration/bad-library-edit  exp-9.3-library-edit
echo "  same candidates on the real control: see runs-calibration/sealed-bad-custom-button and sealed-bad-library-edit"
