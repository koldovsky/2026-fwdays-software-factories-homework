#!/usr/bin/env bash
# FORM-01 demo: the agent's result vs. two control defects made from it, all on the same sealed control.
# Usage: bash acme-forms/scripts/demo.sh [candidate-dir, default candidate]
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
ENGINE="$(cd "$HERE/../project-factory-next" && pwd)"
DIGEST=f80faafe3df56821a6bb2b5aa3235f051cd9be691e00fd4d0a1d268fa1259598
SRC="${1:-candidate}"
STAMP=$(date +%H%M%S)
cd "$ENGINE"
step() { printf '\n\033[1m== %s\033[0m\n' "$1"; }
run() { # $1 candidate dir (relative to acme-forms), $2 run id
  node bin/factory.mjs run --control "$HERE/control" --candidate "$HERE/$1" --store "$HERE/runs" \
    --policy-digest "$DIGEST" --agent manual --serve . --run-id "$2" >/dev/null 2>&1 || true
  node -e '
    const d=process.argv[1], r=require(d+"/run.json"), e=require(d+"/attempt-1/evidence.json");
    const verdict = r.state==="passed" ? "\x1b[32mACCEPTED\x1b[0m" : "\x1b[31mREJECTED\x1b[0m";
    console.log(`verdict: ${verdict}   candidate ${r.candidateDigest.slice(0,12)}   release authorized: ${r.releaseAuthorized}`);
    for (const c of e.checks) {
      console.log(`  ${c.id.padEnd(14)} ${c.status}`);
      for (const x of c.cases||[]) if (x.status!=="passed") console.log(`                 ✗ ${x.id}: ${String(x.details).split("\n")[0].slice(0,100)}`);
    }' "$HERE/runs/$2"
}
mkdir -p "$HERE/defect-copies"
[ -f "$HERE/$SRC/index.html" ] || { echo "no index.html in $SRC: run the agent first"; exit 1; }

step "1. The agent's result on sealed control (${DIGEST:0:12}…)"
run "$SRC" "demo-agent-$STAMP"

step "2. Defect A: same page, but the button is a hand-made look-alike instead of Acme UI Button"
A="defect-copies/custom-button-$STAMP"; rm -rf "$HERE/$A"; cp -R "$HERE/$SRC" "$HERE/$A"
node -e '
  const fs=require("fs"), d=process.argv[1];
  const h=fs.readFileSync(d+"/index.html","utf8");
  const out=h.replace(/(<button\b[^>]*\bclass\s*=\s*")([^"]*)"/, (m,a,cls)=>a+cls.split(/\s+/).map(c=>c==="acme-button"?"btn":c).join(" ")+"\"");
  if(out===h) throw new Error("acme-button not found on the button");
  fs.writeFileSync(d+"/index.html", out);
  fs.appendFileSync(d+"/styles.css", "\n/* DEFECT: look-alike button */\n.btn {\n  display: block;\n  width: 100%;\n  height: var(--control-height);\n  border: 0;\n  border-radius: var(--radius);\n  background: var(--color-primary);\n  color: var(--color-on-primary);\n  font: inherit;\n  font-size: var(--font-size-input);\n}\n");' "$HERE/$A"
run "$A" "demo-custom-button-$STAMP"

step "3. Defect B: the builder 'fixed' the library instead of using it (button height 48 -> 52)"
B="defect-copies/library-edit-$STAMP"; rm -rf "$HERE/$B"; cp -R "$HERE/$SRC" "$HERE/$B"
node -e '
  const fs=require("fs"), f=process.argv[1]+"/acme-ui/components.css"; const s=fs.readFileSync(f,"utf8");
  const out=s.replace(/(\.acme-button \{[^}]*?)height: var\(--control-height\);/, "$1height: 52px;");
  if(out===s) throw new Error("button height not found"); fs.writeFileSync(f,out);' "$HERE/$B"
run "$B" "demo-library-edit-$STAMP"

printf '\nEvidence: %s/runs   Defect copies: %s/defect-copies\n' "$HERE" "$HERE"
