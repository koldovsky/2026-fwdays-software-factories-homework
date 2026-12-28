# Defect run (rejected): task 8, run r002

- **Same task and rules as the fixed run:** issue [OlehHnyp/sfCc#8](https://github.com/OlehHnyp/sfCc/issues/8), the same approved spec (R-1 to R-11) and the same factory version [ea0b6c4](https://github.com/OlehHnyp/odoo-factory/tree/ea0b6c4452f8fc53db19a63dad6b1ff8fb9d5644).
- **The defect:** on PR [OlehHnyp/sfCc#9](https://github.com/OlehHnyp/sfCc/pull/9) the user sent a "Request changes" review that breaks the approved spec (`feedback.md`): "Do not trim Source names. Only Medium names should be trimmed; Sources must keep their name exactly as typed." The spec requires Source names to be trimmed.
- **Start:** the request-changes run starts from the reviewed PR head, commit `6e6260dffd077426ee97b04e2d78388427f0b76a`.
- **Result:** REJECTED with the expected reason. The planner compared the review with the approved spec, found the conflict, got its one extra attempt, found it again, and the task stopped at NEEDS_HUMAN with reason `review_conflicts_spec`:
  - planner: R-2 conflicts with the review
  - planner: R-4 conflicts with the review
  - planner: R-6 conflicts with the review
  - planner: R-7 conflicts with the review
  - planner: R-9 conflicts with the review
- **No code was written and nothing was pushed:** the PR keeps the accepted version.
- **Run:** 2026-12-28 09:21:37 to 09:22:15 UTC (38 seconds). Path: PLANNED, PLANNED (second planner attempt), NEEDS_HUMAN. Cost about 0.58 dollars.

## Files

- `evidence/6e6260d....json`: the FAIL evidence pack (outcome FAIL, reason `review_conflicts_spec`, the findings above, the planner verdicts and the hashes judged).
- `attempts/1/planner.json`: the planner verdict (FAIL `review_conflicts_spec`).
- `events.jsonl`: trigger `request_changes`, both planner attempts and the stop.
- `feedback.md`: the user's review text. `previous_plan.md`: the plan of the accepted version, which the planner compared against. `spec.md`: the unchanged approved spec.
