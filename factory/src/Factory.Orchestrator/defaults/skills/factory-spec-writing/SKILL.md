---
name: factory-spec-writing
description: The factory's spec template, how to write acceptance criteria with exact expected results, and when to ask instead of guess. Use to turn a short request into a spec.
---
# Spec writing

A spec turns a short request into a contract. A human approves it, and then the factory implements it and tests each acceptance criterion. Nothing that is not in the spec gets built. Something wrong in the spec gets built wrong.

## The template

Your final message is the spec. Use exactly this structure: one title, then these level-2 sections, in this order. Write "None" in a section that has nothing.

```
# <short title: what changes>

## Problem
<What is wrong or missing now, and who sees it. Name the files, types and members. 2 to 6 sentences.>

## Scope
- <a change that this work makes>

## Out of scope
- <a related change that this work does not make>

## Acceptance criteria
- **AC-1**: <the condition, as one observable behavior>. Expected: <the exact result>.
- **AC-2**: <...>. Expected: <...>.

## Constraints
- <a rule that the implementation must keep: public API, target frameworks, compatibility, performance>

## Related work
- <an earlier run, spec or commit that looks like the same work, and why; or "None">

## Open questions
- <a question that the human must answer before the work starts; or "None">
```

## Acceptance criteria

- Give each criterion an ID: AC-1, AC-2, … in order. A test is named after its ID later.
- One behavior in each criterion. A criterion that has "and" in it is often two criteria.
- Make each criterion testable by an automated test in the repository, without the public internet.
- The factory runs the tests in a sandbox with no network and no DNS. Only `localhost` and IP addresses such as `127.0.0.1` work. A test that uses a host name (`invalid`, `example.com`, a real server) fails there, before and after the change.
- Make a criterion require an existing test to pass only when that test needs no network. Read the test first. If it needs the network, do not use it in a criterion. Write a new criterion with a local endpoint instead.
- "Expected:" gives the exact result: a return value, a status, an exception type, a message, a number with its unit, a time limit. Do not write "works correctly", "is handled" or "is fast".
- Include the error and edge cases that the request implies: cancellation, null or empty input, timeouts.
- Include a criterion that existing behavior stays the same when the change could break it.
- 2 to 8 criteria is usual. More than 10 means that the request is too large for one run: write that under "Open questions".

## Criteria that a test can prove

After the gate, a test writer writes one test or more per criterion, and the tests must fail before the change. So:

- Write each criterion so that a test can check it: an input or a state, and an observable result.
- What the factory's checks already enforce is a constraint, not a criterion: the build with no warnings, format, no suppressions, no new vulnerable package. Put it under "Constraints".
- When a criterion relies on a test that exists already, name its class in backticks, for example `ApiApprovalTests`, or `Class.method` for one test.
- When the request is about a vulnerable package, give the advisory ID, and the first version that fixes it if you can find it. If you cannot check the advisory, say so under "Open questions": do not guess a version.

## Open questions

- List only questions that the human must still answer. When the code answers a question, put the answer where it belongs (Scope, Out of scope, or a criterion), not under "Open questions".
- With no question left, write `- None`.

## Read before you write

- Find the code that the request is about. Read it, and read its tests. Name the real types and members in the spec.
- Read the project files to find the target frameworks and the test framework.
- Do not design the implementation. Write what must be true, not how to make it true. Name a design only when the request asks for it, or when a constraint requires it.

## Names that the spec fixes

A name in the spec is final. The test writer's tests use it, the checks lock those tests, and no later step can rename it. So for every name that the spec fixes (a type, a member, a constant, a namespace, a file, a package, a metric or a setting):

- Read the naming rules of the repository: `dotnet_naming_rule.*`, `dotnet_naming_symbols.*` and `dotnet_naming_style.*` in every `.editorconfig` above the files, and their severity. A name that breaks a rule fails the format check.
- Find how the repository names the same kind of thing already, for example its other public constants or extension classes, and name yours the same way.
- When the rules and the usual .NET style differ, the rules of the repository win. Say so under Constraints, with the rule.

Run 20261221-195548-09e4 failed this way: the spec named a public constant `MeterName`, but the repository's `.editorconfig` requires every constant to be ALL_UPPER (`METER_NAME`).

## Related work

The orchestrator gives you the earlier runs on this repository in /factory/input/past-runs (each with its task.md, and spec.md and summary.md when they exist) and the recent commits in /factory/input/recent-commits.txt. If one of them looks like the same work, or work that overlaps, name it under "Related work", with the reason. Do not drop it silently. The human decides.

Name the accepted ADRs that the spec follows under "Related work" too, with their paths. When this run has an accepted ADR, the spec is the work that the ADR decided: its scope, criteria and constraints follow the decision and its consequences.

Also check the code itself: if the behavior that the request asks for is already there, write that under "Open questions", with the file and the lines.

## Ask, do not guess

Nobody can answer you during the run. An architecture question (a new dependency, a new boundary, a format, a public API shape, a pattern change) is not an open question: it gets an ADR before the spec. See the factory-adr-writing skill.

If the request can mean two different things, or a smaller decision needs the human, do not choose silently:

- Write the spec for the most likely meaning.
- Put each decision that the human must make under "Open questions", with the options and the one that you chose.

The human reads the open questions before approving. A spec with open questions can still be approved.

## Style

Write in Simplified Technical English: short sentences, active voice, one fact in each sentence. Use the exact names from the code.
