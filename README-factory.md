# Odoo software factory: how to check this homework

**Project:** a fix in an Odoo 20.2 module, made by the factory from a GitHub issue: UTM Medium and UTM Source names lose the spaces around them when saved (issue [OlehHnyp/sfCc#8](https://github.com/OlehHnyp/sfCc/issues/8), PR [OlehHnyp/sfCc#9](https://github.com/OlehHnyp/sfCc/pull/9)).

**Factory:** [OlehHnyp/odoo-factory at ea0b6c4](https://github.com/OlehHnyp/odoo-factory/tree/ea0b6c4452f8fc53db19a63dad6b1ff8fb9d5644). Start with its `README.md`, `DECISIONS.md` and `docs/HANDOVER.md`.

## How the factory works

A GitHub issue becomes a task. Each step is a role (an AI model in its own container) or a deterministic check, and only the controller moves the task from one state to the next, from verdicts bound to the exact inputs they judged:

1. `refiner` asks the user questions; the user accepts the refined text.
2. `spec_writer` writes numbered requirements (R-1 ...), each with Given / When / Then; the user approves the spec. This fixes the criteria before the build.
3. `risk_classifier` sets the risk class; `planner` writes the plan, `plan_check` checks it; a high-risk plan waits for the user's approval.
4. `holdout_writer` writes hidden tests from the spec only; `test_writer` writes public tests; `executor` writes the code.
5. Verify: cheap checks first, then install, `red_green`, public tests, hidden tests, `revert_check`, `full_suite`; then the independent `reviewer` and `evidence_complete`.
6. The bot opens a PR. Only the user's review on the head commit releases it; "Request changes" starts a new run on top of the PR.

## The two runs (same task, same spec, same factory version)

| Run | Version | Result | Proof |
|-----|---------|--------|-------|
| Accepted | commit `6e6260dffd077426ee97b04e2d78388427f0b76a` (PR #9) | PASS: every check passed, hidden tests included | [evidence/fixed-run/](evidence/fixed-run/README.md) |
| Rejected | the user's spec-breaking review on PR #9 ("do not trim Source names"), started from `6e6260d` | NEEDS_HUMAN `review_conflicts_spec`: R-2, R-4, R-6, R-7, R-9 conflict with the review; no code written, nothing pushed | [evidence/defect-run/](evidence/defect-run/README.md) |

Each folder holds the evidence pack (`evidence/<sha>.json`), the verdict of every component, the full event log, the spec and the plan.

## How to repeat the check

- **Read the evidence:** in each run folder, `evidence/6e6260d....json` names the outcome, the SHA, the reason (rejected run) and every verdict with its input hashes; `events.jsonl` is the raw log the dashboard and metrics are built from.
- **Re-run the factory's own tests** at the same version (Python 3.12+, `uv`):

  ```bash
  git clone https://github.com/OlehHnyp/odoo-factory.git && cd odoo-factory
  git checkout ea0b6c4452f8fc53db19a63dad6b1ff8fb9d5644
  uv sync && make check
  ```

  The tests that prove the two decisions:
  - spec conflict at the plan step: `tests/control/test_step19_plan.py` and `components/roles/planner/tests/test_planner.py`;
  - a PASS needs every bound verdict: `components/checks/evidence_complete/tests/test_evidence_complete.py`;
  - FAIL evidence for a stopped task: `tests/control/test_step19_evidence.py`.
- A full real run needs the factory's VM (Docker, the Odoo checkout, a GitHub bot token and a Claude CLI token), described in the factory `README.md`.

## Agent rights and limits

- Every role runs in its own container: read-only root, no extra capabilities, CPU and memory limits, an internal network; the only way out is an allowlist proxy to the model API.
- The executor may change only the files the plan lists and never a test; it cannot read the hidden tests (they stay in the control store, and only counts and a hash are reported).
- The factory may never change CI, hooks, dependency or lint configuration, or the repository's guidance files (`scope_guard`).
- Limits: 3 fix attempts per run, 240 minutes and 5 dollars per task, 20 dollars per day, checked before every model call; a STOP button stops a task at once.

## What stays with the human

- Answering the refiner, accepting the refinement, approving the spec, and approving the plan of a high-risk task.
- The release: the PR review on the head commit (Approve or Request changes).
- Merging `staging` into `master` after testing, and any cancel.
- Known gap: GitHub branch protection and a required CODEOWNERS review are not set up (they need a paid GitHub Pro plan for a private repository), so only the factory's own code guards the merge.
