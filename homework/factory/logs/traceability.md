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

## US-003

`WD` = `worst-day.spec.ts`. Files are in `alerts-statistic/src/app/`.

| Method or class | Code hash | Test | Change hash |
| --- | --- | --- | --- |
| `CompleteDays` (`days.ts`) | `70663fd57a96` | `WD`: US-003-AC1, AC3, AC4 | `b1b52ab14d0b` |
| `DAY` (`days.ts`) | `867f56e99b2a` | `WD`: US-003-AC1, AC4 | `b1b52ab14d0b` |
| `addDays` (`days.ts`) | `458d82fbef24` | `WD`: US-003-AC1, AC4 (days in Kyiv, over the changes of the clocks) | `b1b52ab14d0b` |
| `completeDays` (`days.ts`) | `d960d5230096` | `WD`: US-003-AC1 (earliest record, day of loading, time of the answer), AC3, AC4, AC5 | `b1b52ab14d0b` |
| `DayPart` (`days.ts`) | `8a43b4152cce` | `WD`: US-003-AC4 | `b1b52ab14d0b` |
| `partsByDay` (`days.ts`) | `1b37f1709c07` | `WD`: US-003-AC1, AC4, AC5 | `b1b52ab14d0b` |
| `MONTHS` (`format.ts`) | `87309956d6fb` | `WD`: US-003-AC1, AC4 | `b1b52ab14d0b` |
| `formatDay` (`format.ts`) | `c7af62d7f8a7` | `WD`: US-003-AC1 to AC5 | `b1b52ab14d0b` |
| `formatDuration` (`format.ts`) | `893e8e77191c` | `WD`: US-003-AC1 (half a minute, under an hour, 59 min 30 s), AC4 | `b1b52ab14d0b` |
| `worstDays` (`worst-days.ts`) | `23a0c43da82f` | `WD`: US-003-AC1 to AC5 | `b1b52ab14d0b` |
| `Ranked` (`ranking.ts`) | `fcf2a0de6f32` | type check; `WD`: US-003-AC1 | `b1b52ab14d0b` |
| `Ranking` (`ranking.ts`) | `277502c4536e` | `WD`: US-003-AC1 (headings, rows), AC6 | `b1b52ab14d0b` |
| `WorstDay` (`worst-day.ts`) | `9306b5f97233` | `WD`: US-003-AC1 to AC6; screenshot `US-003_loaded-live_b1b52ab14d0b.png` | `b1b52ab14d0b` |
| `kyivDayOf` (`kyiv-time.ts`) | `8127940adc38` | `WD`: US-003-AC1 (loaded at 23:59 and 00:00 in Kyiv, three time zones) | `b1b52ab14d0b` |
| `AlertHistory` (`alert-history.ts`) | `d1b6a0283f90` | `WD`: US-003-AC1, AC6; `alert-history.spec.ts`, `app.loading.spec.ts`: US-002 | `b1b52ab14d0b` |
| `AlertHistory.load` (`alert-history.ts`) | `44073e45b950` | `WD`: US-003-AC1 (time of the answer, read before the records; same rows after midnight), AC6; `app.loading.spec.ts`: US-002-AC1 to AC4 | `b1b52ab14d0b` |
| `App` (`app.ts`) | `67122e48a636` | `WD`: US-003-AC1, AC6; `app.spec.ts`: US-001-AC1 to AC5; `app.loading.spec.ts`: US-002 | `b1b52ab14d0b` |
| `WORST_DAY` (`questions.ts`) | `94a69f56ed8a` | `WD`: US-003-AC1; `app.spec.ts`: US-001-AC1, AC2 | `b1b52ab14d0b` |
| `QUESTIONS` (`questions.ts`) | `604c5ff637e5` | `app.spec.ts`: US-001-AC1, AC2, AC3 | `b1b52ab14d0b` |
| template `app.html` (whole file) | `e329402bbba5` | `WD`: US-003-AC1, AC6; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `b1b52ab14d0b` |

## US-004

`LA` = `longest-alert.spec.ts`, `WD` = `worst-day.spec.ts`. Files are in `alerts-statistic/src/app/`.

| Method or class | Code hash | Test | Change hash |
| --- | --- | --- | --- |
| `longestAlerts` (`longest-alerts.ts`) | `ee77389043ff` | `LA`: US-004-AC1 to AC4 | `8faaab0e606f` |
| `LongestAlert` (`longest-alert.ts`) | `8b861d31ba37` | `LA`: US-004-AC1 to AC5; screenshot `US-004_loaded-live_8faaab0e606f.png` | `8faaab0e606f` |
| `topThreeDays` (`days.ts`) | `b60047ad348e` | `LA`: US-004-AC1 (order, later of equal ones, three at most), AC2; `WD`: US-003-AC1, AC2 | `8faaab0e606f` |
| `DayPart` (`days.ts`, only its comment changed) | `8a43b4152cce` | type check; `LA`: US-004-AC1; `WD`: US-003-AC4 | `8faaab0e606f` |
| `worstDays` (`worst-days.ts`) | `ca08f08b873f` | `WD`: US-003-AC1 to AC5 | `8faaab0e606f` |
| `LONGEST_ALERT` (`questions.ts`) | `1668f3b95c7a` | `LA`: US-004-AC1; `app.spec.ts`: US-001-AC1, AC2 | `8faaab0e606f` |
| `QUESTIONS` (`questions.ts`) | `91eed5626054` | `app.spec.ts`: US-001-AC1, AC2, AC3 | `8faaab0e606f` |
| `App` (`app.ts`) | `721fdd0df3df` | `LA`: US-004-AC1, AC5; `WD`: US-003; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `8faaab0e606f` |
| template `app.html` (whole file) | `68bbd7592658` | `LA`: US-004-AC1, AC5; `WD`: US-003-AC1, AC6; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `8faaab0e606f` |

## US-005

`LS` = `longest-streak.spec.ts`, `LA` = `longest-alert.spec.ts`, `WD` = `worst-day.spec.ts`. Files are in `alerts-statistic/src/app/`.

| Method or class | Code hash | Test | Change hash |
| --- | --- | --- | --- |
| `longestStreaks` (`streaks.ts`) | `555251c3b5ec` | `LS`: US-005-AC1 to AC5 | `600985d1c6e6` |
| `Streak` (`streaks.ts`) | `f6927830858c` | type check; `LS`: US-005-AC1, AC2 | `600985d1c6e6` |
| `LongestStreak` (`longest-streak.ts`) | `6ccbb117bb7c` | `LS`: US-005-AC1 to AC6; screenshots `US-005_alert-free-live_600985d1c6e6.png`, `US-005_with-alerts-live_600985d1c6e6.png` | `600985d1c6e6` |
| `alertTimeByDay` (`days.ts`) | `7e7dad052d39` | `LS`: US-005-AC2, AC3, AC5; `WD`: US-003-AC1 to AC5 | `600985d1c6e6` |
| `addDays` (`days.ts`, now exported) | `5f82be7cf083` | `LS`: US-005-AC1, clock changes | `600985d1c6e6` |
| `topThree` (`days.ts`) | `96f9bbe38807` | `LS`: US-005-AC1, AC2 (order, later of equal ones, three at most); `WD`: US-003-AC1, AC2; `LA`: US-004-AC1 | `600985d1c6e6` |
| `topThreeDays` (`days.ts`) | `3e8652685997` | `WD`: US-003-AC1, AC2; `LA`: US-004-AC1, AC2 | `600985d1c6e6` |
| `worstDays` (`worst-days.ts`) | `782647921b5e` | `WD`: US-003-AC1 to AC5 | `600985d1c6e6` |
| `formatDayRange` (`format.ts`) | `3c3c4d1997fb` | `LS`: US-005-AC1, AC3 (one date) | `600985d1c6e6` |
| `formatDayCount` (`format.ts`) | `26b638811326` | `LS`: US-005-AC1, AC3 ("1 day") | `600985d1c6e6` |
| `ALERT_FREE_STREAK` (`questions.ts`) | `dd723de95df9` | `LS`: US-005-AC1; `app.spec.ts`: US-001-AC1, AC2 | `600985d1c6e6` |
| `STREAK_WITH_ALERTS` (`questions.ts`) | `3666ab7ff3e5` | `LS`: US-005-AC2; `app.spec.ts`: US-001-AC1, AC2 | `600985d1c6e6` |
| `QUESTIONS` (`questions.ts`) | `0136a2c4c34e` | `app.spec.ts`: US-001-AC1, AC2, AC3 | `600985d1c6e6` |
| `App` (`app.ts`) | `cae95ae1b288` | `LS`: US-005-AC1, AC6; `WD`: US-003; `LA`: US-004; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `600985d1c6e6` |
| template `app.html` (whole file) | `fd0fae604b51` | `LS`: US-005-AC1, AC6; `WD`: US-003-AC1, AC6; `LA`: US-004-AC1, AC5; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `600985d1c6e6` |

## US-006

`AP` = `alert-free-period.spec.ts`, `LS` = `longest-streak.spec.ts`, `LA` = `longest-alert.spec.ts`, `WD` = `worst-day.spec.ts`. Files are in `alerts-statistic/src/app/`.

| Method or class | Code hash | Test | Change hash |
| --- | --- | --- | --- |
| `alertFreePeriods` (`alert-free-periods.ts`) | `edca661e4ba1` | `AP`: US-006-AC1 to AC4 | `e365daf4b97b` |
| `AlertFreePeriod` (`alert-free-periods.ts`, the period) | `00b55d545a75` | type check; `AP`: US-006-AC1 | `e365daf4b97b` |
| `AlertFreePeriod` (`alert-free-period.ts`, the component) | `d4f82833abc2` | `AP`: US-006-AC1 to AC5; screenshot `US-006_loaded-live_e365daf4b97b.png` | `e365daf4b97b` |
| `formatTime` (`format.ts`) | `aed146367d6d` | `AP`: US-006-AC1 (also without seconds) | `e365daf4b97b` |
| `formatLength` (`format.ts`) | `6a0de178f67b` | `AP`: US-006-AC1 (forms), AC2, AC4 | `e365daf4b97b` |
| `Ranking` (`ranking.ts`) | `bc42178ae9f2` | `AP`: US-006-AC1; `LS`: US-005-AC1, AC2; `WD`: US-003-AC1; `LA`: US-004-AC1; screenshot `US-006_streak-live_e365daf4b97b.png` | `e365daf4b97b` |
| `Ranked` (`ranking.ts`) | `a3ccce6648a1` | type check | `e365daf4b97b` |
| `WorstDay` (`worst-day.ts`) | `105577dbda5a` | `WD`: US-003-AC1 to AC6 | `e365daf4b97b` |
| `LongestAlert` (`longest-alert.ts`) | `00069e38cb14` | `LA`: US-004-AC1 to AC5 | `e365daf4b97b` |
| `LongestStreak` (`longest-streak.ts`) | `fbae4d8c0163` | `LS`: US-005-AC1 to AC6 | `e365daf4b97b` |
| `topThree` (`days.ts`) | `b00af12ec809` | `AP`: US-006-AC1 (order, later of equal ones, three at most); `LS`: US-005-AC1, AC2; `WD`: US-003-AC1, AC2; `LA`: US-004-AC1 | `e365daf4b97b` |
| `ALERT_FREE_PERIOD` (`questions.ts`) | `7109b2305703` | `AP`: US-006-AC1; `app.spec.ts`: US-001-AC1, AC2 | `e365daf4b97b` |
| `QUESTIONS` (`questions.ts`) | `0d9484db5391` | `app.spec.ts`: US-001-AC1, AC2, AC3 | `e365daf4b97b` |
| `App` (`app.ts`) | `53990eb03eac` | `AP`: US-006-AC1, AC5; `LS`: US-005; `WD`: US-003; `LA`: US-004; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `e365daf4b97b` |
| template `app.html` (whole file) | `af164684558a` | `AP`: US-006-AC1, AC5; `LS`: US-005-AC1, AC6; `WD`: US-003-AC1, AC6; `LA`: US-004-AC1, AC5; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `e365daf4b97b` |

## US-007

`WR` = `weekday-ranking.spec.ts`, `AP` = `alert-free-period.spec.ts`, `LS` = `longest-streak.spec.ts`, `LA` = `longest-alert.spec.ts`, `WD` = `worst-day.spec.ts`. Files are in `alerts-statistic/src/app/`.

| Method or class | Code hash | Test | Change hash |
| --- | --- | --- | --- |
| `weekdayValues` (`weekdays.ts`) | `9ac7b091fe47` | `WR`: US-007-AC1 to AC6 | `1481749c123d` |
| `weekdayOf` (`weekdays.ts`) | `82f50e7023b5` | `WR`: US-007-AC1 and AC2 (clock changes, three time zones) | `1481749c123d` |
| `WeekdayKind` (`weekdays.ts`) | `c9fb17983141` | type check | `1481749c123d` |
| `WeekdayValue` (`weekdays.ts`) | `b12a9f376f05` | type check | `1481749c123d` |
| `WeekdayRanking` (`weekday-ranking.ts`) | `7b6d7720c204` | `WR`: US-007-AC1 to AC7; screenshots `US-007_probability-live_1481749c123d.png`, `US-007_average-live_1481749c123d.png` | `1481749c123d` |
| `formatWeekday` (`format.ts`) | `71ae39112a52` | `WR`: US-007-AC1, AC2 | `1481749c123d` |
| `formatPercentage` (`format.ts`) | `c22cbff8fb5d` | `WR`: US-007-AC1, AC3, AC4 | `1481749c123d` |
| `WEEKDAY_PROBABILITY` (`questions.ts`) | `5d7f4ef6399d` | `WR`: US-007-AC1; `app.spec.ts`: US-001-AC1, AC2 | `1481749c123d` |
| `WEEKDAY_AVERAGE` (`questions.ts`) | `e9796544ab6e` | `WR`: US-007-AC2; `app.spec.ts`: US-001-AC1, AC2 | `1481749c123d` |
| `QUESTIONS` (`questions.ts`) | `a6a697958dcd` | `app.spec.ts`: US-001-AC1, AC2, AC3 | `1481749c123d` |
| `App` (`app.ts`) | `db8d5ac9f2a6` | `WR`: US-007-AC1, AC2, AC7; `AP`: US-006; `LS`: US-005; `WD`: US-003; `LA`: US-004; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `1481749c123d` |
| template `app.html` (whole file) | `5834f0a06596` | `WR`: US-007-AC1, AC2, AC7; `AP`: US-006-AC1, AC5; `LS`: US-005-AC1, AC6; `WD`: US-003-AC1, AC6; `LA`: US-004-AC1, AC5; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `1481749c123d` |

## US-008

`YD` = `yearly-duration.spec.ts`, `WR` = `weekday-ranking.spec.ts`, `AP` = `alert-free-period.spec.ts`, `LS` = `longest-streak.spec.ts`, `LA` = `longest-alert.spec.ts`, `WD` = `worst-day.spec.ts`. Files are in `alerts-statistic/src/app/`.

| Method or class | Code hash | Test | Change hash |
| --- | --- | --- | --- |
| `yearlyDurations` (`yearly-durations.ts`) | `6fd345cb4d1a` | `YD`: US-008-AC1 to AC5 | `ddcc05a807bf` |
| `YearDurations` (`yearly-durations.ts`) | `11e843d8f542` | type check | `ddcc05a807bf` |
| `completeYears` (`days.ts`) | `521201f5a810` | `YD`: US-008-AC1, AC5 | `ddcc05a807bf` |
| `CompleteYear` (`days.ts`) | `7109cdc447e3` | type check | `ddcc05a807bf` |
| `formatYear` (`format.ts`) | `57d2a1c98895` | `YD`: US-008-AC1, AC5 | `ddcc05a807bf` |
| `formatChange` (`format.ts`) | `af1258843868` | `YD`: US-008-AC2 | `ddcc05a807bf` |
| `changeFrom` (`yearly-duration.ts`) | `9ca6d09ec408` | `YD`: US-008-AC2, AC4 | `ddcc05a807bf` |
| `YearlyDuration` (`yearly-duration.ts`) | `a21a1ab88722` | `YD`: US-008-AC1 to AC6; screenshot `US-008_yearly-live_ddcc05a807bf.png` | `ddcc05a807bf` |
| `AnswerTable` (`answer-table.ts`) | `e25eeadd4eab` | `YD`: US-008-AC1, AC2, AC6; `WD`: US-003; `LA`: US-004; `LS`: US-005; `AP`: US-006; `WR`: US-007 | `ddcc05a807bf` |
| `Row` (`answer-table.ts`) | `7b357d719e04` | type check | `ddcc05a807bf` |
| `Ranking` (`ranking.ts`) | `49fe1152a913` | `WD`: US-003; `LA`: US-004; `LS`: US-005; `AP`: US-006; `WR`: US-007; screenshot `US-008_ranking-live_ddcc05a807bf.png` | `ddcc05a807bf` |
| `Ranked` (`ranking.ts`) | `a35ace4835ed` | type check | `ddcc05a807bf` |
| `YEARLY_DURATION` (`questions.ts`) | `00d3195f0f97` | `YD`: US-008-AC1; `app.spec.ts`: US-001-AC1, AC2 | `ddcc05a807bf` |
| `QUESTIONS` (`questions.ts`) | `8b2b1d55cb01` | `app.spec.ts`: US-001-AC1, AC2, AC3 | `ddcc05a807bf` |
| `App` (`app.ts`) | `f7616aae8cd3` | `YD`: US-008-AC1, AC2, AC6; `WR`: US-007; `AP`: US-006; `LS`: US-005; `WD`: US-003; `LA`: US-004; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `ddcc05a807bf` |
| template `app.html` (whole file) | `5145b19b870b` | `YD`: US-008-AC1, AC6; `WR`: US-007-AC1, AC2, AC7; `AP`: US-006-AC1, AC5; `LS`: US-005-AC1, AC6; `WD`: US-003-AC1, AC6; `LA`: US-004-AC1, AC5; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `ddcc05a807bf` |

## US-009

`DC` = `date-comparison.spec.ts`, `YD` = `yearly-duration.spec.ts`, `WR` = `weekday-ranking.spec.ts`, `AP` = `alert-free-period.spec.ts`, `LS` = `longest-streak.spec.ts`, `LA` = `longest-alert.spec.ts`, `WD` = `worst-day.spec.ts`. Files are in `alerts-statistic/src/app/`. The screenshots `US-009_*-live_8695f2d1e32a.png` show this change.

| Method or class | Code hash | Test | Change hash |
| --- | --- | --- | --- |
| `completeDaysOfYear` (`days.ts`) | `431c4a208257` | `DC`: US-009-AC4 (incomplete years, a whole year), AC6 | `8695f2d1e32a` |
| `MONTH_NAMES` (`format.ts`) | `588c782d01e9` | `DC`: US-009-AC3 | `8695f2d1e32a` |
| `TypedDate` (`format.ts`) | `c0e6e08452c7` | type check; `DC`: US-009-AC3 | `8695f2d1e32a` |
| `typedDate` (`format.ts`) | `6b89392bd332` | `DC`: US-009-AC3 (the accepted forms, and forms that are not) | `8695f2d1e32a` |
| `parseDay` (`format.ts`) | `20f4f6b984d0` | `DC`: US-009-AC3 (dates that do not exist, 29 February, years below 1000) | `8695f2d1e32a` |
| `YearDays` (`daily-averages.ts`) | `af26d8654ae0` | type check | `8695f2d1e32a` |
| `DailyAverages` (`daily-averages.ts`) | `5354483225e4` | type check | `8695f2d1e32a` |
| `dailyAverages` (`daily-averages.ts`) | `8e001b122f98` | `DC`: US-009-AC4, AC6, AC7 | `8695f2d1e32a` |
| `Comparison` (`date-comparison.ts`) | `6a6534be0558` | type check | `8695f2d1e32a` |
| `differenceFrom` (`date-comparison.ts`) | `a32f08a25d3b` | `DC`: US-009-AC4 (rounding, sign, forms), AC6 | `8695f2d1e32a` |
| `DateComparison` (`date-comparison.ts`) | `fb72a6daee5b` | `DC`: US-009-AC1, AC4 to AC8 | `8695f2d1e32a` |
| `toDate` (`day-adapter.ts`) | `0f70bda33fcd` | `DC`: US-009-AC2, AC3 (five time zones) | `8695f2d1e32a` |
| `toDay` (`day-adapter.ts`) | `0d756c24d8c2` | `DC`: US-009-AC2, AC3 (five time zones) | `8695f2d1e32a` |
| `DayAdapter` (`day-adapter.ts`) | `4b30d489e553` | `DC`: US-009-AC2 (limits, today in Kyiv), AC3 (typed text) | `8695f2d1e32a` |
| `DAY_FORMATS` (`day-adapter.ts`) | `4de21f3683be` | `DC`: US-009-AC2 (months in words), AC3 (the usual form) | `8695f2d1e32a` |
| `DayPicker` (`day-picker.ts`) | `83f87f952443` | `DC`: US-009-AC1, AC2, AC3, AC5 | `8695f2d1e32a` |
| `COMPARE_DATE` (`questions.ts`) | `fd3dd875b196` | `DC`: US-009-AC4 (own tab only); `app.spec.ts`: US-001-AC1, AC2 | `8695f2d1e32a` |
| `QUESTIONS` (`questions.ts`) | `41a9c6cce4da` | `app.spec.ts`: US-001-AC1, AC2, AC3 | `8695f2d1e32a` |
| `App` (`app.ts`) | `57eee30876b0` | `DC`: US-009-AC1, AC4, AC8; `YD`: US-008; `WR`: US-007; `AP`: US-006; `LS`: US-005; `WD`: US-003; `LA`: US-004; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `8695f2d1e32a` |
| template `app.html` (whole file) | `def2f3f4551c` | `DC`: US-009-AC1, AC4, AC8; `YD`: US-008-AC1, AC6; `WR`: US-007-AC1, AC2, AC7; `AP`: US-006-AC1, AC5; `LS`: US-005-AC1, AC6; `WD`: US-003-AC1, AC6; `LA`: US-004-AC1, AC5; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `8695f2d1e32a` |

## US-010

`DS` = `date-statistics.spec.ts`, `DC` = `date-comparison.spec.ts`. Files are in `alerts-statistic/src/app/`. The screenshots `US-010_*-live_a7833d9d1de2.png` show this change.

| Method or class | Code hash | Test | Change hash |
| --- | --- | --- | --- |
| `AlertsOfDay` (`alerts-of-day.ts`) | `69ae4268e820` | type check | `a7833d9d1de2` |
| `alertsOfDay` (`alerts-of-day.ts`) | `d5f33f768872` | `DS`: US-010-AC4, AC5, AC6, AC7, AC9 | `a7833d9d1de2` |
| `Figure` (`date-statistics.ts`) | `b99e83a23112` | type check | `a7833d9d1de2` |
| `Statistics` (`date-statistics.ts`) | `41bbfd94c954` | type check | `a7833d9d1de2` |
| `timeOn` (`date-statistics.ts`) | `6100a2af5373` | `DS`: US-010-AC5, AC6 | `a7833d9d1de2` |
| `DateStatistics` (`date-statistics.ts`) | `36db61069187` | `DS`: US-010-AC1, AC4 to AC9, AC11 | `a7833d9d1de2` |
| `formatTime` (`format.ts`) | `50cf43be0601` | `DS`: US-010-AC5, AC6; `alert-free-period.spec.ts`: US-006 | `a7833d9d1de2` |
| `formatClock` (`format.ts`) | `44dabed4a1ea` | `DS`: US-010-AC5 (times cut to the minute) | `a7833d9d1de2` |
| `CAUSE_TEXTS` (`format.ts`) | `3cdae29816ec` | `DS`: US-010-AC5, AC11 | `a7833d9d1de2` |
| `formatCauses` (`format.ts`) | `0be1285dffab` | `DS`: US-010-AC5 (order, "not specified"), AC11 | `a7833d9d1de2` |
| `DATE_STATISTICS` (`questions.ts`) | `645240372638` | `DS`: US-010-AC4 (own tab only); `app.spec.ts`: US-001-AC1, AC2 | `a7833d9d1de2` |
| `QUESTIONS` (`questions.ts`) | `38a5f2c74e92` | `app.spec.ts`: US-001-AC1, AC2, AC3 | `a7833d9d1de2` |
| `App` (`app.ts`) | `4000f03f0d1d` | `DS`: US-010-AC1, AC4, AC10; `DC`: US-009; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `a7833d9d1de2` |
| template `app.html` (whole file) | `9a6772343497` | `DS`: US-010-AC1, AC4, AC10; `DC`: US-009-AC1, AC4, AC8; `app.spec.ts`: US-001; `app.loading.spec.ts`: US-002 | `a7833d9d1de2` |
