# Design

The story was read for open behaviour before planning (decision 0022): the decisions named here settle what it leaves open, so there was no question for the human.

Uses the date picker of `factory/decisions/0021-date-picker.md` as US-009 built it, the split at midnight of `factory/decisions/0016-complete-days-and-rankings.md`, the table of `0020-changes-between-years.md` and the times of `0018-alert-free-periods.md`. No new architecture decision.

## Structure

| File in `alerts-statistic/src/app/` | Contents |
| --- | --- |
| `alerts-of-day.ts` | The function for this question: alerts and a day in; the alerts in the list, the number, sum and longest of the durations of those that started on the day, and the alert time on the day out |
| `date-statistics.ts` | The component for this question |
| `format.ts` | The causes as text, and a time without its date |
| `questions.ts`, `app.ts`, `app.html` | Show the component when the history is loaded and its tab is selected |

Names may differ if that is clearer. The picker is used as it is.

## Behaviour

- **Alerts of the date:** only alerts that have ended.
  - Started on it: the Kyiv date of the start is the date. Also an alert that starts at 00:00:00, and one that ends in the second in which it began.
  - Carried over: it started on an earlier date and ended after 00:00:00 of the date. One that ends exactly at 00:00:00 was not active after midnight, so it is not an alert of this date: no row, no time.
  - An alert counts also when it began before the first complete day or ended on the day of loading.
- **Figures:** a definition list with exactly these labels and this order: "Alerts started", "Total alert time", "Average alert duration", "Longest alert".
  - Total alert time: the parts of all these alerts that fall on the date, in time that really passed. A whole day is 24 h, 23 h on 31 March 2024 and 25 h on 27 October 2024.
  - Average and longest: the full durations of the alerts that started on the date, also when they end on a later date. "–" (en dash) if none did.
- **List:** a table with the headings "Start", "End", "Duration" and "Causes", earliest start first.
  - A start or end on the picked date is "10:00", on another date "7 February 2024, 23:00". An alert that ends at midnight after the date shows "9 February 2024, 00:00".
  - Times are cut to the minute, not rounded: 10:00:59 is "10:00" (the human's words in decision 0018: "Keep them cut").
  - Duration: the full one, rounded to the nearest minute, half up, also for a carried-over alert.
- **Causes:** "missile", "drone", "ballistic", "massive drone", then "misaligned", in this order whatever the order in the records, separated by ", ". Each at most once. Without causes "not specified". The name that the source gave for an unknown cause is never shown (decision 0011).
- **No alerts:** the date and "No alerts on this date.", without the figures and the list.
- **Shown for a picked date:** the date as a heading of level 2, then the figures and the list.
- **The repeated hour in October:** the times are written as the source gave them, and a time in that hour means the first of the two (decision 0011, point 3). So a row can show "03:38", "04:04" and "1 h 26 min", as on 25 October 2026 in the real history.

## Checks for the acceptance criteria

All criteria are checked through `App`, as for US-009. Expected texts are written out in the test.

| Criterion | Check |
| --- | --- |
| US-010-AC1 | The field and the button of the calendar; no date, figures, list, "No alerts" text or message |
| US-010-AC2 | In the calendar every date from 2 to 11 February 2024 can be clicked; 1 and 12 February are disabled and give nothing |
| US-010-AC3 | 12 February, 1 February and texts that are not a date: exactly the message and nothing else, from an empty field and after an allowed date |
| US-010-AC4 | 8 February: exactly the four labels and values, in order |
| US-010-AC5 | 8 February: exactly the four rows, in order, with the headings |
| US-010-AC6 | 9 February: the figures and the one row |
| US-010-AC7 | 5 February: the date and the text; no figures and no table |
| US-010-AC8 | From 8 to 9 to 5 February and back: only the results of the new date |
| US-010-AC9 | With the unfinished alert, 11 February: the text, no figures, no table |
| US-010-AC10 | No field, no button of the calendar and no statistics while loading, after a failure and during a retry, each in a test of its own. They appear after the retry succeeds |
| US-010-AC11 | "drone, misaligned" and "misaligned"; "missile-drone" is nowhere on the page; the figures of AC4 and the other rows of AC5 are the same |

Edges, each in a test with the ID of the criterion it belongs to:

- **An alert that ends exactly at 00:00** (AC7): the day that begins shows "No alerts on this date."; the day before (AC5) shows the end with its date.
- **An alert that ends one second after 00:00** (AC6): carried over, "0 min" in total, end "00:00".
- **An alert that starts at 00:00** (AC4) started on the date.
- **An alert over the whole date** (AC6): 24 h 0 min; start and end with their dates; 23 h 0 min on 31 March and 25 h 0 min on 27 October 2024.
- **An alert that begins before the first complete day** (AC6) and **one that ends on the day of loading** (AC5).
- **An alert that starts on the date and ends on the next** (AC4): full duration in the average and the longest, only its part in the total.
- **The longest alert** (AC4) is neither the first nor the last one of the date.
- **The repeated hour** (AC5): 27 October 2024 from 03:38 to 04:04 shows these times and "1 h 26 min".
- **An alert of no length** (AC4): counted and listed, "0 min".
- **Rounding** (AC4, AC5): half a minute up in a duration, in the average and in the total, and just below half a minute down; the average from exact durations, not from rounded ones; 59 min 30 s is "1 h 0 min".
- **Times cut to the minute** (AC5): 10:00:59 to 10:45:59 shows "10:00", "10:45" and "45 min".
- **Order of the list** (AC5) from records newest first and in a mixed order.
- **Causes** (AC5, AC11): all four and an unknown one in the reverse order; two different unknown causes give "misaligned" once.
- **A date typed with dots** (AC3, decision 0021): "08.02.2024" gives the statistics of 8 February, and "02/08/2024" the message.
- **Emptying the field** (AC1) after a date: nothing of it remains.
- **No complete day** (AC1): the tab shows only its heading.
- **Time zones** (AC2, AC5): on a computer in UTC, Europe/Kyiv, America/New_York and Pacific/Auckland a click and typing give the same date, figures and rows, for 27 October 2024 too. First check that the zone really is set.
- **Isolation** (AC4): the statistics are on their own tab only, and the comparison and the tables stay on theirs.

The picker itself is covered by the tests of US-009. Do not repeat its lists of texts, zones and months here.

## Order of the tests

1. **Picker on this tab:** AC1, AC2, AC3. Red: there is no field. Then the code.
2. **Statistics:** AC4 to AC9 and AC11 with their edges. Red: no figures, list or text. Then the code.
3. **AC10** and the other tests of absence: deliberate breaks.

As in US-009, each test about something left out also gets a deliberate break in which it fails on its own assertion, one at a time:

- an unfinished alert counts up to the time of loading (AC9)
- an alert that ends exactly at 00:00 counts as carried over (AC7)
- a carried-over alert counts as started (AC6); it is missing from the list (AC5, AC6)
- the total uses full durations, or leaves out the carried-over part (AC4)
- the average and the longest use only the part on the date (AC4)
- times are rounded (AC5)
- the source's name of an unknown cause is shown; "misaligned" for each unknown cause (AC11)
- figures or an empty list next to "No alerts on this date." (AC7)
- results of the earlier date stay (AC8); a comparison with the date stays after a text that is not allowed (AC3)
- the statistics stay after the field is emptied (AC1); the picker is shown without a complete day (AC1)
- the picker is outside the check of the loaded state (AC10)
- the statistics are on every tab (AC4)

Undo each at once and compare the hashes of the files. Repeat a break if the code that it covers changes later. Mark each test that passed at its first run in `tdd.md`, as a guard test or a test of absence. Every one of them, also a single case of `it.each`, needs a break in which exactly it fails.

The only exception is a guard test added for a mutant that survived (decision 0022): the recheck of the mutation run is its red run, and `tdd.md` names the place of the mutant. One recheck is enough; mutants that still survive get a reason in `mutation.md`.

## Changes to existing tests

`date-comparison.spec.ts` (US-009, isolation): it expects no date field on this tab, and now there is one. The check of the comparison itself stays: no date, total or table of US-009 there. Nothing else changes in existing tests.
