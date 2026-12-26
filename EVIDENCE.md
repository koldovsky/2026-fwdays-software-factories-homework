# Delivery Fab: evidence

One approved ticket in, one checked draft pull request out. Paths are in `delivery-fab/`.

## Refusal and acceptance by the same rules

| Run | Version | Verdict | Why |
| --- | --- | --- | --- |
| 51771484242, attempt 1 | 27e76b6, planted bug | REJECTED | public tests pass, hidden tests fail: a later repeat makes a second request |
| 51771484242, attempt 2 | 3f5f4a9 | ACCEPTED | hidden 7/7, user story 2/2, AI review |
| 51842794076, real AI | 8c8d836 | ACCEPTED | Request Inbox, ticket AGE-105, US$0.154 |
| 51942186392 | planted bug, second app | REJECTED | hidden tests, both attempts |
| 51944489795, real AI | 548e621 | ACCEPTED | dashboard fix, ticket AGE-107, hidden 4/4, US$0.148 |
| 51955444410 | stop switch on | NOT_PROVEN | approval and both attempts skipped, no pull request |
| 51693489439 | planted case bug | REJECTED | all tests passed; the AI reviewer found and reproduced it |

Runs 51771484242, 51942186392 and 51693489439 are test runs: a fixture replaced the builder. The reviewer was real in 51771484242, 51842794076, 51944489795 and 51693489439.

Full run records: `evidence/` (runs 51771484242 and 51944489795). Video times: A 0:13 and 0:29, B 0:56, C 1:17, D 1:48, E 2:23, F 2:59.

## Repeat the check without keys

Copy `delivery-fab/` to a new folder. Node.js 22.

    git init && git add -A && git commit -m start
    npm ci && npm test && npm run drill

The drill accepts the good version and rejects three planted defects. It accepts a fourth one on purpose: only the AI review finds it.

## Where each control is

| Control | File | Negative test |
| --- | --- | --- |
| Approval by hash of ticket and spec | factory/gate.ts | factory/test/gate.test.ts |
| Checks, hidden tests | factory/check.ts | factory/test/check.test.ts |
| Independent review | factory/review.ts | factory/test/review.test.ts |
| Verdict, release check | factory/report.ts | factory/test/report.test.ts |
| Limits, stop switch, rights | .github/workflows/ | |

## Economics

Two accepted changes. Model cost, all paid runs in the list and one earlier rehearsal: about US$0.67, or US$0.34 for one accepted change. CI minutes and the cost to build the factory are not counted.

## Not proven or not done

- The release check is a step that a person runs. It does not lock the merge.
- Checked code is not isolated from the checker. The network is not restricted.
- The real builder never needed the second attempt. Retry was seen with fixtures only.
- Resume after an interrupted run and rollback were not rehearsed.
- The hidden test cases are not published.
