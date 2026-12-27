# 0008: Angular project, checks and Stryker setup

- **Date:** 2026-12-25
- **Approved by:** the human (all packages)
- **Design choices by:** Claude, awaiting the human's review

## Decision

- `alerts-statistic/` was created with Angular CLI 22.3.2: SCSS, no server-side rendering, Angular's own Vitest setup. It holds only a heading and a basic Material theme. Features come from stories.
- Runtime packages: Angular 22.3, Angular Material and CDK 22.3.5, rxjs, tslib.
- Development packages: Angular build, CLI and compiler, TypeScript 6.0, Vitest 5.1, jsdom, Prettier, ESLint 10 with angular-eslint and typescript-eslint, Stryker 10.2, OpenSpec 2.4.
- `checks.json` holds the commands. The type check uses Angular's compiler, so that it covers the templates too.
- **Stryker** uses the workaround from [Stryker issue 5655](https://github.com/stryker-mutator/stryker-js/issues/5655): Angular builds the mutated tests with `ng test --dump-virtual-files`, and Stryker's Vitest runner runs the built files through `vitest.stryker.config.mjs`.
- **OpenSpec** was set up without tool integrations. `scripts/openspec.mjs` turns its usage data off and leaves out the commands that install or update.

## Consequences

- `--dump-virtual-files` is undocumented. After an Angular update, check that Stryker still works. Because it is not a gate, a failure does not stop the work.
- npm did not run the install scripts of four packages (`@parcel/watcher`, `esbuild`, `lmdb`, `msgpackr-extract`), which is its default. Everything works without them.
- `npm audit` reported 8 known vulnerabilities on this date (3 high, 5 moderate), all in development packages: OpenSpec, Stryker and what they use. The packages that ship with the app had none.

## Tested on 2026-12-25

- ESLint, the type check, the unit test and the build pass on the new project.
- Stryker mutated temporary code, since removed, in about 30 seconds. It caught 7 of 8 mutants and reported the one that a deliberately weak test missed.
- OpenSpec lists and validates; there are no changes in it yet.
