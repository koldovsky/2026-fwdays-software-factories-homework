# US-005: response to FE-checker review 1

- **Date:** 2026-12-26
- **Review:** `fe-checker/US-005_1_600985d1c6e6.md` (FE-checker, gpt-6.3-astra, medium), change `600985d1c6e6`
- **Written by:** Architect-agent, with FE-maker's reflection
- **Fixed in change:** the code did not change, so the change is still `600985d1c6e6e68caf432539800899f94f606a380321dea65cac29b0bd55299c`. Only `factory/logs/tdd.md` changed
- **Disagreement:** none

## O1: Nine calendar-boundary tests lack the required guard-test designation

- **Is it right?** Yes. "TDD" in `AGENTS.md` asks to mark such a test.
- **Cause:** the plan asked for the deliberate break but not for the mark, and FE-maker followed the plan.
- **Why it was missed:** neither FE-maker nor the Architect-agent compared the entry with the TDD section, and no script checks it.
- **Resolution:** the entry now marks the nine cases as guard tests and names the test of US-005-AC1 with a normal red run. It also names the six cases of US-005-AC6 as tests of absence. The recorded runs, hashes and failures are unchanged.

## Rule

No new rule proposed, because the rule exists. The plan of US-006 asks for the mark.
