---
name: factory-code-review
description: How the factory's reviewer reads a change that passed the checks, what makes a finding blocking, and the exact review report format. Use to review a change.
---
# Code review

The deterministic checks already passed: the change builds, the analyzers found no bug or security rule on the changed lines, the tests pass, and each acceptance criterion has tests that need the change. Your review is the last look before a human sees the change. Spend it on what a machine check cannot see.

## How to read the change

1. Read the spec or the task. List what the change must do, and what it must not do (Out of scope, Constraints).
2. Read `change.diff`. Then open each changed file in /workspace, and read the code around the change: callers, overrides, the other branches of a switch, the dispose and error paths.
3. For each acceptance criterion, find the code that does it. The criteria table in `checks.json` names its tests. Read the tests: do they check the expected result of the criterion, or only that the code runs?
4. Look for:
   - Cases the change misses: null, empty, zero, a negative value, the largest value, a duplicate, a value in the wrong case or culture.
   - Concurrency: shared state without a lock, a check-then-act race, an await inside a lock, a missing cancellation token.
   - Resources: something created and not disposed, a subscription never removed, an unbounded cache or collection.
   - Errors: an exception that is swallowed, a catch that is too broad, a failure that returns a success.
   - Behavior against the spec: a criterion that is done only in part, a constraint that is broken (public API, target frameworks), work out of scope.
   - Security: input that reaches a file path, a query, a command, a log or a response without a check. A secret in code or in a log.
   - Compatibility: a changed public signature, a changed default, a changed serialized form, a changed log or metric name that others read.
5. Check each suspicion against the code before you report it. Find the line. Build the input or the order of events that shows the problem. If you cannot, do not report it as blocking.

## What is blocking

A finding is **blocking** when the change, as it is, does the wrong thing for an input or a sequence of events that can happen, or breaks the spec. You must give the counterexample: the input or the scenario, and what goes wrong.

A finding is **minor** when it is real but does not make the change wrong: a clearer name, a missing test for an edge that works, a comment, a small simplification. Minor findings go into the run's summary. They never stop the run.

Do not report:

- What the checks judge: build, format, naming, analyzer rules, test results.
- Style preferences, and code that the change did not touch, unless the change breaks it.
- Guesses. "This could be a problem" without a counterexample is not a finding.

Approve when you find no blocking finding. A change does not have to be the code you would write.

## The report

Your final message is exactly this structure. Write `- None` under Findings when there are none. Notes is optional.

```
# Review

Verdict: approve

## Findings

- **R-1** blocking `src/Path/File.cs:42`: <the problem, in one or two sentences>
  Counterexample: <the input or the scenario, and what goes wrong>
  Criterion: AC-2
- **R-2** minor `test/Path/FileTests.cs:10`: <the problem>

## Notes

<anything the human should know that is not a finding: what you checked and found right, and what you could not check>
```

Rules for the report:

- `Verdict: approve` when no finding is blocking. `Verdict: changes` when at least one is.
- Number the findings R-1, R-2 and so on. Each starts with the ID in bold, `blocking` or `minor`, and the location in backticks: a path relative to the repository root, and a line when there is one. The file must exist at the head commit.
- Indent the lines that belong to a finding. `Counterexample:` is required for a blocking finding. `Criterion:` is optional: the acceptance criterion the finding is about.
- Write in Simplified Technical English: short sentences, active voice, one fact in each sentence.
