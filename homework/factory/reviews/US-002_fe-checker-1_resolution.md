# US-002: response to FE-checker review 1

- **Date:** 2026-12-26
- **Review:** `fe-checker/US-002_1_710ad824c8ec.md` (FE-checker, gpt-6.3-astra, high), change `710ad824c8ec`
- **Written by:** Architect-agent, with FE-maker's reflection
- **O1 and O2 fixed in change:** `3a7c1da92f67c167e7d2c0ea1108f67681580d028a2fac7e3ea15ae86c0b5cbf`
- **O3 and O4:** decided by the human on 2026-12-26. The main chat showed the options and asked "Do you agree with the recommendation on all four?" The human's words: "Agree to all four"

## O1: Causes on the closing record are lost

- **Is it right?** Yes. Requirement 5 counts the causes of any of the alert's records, and the end record is one of them.
- **Cause:** FE-maker relied on end records having no causes. Decision 0009 has that only as the human's observation, "as I see".
- **Why it was missed:** no test had an end record with causes.
- **Resolution:** the causes of the end record count too. An end record without an active alert is still ignored.
- **Test:** `US-002-AC5: gives an alert the causes of its end record too (requirement 5)`, red before the fix.
- **Disagreement:** none.

## O2: A skipped-hour timestamp can produce a negative duration

- **Is it right?** Yes.
- **Cause:** the Architect-agent's plan. Decision 0012 read a time that does not exist in Kyiv as an hour later, while the records are sorted by their text. The two orders can differ.
- **Why it was missed:** the only test of such a time had an end after the shifted start.
- **Resolution:** decision 0012 is changed. A time that does not exist in Kyiv makes loading fail, like 30 February. The real history has none.
- **Tests:** `US-002-AC3: fails to load a time that the clocks skip, and gives no alerts` in three time zones, and a case of `US-002-AC3` in the app, all red before the fix. They replace the test of the earlier decision. Two more tests cover the times next to both changes of the clocks.
- **Disagreement:** none.

## O3: The contract's maximum number of causes is unenforced

- **Is it right?** FE-maker and the Architect-agent both disagree, so the human decides.
- **FE-checker:** decision 0009 says "0 to 4" causes for each record, and requirement 3 wants records as in the contract. A record with five causes should make loading fail.
- **FE-maker and Architect-agent:** the contract says "0 to 4 of `missile`, `drone`, `ballistic`, `massive-drone`": how many of these four a record names. Requirement 3 also says that a cause outside the contract does not make loading fail. A record with all four and an unknown one has five causes and must load, and a limit of four would reject it. In the example of the review, `drone` is there twice. Requirement 5 counts it once, so no result is wrong, while rejecting it would hide the whole history.
- **Fact:** no record of the real history had more than three causes or the same cause twice (response saved on 2026-12-26).
- **Resolution:** the human chose option A: the record still loads, and the code stays as it is. See decision 0014.

## O4: The AC8 error-message test was written after implementation

- **Is it right?** The fact is right, and `tdd.md` already said so. The conversion test of AC8 has a valid red run; the test of the app has none before the code.
- **Cause:** the test checks that something does not happen. The error message did not exist when AC8 was built, because the Architect-agent's plan put AC8 before AC3. FE-maker adds that no order gives such a test a natural red run.
- **What was done instead:** the code was broken on purpose for one run, and the test failed on its assertion.
- **Resolution:** the human chose option A: this exception is accepted. The order cannot be changed afterwards, and a red run staged now would not be one.

## Rule

Approved by the human in the same answer and added to `factory/AGENTS.md` under "TDD"; see decision 0013. The proposal was: a test that something does not happen can pass at its first run. Then break the code on purpose for one run, record the failure in `tdd.md` as such, and count that as its red run.
