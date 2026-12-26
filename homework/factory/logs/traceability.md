# Traceability

Code hash: the first 12 characters of the SHA-256 of the declaration's text (from its decorator or `export` to the closing line), or of the whole file where stated.

| Method or class | Code hash | Test | Change hash |
| --- | --- | --- | --- |
| `App` (`app.ts`) | `540e0de73a69` | `app.spec.ts`: US-001-AC1 to AC5 | `9b760bab880f` |
| `App.select` (`app.ts`) | `e4fff5522733` | `app.spec.ts`: US-001-AC3 | `9b760bab880f` |
| `QUESTIONS` (`questions.ts`) | `540f374155cf` | `app.spec.ts`: US-001-AC1, AC2, AC3 | `9b760bab880f` |
| `appConfig` (`app.config.ts`) | `98dd5de9f110` | type check and build; no unit test | `9b760bab880f` |
| template `app.html` (whole file) | `22417c972bc9` | `app.spec.ts`: US-001-AC1 to AC5 | `9b760bab880f` |
| styles `app.scss` (whole file) | `dfa8f67b5960` | `app.spec.ts`: US-001-AC3: marks only the selected tab with a bar (review O1); screenshot `US-001_first-tab_9b760bab880f.png` (position and contrast) | `9b760bab880f` |

US-001 also deletes `app.routes.ts` (the empty router setup, see `factory/decisions/0010-question-tabs-material-list.md`).

## US-002

`AH` = `alert-history.spec.ts`, `AL` = `app.loading.spec.ts`. Files are in `alerts-statistic/src/app/` unless a path says otherwise.

| Method or class | Code hash | Test | Change hash |
| --- | --- | --- | --- |
| `KYIV` (`kyiv-time.ts`) | `314006d3007b` | `AH`: US-002-AC7, AC9 | `6d0d83cf0c85` |
| `kyivTime` (`kyiv-time.ts`) | `d7c184816ba5` | `AH`: US-002-AC7, AC9 | `6d0d83cf0c85` |
| `instantOf` (`kyiv-time.ts`) | `176f0a711315` | `AH`: US-002-AC7, AC9, AC3 (a time that the clocks skip); `AL`: US-002-AC3 | `6d0d83cf0c85` |
| `toMoment` (`kyiv-time.ts`) | `9cf8b65cf879` | `AH`: US-002-AC7, AC9; `AL`: US-002-AC3 (the `created_at` cases) | `6d0d83cf0c85` |
| `KNOWN_CAUSES` (`alerts.ts`) | `600bc2029c1b` | `AH`: US-002-AC5, AC8 | `6d0d83cf0c85` |
| `toCause` (`alerts.ts`) | `c8f47ce7ea1c` | `AH`: US-002-AC5, AC8; `AL`: US-002-AC8; `AH`, `AL`: US-002-AC10 | `6d0d83cf0c85` |
| `readRecord` (`alerts.ts`) | `1e78fe7b3354` | `AL`: US-002-AC3, AC8; `AH`, `AL`: US-002-AC10 | `6d0d83cf0c85` |
| `readRecords` (`alerts.ts`) | `139a2b0e9325` | `AL`: US-002-AC3; `AH`, `AL`: US-002-AC10 | `6d0d83cf0c85` |
| `toAlerts` (`alerts.ts`) | `30345ce00158` | `AH`: US-002-AC5 (also the causes of the end record), AC6, AC7, AC8, AC9; `AH`, `AL`: US-002-AC10 | `6d0d83cf0c85` |
| `AlertHistory` (`alert-history.ts`) | `9eb7f37d94f4` | `AH`: US-002-AC1, AC3, AC5; `AL`: US-002-AC1 to AC4; `AH`, `AL`: US-002-AC10 | `6d0d83cf0c85` |
| `AlertHistory.load` (`alert-history.ts`) | `76be2a3853cb` | `AL`: US-002-AC1 to AC4; `AH`: US-002-AC5; `AH`, `AL`: US-002-AC10 | `6d0d83cf0c85` |
| `App` (`app.ts`) | `876372e86820` | `AL`: US-002-AC1 to AC4; `app.spec.ts`: US-001-AC1 to AC5 | `6d0d83cf0c85` |
| `App.constructor` (`app.ts`) | `a868bc04830b` | `AL`: US-002-AC2 | `6d0d83cf0c85` |
| `appConfig` (`app.config.ts`) | `4e1441b96cd7` | type check and build; no unit test | `6d0d83cf0c85` |
| styles `alerts-statistic/src/styles.scss` (whole file) | `701057b10969` | no unit test; the built CSS and a screenshot (decision 0012, item 7) | `6d0d83cf0c85` |
| template `app.html` (whole file) | `12773ecd70ed` | `AL`: US-002-AC1, AC3, AC4; `app.spec.ts`: US-001-AC1 to AC5; `AL`: US-002-AC10 | `6d0d83cf0c85` |
| `alerts-statistic/proxy.conf.json` (whole file), with `angular.json` | `f7de42515622` | no unit test; checked by hand with the live API (the Architect-agent's screenshot) | `6d0d83cf0c85` |
| `alerts-statistic/stryker.config.mjs` | - | no unit test; used by the mutation run | `6d0d83cf0c85` |
