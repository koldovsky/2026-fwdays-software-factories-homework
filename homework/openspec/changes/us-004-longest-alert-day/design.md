# Design

Uses the complete days, forms and table of `factory/decisions/0016-complete-days-and-rankings.md`. No new architecture decision.

## Structure

| File in `alerts-statistic/src/app/` | Contents |
| --- | --- |
| `longest-alerts.ts` | The function for this question: alerts and complete days in, at most three rows out |
| `longest-alert.ts` | The component for this question: gets the data, calls the function, shows `Ranking` |
| `days.ts` or another shared place | The order and the limit of three, taken out of `worst-days.ts`, so that both questions use the same code. The behaviour of US-003 does not change |
| `questions.ts`, `app.ts`, `app.html` | Show the component when the history is loaded and its tab is selected |

Names may differ if that is clearer. Do not add what only later stories need.

## Behaviour

- **Which alerts count:** ended alerts whose start, in Kyiv time, is on a complete day. The end can be on any day, also on the day of loading. An alert that started before the first complete day does not count, also not for the day it ended on.
- **Duration:** the full duration, `durationMs`. Nothing is split at midnight.
- **A day has one row,** with the longest of its alerts, whatever their order.
- **Order:** by duration in milliseconds, longest first; equal ones by day, later first. Then the first three.
- **Interface:** the headings are "Place", "Date" and "Longest alert". No table without rows.
- An alert that starts and ends at the same second is one of the cases that US-002 leaves out of scope. This change does nothing special for it.

## Checks for the acceptance criteria

All criteria are checked through `App`, as for US-003, on the tab "Day with the longest single alert". Expected rows are written out in the test.

| Criterion | Check |
| --- | --- |
| US-004-AC1 | The example gives exactly the three rows: place, date and duration, with the headings. Screenshot with the real history |
| US-004-AC2 | The last alert from 19 May 20:00 to 20 May 06:00: 19, 2 and 5 May |
| US-004-AC3 | Without 9 and 14 May: exactly two rows |
| US-004-AC4 | An alert without an end from 19 May 22:00, without 20 May: the rows of AC1 |
| US-004-AC5 | No table while loading, after a failure, and during a retry, each in a test of its own. The table appears after the retry succeeds |

Edges, each in a test with the ID of the criterion it belongs to:

- The longest alert of a day is not its first one.
- An alert that started on the day of the earliest record and ended on the next day gives that next day nothing.
- An alert over midnight into 31 March 2024, when the clocks go forward, has its real length and belongs to 30 March, with the computer in UTC, Europe/Kyiv and America/New_York.
- An alert without an end from 19 May 10:00 changes nothing. It would win if it counted until midnight; the alert of AC4 would then have only two hours and prove nothing (compare FE-checker review 1 of US-003, O1).
- Durations that look equal after rounding are ordered by their real length, against the order of the dates.
- 44 min 30 s is "45 min", 59 min 30 s is "1 h 0 min".
- The table with these headings is on this tab only, and the first tab still shows its own.

## Order of the tests

1. **Which alerts count, one row for a day:** AC3, the first three edges and the last. Red: there is no table. Then the component and the longest alert of each day, in the order of the records. Not yet: ordering and the limit of three.
2. **Order, limit, forms:** AC1, AC2, AC4 and the other edges. Write them all, run them once, and record each failure before the code. Red: other rows, or their order.
3. **AC5** checks that something is absent: a deliberate break in which each of the three tests fails on its own assertion, if they pass at their first run.

If a test of step 2 passes at its first run, it is a guard test and needs a deliberate break too.
