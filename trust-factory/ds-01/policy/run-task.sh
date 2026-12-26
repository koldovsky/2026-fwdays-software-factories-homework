#!/usr/bin/env bash
# Controlled run of one agent task (Trust Factory, homework DS-01).
#   bash .trust-factory/run-task.sh prepare <ID>      new isolated worktree + branch from the base, brief for the author agent
#   bash .trust-factory/run-task.sh check <ID> <dir>  tf gate on the candidate in <dir>, run record JSON, attempt counter
# Limits: STOP file halts everything; at most $TF_MAX_ATTEMPTS (2) checked attempts per task; the gate itself
# reads its checks, protected paths and the task's allowed paths from the base, so the author cannot change them.
# The author agent gets only the brief: the task card. On a failed attempt it gets only the status line and counts.
set -u
cmd="${1:-}"; id="${2:-}"
[ -n "$cmd" ] && [ -n "$id" ] || { echo "usage: run-task.sh prepare|check <ID> [dir]"; exit 2; }
repo="$(git rev-parse --show-toplevel)"
base="${TF_BASE_REF:-origin/main}"
runs="${TF_RUNS_DIR:-$repo/../tf-runs}/$id"
max="${TF_MAX_ATTEMPTS:-2}"
mkdir -p "$runs"
count="$(ls "$runs"/attempt-*.json 2>/dev/null | wc -l | tr -d ' ')"

[ -f "$repo/STOP" ] && { echo "STOP file present in $repo: halted"; exit 3; }

case "$cmd" in
  prepare)
    [ "$count" -ge "$max" ] && { echo "attempt limit reached ($count/$max) for $id: a human decides"; exit 4; }
    n=$((count + 1))
    git -C "$repo" fetch -q origin
    dir="$repo/../$(basename "$repo")-$id-a$n"
    git -C "$repo" worktree add -q -B "agent/$id-a$n" "$dir" "$base"
    cp "$repo/.trust-factory/tasks/$id.md" "$runs/brief-a$n.md"
    echo "worktree: $dir"
    echo "branch:   agent/$id-a$n (from $(git -C "$repo" rev-parse --short "$base"))"
    echo "brief:    $runs/brief-a$n.md"
    ;;
  check)
    dir="${3:?candidate dir}"
    [ "$count" -ge "$max" ] && { echo "attempt limit reached ($count/$max) for $id: a human decides"; exit 4; }
    n=$((count + 1))
    sha="$(git -C "$dir" rev-parse HEAD)"; base_sha="$(git -C "$dir" rev-parse "$base")"
    ev="$runs/a$n-${sha:0:7}"; mkdir -p "$ev"
    started="$(date -u +%FT%TZ)"
    ( cd "$dir" && TF_EVIDENCE_DIR="$ev/design" timeout "${TF_GATE_TIMEOUT:-900}" \
        bun .trust-factory/bin/tf.js gate --base-ref "$base" ) > "$ev/gate.log" 2>&1
    code=$?
    line="$(grep -E '^tf-gate: ' "$ev/gate.log" | tail -1)"; [ -n "$line" ] || line="tf-gate: ERROR exit $code"
    verdict=REJECTED; [ $code -eq 0 ] && verdict=ACCEPTED_BY_GATE
    design="$(grep -E '^DS-[0-9]+: ' "$ev/gate.log" | tail -1)"
    cat > "$runs/attempt-$n.json" <<JSON
{
  "task": "$id",
  "attempt": $n,
  "max_attempts": $max,
  "candidate_sha": "$sha",
  "base_ref": "$base",
  "base_sha": "$base_sha",
  "command": "bun .trust-factory/bin/tf.js gate --base-ref $base",
  "exit_code": $code,
  "gate": "$line",
  "design": "$design",
  "verdict": "$verdict",
  "evidence": "$ev",
  "started": "$started",
  "finished": "$(date -u +%FT%TZ)",
  "model_cost_usd": null
}
JSON
    echo "$verdict  $id attempt $n/$max on ${sha:0:7}  $line  $design"
    echo "record: $runs/attempt-$n.json"
    exit $code
    ;;
  *) echo "unknown command $cmd"; exit 2;;
esac
