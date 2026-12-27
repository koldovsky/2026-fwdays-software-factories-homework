# 0022: Less waiting for mutation testing and deliberate breaks

- **Date:** 2026-12-27
- **Decided by:** the human, with the words "Make the changes", for the four changes below
- **Details by:** Claude

## Context

US-009 took 118 minutes from the start of planning to the start of FE-checker. Mutation testing took about 43 of them and deliberate breaks about 24. Writing code, tests and records took about 23. More than half of the mutants were in older code that the story did not change, and that share grows with every story. A question about the accepted date formats came after the first version was finished and led to rework.

## Decision

1. **Mutate only what the story changed:** new files completely, in existing files the changed statements.
2. **After a change of tests only, check just the surviving mutants again.** A change of code, or a new base commit, needs a full run. One round for survivors is enough.
3. **A guard test that catches a mutant which survived before needs no deliberate break.** The recheck is its red run. This changes [decision 0013](0013-red-runs-for-absence-tests-and-tab-screenshots.md). Tests of absence and other guard tests still need the break.
4. **Settle open behaviour before building.** The PO-agent writes down which inputs are accepted. The Architect-agent reads the story for open behaviour and asks everything at once, before FE-maker starts.

## The time limit of Stryker

The first trial showed that Stryker's default time limit stopped five surviving mutants, because a surviving mutant runs all its tests. Stryker counts a timeout as caught, so the score was wrongly 100%. The script now sets a higher limit and lists the timeouts, and a timeout in a recheck is no proof. Earlier records can hide survivors in the same way.

## Consequences

- A change can weaken how older code is tested without a mutant showing it, for example when a shared test changes. The unit tests of the older code still run in every gate.
- Deleted lines are not mutated.
- A recheck does not notice a test that was weakened since the full run. It names the changed test files, and FE-checker looks at them.

## Tested on 2026-12-27

On the code of US-009, without adding to its records:

| Run | Mutants | Time | Surviving |
| --- | --- | --- | --- |
| Before the change | 358 | about 16 minutes | 8, of which 5 in changed code |
| Full run now | 179 | 6.5 minutes | the same 5 |
| Recheck of 7 mutants | 15 | 3 minutes | the same 5; the other 2 caught |

All 55 harness tests pass. **Not tested:** a whole story with the new rules.
