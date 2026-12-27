# Mutation runs

## US-001, change 6a3941155f1f

- **Date:** 2026-12-25T21:27:21.658Z
- **Story hash:** da9886c5182edc7c642e75adb0f581715290784391610e72d0a474ee262c31bb
- **Change hash:** 6a3941155f1f9c70dde719b05e6f8a72d3c1f918ccee5ccd9f4f707f6fc822e2
- **Files:** src/app/app.ts, src/app/questions.ts
- **Score:** 69.7% (23 of 33 mutants caught)
- **Not usable:** 0

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/questions.ts:8 | StringLiteral: `""` | Survived | No test added: nothing in US-001 uses the ids. They were removed, and `QUESTIONS` is now a list of labels |
| alerts-statistic/src/app/questions.ts:9 | StringLiteral: `""` | Survived | No test added: nothing in US-001 uses the ids. They were removed, and `QUESTIONS` is now a list of labels |
| alerts-statistic/src/app/questions.ts:10 | StringLiteral: `""` | Survived | No test added: nothing in US-001 uses the ids. They were removed, and `QUESTIONS` is now a list of labels |
| alerts-statistic/src/app/questions.ts:11 | StringLiteral: `""` | Survived | No test added: nothing in US-001 uses the ids. They were removed, and `QUESTIONS` is now a list of labels |
| alerts-statistic/src/app/questions.ts:12 | StringLiteral: `""` | Survived | No test added: nothing in US-001 uses the ids. They were removed, and `QUESTIONS` is now a list of labels |
| alerts-statistic/src/app/questions.ts:13 | StringLiteral: `""` | Survived | No test added: nothing in US-001 uses the ids. They were removed, and `QUESTIONS` is now a list of labels |
| alerts-statistic/src/app/questions.ts:14 | StringLiteral: `""` | Survived | No test added: nothing in US-001 uses the ids. They were removed, and `QUESTIONS` is now a list of labels |
| alerts-statistic/src/app/questions.ts:15 | StringLiteral: `""` | Survived | No test added: nothing in US-001 uses the ids. They were removed, and `QUESTIONS` is now a list of labels |
| alerts-statistic/src/app/questions.ts:16 | StringLiteral: `""` | Survived | No test added: nothing in US-001 uses the ids. They were removed, and `QUESTIONS` is now a list of labels |
| alerts-statistic/src/app/questions.ts:17 | StringLiteral: `""` | Survived | No test added: nothing in US-001 uses the ids. They were removed, and `QUESTIONS` is now a list of labels |

## US-001, change c6f8c92c910d

- **Date:** 2026-12-25T21:31:17.330Z
- **Story hash:** da9886c5182edc7c642e75adb0f581715290784391610e72d0a474ee262c31bb
- **Change hash:** c6f8c92c910d3620b0374d001d67effdbfbf66c90f556c3b6701c96a7fe1946a
- **Files:** src/app/app.ts, src/app/questions.ts
- **Score:** 100.0% (13 of 13 mutants caught)
- **Not usable:** 0

## US-001, change 9b760bab880f

- **Date:** 2026-12-25T21:39:41.479Z
- **Story hash:** da9886c5182edc7c642e75adb0f581715290784391610e72d0a474ee262c31bb
- **Change hash:** 9b760bab880f2aec567c451d30b2d02c8bdc2b95f0d9cd50b8f04de5419bfa1a
- **Files:** src/app/app.ts, src/app/questions.ts
- **Score:** 100.0% (13 of 13 mutants caught)
- **Not usable:** 0

## US-002, change d7f6b7f590ad

- **Date:** 2026-12-26T14:43:46.477Z
- **Story hash:** 674c231cb316f93f3d69a0c5c93724def03ded6800bbab2a64459854b00d5316
- **Change hash:** d7f6b7f590ad95f70cad861b1140e4fbe5bd27429fceb3478bb0cf64b6885ca3
- **Files:** src/app/alert-history.ts, src/app/alerts.ts, src/app/app.ts, src/app/kyiv-time.ts
- **Score:** 91.8% (134 of 146 mutants caught)
- **Not usable:** 9

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/alert-history.ts:11 | ArrayDeclaration: `["Stryker was here"]` | Survived | Test added: `US-002-AC3: gives its caller no alerts before the answer, nor after a failure` |
| alerts-statistic/src/app/alert-history.ts:9 | StringLiteral: `""` | Survived | None needed: `App` calls `load()` in its constructor, which sets `loading` before anything reads the state, so the initial value is never seen. An empty text is also not one of the three states, so it would not pass the type check (not tried) |
| alerts-statistic/src/app/alert-history.ts:29 | StringLiteral: `""` | Survived | Test added: `US-002-AC1: tells its caller that it is loading, and then that it has loaded` |
| alerts-statistic/src/app/alerts.ts:26 | ConditionalExpression: `true` | Survived | None needed: the same result. `isObject` only decides between two ways of throwing. A value that now gets through is null, undefined or not an object: reading it either throws a TypeError or gives no fields, which fails the checks that follow. Loading fails either way |
| alerts-statistic/src/app/alerts.ts:26 | LogicalOperator: `typeof value === 'object' \|\| value !== null` | Survived | None needed: the same result. `isObject` only decides between two ways of throwing. A value that now gets through is null, undefined or not an object: reading it either throws a TypeError or gives no fields, which fails the checks that follow. Loading fails either way |
| alerts-statistic/src/app/alerts.ts:26 | ConditionalExpression: `true` | Survived | None needed: the same result. `isObject` only decides between two ways of throwing. A value that now gets through is null, undefined or not an object: reading it either throws a TypeError or gives no fields, which fails the checks that follow. Loading fails either way |
| alerts-statistic/src/app/alerts.ts:26 | ConditionalExpression: `true` | Survived | None needed: the same result. `isObject` only decides between two ways of throwing. A value that now gets through is null, undefined or not an object: reading it either throws a TypeError or gives no fields, which fails the checks that follow. Loading fails either way |
| alerts-statistic/src/app/alerts.ts:29 | ConditionalExpression: `true` | Survived | None needed: the same result. The condition only decides between two ways of throwing. A value that now gets through is null, undefined or not an object: reading it either throws a TypeError or gives no fields, which fails the checks that follow. Loading fails either way |
| alerts-statistic/src/app/alerts.ts:35 | ConditionalExpression: `true` | Survived | None needed: the same result. `created_at` comes from JSON. If it is not a text, `toMoment` calls `split`, which no such value has, so it throws and loading fails as before |
| alerts-statistic/src/app/alerts.ts:40 | StringLiteral: `""` | Survived | None needed: the text of the thrown error is never shown or logged. The service only takes note that loading failed, so the user and the caller see the same with an empty text. It is kept to explain the throw to a developer |
| alerts-statistic/src/app/alerts.ts:48 | StringLiteral: `""` | Survived | None needed: the text of the thrown error is never shown or logged. The service only takes note that loading failed, so the user and the caller see the same with an empty text. It is kept to explain the throw to a developer |
| alerts-statistic/src/app/kyiv-time.ts:58 | StringLiteral: ```` | Survived | None needed: the text of the thrown error is never shown or logged. The service only takes note that loading failed, so the user and the caller see the same with an empty text. It is kept to explain the throw to a developer |

## US-002, change 710ad824c8ec

- **Date:** 2026-12-26T14:50:55.151Z
- **Story hash:** 674c231cb316f93f3d69a0c5c93724def03ded6800bbab2a64459854b00d5316
- **Change hash:** 710ad824c8ec640704799de7c29d619e235b5dcd60369803893c2975a76a9583
- **Files:** src/app/alert-history.ts, src/app/alerts.ts, src/app/app.ts, src/app/kyiv-time.ts
- **Score:** 93.2% (136 of 146 mutants caught)
- **Not usable:** 9

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/alert-history.ts:9 | StringLiteral: `""` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:26 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:26 | LogicalOperator: `typeof value === 'object' \|\| value !== null` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:26 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:26 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:29 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:35 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:40 | StringLiteral: `""` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:48 | StringLiteral: `""` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/kyiv-time.ts:58 | StringLiteral: ```` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |

## US-002, change 3a7c1da92f67

- **Date:** 2026-12-26T15:02:58.672Z
- **Story hash:** 674c231cb316f93f3d69a0c5c93724def03ded6800bbab2a64459854b00d5316
- **Change hash:** 3a7c1da92f67c167e7d2c0ea1108f67681580d028a2fac7e3ea15ae86c0b5cbf
- **Files:** src/app/alert-history.ts, src/app/alerts.ts, src/app/app.ts, src/app/kyiv-time.ts
- **Score:** 92.7% (139 of 150 mutants caught)
- **Not usable:** 9

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/alert-history.ts:9 | StringLiteral: `""` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:26 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:26 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:26 | LogicalOperator: `typeof value === 'object' \|\| value !== null` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:26 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:29 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:35 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:40 | StringLiteral: `""` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/alerts.ts:48 | StringLiteral: `""` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |
| alerts-statistic/src/app/kyiv-time.ts:47 | StringLiteral: `""` | Survived | None needed (Architect-agent): the text of the thrown error is never shown or logged, the same reason as for the other error texts in change d7f6b7f590ad |
| alerts-statistic/src/app/kyiv-time.ts:60 | StringLiteral: ```` | Survived | None needed: the same mutant as in change d7f6b7f590ad, where FE-maker gives the reason |

## US-002, change 6d0d83cf0c85

- **Date:** 2026-12-26T15:41:38.133Z
- **Story hash:** 435282697066135aa8a872e47460c3ae926f88796da29000dcbecee372ce9174
- **Change hash:** 6d0d83cf0c85d14a9e69c5c5eea2c1d8fec24dac440e6d5883ca1ce66be3a026
- **Files:** src/app/alert-history.ts, src/app/alerts.ts, src/app/app.ts, src/app/kyiv-time.ts
- **Score:** 92.7% (139 of 150 mutants caught)
- **Not usable:** 9

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/alert-history.ts:9 | StringLiteral: `""` | Survived | None needed: the same mutant as in change 3a7c1da92f67, with the same app code; see the reason there |
| alerts-statistic/src/app/alerts.ts:26 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change 3a7c1da92f67, with the same app code; see the reason there |
| alerts-statistic/src/app/alerts.ts:26 | LogicalOperator: `typeof value === 'object' \|\| value !== null` | Survived | None needed: the same mutant as in change 3a7c1da92f67, with the same app code; see the reason there |
| alerts-statistic/src/app/alerts.ts:26 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change 3a7c1da92f67, with the same app code; see the reason there |
| alerts-statistic/src/app/alerts.ts:26 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change 3a7c1da92f67, with the same app code; see the reason there |
| alerts-statistic/src/app/alerts.ts:29 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change 3a7c1da92f67, with the same app code; see the reason there |
| alerts-statistic/src/app/alerts.ts:35 | ConditionalExpression: `true` | Survived | None needed: the same mutant as in change 3a7c1da92f67, with the same app code; see the reason there |
| alerts-statistic/src/app/alerts.ts:40 | StringLiteral: `""` | Survived | None needed: the same mutant as in change 3a7c1da92f67, with the same app code; see the reason there |
| alerts-statistic/src/app/alerts.ts:48 | StringLiteral: `""` | Survived | None needed: the same mutant as in change 3a7c1da92f67, with the same app code; see the reason there |
| alerts-statistic/src/app/kyiv-time.ts:47 | StringLiteral: `""` | Survived | None needed: the same mutant as in change 3a7c1da92f67, with the same app code; see the reason there |
| alerts-statistic/src/app/kyiv-time.ts:60 | StringLiteral: ```` | Survived | None needed: the same mutant as in change 3a7c1da92f67, with the same app code; see the reason there |

## US-003, change d9507d973bec

- **Date:** 2026-12-26T16:17:56.417Z
- **Story hash:** ee632a4ca303bda5017db8fe2952dd15c58c50a1f7ae0b6134e060e316417472
- **Change hash:** d9507d973becd8e820906fda780e5153855fc37f50f449627b615ea188fe89ed
- **Files:** src/app/alert-history.ts, src/app/app.ts, src/app/days.ts, src/app/format.ts, src/app/kyiv-time.ts, src/app/questions.ts, src/app/ranking.ts, src/app/worst-day.ts, src/app/worst-days.ts
- **Result:** Stryker could not run (exit code 1). 18:18:09 (20032) ERROR Stryker Unexpected error occurred while running Stryker ExecaError: Command failed with exit code 1: npx --no -- ng test --dump-virtual-files "--watch=false" X [ERROR] TS2322: Type 'string[] | ({ label?: undefined; value?: undefined; } | { label: string; value: string; } | undefined)[] | undefined' is not assignable to type 'readonly Ranked[]'.\r at getFinalError (file:///D:/Education/External/AI/SoftwareFactories/2026-fwdays-software-factories-homework/homework/alerts-sta

## US-003, change 5d8cb6111321

- **Date:** 2026-12-26T16:19:41.412Z
- **Story hash:** ee632a4ca303bda5017db8fe2952dd15c58c50a1f7ae0b6134e060e316417472
- **Change hash:** 5d8cb6111321fee9377bcdd7ebf155ee3346b8b8b81575b10dd66fc77c598232
- **Files:** src/app/alert-history.ts, src/app/app.ts, src/app/days.ts, src/app/format.ts, src/app/kyiv-time.ts, src/app/questions.ts, src/app/ranking.ts, src/app/worst-day.ts, src/app/worst-days.ts
- **Score:** 89.4% (161 of 180 mutants caught)
- **Not usable:** 9

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/worst-day.ts:16 | ArrayDeclaration: `["Stryker was here"]` | NoCoverage | None needed: the line is not reached. The component is shown only when the history is loaded, and the service sets the complete days before that state. The line is there for the type, which allows no days |
| alerts-statistic/src/app/worst-day.ts:16 | ConditionalExpression: `false` | Survived | None needed: the line is not reached. The component is shown only when the history is loaded, and the service sets the complete days before that state. The line is there for the type, which allows no days |
| alerts-statistic/src/app/alert-history.ts:10 | StringLiteral: `""` | Survived | None needed: the same mutant as `alert-history.ts:9` in US-002 change d7f6b7f590ad, where FE-maker gives the reason (the line moved down by one) |
| alerts-statistic/src/app/days.ts:22 | EqualityOperator: `at.kyiv <= found` | Survived | None needed: the same result. The two differ only for equal texts, and then both give the same text |
| alerts-statistic/src/app/days.ts:22 | ConditionalExpression: `false` | Survived | Test added: `US-003-AC1: lists the rows of the example from records listed from newest to oldest` (and `in a mixed order`) |
| alerts-statistic/src/app/days.ts:26 | MethodExpression: `earliest` | Survived | Test added: `US-003-AC1: counts from the day after an earliest record at 23:30 in Kyiv` (and `at 00:30`). Caught on a computer in America/New_York and in Europe/Kyiv; in UTC the mutant gives the same day |
| alerts-statistic/src/app/days.ts:39 | ArrayDeclaration: `["Stryker was here"]` | Survived | None needed: the same totals. The added entry has no day, and `undefined` is never within the complete days, so it is left out |
| alerts-statistic/src/app/days.ts:43 | EqualityOperator: `day <= lastDay` | Survived | None needed: the same totals. The loop then also cuts the last day at its following midnight: one part up to that midnight and one negative part back to the end, which add up to the same. It only costs a midnight calculation |
| alerts-statistic/src/app/format.ts:2 | StringLiteral: `""` | Survived | Test added: `US-003-AC1: names the months ... in the dates` (4 cases, all 12 months) |
| alerts-statistic/src/app/format.ts:3 | StringLiteral: `""` | Survived | Test added: `US-003-AC1: names the months ... in the dates` (4 cases, all 12 months) |
| alerts-statistic/src/app/format.ts:7 | StringLiteral: `""` | Survived | Test added: `US-003-AC1: names the months ... in the dates` (4 cases, all 12 months) |
| alerts-statistic/src/app/format.ts:8 | StringLiteral: `""` | Survived | Test added: `US-003-AC1: names the months ... in the dates` (4 cases, all 12 months) |
| alerts-statistic/src/app/format.ts:9 | StringLiteral: `""` | Survived | Test added: `US-003-AC1: names the months ... in the dates` (4 cases, all 12 months) |
| alerts-statistic/src/app/format.ts:10 | StringLiteral: `""` | Survived | Test added: `US-003-AC1: names the months ... in the dates` (4 cases, all 12 months) |
| alerts-statistic/src/app/format.ts:12 | StringLiteral: `""` | Survived | Test added: `US-003-AC1: names the months ... in the dates` (4 cases, all 12 months) |
| alerts-statistic/src/app/format.ts:13 | StringLiteral: `""` | Survived | Test added: `US-003-AC1: names the months ... in the dates` (4 cases, all 12 months) |
| alerts-statistic/src/app/kyiv-time.ts:41 | MethodExpression: `new Date(kyivTime(instant)).toISOString()` | Survived | None needed: the same day. The only caller passes the text to `addDays`, which reads the full ISO text too and cuts it to the date after subtracting a day |
| alerts-statistic/src/app/kyiv-time.ts:52 | StringLiteral: `""` | Survived | None needed: the text of the thrown error is never shown or logged, the same reason as in US-002 change d7f6b7f590ad |
| alerts-statistic/src/app/kyiv-time.ts:65 | StringLiteral: ```` | Survived | None needed: the text of the thrown error is never shown or logged, the same reason as in US-002 change d7f6b7f590ad |

## US-003, change c81fcf51793b

- **Date:** 2026-12-26T16:28:42.924Z
- **Story hash:** ee632a4ca303bda5017db8fe2952dd15c58c50a1f7ae0b6134e060e316417472
- **Change hash:** c81fcf51793b3bd4e7cf1cc0bd03f26fc9cde5a2c4c02d05f16092be0a6c1c55
- **Files:** src/app/alert-history.ts, src/app/app.ts, src/app/days.ts, src/app/format.ts, src/app/kyiv-time.ts, src/app/questions.ts, src/app/ranking.ts, src/app/worst-day.ts, src/app/worst-days.ts
- **Score:** 95.0% (171 of 180 mutants caught)
- **Not usable:** 9

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/worst-day.ts:16 | ArrayDeclaration: `["Stryker was here"]` | NoCoverage | None needed: the same mutant as in change 5d8cb6111321, with the same app code; see the reason there |
| alerts-statistic/src/app/worst-day.ts:16 | ConditionalExpression: `false` | Survived | None needed: the same mutant as in change 5d8cb6111321, with the same app code; see the reason there |
| alerts-statistic/src/app/alert-history.ts:10 | StringLiteral: `""` | Survived | None needed: the same mutant as in change 5d8cb6111321, with the same app code; see the reason there |
| alerts-statistic/src/app/days.ts:22 | EqualityOperator: `at.kyiv <= found` | Survived | None needed: the same mutant as in change 5d8cb6111321, with the same app code; see the reason there |
| alerts-statistic/src/app/days.ts:39 | ArrayDeclaration: `["Stryker was here"]` | Survived | None needed: the same mutant as in change 5d8cb6111321, with the same app code; see the reason there |
| alerts-statistic/src/app/days.ts:43 | EqualityOperator: `day <= lastDay` | Survived | None needed: the same mutant as in change 5d8cb6111321, with the same app code; see the reason there |
| alerts-statistic/src/app/kyiv-time.ts:41 | MethodExpression: `new Date(kyivTime(instant)).toISOString()` | Survived | None needed: the same mutant as in change 5d8cb6111321, with the same app code; see the reason there |
| alerts-statistic/src/app/kyiv-time.ts:52 | StringLiteral: `""` | Survived | None needed: the same mutant as in change 5d8cb6111321, with the same app code; see the reason there |
| alerts-statistic/src/app/kyiv-time.ts:65 | StringLiteral: ```` | Survived | None needed: the same mutant as in change 5d8cb6111321, with the same app code; see the reason there |

## US-003, change b1b52ab14d0b

- **Date:** 2026-12-26T18:55:21.839Z
- **Story hash:** ee632a4ca303bda5017db8fe2952dd15c58c50a1f7ae0b6134e060e316417472
- **Change hash:** b1b52ab14d0bf0df60ee1dc24383293b2630e36b6e60861aaee5ea222735ff8c
- **Files:** src/app/alert-history.ts, src/app/app.ts, src/app/days.ts, src/app/format.ts, src/app/kyiv-time.ts, src/app/questions.ts, src/app/ranking.ts, src/app/worst-day.ts, src/app/worst-days.ts
- **Score:** 95.0% (171 of 180 mutants caught)
- **Not usable:** 9

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/worst-day.ts:16 | ArrayDeclaration: `["Stryker was here"]` | NoCoverage | None needed: the same mutant as in change 5d8cb6111321, on an unchanged line; see the reason there |
| alerts-statistic/src/app/worst-day.ts:16 | ConditionalExpression: `false` | Survived | None needed: the same mutant as in change 5d8cb6111321, on an unchanged line; see the reason there |
| alerts-statistic/src/app/alert-history.ts:10 | StringLiteral: `""` | Survived | None needed: the same mutant as in change 5d8cb6111321, on an unchanged line; see the reason there |
| alerts-statistic/src/app/days.ts:22 | EqualityOperator: `at.kyiv <= found` | Survived | None needed: the same mutant as in change 5d8cb6111321, on an unchanged line; see the reason there |
| alerts-statistic/src/app/days.ts:39 | ArrayDeclaration: `["Stryker was here"]` | Survived | None needed: the same mutant as in change 5d8cb6111321, on an unchanged line; see the reason there |
| alerts-statistic/src/app/days.ts:43 | EqualityOperator: `day <= lastDay` | Survived | None needed: the same mutant as in change 5d8cb6111321, on an unchanged line; see the reason there |
| alerts-statistic/src/app/kyiv-time.ts:41 | MethodExpression: `new Date(kyivTime(instant)).toISOString()` | Survived | None needed: the same mutant as in change 5d8cb6111321, on an unchanged line; see the reason there |
| alerts-statistic/src/app/kyiv-time.ts:52 | StringLiteral: `""` | Survived | None needed: the same mutant as in change 5d8cb6111321, on an unchanged line; see the reason there |
| alerts-statistic/src/app/kyiv-time.ts:65 | StringLiteral: ```` | Survived | None needed: the same mutant as in change 5d8cb6111321, on an unchanged line; see the reason there |

## US-004, change 05bb15226ce9

- **Date:** 2026-12-26T19:19:53.119Z
- **Story hash:** 8749e4fd7498717b8fac192b6e0c6b63bf918251ad277695851627074e8ad187
- **Change hash:** 05bb15226ce9db78e9a38ef346015959dfa11e22dd57b59c07c56809d4d916ef
- **Files:** src/app/app.ts, src/app/days.ts, src/app/longest-alert.ts, src/app/longest-alerts.ts, src/app/questions.ts, src/app/worst-days.ts
- **Score:** 93.3% (97 of 104 mutants caught)
- **Not usable:** 0

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/longest-alert.ts:16 | ArrayDeclaration: `["Stryker was here"]` | NoCoverage | None needed: the line is not reached. `LongestAlert` is shown only when the history is loaded, and the service sets the complete days before that state. The line is there for the type, which allows no days. The same case as `worst-day.ts:16` in change 5d8cb6111321 |
| alerts-statistic/src/app/longest-alert.ts:16 | ConditionalExpression: `false` | Survived | None needed: the line is not reached. `LongestAlert` is shown only when the history is loaded, and the service sets the complete days before that state. The line is there for the type, which allows no days. The same case as `worst-day.ts:16` in change 5d8cb6111321 |
| alerts-statistic/src/app/days.ts:22 | EqualityOperator: `at.kyiv <= found` | Survived | None needed: the same mutant as in change 5d8cb6111321, on an unchanged line; see the reason there |
| alerts-statistic/src/app/days.ts:47 | ArrayDeclaration: `["Stryker was here"]` | Survived | None needed: the same mutant as `days.ts:39` in change 5d8cb6111321; the line moved down. `partsByDay` is still used only by `worstDays`, which leaves out an entry without a day |
| alerts-statistic/src/app/days.ts:51 | EqualityOperator: `day <= lastDay` | Survived | None needed: the same mutant as `days.ts:43` in change 5d8cb6111321; the line moved down. The extra parts of `partsByDay` still add up to the same total in `worstDays`, its only user |
| alerts-statistic/src/app/longest-alerts.ts:12 | ConditionalExpression: `false` | Survived | Guard test added: `US-004-AC4: does not list a day whose only alert has not ended, when there is room for it` (the mutant replaced `durationMs === null`) |
| alerts-statistic/src/app/longest-alerts.ts:12 | EqualityOperator: `day <= days.first` | Survived | Guard test added: `US-004-AC1: counts an alert that started on the first complete day` |

## US-004, change 8faaab0e606f

- **Date:** 2026-12-26T19:24:55.818Z
- **Story hash:** 8749e4fd7498717b8fac192b6e0c6b63bf918251ad277695851627074e8ad187
- **Change hash:** 8faaab0e606fd32360c0f5d0d9c6fb1024cdcb4e4d5b9abea22446a019e82133
- **Files:** src/app/app.ts, src/app/days.ts, src/app/longest-alert.ts, src/app/longest-alerts.ts, src/app/questions.ts, src/app/worst-days.ts
- **Score:** 95.2% (99 of 104 mutants caught)
- **Not usable:** 0

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/longest-alert.ts:16 | ArrayDeclaration: `["Stryker was here"]` | NoCoverage | None needed: the same mutant as in change 05bb15226ce9, with the same app code; see the reason there |
| alerts-statistic/src/app/longest-alert.ts:16 | ConditionalExpression: `false` | Survived | None needed: the same mutant as in change 05bb15226ce9, with the same app code; see the reason there |
| alerts-statistic/src/app/days.ts:22 | EqualityOperator: `at.kyiv <= found` | Survived | None needed: the same mutant as in change 05bb15226ce9, with the same app code; see the reason there |
| alerts-statistic/src/app/days.ts:47 | ArrayDeclaration: `["Stryker was here"]` | Survived | None needed: the same mutant as in change 05bb15226ce9, with the same app code; see the reason there |
| alerts-statistic/src/app/days.ts:51 | EqualityOperator: `day <= lastDay` | Survived | None needed: the same mutant as in change 05bb15226ce9, with the same app code; see the reason there |

## US-005, change 600985d1c6e6

- **Date:** 2026-12-26T19:50:37.844Z
- **Story hash:** 259d4269d177672bbedbfa1961ad87d856d347f08bd916fc9994b72174d1231a
- **Change hash:** 600985d1c6e6e68caf432539800899f94f606a380321dea65cac29b0bd55299c
- **Files:** src/app/app.ts, src/app/days.ts, src/app/format.ts, src/app/longest-streak.ts, src/app/questions.ts, src/app/streaks.ts, src/app/worst-days.ts
- **Score:** 97.2% (139 of 143 mutants caught)
- **Not usable:** 0

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/longest-streak.ts:18 | ArrayDeclaration: `["Stryker was here"]` | NoCoverage | None needed: the line cannot be reached with no days. `app.html` shows `LongestStreak` only in `@case ('loaded')`, and `AlertHistory.load` sets the days before it sets that state and never sets them back to none. The guard is there for the type of `days`, which allows none |
| alerts-statistic/src/app/longest-streak.ts:18 | ConditionalExpression: `false` | Survived | None needed: the line cannot be reached with no days. `app.html` shows `LongestStreak` only in `@case ('loaded')`, and `AlertHistory.load` sets the days before it sets that state and never sets them back to none. The guard is there for the type of `days`, which allows none |
| alerts-statistic/src/app/days.ts:22 | EqualityOperator: `at.kyiv <= found` | Survived | None needed: no difference in behaviour. In `completeDays` the two differ only when `at.kyiv` equals `found`, and then both branches give the same text |
| alerts-statistic/src/app/days.ts:60 | ArrayDeclaration: `["Stryker was here"]` | Survived | None needed: no difference in behaviour. `partsByDay` is called only by `alertTimeByDay`. The added text has no `ms` and no `day`, so `ms > 0` is false there and nothing is added to any day |

## US-006, change e365daf4b97b

- **Date:** 2026-12-26T20:23:28.531Z
- **Story hash:** 2b13d49b063a4ec9d5a7f4da03d0fdbb52f2060fdc7ba34ccb925b78e3966d42
- **Change hash:** e365daf4b97bc37a7c819eb94f21e364703c50e2080f91d800935f3f2184248a
- **Files:** src/app/alert-free-period.ts, src/app/alert-free-periods.ts, src/app/app.ts, src/app/days.ts, src/app/format.ts, src/app/longest-alert.ts, src/app/longest-streak.ts, src/app/questions.ts, src/app/ranking.ts, src/app/worst-day.ts
- **Score:** 95.2% (160 of 168 mutants caught)
- **Not usable:** 0

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/longest-alert.ts:16 | ArrayDeclaration: `["Stryker was here"]` | NoCoverage | None needed: the line cannot be reached with no days. `app.html` shows `LongestAlert` only in `@case ('loaded')`, and `AlertHistory.load` sets the days before it sets that state and never sets them back to none. The guard is there for the type of `days`, which allows none |
| alerts-statistic/src/app/longest-alert.ts:16 | ConditionalExpression: `false` | Survived | None needed: the line cannot be reached with no days. `app.html` shows `LongestAlert` only in `@case ('loaded')`, and `AlertHistory.load` sets the days before it sets that state and never sets them back to none. The guard is there for the type of `days`, which allows none |
| alerts-statistic/src/app/longest-streak.ts:18 | ArrayDeclaration: `["Stryker was here"]` | NoCoverage | None needed: the line cannot be reached with no days. `app.html` shows `LongestStreak` only in `@case ('loaded')`, and `AlertHistory.load` sets the days before it sets that state and never sets them back to none. The guard is there for the type of `days`, which allows none |
| alerts-statistic/src/app/longest-streak.ts:18 | ConditionalExpression: `false` | Survived | None needed: the line cannot be reached with no days. `app.html` shows `LongestStreak` only in `@case ('loaded')`, and `AlertHistory.load` sets the days before it sets that state and never sets them back to none. The guard is there for the type of `days`, which allows none |
| alerts-statistic/src/app/worst-day.ts:16 | ArrayDeclaration: `["Stryker was here"]` | NoCoverage | None needed: the line cannot be reached with no days. `app.html` shows `WorstDay` only in `@case ('loaded')`, and `AlertHistory.load` sets the days before it sets that state and never sets them back to none. The guard is there for the type of `days`, which allows none |
| alerts-statistic/src/app/worst-day.ts:16 | ConditionalExpression: `false` | Survived | None needed: the line cannot be reached with no days. `app.html` shows `WorstDay` only in `@case ('loaded')`, and `AlertHistory.load` sets the days before it sets that state and never sets them back to none. The guard is there for the type of `days`, which allows none |
| alerts-statistic/src/app/days.ts:22 | EqualityOperator: `at.kyiv <= found` | Survived | None needed: no difference in behaviour. In `completeDays`, `<` and `<=` differ only when `at.kyiv` equals `found`, and then both branches give the same text |
| alerts-statistic/src/app/days.ts:61 | ArrayDeclaration: `["Stryker was here"]` | Survived | None needed: no difference in behaviour. `partsByDay` is called only by `alertTimeByDay`. The added text has no `ms` and no `day`, so `ms > 0` is false there and nothing is added to any day |

## US-007, change fbed1e503a73

- **Date:** 2026-12-26T20:58:38.046Z
- **Story hash:** 3571650c93fa951a5bf25909558a56dc4de7bb7db41b8111d002372e9c29039d
- **Change hash:** fbed1e503a73306582a2a0fdafee617a49780e9a4a0f25d42195b2cf15dc6ac8
- **Files:** src/app/app.ts, src/app/format.ts, src/app/questions.ts, src/app/weekday-ranking.ts, src/app/weekdays.ts
- **Result:** Stryker could not run (exit code 1). 22:58:52 (33044) ERROR Stryker Unexpected error occurred while running Stryker ExecaError: Command failed with exit code 1: npx --no -- ng test --dump-virtual-files "--watch=false" X [ERROR] TS2322: Type 'string | undefined' is not assignable to type 'string'.\r at getFinalError (file:///D:/Education/External/AI/SoftwareFactories/2026-fwdays-software-factories-homework/homework/alerts-statistic/node_modules/execa/lib/return/final-error.js:6:9)

## US-007, change 1481749c123d

- **Date:** 2026-12-26T21:00:52.384Z
- **Story hash:** 3571650c93fa951a5bf25909558a56dc4de7bb7db41b8111d002372e9c29039d
- **Change hash:** 1481749c123deb306cb7f821fa7dcec49770f7846e96dd8a8cdb7de2e120f208
- **Files:** src/app/app.ts, src/app/format.ts, src/app/questions.ts, src/app/weekday-ranking.ts, src/app/weekdays.ts
- **Score:** 98.4% (127 of 129 mutants caught)
- **Not usable:** 0

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/weekday-ranking.ts:20 | ArrayDeclaration: `["Stryker was here"]` | NoCoverage | None needed: the line cannot be reached with no days. `app.html` shows `WeekdayRanking` only in `@case ('loaded')`, and `AlertHistory.load` sets the days before it sets that state and never sets them back to none. The guard is there for the type of `days`, which allows none |
| alerts-statistic/src/app/weekday-ranking.ts:20 | ConditionalExpression: `false` | Survived | None needed: the line cannot be reached with no days. `app.html` shows `WeekdayRanking` only in `@case ('loaded')`, and `AlertHistory.load` sets the days before it sets that state and never sets them back to none. The guard is there for the type of `days`, which allows none |

## US-008, change db4f7c8abb1b

- **Date:** 2026-12-26T21:29:06.095Z
- **Story hash:** 5a1c33a6ced73bde6a90819df19335eafb8c313a7772eebebba1a2c1ec045e61
- **Change hash:** db4f7c8abb1b0287874f133e9aa423a26748b874aa2f5d86abe99c92f7578f7e
- **Files:** src/app/answer-table.ts, src/app/app.ts, src/app/days.ts, src/app/format.ts, src/app/questions.ts, src/app/ranking.ts, src/app/yearly-duration.ts, src/app/yearly-durations.ts
- **Score:** 96.7% (238 of 246 mutants caught)
- **Not usable:** 0

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/yearly-duration.ts:27 | ArrayDeclaration: `["Stryker was here"]` | NoCoverage | none needed: the line is never reached. The component is shown only in the state `loaded` (`app.html`), and `AlertHistory` sets `days` before it sets that state |
| alerts-statistic/src/app/yearly-duration.ts:27 | ConditionalExpression: `false` | Survived | none needed: `days` is never `null` there, for the same reason as above, so the condition is always false |
| alerts-statistic/src/app/days.ts:22 | EqualityOperator: `at.kyiv <= found` | Survived | none needed: `<=` differs only for two equal texts, and then both branches give the same text |
| alerts-statistic/src/app/days.ts:61 | ArrayDeclaration: `["Stryker was here"]` | Survived | none needed: `partsByDay` is called only by `alertTimeByDay`. The extra text gives `ms` as `undefined` there, `undefined > 0` is false, so it is skipped |
| alerts-statistic/src/app/days.ts:102 | EqualityOperator: `first >= last` | Survived | test added: `US-008-AC1: lists the year of a history with exactly one complete day, with the alert of that day` |
| alerts-statistic/src/app/format.ts:79 | EqualityOperator: `part >= 0` | Survived | none needed: line 77 has already returned for a `part` of 0, so `>=` and `>` are the same here |
| alerts-statistic/src/app/yearly-durations.ts:18 | EqualityOperator: `day <= days.first` | Survived | test added: `US-008-AC1: lists the year of a history with exactly one complete day, with the alert of that day` |
| alerts-statistic/src/app/yearly-durations.ts:25 | ObjectLiteral: `{}` | Survived | none needed: the mutant makes `sum` and `count` `undefined` for a year without alerts. `count` is only tested for truth (`found.count ?` and `!count`, `!before?.count` in `yearly-duration.ts`), and `sum` is not read when it is false |

## US-008, change ddcc05a807bf

- **Date:** 2026-12-26T21:39:13.591Z
- **Story hash:** 5a1c33a6ced73bde6a90819df19335eafb8c313a7772eebebba1a2c1ec045e61
- **Change hash:** ddcc05a807bf6c46b4f4fa42e708b663efd568864b6c7efcbea8c619fcf93bc8
- **Files:** src/app/answer-table.ts, src/app/app.ts, src/app/days.ts, src/app/format.ts, src/app/questions.ts, src/app/ranking.ts, src/app/yearly-duration.ts, src/app/yearly-durations.ts
- **Score:** 97.6% (240 of 246 mutants caught)
- **Not usable:** 0

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

The notes are those of FE-maker for change `db4f7c8abb1b`: these six mutants are the same, and only the test file changed since.

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/yearly-duration.ts:27 | ArrayDeclaration: `["Stryker was here"]` | NoCoverage | none needed: the line is never reached. The component is shown only in the state `loaded` (`app.html`), and `AlertHistory` sets `days` before it sets that state |
| alerts-statistic/src/app/yearly-duration.ts:27 | ConditionalExpression: `false` | Survived | none needed: `days` is never `null` there, for the same reason as above, so the condition is always false |
| alerts-statistic/src/app/days.ts:22 | EqualityOperator: `at.kyiv <= found` | Survived | none needed: `<=` differs only for two equal texts, and then both branches give the same text |
| alerts-statistic/src/app/days.ts:61 | ArrayDeclaration: `["Stryker was here"]` | Survived | none needed: `partsByDay` is called only by `alertTimeByDay`. The extra text gives `ms` as `undefined` there, `undefined > 0` is false, so it is skipped |
| alerts-statistic/src/app/format.ts:79 | EqualityOperator: `part >= 0` | Survived | none needed: line 77 has already returned for a `part` of 0, so `>=` and `>` are the same here |
| alerts-statistic/src/app/yearly-durations.ts:25 | ObjectLiteral: `{}` | Survived | none needed: the mutant makes `sum` and `count` `undefined` for a year without alerts. `count` is only tested for truth (`found.count ?` and `!count`, `!before?.count` in `yearly-duration.ts`), and `sum` is not read when it is false |

## US-009, change 04b207cd2b77

- **Date:** 2026-12-26T22:26:45.784Z
- **Story hash:** 5c734852b56631b9a207c052c0db31b6f33bc63a490a6b2bf1bafdd8e1b1dbc9
- **Change hash:** 04b207cd2b776ca7b2e2b8ea58db9f65a8fff578fa11b76235870c056c128222
- **Files:** src/app/app.ts, src/app/daily-averages.ts, src/app/date-comparison.ts, src/app/day-adapter.ts, src/app/day-picker.ts, src/app/days.ts, src/app/format.ts, src/app/questions.ts
- **Result:** Stryker could not run (exit code 1). 00:27:01 (12328) ERROR Stryker Unexpected error occurred while running Stryker ExecaError: Command failed with exit code 1: npx --no -- ng test --dump-virtual-files "--watch=false" X [ERROR] TS2322: Type 'Row[] | undefined' is not assignable to type 'readonly Row[]'.\r at getFinalError (file:///D:/Education/External/AI/SoftwareFactories/2026-fwdays-software-factories-homework/homework/alerts-statistic/node_modules/execa/lib/return/final-error.js:6:9)

## US-009, change e3d6820c6145

- **Date:** 2026-12-26T22:29:04.521Z
- **Story hash:** 5c734852b56631b9a207c052c0db31b6f33bc63a490a6b2bf1bafdd8e1b1dbc9
- **Change hash:** e3d6820c6145b3ce225ea53c43708cd651a4733ebfc4bb6ae45615e1c908c926
- **Files:** src/app/app.ts, src/app/daily-averages.ts, src/app/date-comparison.ts, src/app/day-adapter.ts, src/app/day-picker.ts, src/app/days.ts, src/app/format.ts, src/app/questions.ts
- **Score:** 94.1% (304 of 323 mutants caught)
- **Not usable:** 0

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/day-adapter.ts:24 | StringLiteral: `"Stryker was here!"` | NoCoverage | removed: `parse` now takes the text as a `string`, which is what Material gives, so the `typeof` branch is gone |
| alerts-statistic/src/app/day-adapter.ts:24 | ConditionalExpression: `true` | Survived | removed: `parse` now takes the text as a `string`, which is what Material gives, so the `typeof` branch is gone |
| alerts-statistic/src/app/day-adapter.ts:42 | ObjectLiteral: `{}` | Survived | none needed: `parse: {}` leaves `dateInput` `undefined` instead of `null`, and `parse` does not read it. `MatDateFormats` requires the key |
| alerts-statistic/src/app/day-adapter.ts:45 | ObjectLiteral: `{}` | Survived | guard test `US-009-AC2: names the months in the calendar in words` |
| alerts-statistic/src/app/day-adapter.ts:47 | ObjectLiteral: `{}` | Survived | the same guard test |
| alerts-statistic/src/app/day-adapter.ts:47 | StringLiteral: `""` | Survived | the same guard test |
| alerts-statistic/src/app/day-adapter.ts:47 | StringLiteral: `""` | Survived | the same guard test |
| alerts-statistic/src/app/day-picker.ts:68 | OptionalChaining: `control.invalid` | Survived | removed: the matcher reads `this.date.invalid`, so there is no parameter and no `?.` |
| alerts-statistic/src/app/days.ts:22 | EqualityOperator: `at.kyiv <= found` | Survived | none needed: `<=` differs only for two equal texts, and then both branches give the same text |
| alerts-statistic/src/app/days.ts:61 | ArrayDeclaration: `["Stryker was here"]` | Survived | none needed: `partsByDay` is called only by `alertTimeByDay`. The extra text gives `ms` as `undefined` there, `undefined > 0` is false, so it is skipped |
| alerts-statistic/src/app/days.ts:101 | EqualityOperator: `first >= `${year}-01-01`` | Survived | none needed: `>=` differs from `>` only for two equal texts, and then both branches give the same text |
| alerts-statistic/src/app/days.ts:102 | EqualityOperator: `last <= `${year}-12-31`` | Survived | none needed: `<=` differs from `<` only for two equal texts, and then both branches give the same text |
| alerts-statistic/src/app/format.ts:28 | Regex: `/(\\d{1,2}) ([a-z]+) ([1-9]\\d{3})$/i` | Survived | guard test: "on 3 January 2024" in `does not select a day for "%s"` |
| alerts-statistic/src/app/format.ts:34 | ConditionalExpression: `false` | Survived | guard tests: "0 January 2024" and "3 Januar 2024" in `does not select a day for "%s"` |
| alerts-statistic/src/app/format.ts:34 | LogicalOperator: `!month && Number(date) < 1` | Survived | the same guard tests |
| alerts-statistic/src/app/format.ts:34 | ConditionalExpression: `false` | Survived | the same guard tests |
| alerts-statistic/src/app/format.ts:35 | StringLiteral: `""` | Survived | none needed: without the padding, `parseDay` gives "2024-1-3", and its only caller, `toDate`, reads the three numbers, so the app shows the same. The padding stays because a day is `YYYY-MM-DD` everywhere in the app |
| alerts-statistic/src/app/format.ts:35 | StringLiteral: `""` | Survived | none needed: the same |
| alerts-statistic/src/app/format.ts:95 | EqualityOperator: `part >= 0` | Survived | none needed: the line before has already returned for a `part` of 0, so `>=` and `>` are the same here |

## US-009, change ca574e13d08b

- **Date:** 2026-12-26T23:17:01.437Z
- **Story hash:** 5c734852b56631b9a207c052c0db31b6f33bc63a490a6b2bf1bafdd8e1b1dbc9
- **Change hash:** ca574e13d08bd8add4080e0a7d6309c26d15024e12dd5f7ae5fdc11578a86c1f
- **Files:** src/app/app.ts, src/app/daily-averages.ts, src/app/date-comparison.ts, src/app/day-adapter.ts, src/app/day-picker.ts, src/app/days.ts, src/app/format.ts, src/app/questions.ts
- **Score:** 96.9% (345 of 356 mutants caught)
- **Not usable:** 2

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/day-adapter.ts:42 | ObjectLiteral: `{}` | Survived | none needed: `parse: {}` leaves `dateInput` `undefined` instead of `null`, and `DayAdapter.parse` does not read it. `MatDateFormats` requires the key |
| alerts-statistic/src/app/days.ts:22 | EqualityOperator: `at.kyiv <= found` | Survived | none needed: `<=` differs only for two equal texts, and then both branches give the same text |
| alerts-statistic/src/app/days.ts:61 | ArrayDeclaration: `["Stryker was here"]` | Survived | none needed: `partsByDay` is called only by `alertTimeByDay`. The extra text gives `ms` as `undefined` there, `undefined > 0` is false, so it is skipped |
| alerts-statistic/src/app/days.ts:101 | EqualityOperator: `first >= `${year}-01-01`` | Survived | none needed: `>=` differs from `>` only for two equal texts, and then both branches give the same text |
| alerts-statistic/src/app/days.ts:102 | EqualityOperator: `last <= `${year}-12-31`` | Survived | none needed: `<=` differs from `<` only for two equal texts, and then both branches give the same text |
| alerts-statistic/src/app/format.ts:44 | Regex: `/([1-9]\\d{3})-(\\d{2})-(\\d{2})$/` | Survived | guard test: "on 2024-01-03" in `does not select a day for "%s"` |
| alerts-statistic/src/app/format.ts:46 | Regex: `/(\\d{1,2})\\.(\\d{1,2})\\.([1-9]\\d{3})$/` | Survived | guard test: "on 03.01.2024" in the same test |
| alerts-statistic/src/app/format.ts:46 | Regex: `/^(\\d{1,2})\\.(\\d{1,2})\\.([1-9]\\d{3})/` | Survived | guard test: "03.01.2024 10:00" in the same test |
| alerts-statistic/src/app/format.ts:63 | StringLiteral: `""` | Survived | none needed: without the padding, `parseDay` can give "2024-1-3", and its only caller, `DayAdapter.parse`, passes it to `toDate`, which reads the three numbers, so the app shows the same. The padding stays because a day is `YYYY-MM-DD` everywhere in the app |
| alerts-statistic/src/app/format.ts:63 | StringLiteral: `""` | Survived | none needed: without the padding, `parseDay` can give "2024-1-3", and its only caller, `DayAdapter.parse`, passes it to `toDate`, which reads the three numbers, so the app shows the same. The padding stays because a day is `YYYY-MM-DD` everywhere in the app |
| alerts-statistic/src/app/format.ts:123 | EqualityOperator: `part >= 0` | Survived | none needed: the line before has already returned for a `part` of 0, so `>=` and `>` are the same here |

## US-009, change 8695f2d1e32a

- **Date:** 2026-12-26T23:39:42.635Z
- **Story hash:** 5c734852b56631b9a207c052c0db31b6f33bc63a490a6b2bf1bafdd8e1b1dbc9
- **Change hash:** 8695f2d1e32a88c4af269d8c5ce4db684f67f295854c67ed844e37130c3946dd
- **Files:** src/app/app.ts, src/app/daily-averages.ts, src/app/date-comparison.ts, src/app/day-adapter.ts, src/app/day-picker.ts, src/app/days.ts, src/app/format.ts, src/app/questions.ts
- **Score:** 97.8% (348 of 356 mutants caught)
- **Not usable:** 2

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

The notes are those of FE-maker for change `ca574e13d08b`: these eight mutants are the same, and the application code did not change.

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/day-adapter.ts:42 | ObjectLiteral: `{}` | Survived | none needed: `parse: {}` leaves `dateInput` `undefined` instead of `null`, and `DayAdapter.parse` does not read it. `MatDateFormats` requires the key |
| alerts-statistic/src/app/days.ts:22 | EqualityOperator: `at.kyiv <= found` | Survived | none needed: `<=` differs only for two equal texts, and then both branches give the same text |
| alerts-statistic/src/app/days.ts:61 | ArrayDeclaration: `["Stryker was here"]` | Survived | none needed: `partsByDay` is called only by `alertTimeByDay`. The extra text gives `ms` as `undefined` there, `undefined > 0` is false, so it is skipped |
| alerts-statistic/src/app/days.ts:101 | EqualityOperator: `first >= `${year}-01-01`` | Survived | none needed: `>=` differs from `>` only for two equal texts, and then both branches give the same text |
| alerts-statistic/src/app/days.ts:102 | EqualityOperator: `last <= `${year}-12-31`` | Survived | none needed: `<=` differs from `<` only for two equal texts, and then both branches give the same text |
| alerts-statistic/src/app/format.ts:63 | StringLiteral: `""` | Survived | none needed: without the padding, `parseDay` can give "2024-1-3", and its only caller, `DayAdapter.parse`, passes it to `toDate`, which reads the three numbers, so the app shows the same. The padding stays because a day is `YYYY-MM-DD` everywhere in the app |
| alerts-statistic/src/app/format.ts:63 | StringLiteral: `""` | Survived | none needed: without the padding, `parseDay` can give "2024-1-3", and its only caller, `DayAdapter.parse`, passes it to `toDate`, which reads the three numbers, so the app shows the same. The padding stays because a day is `YYYY-MM-DD` everywhere in the app |
| alerts-statistic/src/app/format.ts:123 | EqualityOperator: `part >= 0` | Survived | none needed: the line before has already returned for a `part` of 0, so `>=` and `>` are the same here |

## US-010, change a7833d9d1de2

- **Date:** 2026-12-27T00:49:26.476Z
- **Story hash:** b7a15c7250f4a8ad2a3105b3304bf1fadd0c2c7646ed36f02d4862ab7c9ba384
- **Change hash:** a7833d9d1de2c96451c0771b3ee1da88baa1ac85accd23d36d7e2e3b17fa1bf1
- **Run:** Full run of src/app/alerts-of-day.ts (new file); src/app/app.ts (changed statements, lines 8-8, 11-23, 28-68); src/app/date-statistics.ts (new file); src/app/format.ts (changed statements, lines 1-2, 85-107); src/app/questions.ts (changed statements, lines 28-30, 31-42)
- **Score:** 98.7% (75 of 76 mutants caught)
- **Not usable:** 0
- **Time:** 150 seconds

Surviving mutants. For each, FE-maker adds a test or notes why none is needed:

| Place | Change | Status | What was done |
| --- | --- | --- | --- |
| alerts-statistic/src/app/alerts-of-day.ts:24 | EqualityOperator: `startDay(alert) <= day` | Survived | none needed: `<=` differs from `<` only for an alert that started on the day, and the left side of the `\|\|`, `startDay(alert) === day`, is already true for it, so this side is not evaluated |
