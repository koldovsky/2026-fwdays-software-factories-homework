# Design

Uses the alerts of US-002, `topThree` of US-005 and the table of `factory/decisions/0016-complete-days-and-rankings.md`. What is new is in `factory/decisions/0018-alert-free-periods.md`: more columns in the table, times without seconds, and lengths with days.

## Structure

| File in `alerts-statistic/src/app/` | Contents |
| --- | --- |
| `alert-free-periods.ts` | The function for this question: alerts in, at most three periods (start, end, milliseconds) out |
| `alert-free-period.ts` | The component for this question: gets the alerts, calls the function, shows `Ranking` |
| `ranking.ts` and the components that use it | The table takes any number of columns after "Place". The tables of US-003 to US-005 do not change |
| `format.ts` | The forms "4 March 2024, 01:30" and "4 d 4 h 30 min". `formatDuration` stays as it is for US-003 and US-004, which have no "d" |
| `questions.ts`, `app.ts`, `app.html` | Show the component when the history is loaded and its tab is selected |

Names may differ if that is clearer. Do not add what only later stories need.

## Behaviour

- **Periods:** from the end of each alert to the start of the next one, for all alerts of the history in the order of time. The complete days play no part. So there is nothing before the first alert or after the last one, and an alert without an end, which can only be the last one, ends the period before it.
- **Records that do not alternate** are already settled by US-002: an end record without an alert and a second start record in an alert are no limits of a period.
- **Length:** the difference of the instants, so a clock change counts with the time that really passed.
- **Order:** by the length in milliseconds, longest first; equal ones by time, later first. Then the first three.
- **Form of the length:** round to minutes first, half up, then write it: "d" from 24 hours up, "h" from one hour up, otherwise only "min". So 23 h 59 min 30 s is "1 d 0 h 0 min". From 24 hours up, all three parts are always there.
- **Form of a start or end:** the Kyiv date and time as the source gave it, without the seconds, not rounded.
- **Interface:** the headings are "Place", "Start", "End" and "Length", as in the story's table. No table without rows.
- A history with fewer than two alerts is out of scope of the story: the tab then shows no table.

## Checks for the acceptance criteria

All criteria are checked through `App`, as for US-003 to US-005. Expected rows are written out in the test.

| Criterion | Check |
| --- | --- |
| US-006-AC1 | The example gives exactly the three rows, with the headings. Screenshot with the real history |
| US-006-AC2 | An alert without an end from 20 March 11:00: 14 March 10:00 to 20 March 11:00 first, then the first two rows of AC1 |
| US-006-AC3 | An end record from 20 February 10:00: the rows of AC1 |
| US-006-AC4 | The two alerts of 30 and 31 March 2024: exactly one row with 23 h 0 min, with the computer in UTC, Europe/Kyiv and America/New_York |
| US-006-AC5 | No table while loading, after a failure, and during a retry, each in a test of its own. The table appears after the retry succeeds |

Edges, each in a test with the ID of the criterion it belongs to:

- **Room in the list:** with only two alerts, an end record before them and a time of loading days after them, there is exactly one row. Nothing before the first alert (AC3) and nothing after the last one (AC1) is listed.
- Two alerts, the second without an end: exactly one row, up to its start (AC2). Nothing is listed after that start.
- An extra end record in the middle of a period, and a second start record in the middle of an alert, change no row (AC3).
- From noon to noon over 27 October 2024, when the clocks go back: "1 d 1 h 0 min", in the three time zones (AC4).
- Four periods of equal length: the latest three, latest first (AC1).
- Lengths that are written alike are ordered by their real length, against the order of the dates (AC1).
- Forms (AC1): 44 min 29 s is "44 min", 44 min 30 s is "45 min", 59 min 30 s is "1 h 0 min", 23 h 59 min 29 s is "23 h 59 min", 23 h 59 min 30 s is "1 d 0 h 0 min". A start at 09:05:59 is written "09:05".
- The table with these headings is on this tab only, and the other tables stay on theirs (AC1).

## Order of the tests

1. **Which periods count:** AC4 in one row, the first two edges. Red: there is no table. Then the wider table, the component and the periods in the order of time. Not yet: ordering, the limit of three and lengths from 24 hours.
2. **Order, limit, forms:** AC1, AC2, AC3 and the other edges. Write them all, run them once, and record each failure before the code. Red: other rows, or their order.
3. **AC5** checks that something is absent: a deliberate break in which each of the three tests fails on its own assertion, if they pass at their first run.

If a test of step 1 or 2 passes at its first run, it needs a deliberate break too, in which it fails on its own assertion. For every test about something left out (AC3, the first three edges), the break counts exactly what should be left out. Mark each guard test as such in `tdd.md`, with the test of its criterion that has a normal red run.

## Change to an existing test

The test of tab isolation in `longest-streak.spec.ts` (US-005-AC1) expects no table on the tab "Longest alert-free period". That tab now has one, so the test expects its headings there instead. Nothing else in it changes.
