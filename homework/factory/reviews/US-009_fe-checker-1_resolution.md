# US-009: response to FE-checker review 1

- **Date:** 2026-12-27
- **Review:** `fe-checker/US-009_1_8695f2d1e32a.md` (FE-checker, gpt-6.3-astra, medium), change `8695f2d1e32a`
- **Written by:** Architect-agent, with FE-maker's reflection
- **Fixed in change:** the code did not change, so the change is still `8695f2d1e32a88c4af269d8c5ce4db684f67f295854c67ed844e37130c3946dd`. Only `factory/logs/tdd.md` changed
- **Disagreement:** none

## O1: Missing red run for the May guard test

- **Is it right?** Yes. "TDD" in `AGENTS.md` asks for a deliberate break for a test that passes at its first run. The red runs of the other cases only allow the guard test; they do not show that this case can fail.
- **Cause:** "May" is both the short and the full name of the month, so the case passed before the new forms were added. The entry marked it as a guard case, and FE-maker and the Architect-agent took the red runs of the other cases as enough.
- **Why it was missed:** the breaks were planned for the 16 tests of absence. No script compares the cases that passed at their first run with the recorded breaks.
- **Resolution:** with "may" left out of the month names, 1 of 58 failed, only this case and on its own assertion. The break was undone, the files had the same hashes as before, and a clean run passed. FE-maker then compared the numbers of all first runs of US-009 with the recorded breaks and found no other such case.

## Rule

No new rule proposed, because the rule exists. In US-010, the number of cases that pass at their first run is compared with the recorded breaks before the review.
