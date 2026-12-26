# US-002: response to FE-checker review 2

- **Date:** 2026-12-26
- **Review:** `fe-checker/US-002_2_3a7c1da92f67.md` (FE-checker, gpt-6.3-astra, high), change `3a7c1da92f67`
- **Written by:** Architect-agent
- **Status:** decided by the human on 2026-12-26. The main chat showed the objection, the options and the proposed rule. The human's words: "A for both"

The review says that all four objections of review 1 are resolved, and that it found no further functional defects.

## O1: Two additional daylight-saving tests lack valid red runs

- **Is it right?** Yes, by the rules as they are. The two tests passed at their first run. Decision 0013 allows a deliberate break only for a test that something does not happen, and these tests check durations.
- **Cause:** the Architect-agent asked for these tests with the fix of O2 of review 1, to make sure that the times next to the changes of the clocks still work. The code already handled them, so no red run was possible. The TDD rule has no case for a test that guards behaviour which exists.
- **What was done instead:** the code was broken on purpose for one run, and all six cases failed. The three AC9 cases failed on their assertion, the three AC7 cases with a `TypeError`, because the load failed and there was no alert. This is in `tdd.md`.
- **The same gap elsewhere:** the two tests added for surviving mutants (`tdd.md`, change d7f6b7f590ad) also guard existing behaviour. The review does not object to them. `AGENTS.md` asks for such tests under "Mutation testing".
- **Not done:** deleting the two tests would remove the objection, but also checks that work. No code or test was changed.
- **Resolution:** the human accepted the exception and approved a rule for guard tests, tests added later for behaviour that already exists. It is in `factory/AGENTS.md` under "TDD" and in decision 0013. FE-maker repeats the deliberate break of the AC7 test, so that it fails on its own assertion instead of with a `TypeError`; the result is in `tdd.md`. The code and the tests stay as they are.
