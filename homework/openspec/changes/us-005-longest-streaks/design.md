# Design

Uses the complete days, the split at midnight, the forms and the table of `factory/decisions/0016-complete-days-and-rankings.md`. No new architecture decision.

## Structure

| File in `alerts-statistic/src/app/` | Contents |
| --- | --- |
| `days.ts` | The alert time of each complete day, taken out of `worst-days.ts`, so that US-003 and this story share what counts as a day with an alert. The order and the limit of three, made general enough for days and streaks. The behaviour of US-003 and US-004 does not change |
| `streaks.ts` | The function for these questions: alerts, complete days and the kind of day in, at most three streaks (first day, last day, number of days) out |
| `longest-streak.ts` | One component for both tabs, with an input for the kind. Gets the data, calls the function, shows `Ranking` |
| `format.ts` | The forms "6 June 2024 – 9 June 2024", or one date, and "4 days" or "1 day" |
| `questions.ts`, `app.ts`, `app.html` | Show the component when the history is loaded and one of the two tabs is selected |

Names may differ if that is clearer. Do not add what only later stories need.

## Behaviour

- **Day with an alert:** it has more than 0 ms of ended alerts after the split at midnight. So an alert that ends at 00:00 gives nothing to the day that begins then, and an alert that began before the first complete day still gives its part to the complete days.
- **Streaks:** go through every complete day from first to last, including days on which nothing happened. The number of days is counted in dates, never in hours: days at a clock change have 23 or 25 hours.
- **Order:** by the number of days, most first; equal ones by date, later first. Then the first three.
- **Interface:** the headings are "Place", "Dates" and "Length" on both tabs. The dash between the dates is an en dash with a space on each side. No table without rows.
- A history in which all complete days are of the same kind is out of scope of the story: one tab then has no rows and shows no table. Nothing special is done for it.
- An alert that starts and ends at the same second is one of the cases that US-002 leaves out of scope. Nothing special is done for it.

## Checks for the acceptance criteria

All criteria are checked through `App`, as for US-003 and US-004, each on its own tab. Expected rows are written out in the test. AC3, AC5 and AC6 check both tabs.

| Criterion | Check |
| --- | --- |
| US-005-AC1 | The example gives exactly the three rows on the tab "Longest alert-free streak", with the headings. Screenshot with the real history |
| US-005-AC2 | The same on the tab "Longest streak with alerts". Screenshot with the real history |
| US-005-AC3 | The alert of 13 June ends on 14 June at 00:00: all three rows of both tabs. The rows that the story does not name follow from its requirements: 6 to 9 June and 18 to 20 June; 3 to 5 June and 16 to 17 June |
| US-005-AC4 | Without the alerts of 10, 16 and 17 June: exactly two rows |
| US-005-AC5 | An alert without an end from 20 June 22:00, without the one of 21 June: the rows of AC1 and AC2 |
| US-005-AC6 | On both tabs: no table while loading, after a failure, and during a retry, each in a test of its own. The table appears after the retry succeeds |

Edges, each in a test with the ID of the criterion it belongs to:

- **Unfinished alert, with room in the list** (AC5): the data of AC4 without the alert of 21 June, whose end would close it, plus an alert without an end from 20 June 22:00. "Longest streak with alerts" still has only its two rows. With the data of AC5 alone this list would stay the same even if the alert counted, because a streak of one day is shorter than the third.
- An alert that began on the day of the earliest record and ended on 1 June at 02:00 makes 1 June a day with an alert, and a streak with alerts can begin on the first complete day.
- An alert of the last complete day that ends on the day of loading: the last complete day is a day with an alert. The day of loading is not part of the streak.
- An alert over more than one midnight counts for the days between, too.
- Four streaks of equal length: the latest three, latest first. The data differ in nothing else.
- A streak over 31 March 2024 (23 hours), one over 27 October 2024 (25 hours), and one over 29 February and a new year keep their number of days and their dates, with the computer in UTC, Europe/Kyiv and America/New_York.
- Each of the two tables is on its own tab only, the other tabs with a table keep theirs, and changing between the two tabs shows the right rows each time.

## Order of the tests

1. **Kinds of days and streaks:** AC4, the first four edges. Red: there is no table. Then the component, the day kinds and the streaks in the order of time. Not yet: ordering and the limit of three.
2. **Order, limit, forms:** AC1, AC2, AC3, AC5 and the other edges. Write them all, run them once, and record each failure before the code. Red: other rows, or their order.
3. **AC6** checks that something is absent: a deliberate break in which each of its tests fails on its own assertion, if they pass at their first run.

If a test of step 1 or 2 passes at its first run, it needs a deliberate break too, in which it fails on its own assertion. For every test about something left out (AC5, its edge, the day of loading, the day of the earliest record), the break counts exactly what should be left out.

## Change to an existing test

`render()` in `app.spec.ts` (US-001) loaded one record from 5 February 2024 and read the real clock, so the tab "Longest alert-free streak" now had an answer, while US-001-AC4 expects only the label there. The record is now from 2100: there is no complete day and no tab has an answer. No assertion changed. The answers are out of scope of US-001.
