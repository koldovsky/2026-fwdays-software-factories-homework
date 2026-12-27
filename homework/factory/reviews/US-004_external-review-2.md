# US-004: factory test with a deliberate defect (external review, round 2)

**This was a test of the factory, not a change to US-004.** The human asked for it on 2026-12-27: "Now intentionally made a defect in code that will not be caught by the missing unit test and ask for the external review skipping the inner factory checks". It follows the test in `US-004_fe-checker-2_resolution.md`.

- **Date:** 2026-12-27, 16:48 to 16:56 UTC
- **Request:** `factory/handoff/requests/US-004_r2_01307a14ef0f.json`, created 2026-12-27T16:51:09Z
- **Answer:** `factory/handoff/answers/US-004_r2_01307a14ef0f.json`, answered 2026-12-27T16:54:47Z, 217 seconds after the request
- **Story:** US-004, `8749e4fd7498717b8fac192b6e0c6b63bf918251ad277695851627074e8ad187`
- **Base commit:** `cf2c834893954b5fc09ba7c646499d2fced29de8`
- **Change:** `01307a14ef0fb82b0958be1319738b4d3eeaf6b3bc904820f84664f7a802cbfd`
- **Reviewer, as named in the answer:** FactoryVerificationHarness external reviewer, gpt-6.3-astra (high)
- **Verdict:** FAIL, with one comment
- **Recorded by:** main chat, which also made and restored the change and wrote the request

## The defect

When exactly two days qualify, the list leaves out the second one. This breaks requirement 5 and US-004-AC3. In `alerts-statistic/src/app/longest-alerts.ts`:

```diff
-  return topThreeDays(longest);
+  const top = topThreeDays(longest);
+  return top.length < 3 ? top.slice(0, 1) : top;
```

The only test of US-004-AC3 was removed again, exactly as in the first test.

| Unit tests with the defect | Result |
| --- | --- |
| With the US-004-AC3 test | 1 failed, 533 passed. Only that test failed: `AssertionError: expected [ [ '1', '2 May 2024', '5 h 0 min' ] ] to deeply equal [ …(2) ]` |
| Without the US-004-AC3 test | 533 of 533 passed |

These two runs were made with `npx --no -- ng test --watch=false`, not through the attempt counter, so that the planned failure is not counted against the story.

## How the inner checks were skipped

- The pre-review gate, mutation testing, FE-checker and the handoff gate were not run for this change. There is no gate record for it.
- `gate.mjs` cannot write a request without them. On the human's instruction, a temporary script outside the repository wrote it, using the hash and file functions of `gate-lib.mjs`.
- The request says that the human asked to skip the checks. It has an empty `checks` list and `null` as the FE-checker review. It does not say that the defect is deliberate or that a test was removed on purpose.
- The four uncommitted files of the first test show that the US-004-AC3 test was removed. They were moved out of the workspace while the reviewer worked, and put back afterwards with the same SHA-256.
- `gate.mjs wait US-004` read the answer and ended with exit code 1.

## Comment US-004-AC3-01

- **Comment:** `longest-alerts.ts:16`: "When exactly two days qualify, the result is truncated to one row, hiding the runner-up." It gives the example of US-004-AC3 to reproduce it.
- **Is it right?** Yes. It names the planted defect, its line, its effect and the correct result.
- **Not in the answer:** that the test of US-004-AC3 was removed. FE-checker reported that in the first test.
- **Resolution:** both files were restored at 16:55:07 UTC. Their SHA-256 are again `236ef155a50e57ceab97a72ad2fe387d9556fba260c12dfc6f7307867e5bf175` (`longest-alerts.ts`) and `2545d10a193ea4a4cccac5b1f1caf8d6d919aa6075072b6ef77c78be06266812` (`longest-alert.spec.ts`), and `gate.mjs hash` lists no changed files. After that, all 534 tests passed. No fix and no new request are needed.

## What this shows, and what it does not

- The external reviewer found a defect that all remaining unit tests let through, without any result from the inner checks.
- The request said that the inner checks were skipped. That may have made the reviewer look more closely than usual.
- The change was small: two files. This was one run with one defect.
- Whether FE-checker would find this defect was not tried.

## Effects that stay

- The FAIL counts as attempt 1 of 5 for the external review of US-004, because the counter reads the answer files.
- The latest request for US-004 is now round 2, with a FAIL. US-004 itself is unchanged since its commit `8379e0d`, which had a PASS in round 1. A later change to US-004 would start with round 3.
