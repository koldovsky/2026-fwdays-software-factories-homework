#!/usr/bin/env bash
# Copy the controller-owned run stores into evidence/ for the PR, with local absolute paths redacted.
# The raw stores (runs/, runs-calibration/, runs-experiments/) stay gitignored; this is a read-only export.
# Redaction changes path strings only, so digests recorded inside run.json are kept as the factory wrote them.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
WS="$(cd "$HERE/.." && pwd)"
OUT="$HERE/evidence"
rm -rf "$OUT"; mkdir -p "$OUT"
for pair in "runs:runs" "runs-calibration:calibration" "runs-experiments:experiments"; do
  src="$HERE/${pair%%:*}"; dst="$OUT/${pair##*:}"
  [ -d "$src" ] && cp -R "$src" "$dst"
done
[ -f "$HERE/video-timecodes.txt" ] && cp "$HERE/video-timecodes.txt" "$OUT/video-timecodes.txt"
find "$OUT" -type f \( -name '*.json' -o -name '*.log' -o -name '*.txt' \) -print0 |
  xargs -0 node -e '
    const fs=require("fs"); const [ws, home, ...files]=process.argv.slice(1);
    const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    const rules=[[ws,"<workspace>"],[JSON.stringify(ws).slice(1,-1),"<workspace>"],[home,"<home>"],[JSON.stringify(home).slice(1,-1),"<home>"]];
    for (const f of files) { let s=fs.readFileSync(f,"utf8"), o=s;
      for (const [a,b] of rules) s=s.replace(new RegExp(esc(a),"g"),b);
      s=s.replace(/\/private\/tmp\/[^"\s]*/g,"<tmp>").replace(/\/var\/folders\/[^"\s]*/g,"<tmp>");
      if (s!==o) fs.writeFileSync(f,s); }' "$WS" "$HOME"
if grep -rIl -e "$HOME" -e "$(basename "$HOME")" "$OUT" >/dev/null 2>&1; then
  echo "redaction incomplete:"; grep -rIl -e "$HOME" -e "$(basename "$HOME")" "$OUT"; exit 1
fi
echo "evidence exported: $(find "$OUT" -type f | wc -l | tr -d ' ') files, $(du -sh "$OUT" | cut -f1)"
