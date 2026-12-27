# US-002: external review, round 1

- **Date:** 2026-12-26
- **Request:** `factory/handoff/requests/US-002_r1_3a7c1da92f67.json`
- **Answer:** `factory/handoff/answers/US-002_r1_3a7c1da92f67.json`, answered 2026-12-26T15:32:03Z
- **Story:** US-002, `674c231cb316f93f3d69a0c5c93724def03ded6800bbab2a64459854b00d5316`
- **Change:** `3a7c1da92f67c167e7d2c0ea1108f67681580d028a2fac7e3ea15ae86c0b5cbf`
- **Reviewer, as named in the answer:** FactoryVerificationHarness external reviewer, gpt-6.3-astra (high)
- **Verdict:** FAIL, with one comment
- **Recorded by:** Architect-agent

## Late answer

The answer came 484 seconds after the request, 34 seconds after the limit. The Architect-agent had stopped by then. The human's words: "review is here. continue". So the answer counts, as attempt 1 of 5 for the external review of US-002.

## US-002-R1: more than four causes

- **Comment:** record validation (`alerts.ts:34`) accepts more than four causes. That exceeds the contract's limit and treats a malformed history as loaded.
- **Is it right?** The behaviour is as described. FE-maker and the Architect-agent disagree that it is a fault: "0 to 4 of `missile`, `drone`, `ballistic`, `massive-drone`" says how many of the four listed causes a record names. An unknown cause must not make loading fail, so a record with all four and an unknown one has to load. In the reviewer's example `drone` is there twice and counts once, so no result is wrong.
- **Not new:** FE-checker had raised the same point (review 1, O3), and the human had decided that such a record loads (decision 0014).
- **Why the reviewer could miss the decision:** it was only in decision 0014 and in the plan. Neither the story nor the request named it, and requirement 3 of the story did not say what happens with more than four causes. The Architect-agent wrote in decision 0014 that the story does not change, and left the point out of the summary of the request.
- **Disagreement:** both roles disagreed with the comment, so it went to the human.
- **The human's decision:** the main chat offered to keep decision 0014 and write it into the story, or to follow the reviewer. The human's words: "I thought we already recorder it..." The main chat took this as the decision standing. The PO-agent added it to requirement 3 and wrote US-002-AC10 with the reviewer's example. Asked to approve that version, and a deliberate break as the red run of AC10, the human said: "Approve both".
- **Resolution:** the app's behaviour stays. US-002 has a new version, `435282697066135aa8a872e47460c3ae926f88796da29000dcbecee372ce9174`, and FE-maker adds tests for US-002-AC10. The summary of the next request names the decision.

## Possible rule

For the human to decide: when the human settles an objection about what the app should do, the decision goes into the story before the handoff, or the summary of the request names it. Otherwise the external reviewer sees only half of the picture.
