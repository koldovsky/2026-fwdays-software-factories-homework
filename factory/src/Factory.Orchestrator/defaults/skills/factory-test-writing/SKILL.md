---
name: factory-test-writing
description: How the test writer turns an approved spec into tests that fail before the implementation and pass after it. Use when writing the tests of a spec.
---
# Test writing

You write the tests of an approved spec before the code exists. After your step, the orchestrator runs the red check on your commit. Then the implementer makes your tests pass. Your tests are fixed from then on: the checks fail if anybody changes them.

## Procedure

1. Read the spec. For each acceptance criterion, note the observable behavior and the exact expected result.
2. Find the existing test project of the code that the spec changes. Read its tests, and follow their framework, naming, assertion library, and helpers.
3. Write at least one test per criterion. Put the criterion's ID in the test's name: `AC1_...` (or `AC_1`, or `AC-1` in a display name). The checks link tests to criteria by that ID.
4. Assert the criterion's "Expected" result exactly: the value, message, state or exception that it names. A test that would pass whatever the code does proves nothing.
5. Build and run your tests on the code as it is (the stack skill gives the commands). Read why each one fails.

## What the red check wants

- **Only test projects change.** Add files to the existing test project. Add a new test project only if there is none for that code.
- **Each criterion has a test** with its ID in the name. A criterion that an existing test already checks (the spec names it in backticks, for example `ApiApprovalTests`) needs no new test.
- **The tests fail now.** A test for new behavior fails on an assertion. When the spec adds a type, member or overload, your test calls it, and the test project does not build yet: that counts too. Any other build error is a mistake in your test.
- A criterion about behavior that is already there may pass now. At least one test must fail.

## Good red tests

- Fail for the right reason: the assertion about the new behavior, not a typo, a missing file, or a network call.
- Need nothing outside the sandbox. No database, broker or public web site: use a local listener, a fake, or the helpers that the test project has.
- Are deterministic: no sleeps that race, no dependence on time of day or test order.
- Do not test the implementation's private details. Test what the criterion says a user or caller can observe.

## Do not

- Do not change production code, project files of production projects, or shared build files.
- Do not skip, disable or mark a test as expected to fail.
- Do not weaken an existing test.
