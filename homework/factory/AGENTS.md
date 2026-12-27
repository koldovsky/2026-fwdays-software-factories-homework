# Alerts Statistic factory

This factory builds **Alerts Statistic**, a web app that answers basic statistical questions about air-raid alerts in Kyiv. These rules apply to every agent in the factory. The source of intent is [Vision.docx](../Vision.docx); later decisions in `decisions/` replace the parts of Vision they name. If this file and Vision disagree and no decision explains it, stop and ask the human.

The factory harness comes first; product requirements follow once it is in place. Do not invent requirements: the PO-agent obtains them from the human.

## This document evolves

This file is a living document, not a fixed contract. When a decision changes how the factory works, update this file in the same change and record the reason in `decisions/`. Agents may propose changes to these rules; the human approves them.

`homework/CLAUDE.md` and `homework/AGENTS.md` only point here. Keep the general rules in this file.

### Creating rules

Create a new rule when one is needed, for example when a mistake repeats, a review finds the same problem again, or agents have to guess because nothing covers the case.

- Put a short, general rule in this file. Put a longer or topic-specific one in `rules/<topic>.md` and link it from here, so that both Claude and Codex can find it.
- Say what to do, why, and how it is checked. Prefer a rule that a lint check, test or script can enforce.
- Check for an existing rule first, and update it instead of adding a duplicate.
- A new rule takes effect once the human approves it.

## Workspace

The workspace is `homework/`. Do not read or modify anything outside it, including the course files in the repository root.

The only exception: the Claude roles and the main chat may use the scratchpad folder of their own Claude session for temporary files and drafts. Nothing in it is evidence: the final tests and all records are in `homework/`, and what a review relies on can be checked there. See [decision 0023](decisions/0023-temporary-files.md).

| Path | Contents |
| --- | --- |
| `factory/` | Factory rules (`AGENTS.md`, `rules/`), FE-checker's definition (`roles/`), hooks, stories, decisions, reviews, handoff files, logs |
| `.claude/` | Claude settings and the Claude role definitions (`agents/`) |
| `alerts-statistic/` | The Angular application |
| `openspec/` | OpenSpec changes and specs |

`homework/.claude/settings.json` enforces part of this for Claude:

- File tools cannot read or write outside `homework/`, and cannot change Claude settings files.
- `git push` and bypass-permissions mode are blocked.
- Shell commands are **not** fully confined, because Claude Code's sandbox does not run on native Windows. Auto mode judges them case by case, so following the boundary in shell commands is each agent's responsibility.

These settings do not apply to Codex. FE-checker runs with `--sandbox read-only`; see [roles/fe-checker.md](roles/fe-checker.md).

Paths below are relative to `factory/` unless they start with `alerts-statistic/`. Create folders when they are first needed.

## Tech stack

- Node.js 24+ (Angular 22 needs at least 24.15 on the 24.x line)
- Angular 22, Angular Material, TypeScript, SCSS
- ESLint for static analysis, Vitest for tests
- Stryker Mutator for mutation testing (`@stryker-mutator/core` with `@stryker-mutator/vitest-runner`)
- OpenSpec for spec-driven development (npm package `@fission-ai/openspec`; the package named `openspec` is a different one). Changes and specs are in `homework/openspec/`. Run it with `node factory/scripts/openspec.mjs`, which turns its usage data off

Run Angular commands from `alerts-statistic/`, as `npx --no -- ng <command>`. Elsewhere, an older Angular CLI installed on the computer can run instead.

Desktop web only. There is no mobile app.

### Installing packages

Ask the human before every npm installation, and wait for a yes. This covers `npm install`, `npm ci`, `npm update`, global installs, `npx` or `ng add` when they download a package, and the same actions in other package managers.

State the package and version, why it is needed, and whether it is a runtime or development dependency. An approval covers only the packages named in the request.

A hook stops the Claude roles from installing packages. They report the request, the main chat asks the human, and after a yes the main chat runs exactly the approved command. To run a tool that is already installed, use an npm script or `npx --no -- <tool>`.

## Data sources

The human provides the contract of each data source: the request, the response format and the meaning of the fields. The PO-agent does not call the APIs of data sources. If it was given no contract, or the contract does not cover something a story needs, it asks the human. Other agents and the main chat do not fill the gap for it.

The Architect-agent and FE-maker may explore the APIs with read-only requests, for example to check a format or save a fixture. Keep requests few, because sources can limit them. What they find is a technical fact, not a requirement: if it conflicts with the contract or the story, they report it.

Tests use saved fixtures and never call a live API.

## Roles

The human runs the factory from Claude Desktop with `homework/` as the workspace. Claude Code hosts the Claude roles as subagents. The Architect-agent starts FE-checker through the gate script, in a fresh context for each review. The external reviewer communicates with the factory only through files. Who or what it is, and how it runs, is out of scope for the factory.

| Role | Model / effort | Does | Must not |
| --- | --- | --- | --- |
| PO-agent | Opus 5.6 / High | Refines human intent, asks questions, writes and versions user stories | Write code, call the APIs of data sources |
| Architect-agent | Opus 5.6 / High | Sets architecture, plans, writes decision records, orchestrates implementation, writes review requests, commits approved changes | Mark its own work accepted, write or edit review answers, commit without a valid PASS, push |
| FE-maker | Sonnet 5.6 / Medium | Writes the tests first, then implements the Angular app | Edit stories, acceptance criteria, reviews, the gate script or its results |
| FE-checker | GPT Astra 6.3 / Medium | Reviews FE-maker's code and tests; its result is recorded in `reviews/` | Fix the code it reviews |
| External reviewer | Set outside the factory | Answers each review request with PASS or FAIL and comments | Change the code or the request |
| Human | n/a | Provides intent, approves stories, handles escalations, pushes | n/a |

Definitions:

- PO-agent, Architect-agent and FE-maker: `homework/.claude/agents/<role>.md`
- FE-checker: [roles/fe-checker.md](roles/fe-checker.md)

The main chat starts the PO-agent and the Architect-agent. The Architect-agent starts FE-maker and FE-checker. Subagents cannot talk to the human, so the main chat passes their questions and the human's answers on, word for word. It does not answer for the human or do a role's work itself. When starting a role, do not set a model or effort: that overrides the definition.

Each Claude role can change files only in its own folders. A hook enforces this for file tools, but not for shell commands. Do not use the shell to get around it. See [decision 0003](decisions/0003-role-definitions.md).

If a role's model is unavailable, stop and tell the human. Do not substitute another model.

## Workflow

1. **Intent.** The PO-agent turns the human's intent into one or more user stories and asks about anything unclear. The human approves a specific story hash.
2. **Plan.** The Architect-agent writes the OpenSpec change and any decision records. Every acceptance criterion maps to a check.
3. **Implement with TDD.** FE-maker works on one approved story at a time, following the TDD cycle below.
4. **Pre-review gate.** All static checks pass and all unit tests are green. On failure, return to step 3. FE-checker never starts on a red gate.
5. **Review.** FE-checker receives the story, the diff, the TDD evidence and the gate results, but not FE-maker's reasoning. Each finding needs a file, a line and a way to reproduce it. If FE-checker has any objection, return to step 3, and run the pre-review gate again before the next review.
6. **External review.** When FE-checker has no objections and the handoff gate passes, the Architect-agent writes a request file and waits up to 600 seconds for the answer file. The names, format and waiting rules are in [rules/review-handoff.md](rules/review-handoff.md).
   - **PASS:** go to step 7.
   - **FAIL:** reflect on every comment, then return to step 3. If FE-maker disagrees with a comment, it asks the Architect-agent first; if both disagree with it, escalate to the human.
   - **No valid answer in time:** stop and escalate to the human.
7. **Commit.** After a PASS for exactly this change, the Architect-agent commits to the `homework` branch: one branch for all work, one commit per story, with the story ID and hash in the message.
8. **Push.** The human reviews and pushes. Agents never push.

If a story changes after approval, its hash changes and the earlier approval no longer applies.

## TDD

FE-maker writes every test, always before the code it covers:

1. **Red.** Write a test for one acceptance criterion and run it. It must fail because the behaviour is missing, not because of a syntax, import or environment error.
2. **Green.** Write the least code that makes it pass.
3. **Refactor.** Clean up while all tests stay green.

Every acceptance criterion has at least one test that names its ID. Save each red run in `logs/tdd.md` with the criterion ID, the test, the test file's hash and the failure message.

A test that checks that something does *not* happen can pass at its first run, because nothing does it yet. Then break the code on purpose for one run, so that the test fails on its own assertion, and undo the change at once. Record that failure in `logs/tdd.md`, marked as a deliberate break with what was broken. It counts as the red run. It does not replace the red run of a test that can fail before the code exists. See [decision 0013](decisions/0013-red-runs-for-absence-tests-and-tab-screenshots.md).

The same applies to a test added later to guard behaviour that already exists, for example for a surviving mutant, an edge case or a review comment. It is allowed only if the criterion already has a test with a normal red run. Mark it in `logs/tdd.md` as a guard test. If the test catches a mutant that survived before, the recheck in `logs/mutation.md` is its red run: name the place of the mutant in `logs/tdd.md` and do not break the code by hand as well. The only exception is a new criterion that just writes down what the app already does: its first test may be a guard test too, and the entry says so.

Because the same agent writes the tests and the code, FE-checker must confirm that:

- each test really checks its criterion and would fail if the behaviour broke
- the red run was recorded before the implementation
- tests changed after their red run were not weakened, skipped or deleted to get a pass

An expected red run is not a failed attempt. It does not go in `logs/failures.md` or count towards escalation.

## Mutation testing

Stryker makes small changes (mutants) to the code and checks whether the unit tests notice. A mutant that survives points to behaviour the tests may not check.

- Run `node factory/scripts/mutation.mjs US-<number>` once the pre-review gate is green and before FE-checker starts. It mutates new files completely, and in existing files only the changed statements, because the rest was tested with its own story. It records the result in `logs/mutation.md`.
- If FE-maker then changes tests or code, run the pre-review gate again, then the same mutation command. If only tests changed, it checks just the surviving mutants again. If code changed, it does a full run. Do one such round for survivors; for those that still survive, note why.
- **It is not a gate.** A low score, a surviving mutant or a failed Stryker run does not block a change or count as a failed attempt. Keep Stryker's `thresholds.break` at `null`.
- FE-checker gets the result as extra evidence of test quality. For each surviving mutant, FE-maker either adds a test or notes in `logs/mutation.md` why none is needed.
- If Stryker could not run, the record says so instead of giving a score. The handoff gate does not require this record.

Stryker does not support Angular's Vitest setup directly, so it uses a workaround that can break with an Angular update. See [decision 0008](decisions/0008-angular-project-and-stryker.md).

## User stories

Stories live in `stories/US-<number>.md`. Each has an ID, the story, requirements, and acceptance criteria that can be verified by a test or an exact observation.

Version stories by the SHA-256 of their text. On any change, save the new text as `stories/versions/US-<number>_<hash, first 12 characters>.md`. Never overwrite or delete an old version. The human approves a full hash. The PO-agent records it as a row in `stories/approvals.md`: `| <date> | US-<number> | <full hash> | <the human's words> |`. The last row for a story counts.

## Gates

`node factory/scripts/gate.mjs`, run from `homework/`, decides both gates from exit codes and files, cheapest checks first. The Architect-agent runs the steps in this order:

| Step | Does |
| --- | --- |
| `pre-review US-001` | Runs ESLint, the type check and all unit tests. All must pass, and at least one test must run |
| `review US-001` | Starts FE-checker, only if the pre-review gate passed for exactly this change |
| `handoff US-001 --summary "<text>"` | Checks everything below, runs the build, and writes the review request |
| `wait US-001` | Waits up to 600 seconds for the answer and checks it |
| `commit US-001 --title "<text>"` | Commits, only with a valid PASS for exactly this change |

`hash` shows the changed files and the change hash; any role may use it. Exit code 0 means passed, 1 not passed, and 2 stop and ask the human.

The handoff gate passes only if:

- the human approved exactly this version of the story
- the pre-review gate passed, and the last FE-checker review has no objections, both for exactly this change
- every acceptance criterion is named in a test and in `logs/tdd.md`
- `logs/traceability.md` mentions the change hash (first 12 characters)
- a change to the UI has a screenshot of exactly this change
- no changed file has Windows line endings, because git would change them and with them the hash
- the build succeeds

An agent saying "done" does not change a story's status. A missing record or a check that did not run counts as a failure. The roles cannot change the script, its results in `gates/`, the requests or the FE-checker reviews.

## Hooks

Hooks check and record what the Claude roles do. Details, limits and setup are in [rules/hooks.md](rules/hooks.md).

- **Before a call:** the path guard, the command guard and the attempt limit can block it.
- **Before and after a call:** the action log records it in `logs/actions/`.

If a hook blocks a call, report it. Do not look for another way to do the same thing.

## Verification

- Verify UI changes with screenshots in addition to tests. Start the app with `npx --no -- ng serve` in `alerts-statistic/`, then run `node factory/scripts/screenshot.mjs US-<number> <name> http://localhost:4200/<path>`. It saves the image in `reviews/screenshots/`. To capture another tab, add `--tab "<label>"`: the script clicks the tab with exactly that label and fails if it is not selected afterwards. To show the result for a date, add `--date "<text>"`: the script types the text into the only input field and leaves the field. Look at the image, and take a new one when the code changes.
- An environment failure is not evidence that a check caught a defect. Record the two separately.

## Records

| What | Where | Must include |
| --- | --- | --- |
| Every decision | `decisions/` | Date, context, decision, consequences, author |
| Every failed run or test, except expected red runs | `logs/failures.md` | Date, story and hash, command, error, attempt number. The attempt counter writes failed checks; the Architect-agent adds other failures |
| Every review | `reviews/` | Date, scope, reviewer, model/effort, findings, resolution, change hash |
| Every review request and answer | `handoff/requests/`, `handoff/answers/` | See [rules/review-handoff.md](rules/review-handoff.md) |
| Every gate run | `gates/` | Written by the gate script |
| Every story approval | `stories/approvals.md` | Date, story, full hash, the human's words |
| Every red run | `logs/tdd.md` | Criterion ID, test, test file hash, failure message |
| Every mutation run | `logs/mutation.md` | Date, story and change hash, what was mutated, score, surviving mutants and what was done about them |
| Every tool call by a Claude role | `logs/actions/` | Written by a hook, never by hand; see [rules/hooks.md](rules/hooks.md). Kept on this computer, not in git |
| Tested code | `logs/traceability.md` | Method or class, its hash, test, hash of the change it implements |

Update affected docs in the same change as the decision behind them. Never put secrets in records.

## Escalation

After 5 failed attempts at the same task or test, stop and ask the human in the Claude Desktop chat. Give the task, what was tried and the last error. Every failed attempt counts, whichever agent made it. A pass sets the count back to zero; once it reaches 5, only the human can reset it.

Run checks only with `node factory/hooks/attempts.mjs run US-<number> <check>`, which counts the attempts. A hook stops the Architect-agent and FE-maker at the limit. What counts, and how the human's answer is recorded, is in [rules/escalation.md](rules/escalation.md).

Also stop and ask the human when a review request gets no valid answer within 600 seconds. This does not count as a failed attempt. Do the same when FE-maker and the Architect-agent both disagree with a review comment.

## Open items

The harness is complete. Still to do:

- Product requirements, including which statistical questions to answer
- The contract of the alerts API, which the human provides
