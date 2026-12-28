# Task Card: Ticket Matcher

## 1. ID, owner, version
- ID: TM-001. Owner: the homework author (me). Base commit: 6dbfbfc.
- Requirement version: the SHA-256 of `domain/task.md`.

## 2. Who sees what change
- Support agents see a suggested similar resolved ticket (or "no match") for a new message.
- Reviewers see the changed code and the test results in the pull request.

## 3. What stays unchanged and what is forbidden
- Unchanged: the JSON input and output shape, and rules R1 to R4 in `domain/task.md`.
- Forbidden: network calls, new npm packages, real data, editing any other file (during the agent run).
- The agent changes only `domain/src/matcher.mjs`. Allowed root files: `task.md`, `factory-assessment.md` and one line in `.gitignore`.

## 4. Public example and edge case for the checker
- Example: message "BIL login fails", glossary {"BIL": "billing app"}, ticket T-1 resolved "Billing app login error" -> {"ticket_id": "T-1"}.
- Edge case: two resolved tickets with the same score 2 -> the first one in the list is returned.

## 5. Criterion -> command -> artifact -> owner
- Matches scenarios R1.1 to R4.1 -> node factory/factory.mjs check domain --candidate <file> -> a report in factory/runs/ -> the homework author.
- Output is always valid JSON -> the same check command (unparsable output is NOT_EARNED) -> the report in factory/runs/ -> the homework author.

## 6. How to get a refusal on a known bug
- Known bug: the glossary is ignored (breaks R2 and R4 in the hidden cases). The broken `bad.mjs` must be REJECTED.
- The report must name scenarios R2.1 and R4.1 as the failed scenarios.

## 7. Limits and hand-off to a human
- Limits: English only, exact word match, titles only, no fuzzy matching.
- At most 2 agent attempts, then hand over to a human.
- Also hand over if a rule is unclear or the spec and a test disagree.

## 8. What counts as one accepted change
- One `matcher.mjs`, identified by its SHA-256, that the checker marks ACCEPTED on the public and hidden cases.

## 9. Who approves, accepts, releases, rolls back
- I approve, accept and release as one person; approve and release only simulate separate people.
- A release is for one SHA only. Rollback: put back the previous accepted `matcher.mjs` saved in `factory/runs/`.

## 10. Data
- All names, tickets, messages and glossary entries are invented. No real data, real companies or secrets are used.
