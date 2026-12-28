---
name: factory-implement-to-tests
description: How the implementer and the fixer change code so that it passes the factory's deterministic checks honestly. Use for every code change.
---
# Implement to tests

After your step, the orchestrator runs deterministic checks on your commit: restore, format and analyzers, secret scan, build, tests. A check that fails because of your change fails the run, or sends the findings to the fixer. The checks compare with the base commit: a problem that was there before the change does not count against you.

## Procedure

1. Read before you change. Find the code for the task, its tests, and the patterns that the repository uses.
2. Make the smallest change that does the task. Do not refactor, rename or reformat code that the task does not need.
3. When a test writer wrote the tests before you, the prompt lists them: they fail now, and your change must make them pass. Do not change, move or delete them; the checks compare each file with the test writer's commit. You may add more tests in other files.
4. Prove the change with a test. Add a test for new behavior or for the bug that you fixed, in the existing test project of that code. Follow its naming and style. The test must fail without your change and pass with it: the factory's proof check runs your tests again on the base commit's code to see that. A test that passes both ways does not prove the change, even when it runs every changed line.
5. Before you hand over, run the checks yourself on the projects that you changed and on their test projects. The stack skill gives the commands.
6. If a check fails because of your change, fix the cause. If it fails on the base commit too, leave it and report it in the summary.

## Do not weaken the checks

A check that passes because it was weakened is a failure that nobody sees. Do not do these things to make a check pass:

- Do not delete, skip or disable a test. Do not change an expected value only to make a test pass.
- Do not add suppressions to hide a finding: no `#pragma warning disable`, no `[SuppressMessage]`, no `NoWarn`.
- Do not change the guardrail files unless the task is about them: `.editorconfig`, `.globalconfig`, analyzer settings, `TreatWarningsAsErrors` and `WarningLevel`, `Directory.Build.props` and `Directory.Build.targets`, `global.json`, CI configuration, `.gitleaks.toml` and `.gitleaksignore`.
- Do not add a `gitleaks:allow` comment.

If you think a finding is wrong, do not hide it. Explain it under "Open questions" in your summary.

## Dependencies

Do not add a package, a project reference or a tool unless the task needs it. If you add one, write the name, the version and the reason in your summary. A new dependency needs a human decision.

The audit check fails when the change brings a package version with a known vulnerability that the base commit did not have. To see the advisories yourself, run `dotnet list <project> package --vulnerable --include-transitive` after restore. When you update a package to fix an advisory, take a version that the advisory lists as patched, and fix the restore errors that the new version causes (for example NU1605, a dependency that needs a newer version of a package that the repository pins).

## The sandbox

- The network is closed. Only NuGet and the Claude API are open, so `dotnet restore` works.
- Tests that need other services (databases, message brokers, public web sites) fail in the sandbox. That is expected. The checks compare these failures with the base commit.
- You cannot push. You cannot reach GitHub.
