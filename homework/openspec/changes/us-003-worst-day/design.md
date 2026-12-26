# Design

Architecture decision: `factory/decisions/0016-complete-days-and-rankings.md`.

## Structure

| File in `alerts-statistic/src/app/` | Contents |
| --- | --- |
| `days.ts` | Days as `YYYY-MM-DD` texts in Kyiv time: the first and last complete day from the records and the time of loading, and the parts of an alert on each day |
| `kyiv-time.ts` | Also gives the Kyiv date and time of an instant, for the time of loading |
| `alert-history.ts` | Also keeps the complete days of the load, as a signal, set together with the alerts |
| `format.ts` | "2 May 2024" from a day, "4 h 30 min" from milliseconds |
| `worst-days.ts` | The function for this question: alerts and complete days in, at most three rows out |
| `ranking.ts` | A component that shows rows as a Material table: place, label, value. The two column headings are inputs |
| `worst-day.ts` | The component for this question: gets the data, calls the function, shows the table |
| `app.ts`, `app.html` | Show `worst-day` when the history is loaded and its tab is selected |

Names may differ if that is clearer. Do not add what only later stories need, such as the longest alert of a day.

## Behaviour

- **Complete days:** from the day after the earliest record to the day before the time of loading, both in Kyiv time. The earliest record can be an end record that belongs to no alert. If the first complete day is after the last, there is none.
- **Time of loading:** `Date.now()` when the answer has arrived. Turn it into Kyiv time with the existing formatter; do not use `getDate()` and the like.
- **Totals:** for every ended alert, add its part on each complete day. Split first, then leave out the days that are not complete, so that an alert from before the first complete day or into the day of loading still gives its part. Midnight in Kyiv is an instant from `toMoment`, not a multiple of 24 hours.
- **Speed:** the history has about 3,000 alerts. An alert that starts and ends on the same day needs no midnight calculation. Calculate once for each load, not at every change detection.
- **Order:** by total in milliseconds, highest first; equal totals by day, later first. Then the first three. A day with a total of 0 is not listed.
- **Durations:** round to whole minutes first (half up), then split into hours and minutes, so that 59 min 30 s is "1 h 0 min" and never "60 min".
- **Dates:** English month names, whatever the language of the browser.
- **Interface:** a Material table inside `main`, after the `h1`, with the headings "Place", "Date" and "Total alert time". No table without rows.

## Checks for the acceptance criteria

All criteria are checked through `App` with `HttpTestingController`: the test sets the clock (only `Date`, with `vi.useFakeTimers({ toFake: ['Date'] })`), answers the request with the records of the example, and reads the rows of the table. Expected rows are written out in the test.

| Criterion | Check |
| --- | --- |
| US-003-AC1 | The example gives exactly the three rows: place, date and total. Also the edges of requirements 2, 4 and 7 below. Screenshot with the real history |
| US-003-AC2 | With the alert on 14 May: 2, 14 and 9 May |
| US-003-AC3 | Without the alerts of 5 and 12 May: exactly two rows |
| US-003-AC4 | First alert until 30 April 05:00: first row 30 April 2024, 5 h 0 min |
| US-003-AC5 | An alert without an end from 19 May 22:00, without 20 May: the rows of AC1 |
| US-003-AC6 | No table while loading, after a failure, and while a retry runs. The table appears after the retry succeeds |

Edges, each in a test with the ID of the criterion it belongs to:

- The earliest record is an end record without an alert, on an earlier day than the first alert: the day of the first alert counts.
- The day of loading is the day in Kyiv: loaded at 19 May 20:59 UTC (23:59 in Kyiv), 19 May does not count; at 21:00 UTC (00:00 on 20 May) it does. The same result with the computer in UTC, Europe/Kyiv and America/New_York; undo the time zone after the test, as the tests of US-002 do.
- An alert that ran from 19 May into 20 May and has ended gives its part to 19 May.
- An alert that ends exactly at 00:00 gives nothing to the day that begins then.
- An alert over three days gives the middle day its full length. The days of the clock changes have 23 hours (31 March 2024) and 25 hours (27 October 2024).
- Totals that look equal after rounding are ordered by their real length, against the order of the dates.
- 44 min 30 s is "45 min", 44 min 29 s is "44 min", 59 min 30 s is "1 h 0 min".
- After selecting other tabs the table is gone, and back on the first tab it is there again.

## Order of the tests

So that each test can fail for its own reason before the code exists:

1. **Which days count:** AC3, the earliest record, the day of loading. Red: there is no table. Then the complete days, and the total by the day an alert started, written as hours and minutes. Not yet: splitting, ordering, the limit of three, "45 min".
2. **Splitting, order, limit, forms:** AC1, AC2, AC4, AC5 and the other edges. Write them all, run them once, and record each failure before the code. Red: the table has other rows.
3. **AC6** checks that something is absent. If it passes at its first run, it needs a deliberate break that shows the table in the wrong state, and it must fail on its own assertion.

If a test of step 2 passes at its first run, it is a guard test and needs a deliberate break too.
