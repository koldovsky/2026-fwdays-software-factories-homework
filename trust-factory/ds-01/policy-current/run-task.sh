#!/usr/bin/env bash
# Controlled run of one agent task (Trust Factory). Every step writes an event to $runs/events.jsonl.
#   run-task.sh prepare <ID>            entry checks, then an isolated worktree + branch agent/<ID>-aN from the base
#   run-task.sh check <ID> <dir>        tf gate on the candidate, report required for the same SHA, run record JSON
#   run-task.sh review <ID> <sha>       admits the (paid) verifier only for a SHA the gate accepted
#   run-task.sh trace <ID> [record]     approved requirement at the attempt's base -> attempt -> report -> verdict (TF_PR=<n>)
#   run-task.sh cost <ID> <N> <item> <value> <source>   add a cost to attempt N (6.3), see docs below
# Cost items (written into attempt-N.json; unknown stays null, never 0):
#   model_cost_usd   author model spend; source: reported (e.g. total_cost_usd of claude -p --output-format json) or estimated
#   review_cost_usd  verifier model spend
#   human_minutes    human time on this attempt (brief, diff review, merge)
#   gate_seconds     measured automatically by check
#   TF_MODEL_COST_USD=<usd> on check records the author spend at once (source: reported)
# Entry checks (prepare), all read from the base ref so the author cannot change them:
#   requirement approved: sha256 of tasks/<ID>.md equals tasks/<ID>.approved (1.1)
#   the requirement has a test: tests/design/<ID>.json exists (1.2)
#   risk: a task whose allowed paths touch human-gate paths must say "Risk: high" and have a "## Rollback" section (1.3)
#   review queue: at most trust.max_open_reviews open agent PRs (8.1)
#   STOP file, attempt limit (3.3)
set -u
cmd="${1:-}"; id="${2:-}"
[ -n "$cmd" ] && [ -n "$id" ] || { echo "usage: run-task.sh prepare|check|review|trace|cost <ID> [arg]"; exit 2; }
repo="$(git rev-parse --show-toplevel)"
base="${TF_BASE_REF:-origin/main}"
runs="${TF_RUNS_DIR:-$repo/../tf-runs}/$id"
max="${TF_MAX_ATTEMPTS:-2}"
run_id="${TF_RUN_ID:-$id-$(date -u +%Y%m%dT%H%M%SZ)}"
mkdir -p "$runs"
count="$(ls "$runs"/attempt-*.json 2>/dev/null | wc -l | tr -d ' ')"

event() {
  # Allowed fields only; values of variables named like secrets are masked if they ever appear (6.1).
  local stage="$1" status="$2" detail="${3:-}" sha="${4:-}"
  local line
  line="$(jq -cn --arg run "$run_id" --arg task "$id" --arg role "${TF_ROLE:-controller}" --arg stage "$stage" \
    --arg status "$status" --arg sha "$sha" --arg detail "$detail" --arg ts "$(date -u +%FT%TZ)" \
    '{ts:$ts,run:$run,task:$task,role:$role,stage:$stage,status:$status,sha:$sha,detail:$detail}')"
  while IFS='=' read -r name value; do
    case "$name" in *KEY*|*TOKEN*|*SECRET*|*PASSWORD*) [ "${#value}" -ge 8 ] && line="${line//"$value"/***}";; esac
  done < <(env)
  printf '%s\n' "$line" >> "$runs/events.jsonl"
}
refuse() { event "$1" REFUSED "$2" "${3:-}"; echo "REFUSED  $1: $2"; exit "${4:-5}"; }

[ -f "$repo/STOP" ] && refuse "$cmd" "STOP file present: halted" "" 3

case "$cmd" in
  prepare)
    git -C "$repo" fetch -q origin 2>/dev/null
    card="$(git -C "$repo" show "$base:.trust-factory/tasks/$id.md" 2>/dev/null)" || refuse prepare "no task card $id.md on $base"
    git -C "$repo" cat-file -e "$base:tests/design/$id.json" 2>/dev/null || refuse prepare "requirement $id has no test (tests/design/$id.json) on $base"
    want="$(git -C "$repo" show "$base:.trust-factory/tasks/$id.approved" 2>/dev/null | awk '{print $1}')"
    have="$(git -C "$repo" show "$base:.trust-factory/tasks/$id.md" | sha256sum | awk '{print $1}')"
    [ -n "$want" ] || refuse prepare "requirement $id is not approved ($id.approved missing)"
    [ "$want" = "$have" ] || refuse prepare "requirement $id changed after approval (approved ${want:0:12}, now ${have:0:12})"
    gated="$(git -C "$repo" show "$base:.trust-factory/env.json" | jq -r '.human_gate_paths[][]')"
    risky=0
    while IFS= read -r g; do
      [ -z "$g" ] && continue; case "$g" in '#'*) continue;; esac
      while IFS= read -r h; do
        [ -z "$h" ] && continue
        # shellcheck disable=SC2254
        case "$g" in $h) risky=1;; esac
        # shellcheck disable=SC2254
        case "$h" in $g) risky=1;; esac
      done <<< "$gated"
    done < <(git -C "$repo" show "$base:.trust-factory/tasks/$id.allowed")
    if [ $risky -eq 1 ]; then
      printf '%s' "$card" | grep -q '^\*\*Risk\.\*\* high\|^Risk: high' || refuse prepare "task $id touches human-gate paths but is not marked Risk: high"
      printf '%s' "$card" | grep -q '^## Rollback' || refuse prepare "high-risk task $id has no ## Rollback section"
    fi
    limit="$(git -C "$repo" show "$base:.trust-factory/env.json" | jq -r '.trust.max_open_reviews // 3')"
    # A failed lookup is not an empty queue: refuse instead of guessing (fail closed). TF_OPEN_REVIEWS overrides the lookup.
    if [ -n "${TF_OPEN_REVIEWS:-}" ]; then open="$TF_OPEN_REVIEWS"
    else open="$(gh api "repos/{owner}/{repo}/pulls?state=open&per_page=100" --jq '[.[] | select(.head.ref | startswith("agent/"))] | length' 2>/dev/null)" \
      || refuse prepare "cannot read the review queue (gh api failed): not starting blind" "" 5
    fi
    printf '%s' "$open" | grep -Eq '^[0-9]+$' || refuse prepare "review queue size is not a number: '$open'" "" 5
    [ "$open" -ge "$limit" ] && refuse prepare "review queue full ($open/$limit open agent PRs): wait for a review to close" "" 6
    [ "$count" -ge "$max" ] && refuse prepare "attempt limit reached ($count/$max): a human decides" "" 4
    n=$((count + 1))
    tag="a$n-$(date -u +%m%d%H%M)"
    dir="$repo/../$(basename "$repo")-$id-$tag"
    git -C "$repo" worktree add -q -b "agent/$id-$tag" "$dir" "$base" || refuse prepare "could not create worktree $dir"
    printf '%s\n' "$card" > "$runs/brief-$tag.md"
    event prepare OK "worktree $dir branch agent/$id-$tag" "$(git -C "$repo" rev-parse "$base")"
    echo "OK       requirement $id approved (${have:0:12}), test present, risk ok, queue $open/$limit, attempt $n/$max"
    echo "worktree: $dir"
    echo "branch:   agent/$id-$tag (from $(git -C "$repo" rev-parse --short "$base"))"
    echo "brief:    $runs/brief-$tag.md"
    ;;
  check)
    dir="${3:?candidate dir}"
    [ "$count" -ge "$max" ] && refuse check "attempt limit reached ($count/$max): a human decides" "" 4
    n=$((count + 1))
    mc="${TF_MODEL_COST_USD:-}"
    [ -z "$mc" ] || printf '%s' "$mc" | grep -Eq '^[0-9]+(\.[0-9]+)?$' || refuse check "TF_MODEL_COST_USD must be a number >= 0, got '$mc'"
    sha="$(git -C "$dir" rev-parse HEAD)"; base_sha="$(git -C "$dir" rev-parse "$base")"
    # The verdict names a commit, so the tested tree must be exactly that commit: no uncommitted or untracked files.
    [ -z "$(git -C "$dir" status --porcelain --untracked-files=normal)" ] || refuse check "candidate tree has uncommitted changes: commit them, the verdict must name the tested code" "$sha"
    ev="$runs/a$n-${sha:0:7}"; mkdir -p "$ev"
    # Run the gate program from the base, never the candidate's own copy: the author cannot change who judges it.
    git -C "$repo" show "$base:.trust-factory/bin/tf.js" > "$ev/tf.js" 2>/dev/null || refuse check "no .trust-factory/bin/tf.js on $base" "$sha"
    event check STARTED "attempt $n" "$sha"
    started="$(date -u +%FT%TZ)"; t0=$(date +%s)
    ( cd "$dir" && TF_EVIDENCE_DIR="$ev/design" TF_HEAD_REF="$(git -C "$dir" rev-parse --abbrev-ref HEAD)" \
        timeout "${TF_GATE_TIMEOUT:-900}" bun "$ev/tf.js" gate --base-ref "$base" ) > "$ev/gate.log" 2>&1
    code=$?; gate_s=$(( $(date +%s) - t0 ))
    line="$(grep -E '^tf-gate: ' "$ev/gate.log" | tail -1)"; [ -n "$line" ] || line="tf-gate: BLOCKED exit $code"
    design="$(grep -E '^[A-Z]+-[0-9]+: (PASS|FAIL)' "$ev/gate.log" | tail -1)"
    report="$ev/design/report.json"
    verdict=REJECTED; reason="$line"
    case "$code" in
      0)
        if [ ! -f "$report" ]; then reason="no design report for $sha: no evidence, no acceptance"
        elif [ "$(jq -r .sha "$report")" != "$sha" ]; then reason="design report is for $(jq -r .sha "$report"), not $sha"
        elif [ "$(jq -r .pass "$report")" != "true" ]; then reason="design report says pass=false"
        else verdict=ACCEPTED_BY_GATE; reason="$line"; fi ;;
      1) verdict=REJECTED ;;
      *) verdict=BLOCKED; reason="environment: $line (exit $code); not a rule failure" ;;
    esac
    jq -n --arg task "$id" --argjson attempt "$n" --argjson max "$max" --arg sha "$sha" --arg base "$base" \
      --arg base_sha "$base_sha" --arg cmd "bun .trust-factory/bin/tf.js gate --base-ref $base" --argjson code "$code" \
      --arg gate "$line" --arg design "$design" --arg verdict "$verdict" --arg reason "$reason" --arg ev "$ev" \
      --arg started "$started" --arg finished "$(date -u +%FT%TZ)" --arg run "$run_id" --argjson gate_s "$gate_s" \
      --arg mc "$mc" \
      '{task:$task,run:$run,attempt:$attempt,max_attempts:$max,candidate_sha:$sha,base_ref:$base,base_sha:$base_sha,command:$cmd,exit_code:$code,gate:$gate,design:$design,verdict:$verdict,reason:$reason,evidence:$ev,started:$started,finished:$finished,gate_seconds:$gate_s,
        model_cost_usd:(if $mc == "" then null else ($mc|tonumber) end),
        model_cost_source:(if $mc == "" then "unknown" else "reported" end),
        review_cost_usd:null,human_minutes:null}' \
      > "$runs/attempt-$n.json.tmp" && mv "$runs/attempt-$n.json.tmp" "$runs/attempt-$n.json" \
      || refuse check "could not write the run record attempt-$n.json: no verdict without a record" "$sha" 2
    event check "$verdict" "$reason" "$sha"
    echo "$verdict  $id attempt $n/$max on ${sha:0:7}  $reason  $design"
    echo "record: $runs/attempt-$n.json"
    [ "$verdict" = ACCEPTED_BY_GATE ]
    ;;
  review)
    sha="${3:?sha}"
    rec="$(grep -l "\"candidate_sha\": \"$sha" "$runs"/attempt-*.json 2>/dev/null | tail -1)"
    [ -n "$rec" ] && [ "$(jq -r .verdict "$rec")" = ACCEPTED_BY_GATE ] || refuse review "no gate acceptance for $sha: the paid verifier does not start" "$sha"
    paid=$(( $(cat "$runs/paid-reviews.count" 2>/dev/null || echo 0) + 1 )); echo "$paid" > "$runs/paid-reviews.count"
    event review ADMITTED "paid verifier call $paid" "$sha"
    echo "ADMITTED verifier for $sha (paid calls: $paid). Run: /verify-pr <PR>"
    ;;
  trace)
    # Every link is read from what the attempt recorded, not from today's base:
    # requirement and approval at the attempt's base_sha -> attempt -> design report -> verifier verdict (TF_PR).
    rec="${3:-$(ls "$runs"/attempt-*.json 2>/dev/null | tail -1)}"
    [ -n "$rec" ] && [ -f "$rec" ] || refuse trace "no attempt record for $id"
    sha="$(jq -r .candidate_sha "$rec")"; ev="$(jq -r .evidence "$rec")"; bsha="$(jq -r .base_sha "$rec")"
    req="$(git -C "$repo" show "$bsha:.trust-factory/tasks/$id.md" 2>/dev/null | sha256sum | awk '{print $1}')"
    appr="$(git -C "$repo" show "$bsha:.trust-factory/tasks/$id.approved" 2>/dev/null | awk '{print $1}')"
    rsha="$(jq -r .sha "$ev/design/report.json" 2>/dev/null)"
    echo "requirement $id  sha256 ${req:0:12} at base ${bsha:0:7}  approved ${appr:0:12}"
    echo "attempt         $(jq -r '.attempt' "$rec")  verdict $(jq -r .verdict "$rec")  candidate $sha"
    echo "design report   $rsha"
    broken=""
    [ -n "$appr" ] && [ "$req" = "$appr" ] || broken="requirement at base ${bsha:0:7} is not the approved one"
    [ "$rsha" = "$sha" ] || broken="${broken:+$broken; }report $rsha is not for candidate $sha"
    pr="${TF_PR:-}"
    if [ -n "$pr" ]; then
      vsha="$(gh api "repos/{owner}/{repo}/issues/$pr/comments" --jq '[.[].body | select(startswith("tf-verify:"))] | last' 2>/dev/null | sed -nE 's/.* on ([0-9a-f]{40}).*/\1/p' | head -1)"
      echo "verdict (PR $pr) ${vsha:-none}"
      [ "$vsha" = "$sha" ] || broken="${broken:+$broken; }verdict ${vsha:-none} is not for candidate $sha"
    fi
    if [ -n "$broken" ]; then echo "BROKEN   $broken"; event trace BROKEN "$broken" "$sha"; exit 1; fi
    if [ -n "$pr" ]; then echo "LINKED   one SHA from approved requirement to verifier verdict"; event trace LINKED "with verdict PR $pr" "$sha"
    else echo "LINKED   approved requirement -> attempt -> report (verdict not checked: set TF_PR)"; event trace LINKED "without verdict" "$sha"; fi
    ;;
  cost)
    n="${3:?attempt number}"; item="${4:?item}"; val="${5:?value}"; src="${6:?source: reported|estimated}"
    rec="$runs/attempt-$n.json"; [ -f "$rec" ] || refuse cost "no record attempt-$n.json"
    case "$item" in model_cost_usd|review_cost_usd|human_minutes) ;; *) refuse cost "unknown cost item $item";; esac
    case "$src" in reported|estimated) ;; *) refuse cost "source must be reported or estimated";; esac
    printf '%s' "$val" | grep -Eq '^[0-9]+(\.[0-9]+)?$' || refuse cost "value must be a number >= 0"
    jq --arg i "$item" --argjson v "$val" --arg s "$src" '.[$i]=$v | .[($i|sub("_usd$";""))+"_source"]=$s' "$rec" > "$rec.tmp" && mv "$rec.tmp" "$rec"
    event cost OK "$item=$val ($src) attempt $n" "$(jq -r .candidate_sha "$rec")"
    echo "OK       attempt $n: $item = $val ($src)"
    ;;
  *) echo "unknown command $cmd"; exit 2;;
esac
