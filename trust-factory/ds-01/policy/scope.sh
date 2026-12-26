#!/usr/bin/env bash
# Agent rights: while a task is active, a change may touch only the paths that task allows.
# The active task id and its allowed globs are read from the base ref, so a change cannot widen its own rights:
#   .trust-factory/tasks/active          one line, e.g. DS-01 (empty or missing: no task, not limited)
#   .trust-factory/tasks/<ID>.allowed    one glob per line
set -u
base="${TF_BASE_REF:-origin/main}"
task="$(git show "$base:.trust-factory/tasks/active" 2>/dev/null | tr -d '[:space:]')"
if [ -z "$task" ]; then
  echo "scope: no active task on $base; not limited"
  exit 0
fi
allowed="$(git show "$base:.trust-factory/tasks/${task}.allowed" 2>/dev/null)" || { echo "scope: ${task}.allowed missing on $base; failing closed"; exit 1; }
bad=0
while IFS= read -r f; do
  [ -z "$f" ] && continue
  ok=0
  while IFS= read -r g; do
    case "$g" in ''|'#'*) continue;; esac
    # shellcheck disable=SC2254
    case "$f" in $g) ok=1;; esac
  done <<< "$allowed"
  if [ $ok -eq 0 ]; then echo "OUT OF SCOPE  $f (task $task)"; bad=1; fi
done < <(git diff --name-only "$base"...HEAD)
[ $bad -eq 0 ] && echo "scope: every change is inside ${task}.allowed"
exit $bad
