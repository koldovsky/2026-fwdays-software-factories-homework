# 0005: Escalation after 5 failed attempts

- **Date:** 2026-12-25
- **Decided by:** the human (the four points under "Decided by the human")
- **Other design choices by:** Claude, awaiting the human's review

## Context

Vision asks for a hook that contacts the human after 5 failed attempts. It was not settled what the same task is, how expected red runs are recognised, and who resets the count.

## Decided by the human

1. Each unit test, each check of a story, and each story's external review has its own count.
2. A pass sets a count back to zero. Once it reaches 5, only the human can reset it.
3. The human answers in the main chat, which runs the reset and records the answer.
4. An external review FAIL counts. FE-checker objections and environment failures do not.

## Other choices

- The roles run checks through `hooks/attempts.mjs`. A hook that reads command output would miss failures, for example when the output is piped to another command. The counter sees the real exit code and the per-test report.
- The first failure of a new test is treated as its red run, so nobody has to declare it.
- External FAILs are counted from the answer files, which no role can change.
- When the limit is reached, `hooks/attempt-limit.mjs` stops the Architect-agent and FE-maker. The PO-agent is not stopped, because the human may want to change the story.

Details are in [rules/escalation.md](../rules/escalation.md).

## Consequences

- This changes the earlier rule that only the human can reset a count: a pass now does so too, below the limit.
- FE-checker and FE-maker can go back and forth over objections without a limit, because the human chose not to count them.

## Tested on 2026-12-25

- All 23 hook tests pass. They use a stand-in for the real tools and hand-written reports in Vitest's JSON format.
- Live, with a check that always fails: FE-maker's five runs were counted and recorded. After that, FE-maker and the Architect-agent could not run commands or change files, and the Architect-agent could not start FE-maker. Reading still worked. FE-maker was refused the reset.
- Later the same day, the counter was also tested with real Angular, ESLint and Vitest output; see [decision 0007](0007-gate-script.md).
- **Not tested:** a reset after a real answer from the human.
