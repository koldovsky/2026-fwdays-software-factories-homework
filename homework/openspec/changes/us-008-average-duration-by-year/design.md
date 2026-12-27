# Design

Uses the complete days of `factory/decisions/0016-complete-days-and-rankings.md` and the durations of US-002. What is new is in `factory/decisions/0020-changes-between-years.md`: the human's rule for the sign of a change that rounds to 0, exact halves, and the table without places.

## Structure

| File in `alerts-statistic/src/app/` | Contents |
| --- | --- |
| `answer-table.ts` | The table that `Ranking` has now: headings and rows of texts, not shown without rows |
| `ranking.ts` | Uses that table and only adds the column "Place". Its inputs and its look do not change |
| `days.ts` | The calendar years that have a complete day, each with whether all its days are complete |
| `yearly-durations.ts` | The function for this question: alerts and complete days in, the years with the sum and number of their durations out |
| `yearly-duration.ts` | The component for this question |
| `format.ts` | "2024 (incomplete)", and the signed change such as "-50 min (-41.7%)" |
| `questions.ts`, `app.ts`, `app.html` | Show the component when the history is loaded and its tab is selected |

Names may differ if that is clearer. US-009 will need the years with their mark, the signed change and the table without places. Keep these three separate from the rest, but add nothing that only US-009 needs.

## Behaviour

- **Years:** from the year of the first to the year of the last complete day, oldest first, also a year without alerts. Without a complete day there is no year, also when the first and the last day are in the same calendar year.
- **Incomplete:** the first complete day is after 1 January of the year, or the last one is before 31 December.
- **Alerts of a year:** those that have ended and whose start, as a Kyiv date, is a complete day in that year. An alert counts with its full duration, also when it ends in the next year or on the day of loading. Never use the computer's time zone.
- **Average:** the sum of the durations divided by their number.
- **Change:** this year's average minus that of the row before, in minutes and in percent of the row before. "–" (en dash) in the first row, and when this or the row before has no alerts. It does not go back further to an earlier year.
- **Exact halves:** a mean such as 1802 s / 3 has no exact binary form, so the difference of two means can be a tiny bit less than half a minute. Calculate the change from the sums and the counts, with one division at the end: (s2 * n1 - s1 * n2) / (n1 * n2) milliseconds, and (s2 * n1 - s1 * n2) / (s1 * n2) as the fraction.
- **Rounding and sign:** round the size without its sign, half up, which is away from zero, and put the sign in front. The sign comes from the exact change: "+" when it is more, "-" when it is less, also in front of a number that rounds to 0. "0 min (0.0%)" only when both averages are exactly equal. "-" is the ordinary hyphen.
- **Average of 0** in the year before (every alert ended in the second it began): there is no percentage of it, so only the minutes are shown, as US-009 says for its averages. If this year's average is 0 too, there is no change: "0 min (0.0%)", as requirement 8 says. The app must not show "Infinity%" or "NaN%".
- **Interface:** the headings are "Year", "Average duration" and "Change from previous year". No column "Place", no table without rows.

## Checks for the acceptance criteria

All criteria are checked through `App`, as for US-003 to US-007. Expected rows are written out in the test.

| Criterion | Check |
| --- | --- |
| US-008-AC1 | The example gives exactly the three years with their averages. Screenshot with the real history |
| US-008-AC2 | The example gives exactly the three changes; the headings |
| US-008-AC3 | The unfinished alert of 28 February 2025 22:00, without the alert of 1 March: all three columns as in the example |
| US-008-AC4 | Without the two alerts of 2024: "No alerts", and "–" for 2024 and 2025 |
| US-008-AC5 | The example loaded on 1 January 2025, without the alerts of 2025: only "2023 (incomplete)" and "2024" |
| US-008-AC6 | No table while loading, after a failure, and during a retry, each in a test of its own. The table appears after the retry succeeds |

Edges, each in a test with the ID of the criterion it belongs to:

- **Marks** (AC1): with the earliest record on 31 December 2022, 2023 has no mark; with the earliest record on 1 January 2023, it has one. Loaded on 31 December 2024, 2024 has one.
- **No complete day** (AC1): earliest record and loading on the same day in the middle of a year: no table.
- **An alert that ends on the day of loading** (AC1) counts with its full duration, when it started on the last complete day.
- **The year comes from the Kyiv date** (AC1), with the computer in UTC, Europe/Kyiv and America/New_York: an alert that starts on 1 January at 00:30 belongs to the new year, one that starts on 31 December at 23:30 to the old one.
- **Rounding of an average** (AC1): 29 s down, 30 s up.
- **The change uses the averages before rounding** (AC2): 1 h 0 min 29 s and then 1 h 1 min 31 s are shown as "1 h 0 min" and "1 h 2 min", with the change "+1 min (+1.7%)".
- **Halves away from zero** (AC2): a change of exactly +30 s is "+1 min", one of -30 s is "-1 min".
- **Halves of means that are no whole numbers** (AC2): three alerts with 1802 s in total, then three with 1532 s in total: "-2 min (-15.0%)".
- **A change that rounds to 0 keeps its sign** (AC2, decision 0020): 1 h 10 min 0 s and then 1 h 10 min 20 s is "+0 min (+0.5%)"; the other way round it is "-0 min (-0.5%)"; 2 s more is "+0 min (+0.0%)".
- **No change** (AC2): equal averages from different numbers of alerts are "0 min (0.0%)".
- **A change of an hour or more** (AC2) is written like "+1 h 30 min (+300.0%)".
- **Average of 0 in the year before** (AC2): only the minutes, or "0 min (0.0%)" when both averages are 0.
- The table is on its own tab only, and the other tables stay on theirs (AC1). The tables of the rankings keep "Place".

## Order of the tests

1. **Years and averages:** AC1, AC5, and AC3 and AC4 for the first two columns, with their edges. The tests read the first two columns only. Red: there is no table. Then the code, with the table without places. The changes are not there yet.
2. **Changes:** AC2 with its edges, the headings, and AC3 and AC4 with all three columns. Red: the third column is missing. Then the code.
3. **AC6** checks that something is absent: a deliberate break in which each of the three tests fails on its own assertion, if they pass at their first run.

A first run that fails only because there is no table or column does not show that a test about something left out would notice it. So each of these gets a deliberate break as well, one at a time, in which the test fails on its own rows:

- an unfinished alert counts up to the time of loading (AC3)
- the alerts of the day of loading count (AC1)
- the alerts of the day of the earliest record count (AC1)
- an alert belongs to the year in which it ended (AC1)
- the change skips a year without alerts and uses the one before it (AC4)
- a year without a complete day is listed (AC1, "no complete day")
- the change is the difference of the rounded averages (AC2)
- the change is the difference of two divided means (AC2, 1802 s and 1532 s)
- a number that rounds to 0 has no sign (AC2)
- the year comes from the computer's time zone (AC1, at least in America/New_York)

Record what was broken, the test and the failure. Undo each at once and check the hashes of the files afterwards. If a break in days.ts makes tests of other stories fail, filter so that only the named tests run. Mark each test that passed at its first run in `tdd.md`, either as a guard test, with the test of its criterion that has a normal red run, or as a test of absence.

## Changes to existing tests

The tests of tab isolation in `longest-streak.spec.ts` (US-005-AC1), `alert-free-period.spec.ts` (US-006-AC1) and `weekday-ranking.spec.ts` (US-007-AC1) expect no table on this tab. They now expect the new headings there: one entry in `ownHeadings`. Nothing else in them changes.
