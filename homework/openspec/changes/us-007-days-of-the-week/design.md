# Design

Uses `alertTimeByDay`, the complete days and the table of `factory/decisions/0016-complete-days-and-rankings.md`. What is new is in `factory/decisions/0019-days-of-the-week.md`: how the day of the week is found, and how a percentage is rounded.

## Structure

| File in `alerts-statistic/src/app/` | Contents |
| --- | --- |
| `weekdays.ts` | The function for both questions: alerts, complete days and the kind of value in, a sorted list of days of the week with their value out |
| `weekday-ranking.ts` | One component for both tabs, with an input for the kind of value, as `LongestStreak` has: gets the alerts, calls the function, shows `Ranking` |
| `format.ts` | The name of a day of the week, and a percentage such as "33.3%" from a fraction |
| `questions.ts`, `app.ts`, `app.html` | Show the component when the history is loaded and one of its tabs is selected |

Names may differ if that is clearer. Do not add what only later stories need. `topThree` does not apply: these lists have seven rows.

## Behaviour

- **Days:** every date from the first to the last complete day counts for its day of the week, with or without an alert. Count dates with `addDays`.
- **Day of the week:** from the text `YYYY-MM-DD`, read as UTC on both sides (`Date.parse` and `getUTCDay`), never with `getDay`.
- **Days with an alert and their time:** the entries of `alertTimeByDay`. It already splits at midnight, leaves out unfinished alerts and days that are not complete, and counts two alerts on a day as one entry.
- **Order:** by the value before rounding, highest first; equal ones Monday to Sunday.
- **Percentage:** the exact value, rounded to one decimal with halves up. Round the thousandths, so that 1 of 16 (6.25%) is "6.3%".
- **Average:** the total in milliseconds divided by the number of days, then `formatDuration`, which rounds halves up.
- **Interface:** the headings are "Place", "Day of the week" and "Probability", or "Average total alert time".
- A history with less than one complete week is out of scope. A day of the week without a complete day has no value and gets no row, so "NaN" is never shown. No separate code or test for this.

## Checks for the acceptance criteria

All criteria are checked through `App`, as for US-003 to US-006. Expected rows are written out in the test.

| Criterion | Check |
| --- | --- |
| US-007-AC1 | The example gives exactly the seven rows on the probability tab, with the headings. Screenshot with the real history |
| US-007-AC2 | The same on the average tab. Screenshot with the real history |
| US-007-AC3 | Three complete Mondays, one with an alert: "33.3%" |
| US-007-AC4 | Two alerts on one Monday of two, for example 60 and 30 minutes: 50.0%, and an average of 45 min |
| US-007-AC5 | The example with the unfinished alert of 18 February 22:00 and without the alert of 19 February: both lists as in AC1 and AC2 |
| US-007-AC6 | The first alert ends on 5 February 01:00: Monday 2 h 0 min; Sunday 0.0% and 0 min |
| US-007-AC7 | On each of the two tabs, no table while loading, after a failure, and during a retry, each in a test of its own. The table appears after the retry succeeds |

Edges, each in a test with the ID of the criterion it belongs to:

- **Values that are written alike** but differ are ordered by their real value, against the order Monday to Sunday. Probability (AC1): the complete days run from a Monday to a Monday, with 42 Mondays and 41 of every other day; one Monday and one Tuesday have an alert. Both are "2.4%", and Tuesday is first. Average (AC2): two averages that are the same in whole minutes.
- **Half of a tenth of a percent** (AC3): 1 of 16 is "6.3%".
- **Clock changes** (AC1 and AC2), with the computer in UTC, Europe/Kyiv and America/New_York: an alert from Saturday 30 March 2024 22:00 to Monday 1 April 02:00 gives Sunday 23 hours, and one from Saturday 26 October 22:00 to Monday 28 October 02:00 gives Sunday 25 hours. The rows show the right days on both tabs.
- **An alert that ends exactly at midnight** gives nothing to the day that begins then: that day of the week stays at 0.0% (AC1).
- The two tables are on their own tabs only, and the other tables stay on theirs (AC1). Going from one of the two tabs to the other changes the rows and the heading.

## Order of the tests

1. **Probability tab:** AC1, AC3, and the probability side of AC4, AC5, AC6 and the edges. Red: there is no table. Then the code for this tab only.
2. **Average tab:** AC2, and the average side of AC4, AC5, AC6 and the edges. Red: there is no table. Then the code.
3. **AC7** checks that something is absent: a deliberate break in which each of its tests fails on its own assertion, if they pass at their first run.

A first run that fails only because there is no table does not show that a test about something left out would notice it. So each of these gets a deliberate break as well, one at a time, in which it fails on its own rows, on both tabs where it is about both:

- an unfinished alert counts up to the time of loading (AC5), and separately, it makes the day it started a day with an alert, without any time
- the day of loading, 19 February, counts as a complete day (AC1, AC2)
- the day of the earliest record, 4 February, counts as a complete day (AC6, AC1)
- an alert that ends at midnight counts for the next day (AC1)
- the order uses the rounded values (the edge "written alike")
- the day of the week comes from the computer's time zone (the clock-change tests, at least in America/New_York)

Record what was broken, the test and the failure. Undo each at once and check the hashes of the files afterwards. Mark each test that passed at its first run in `tdd.md`, either as a guard test, with the test of its criterion that has a normal red run, or as a test of absence.

## Changes to existing tests

The tests of tab isolation in `longest-streak.spec.ts` (US-005-AC1) and `alert-free-period.spec.ts` (US-006-AC1) expect no table on the two new tabs. They now expect the new headings there: two entries in `ownHeadings`. Nothing else in them changes.
