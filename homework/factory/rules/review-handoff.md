# Review handoff

After FE-checker has no objections and the build succeeds, the change goes to an external reviewer through files. The factory writes a request, and the reviewer writes an answer. Who or what the reviewer is, and how it runs, is out of scope for the factory. No factory agent writes or edits an answer.

`factory/scripts/gate.mjs` carries out these rules: `handoff` writes the request, `wait` waits for the answer and checks it, and `commit` commits after a PASS. This file is the reference for the reviewer and for changes to the script.

## Folders and names

| Folder (in `factory/`) | Written by | Contents |
| --- | --- | --- |
| `handoff/requests/` | Gate script, run by the Architect-agent | Changes pending review |
| `handoff/answers/` | External reviewer | PASS or FAIL for each request |

A request and its answer have the same file name:

`US-<number>_r<round>_<change hash, first 12 characters>.json`

For example, `US-001_r1_3f9a1c2b7d4e.json`. The round starts at 1 and goes up by one with each new request for the same story. Files are never overwritten or deleted: they are part of the review record.

Write each file under a temporary name ending in `.tmp`, then rename it, so that the other side never reads a half-written file. Ignore `.tmp` files.

## Change hash

The change hash identifies the exact code under review:

1. List every file added, modified or deleted under `alerts-statistic/` since the base commit, leaving out files ignored by git. The base commit is the current commit of the `homework` branch.
2. Write one line per file as `<sha256 of the file> <path>`, using `deleted` in place of the hash for a deleted file. Paths are relative to `homework/` and use `/`.
3. Sort the lines by path in byte order, end each with a line feed, and take the SHA-256 of the resulting UTF-8 text.

## Request

```json
{
  "schemaVersion": 1,
  "id": "US-001_r1_3f9a1c2b7d4e",
  "status": "PENDING_REVIEW",
  "createdAt": "2026-12-25T18:30:00+02:00",
  "story": {
    "id": "US-001",
    "path": "factory/stories/US-001.md",
    "sha256": "<full story hash>"
  },
  "change": {
    "sha256": "<full change hash>",
    "baseCommit": "<full commit SHA>",
    "summary": "<what changed, in one or two sentences>",
    "files": [
      { "path": "alerts-statistic/src/app/example.ts", "status": "modified", "sha256": "<file hash>" }
    ]
  },
  "checks": [
    { "name": "eslint", "command": "<command>", "exitCode": 0 },
    { "name": "typecheck", "command": "<command>", "exitCode": 0 },
    { "name": "unit-tests", "command": "<command>", "exitCode": 0, "passed": 12, "failed": 0, "skipped": 0 },
    { "name": "build", "command": "<command>", "exitCode": 0 }
  ],
  "evidence": {
    "feCheckerReview": "factory/reviews/fe-checker/<file>",
    "tddLog": "factory/logs/tdd.md",
    "screenshots": []
  },
  "previousRequest": null
}
```

- File `status` is `added`, `modified` or `deleted`. A deleted file has `null` as its `sha256`.
- `summary` says what changed. It does not argue that the change is correct.
- From round 2, `previousRequest` holds the ID of the previous request.
- If the human lets the factory send a new request although the previous one got no answer, `resend` holds the human's words.

## Answer

```json
{
  "schemaVersion": 1,
  "requestId": "US-001_r1_3f9a1c2b7d4e",
  "storySha256": "<copied from the request>",
  "changeSha256": "<copied from the request>",
  "verdict": "FAIL",
  "reviewer": "<person or agent>",
  "model": "<model and effort, or null for a person>",
  "answeredAt": "2026-12-25T18:32:00+02:00",
  "comments": [
    {
      "id": "C1",
      "file": "alerts-statistic/src/app/example.ts",
      "line": 42,
      "problem": "<what is wrong>",
      "reproduce": "<how to see it>"
    }
  ]
}
```

- `verdict` is exactly `PASS` or `FAIL`.
- `FAIL` needs at least one comment. `PASS` may have an empty list.
- `file` and `line` are `null` when a comment is not about one place in the code.

An answer is valid only if it follows this format, its name matches the request, and both hashes equal those in the request.

## Waiting

Wait at most **600 seconds** from the moment the request file appears, checking about every 5 seconds. If the tool that runs `wait` stops it earlier, run the same command again: the time counts from the request, so it does not start over.

| What happens | What to do |
| --- | --- |
| Valid `PASS` | Recalculate the change hash. If it still matches, go to the next step. If not, the answer no longer applies: run the gates again and send a new request. |
| Valid `FAIL` | Follow "After a FAIL" below. |
| No answer after 600 seconds | Stop and escalate to the human. |
| Invalid answer | Stop and escalate to the human. Do not guess the verdict or repair the file. |

Do not change the code while waiting. If an answer arrives after the escalation, show it to the human and let them decide.

## After a FAIL

1. FE-maker reflects on every comment before changing any code: is it right, what caused it, and why did the tests and FE-checker miss it?
2. If FE-maker disagrees with a comment, it asks the Architect-agent first and gives its evidence:
   - The Architect-agent agrees with the comment: FE-maker fixes it.
   - The Architect-agent also disagrees with the comment: stop and escalate to the human with the comment and both arguments.
3. Record each comment in `reviews/` with the reflection, any disagreement and the resolution.
4. For each fix, start with a failing test that shows the problem, where a test can show it.
5. If the same kind of problem could come back, propose a rule.
6. Go back through the pre-review gate, FE-checker and the handoff gate, then send a new request with the next round number.

Each `FAIL` counts as one failed attempt at the story; see [escalation.md](escalation.md). The hook counts it from the answer file. The Architect-agent logs it in `logs/failures.md`.
