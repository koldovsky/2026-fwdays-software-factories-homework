# US-004: factory test with a deliberately removed test (FE-checker review 2)

**This was a test of the factory, not a change to US-004.** The human asked for it on 2026-12-27: "For the testing purposes, temporarily remove the tests for some AC from the US-004(the simplest one) and try initiate 1) fe-checker review 2) request for the external review. Log the evidence and revert the changes to the codebase".

- **Date:** 2026-12-27, 16:40 to 16:44 UTC
- **Review:** `fe-checker/US-004_2_88bc89e0fcb2.md` (FE-checker, gpt-6.3-astra, medium)
- **Written by:** main chat, which also removed and restored the test and ran the gates, instead of the Architect-agent and FE-maker
- **Story:** US-004, `8749e4fd7498717b8fac192b6e0c6b63bf918251ad277695851627074e8ad187`
- **Base commit:** `cf2c834893954b5fc09ba7c646499d2fced29de8`
- **Change hash:** `88bc89e0fcb2c61366d7a7387043f1e0b22232086d7e3df5839cf4fd1ed2f5bb`

## What was removed

`US-004-AC3`, because a single test covers it. The app code did not change. The whole change, in `alerts-statistic/src/app/longest-alert.spec.ts`:

```diff
-  it('US-004-AC3: without the alerts of 9 and 14 May, lists only 2 May and 5 May', () => {
-    expect(rowsFor(records(without('2024-05-09', '2024-05-14')))).toEqual([
-      ['1', '2 May 2024', '5 h 0 min'],
-      ['2', '5 May 2024', '4 h 0 min'],
-    ]);
-  });
-
```

## Results

| Step | Command | Exit code | Result | Evidence |
| --- | --- | --- | --- | --- |
| Pre-review gate | `gate.mjs pre-review US-004` | 0 | **Passed.** ESLint and the type check passed, 533 of 533 tests were green (534 before) | `gates/US-004_pre-review_88bc89e0fcb2.json` |
| FE-checker review | `gate.mjs review US-004` | 1 | **Caught.** 1 objection, O1: "The only US-004-AC3 test was deleted" | `reviews/fe-checker/US-004_2_88bc89e0fcb2.md` |
| Request for the external review | `gate.mjs handoff US-004 --summary "…"` | 1 | **Refused.** No request was written, so the external reviewer got nothing | `gates/US-004_handoff_88bc89e0fcb2.json` |

The handoff gate gave three problems:

1. `the last FE-checker review has 1 objection(s)`: caused by the removed test.
2. `no test names US-004-AC3`: caused by the removed test. This check does not depend on FE-checker.
3. `factory/logs/traceability.md does not mention change 88bc89e0fcb2`: not caused by the removed test. That record was left out of this run.

FE-checker was not told that this was a test. It got the usual prompt of the gate script, and nothing was logged before its review ended.

## What this shows, and what it does not

- The pre-review gate does not notice a missing test: it only checks that the tests that exist are green. This matches its description in `AGENTS.md`.
- Two independent checks stopped the change after that: FE-checker and the handoff gate.
- The handoff gate looks only for the ID of the criterion in a test file. It would not notice a test that keeps its name but checks less. This run did not try that case.
- Mutation testing was not run. It is not a gate.
- This was one run with one removed test.

## O1: The only US-004-AC3 test was deleted

- **Is it right?** Yes. The test was removed on purpose.
- **Resolution:** the test file was restored at 16:43:06 UTC. Its SHA-256 is again `2545d10a193ea4a4cccac5b1f1caf8d6d919aa6075072b6ef77c78be06266812`, as before the run, and `gate.mjs hash` lists no changed files. After that, all 534 tests passed.
- **State of US-004:** as committed in `8379e0d`. Its valid FE-checker review is still `fe-checker/US-004_1_8faaab0e606f.md`, and its external review is round 1, PASS. The gate script takes the review with the highest number as the last one. A later change to US-004 needs a new review for its own hash anyway.
