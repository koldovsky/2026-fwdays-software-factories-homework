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
