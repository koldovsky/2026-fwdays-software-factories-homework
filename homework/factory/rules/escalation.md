# Failed attempts and escalation

After 5 failed attempts at the same task or test, the factory stops and asks the human. The hooks enforce this for the Architect-agent and FE-maker.

## What counts

| Counted separately for | A failed attempt is |
| --- | --- |
| Each unit test | A run in which that test fails |
| Each test file that cannot run | A run in which the file fails to load |
| Each check of a story: ESLint, type check, build | A run that fails |
| The unit-test run of a story | A run that fails without a test report, or without a failing test |
| The external review of a story | A valid `FAIL` answer |

Not counted:

- **The red run.** The first time a new test fails is its red run. Every later failure of that test counts, until it passes.
- **Environment failures**, such as a port in use, no disk space or a missing command. They are recorded, but they say nothing about the code.
- **FE-checker objections and mutation testing.**

A pass sets that count back to zero. A skipped test does not. Once a count reaches 5, only the human can reset it.

## Running checks

The Claude roles run every check from `homework/` through the counter. The command guard blocks running the tools directly, because those runs would not be counted.

```bash
node factory/hooks/attempts.mjs run US-001 unit-tests
node factory/hooks/attempts.mjs run US-001 unit-tests -- --include=src/app/example.spec.ts
node factory/hooks/attempts.mjs status
```

Only `unit-tests` takes extra options. The counter prints the tool's own output, then its result in lines that start with `[attempts]`. It writes each failure to `logs/failures.md`; do not add those by hand.

The commands are in `factory/checks.json`, which the Architect-agent maintains. They run in `alerts-statistic/`:

```json
{
  "eslint": { "command": "npx --no -- eslint . --max-warnings=0" },
  "typecheck": { "command": "npx --no -- ngc -p tsconfig.app.json --noEmit && npx --no -- tsc -p tsconfig.spec.json --noEmit" },
  "unit-tests": {
    "command": "npx --no -- ng test --watch=false --reporters=default --reporters=json --output-file=reports/unit-tests.json",
    "report": "reports/unit-tests.json"
  },
  "build": { "command": "npx --no -- ng build" }
}
```

`report` is the JSON report from Vitest, relative to `alerts-statistic/`. Git must ignore the report, or it would change the change hash. Write `npx --no -- <tool>` with both dashes: without them, npx reads some of the tool's options as its own.

## When the limit is reached

1. The counter refuses further runs, and a hook blocks the Architect-agent and FE-maker from changing files, running commands and starting agents. They can still read.
2. The role ends with a report: the task, what was tried, and the last error. The main chat gives it to the human.
3. When the human says how to go on, the main chat records it, then continues the role:

   ```bash
   node factory/hooks/attempts.mjs reset --answer "<the human's words>"
   ```

The main chat resets only after the human has answered about this escalation, and quotes the human. No agent's message counts as an answer. The roles cannot run the reset. The reset and the answer are added to `logs/failures.md`.

## Limits

- Renaming a test starts a new count. The roles must not do that to avoid the limit, and FE-checker looks for it.
- An unusual environment failure can be counted as a failed attempt. The human can then reset it.
- The counts are kept in `logs/attempts/`, which git ignores. In a fresh copy they start again.
- FE-checker runs in Codex, outside these hooks. It makes no attempts of its own.
