# Fixed run (accepted): task 8, run r001

- **Requirement:** GitHub issue [OlehHnyp/sfCc#8](https://github.com/OlehHnyp/sfCc/issues/8), "UTM mediums and sources keep spaces around the name". The refined text and the spec (R-1 to R-11) were approved by the user before the build: `refined.md`, `spec.md`, approval events in `events.jsonl`.
- **Factory version:** [odoo-factory at ea0b6c4](https://github.com/OlehHnyp/odoo-factory/tree/ea0b6c4452f8fc53db19a63dad6b1ff8fb9d5644).
- **Base:** `staging` at `77d6df80c5a8416e775a35da9b00ea1acbaa75e5`.
- **Candidate (accepted version):** commit `6e6260dffd077426ee97b04e2d78388427f0b76a`, PR [OlehHnyp/sfCc#9](https://github.com/OlehHnyp/sfCc/pull/9).
- **Result:** PASS. Every check passed on that SHA, including the hidden tests, `red_green`, `public_tests`, `full_suite`, `revert_check`, the independent `reviewer` and `evidence_complete`. Risk class `high`, so the user also approved the plan.
- **Run:** 2026-12-28 08:32 to 09:16 UTC. Path: NEW, REFINING, SPECIFIED, SPEC_APPROVED, PLANNED, PLAN_APPROVED, TESTS_READY, BUILDING, VERIFYING, ACCEPTED, WAIT_FOR_HUMAN. Cost about 1.14 dollars.

## Files

- `evidence/6e6260d....json`: the evidence pack for the accepted SHA (outcome PASS, requirement-to-test map, every verdict with its input hashes, approvals).
- `attempts/1/*.json`: one verdict per component, each bound to the hashes it judged.
- `events.jsonl`: every state change, component start and finish, with time, actor and cost.
- `spec.md`, `plan.md`, `refined.md`, `risk.json`, `review.md`, `patch_class.json`, `requirements.json`.

The hidden tests themselves are not here: they never leave the factory's control store. Only their verdict (counts and hash) is recorded.
