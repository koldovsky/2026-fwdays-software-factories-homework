# Homework: ticket-matcher factory
This PR is a small software factory for a ticket matcher. It uses fake data only.

## Where things are
- `domain/` - the ticket rules: `task.md`, public cases, `control/` (good.mjs, bad.mjs, repeat cases, cheaters).
- `factory/` - the checker. It knows nothing about tickets, only `project.json` and cases.
- `homework/` - the evidence (this folder).
- The files in the repo root and in `control/`, `target/` and `runs/` are the untouched course starter (CSV example).

## Repeat the check (Node 24, no installs)
Run from the repo root. `--teacher` runs the public and repeat cases only and never reads the hidden file.

    node factory/factory.mjs check domain --teacher --candidate domain/control/bad.mjs
    node factory/factory.mjs check domain --teacher --candidate domain/control/good.mjs

Expected for bad.mjs: `public 2/2, repeat 2/3, verdict REJECTED` (exit code 1).
Expected for good.mjs: `public 2/2, repeat 3/3, verdict ACCEPTED` (exit code 0).
Both print `TEACHER MODE: hidden cases not run`. Tests: `node --test factory/factory.test.mjs`.

## Hidden cases
They are not in git. Only their hash and count are, in `factory/approvals.json`.

## Evidence
- `homework/evidence-*.txt` - copies of the key reports (`factory/runs/` itself is not in git).
- `factory-assessment.md` - the written assessment.
