# US-003: response to FE-checker review 1

- **Date:** 2026-12-26
- **Review:** `fe-checker/US-003_1_c81fcf51793b.md` (FE-checker, gpt-6.3-astra, medium), change `c81fcf51793b`
- **Written by:** Architect-agent, with FE-maker's reflection
- **Fixed in change:** `b1b52ab14d0bf0df60ee1dc24383293b2630e36b6e60861aaee5ea222735ff8c`
- **Disagreement:** none

## O1: AC5 does not detect an unfinished alert being counted

- **Is it right?** Yes.
- **Cause:** the test used the story's own data. The unfinished alert would add only two hours, which cannot beat the three hours of the third place. Neither FE-maker nor the plan checked that.
- **Why it was missed:** the red run failed because splitting, order and limit were missing, and Stryker does not make this mutation.
- **Resolution:** a guard test, `US-003-AC5: does not count an unfinished alert that would win if it ran until midnight`, with a deliberate break in `tdd.md`, step 6. The test with the story's data stays.

## O2: Loading time is captured after processing the response

- **Is it right?** Yes.
- **Cause:** the clock was read after the records had been read and converted. The time that takes was left out of account.
- **Why it was missed:** the test of the time of loading moved the clock between the request and the answer, not while the answer was processed.
- **Resolution:** the clock is now read first when the answer arrives. Test: `US-003-AC1: takes the time of loading when the answer arrives, before its records are read`, red before the fix.
- **What remains:** Angular's HTTP client reads the JSON text before the app gets the answer, so the clock is read just after that. Decision 0016 now says so.

## Rule

No new rule proposed. The plan of US-004 asks that the data of an "alert that has not ended" test would change the rows if the alert counted.
