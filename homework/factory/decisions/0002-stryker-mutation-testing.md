# 0002: Stryker for mutation testing, outside the gates

- **Date:** 2026-12-25
- **Decided by:** the human
- **Recorded by:** Claude

## Context

FE-maker writes both the tests and the code, so green tests alone do not show that the tests are strong. Mutation testing measures that.

## Decision

Use Stryker Mutator with its Vitest runner. The gates do not change: mutation results inform the review and never block a change.

## Known problem

Checked on 2026-12-25 with Stryker 10.2.0, `@angular/build` 22.3.2 and Vitest 5.1.2:

- By their declared versions, the packages are compatible.
- Stryker's Angular guide covers Karma and Jest, not Vitest.
- [Stryker issue 5655](https://github.com/stryker-mutator/stryker-js/issues/5655) reports that Stryker stopped working with Angular's built-in Vitest setup. It was closed as "not planned" on 2026-12-18, pending changes in Angular.
- A maintainer describes a temporary workaround there: build the tests with `ng test --dump-virtual-files --watch=false`, then point a hand-written Vitest config at the generated files.
- Stryker's Vitest runner does not support Vitest's browser mode.

None of this had been tried at the time. [Decision 0008](0008-angular-project-and-stryker.md) records the setup that works.

## Consequences

- The Architect-agent chooses between the workaround and running Vitest without Angular's test builder when it creates the Angular project, and records the choice in a new decision.
- Until that works, there are no mutation scores.
- Installing the packages needs the human's approval, like any npm installation.
