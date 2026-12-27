# 0007: The gate script

- **Date:** 2026-12-25
- **Requested by:** the human
- **Design choices by:** Claude, awaiting the human's review

## Context

The gates existed only as text, so nothing stopped a role from skipping a step.

## Decision

- `scripts/gate.mjs` runs both gates, starts FE-checker, writes the review request, waits for the answer and commits. The steps are in `AGENTS.md` under "Gates".
- The roles cannot change the script, its results, the requests, the answers or the FE-checker reviews. The command guard blocks `git commit` and `codex` outside the script.
- Approvals of stories move from `decisions/` to `stories/approvals.md`. The script can read them there, and the PO-agent is the only role that can write there.
- The base commit is the current commit, because each story is one commit.
- The handoff gate refuses changed files with Windows line endings. The course repository stores Unix line endings, so git would change such a file later, and with it the hash.
- Screenshots are taken with the installed Edge or Chrome by `scripts/screenshot.mjs`, without extra packages. It opens a page and cannot click or type.

## Consequences

- One change is in progress at a time. Unrelated changes in `factory/` or `openspec/` go into the same commit.
- As with the other guards, a role could still get around the script through the shell on purpose.
- An approval is a line that the PO-agent writes after the human's yes. The script cannot tell whether the human really said it.

## Tested on 2026-12-25

- The gate tests cover every step, including the commit, in a temporary repository with stand-ins for the checks and Codex.
- A trial in the workspace with a temporary story, since removed, used the real tools. The pre-review gate passed in about 30 seconds. FE-checker reviewed the change in about 2 minutes and found all three planted gaps: no real red run, an untested boundary, and missing traceability. The handoff gate then refused the change, and also found 11 files with Windows line endings, which are fixed.
- The attempt counter read real test, compiler and ESLint failures correctly and did not count the red run of a new test.
- **Not tested:** a real story from start to finish with the roles, and a real answer from the external reviewer.
