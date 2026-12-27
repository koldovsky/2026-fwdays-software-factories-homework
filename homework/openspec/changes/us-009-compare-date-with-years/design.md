# Design

Uses the complete days and the split at midnight of `factory/decisions/0016-complete-days-and-rankings.md`, and the year marks, the signed change and the table of `factory/decisions/0020-changes-between-years.md`. What is new, the date picker for US-009 and US-010, is in `factory/decisions/0021-date-picker.md`.

## Structure

| File in `alerts-statistic/src/app/` | Contents |
| --- | --- |
| `day-adapter.ts` | The conversion between a day `YYYY-MM-DD` and a JavaScript date, Material's native date adapter with a strict `parse`, and the date formats |
| `day-picker.ts` | The component with the field, the calendar and the message. In: the complete days. Out: the picked day as `YYYY-MM-DD`, or `null` |
| `daily-averages.ts` | The function for this question: alerts and complete days in, the years with the sum of their alert time and the number of their complete days out |
| `date-comparison.ts` | The component for this question |
| `days.ts` | If it helps, the number of complete days of each year, next to `whole` |
| `format.ts` | The reverse of `formatDay`: a day from a text such as "3 January 2024", or `null` |
| `questions.ts`, `app.ts`, `app.html` | Show the component when the history is loaded and its tab is selected |

Names may differ if that is clearer. US-010 will use `day-picker.ts` as it is, so nothing in it may be about the comparison. Add nothing else that only US-010 needs.

## Date picker

- **Material:** `matInput` with `matDatepicker`, a `mat-datepicker-toggle`, a `mat-label` "Date" and `min` and `max`, in a `mat-form-field`. Provide the adapter, the formats and the locale in the component of the picker, not in `app.config.ts`: the tests build `App` without that file.
- **Adapter:** a subclass of `NativeDateAdapter` with these changes only:
  - `parse` reads the text with the function in `format.ts`. An empty text is `null`. Any other text, also one of only spaces, that is not a date is `invalid()`.
  - `today` is the date in Kyiv (`kyivDayOf(Date.now())`), because the calendar marks it. The calendar opens at the month of the last complete day, or of the date in the field.
  - `toIso8601` gives the date of the calendar cell. The native one goes through UTC and gives the day before in zones east of UTC; Material writes it into the `min` and `max` of the field.
- **Locale `en-GB`:** dates as "3 January 2024", also in the labels of the calendar cells, and weeks from Monday.
- **A JavaScript date is only a carrier** of year, month and day at the computer's local midnight. Build it from the three numbers and read it with `getFullYear`, `getMonth` and `getDate`. Never use `Date.parse`, `toISOString` or an instant for this. Where local midnight does not exist, the date starts at 01:00, and the three numbers are still right.
- **Typed text:** the human's decision "C" (decision 0021, points 1 and 2). Accepted are "3 January 2024", "3 Jan 2024", "2024-01-03" and "03.01.2024", the last always as day.month.year. Upper or lower case, a leading zero of the day, extra spaces, "3.1.2024" and "Sept" next to "Sep" do not matter. The date must exist, and years begin at 1000: "31 February 2024", "31.02.2024" and "2023-02-29" do not exist. Everything else gives the message, such as "5", "2024", "03/01/2024", "3 January", "3 January 24", "03.01.24", "2024-1-3" or "3 January 2024 10:00". When the field is left, it shows the date in the form of the app.
- **When:** the result follows the text in the field with every change, without waiting until the user leaves the field. So a comparison never stands next to a text that does not belong to it.
- **Watch out:** `dateInput` of Material is not emitted when a text that is not a date follows an empty field or another such text. Use a form control, whose value and validity change with every input, and let the message appear as soon as it is invalid, not only after the field was left (`ErrorStateMatcher`).
- **Message:** "Choose a date from 30 December 2023 to 4 January 2024." in a `mat-error`, in full on one line or wrapped, not cut off.
- **Empty field:** the same as before a date is picked: no message, no comparison.
- **No complete day** (the earliest record is from yesterday or later): no date can be picked, so the tab shows only its heading.

## Comparison

- **Shown for a picked date:** the date as a heading of level 2, "Total alert time: 1 h 20 min", and a table with the headings "Year", "Average total alert time per day" and "Difference".
- **Total of the date:** from `alertTimeByDay`, 0 if the date has no entry.
- **Average of a year:** S / n, with S the sum of `alertTimeByDay` over the complete days of the year and n the number of its complete days, also those without an alert. A day in October or March counts as one day.
- **Difference:** T - S / n for the total T of the date, with one division at the end, because a mean can miss an exact half (decision 0020, point 2): (T * n - S) / n milliseconds, and (T * n - S) / S as the fraction.
- **Sign:** decision 0020, point 1, "Keep the sign": a real difference keeps it, also in front of a number that rounds to 0.
- **Average of 0:** no percentage. This includes a date whose total is 0 too: "0 min", not "0 min (0.0%)". This differs from US-008, whose results must not change.
- **No difference** with an average above 0: "0 min (0.0%)".

## Checks for the acceptance criteria

All criteria are checked through `App`. Expected texts are written out in the test. The calendar is part of the page outside the app's own element, so look for it in the document.

| Criterion | Check |
| --- | --- |
| US-009-AC1 | The field and the button of the calendar are there; no date, no total, no table and no message |
| US-009-AC2 | In the calendar, every date from 30 December 2023 to 4 January 2024 can be clicked, and 29 December 2023 and 5 January 2024 are disabled and give nothing when clicked |
| US-009-AC3 | 5 January 2024, 29 December 2023 and texts that are not a date: exactly the message, and no date, total or table. Both from an empty field and after an allowed date had shown a comparison |
| US-009-AC4 | The three dates give exactly the date, the total and the two rows, with the headings. Picked in the calendar and typed |
| US-009-AC5 | After another date, only the new date, total and rows |
| US-009-AC6 | Without the alert of 31 December 2023: "0 min" and "+1 h 20 min" for 2023 |
| US-009-AC7 | With the unfinished alert: all three tables of AC4 stay the same |
| US-009-AC8 | No field, no button of the calendar and no comparison while loading, after a failure and during a retry, each in a test of its own. They appear after the retry succeeds |

Edges, each in a test with the ID of the criterion it belongs to:

- **Typing back** (AC3): the text that the field shows after picking a date in the calendar, typed again, gives the same date, for a date in each of the twelve months.
- **Texts that must not select a day** (AC3): the list under "Typed text", with a history long enough that the American and the native reading would be allowed days.
- **Each accepted form** (AC3, decision 0021): gives the same date in every month, and "05.03.2024" is 5 March, not 3 May. In each form, a date that does not exist and a date outside the allowed days give the message.
- **Upper and lower case, spaces, leading zero** (AC3): accepted, and the field shows the usual form after it is left.
- **29 February** (AC3): exists in 2024, not in 2023.
- **Emptying the field** (AC1) after a date and after a message: neither remains.
- **From a message to an allowed date** (AC3): the message goes.
- **Time zones** (AC2, AC3, AC4): on a computer in UTC, Europe/Kyiv, America/New_York, Pacific/Auckland and Africa/Cairo: the limits, a click in the calendar and typing give the same date, field and total. Include 31 March and 27 October 2024 (clock changes in Kyiv), 10 March 2024 (New York) and 26 April 2024 (Cairo, where 00:00 does not exist). First check that the zone really is set, as in `worst-day.spec.ts`.
- **Clock changes in Kyiv** (AC4): an alert over the whole of 31 March 2024 gives 23 h 0 min, over 27 October 2024 25 h 0 min.
- **An alert that began before the first complete day** (AC4) gives its part to that day and to the average.
- **An alert that ends on the day of loading** (AC4) gives its part to the last complete day.
- **An alert that ends at 00:00** (AC4) gives nothing to the day that begins.
- **A whole year and a year without any alert** (AC4): no mark; the average uses 366 days in 2024.
- **Rounding** (AC4): a difference of exactly half a minute away from zero in both directions; the same from an average that is no whole number of minutes; exactly half of a tenth of a percent; the difference from the exact average and not from the rounded one.
- **Sign of a difference that rounds to 0** (AC4, decision 0020): "+0 min (+0.x%)" and "-0 min (-0.x%)". An exact zero difference is "0 min (0.0%)".
- **Average of 0** (AC6): the total of the date 0 too: "0 min".
- **No complete day** (AC1): no field.
- **Isolation** (AC4): this comparison is on its own tab only, and the other tables stay on theirs.

## Order of the tests

1. **Picker:** AC1, AC2, AC3 with their edges, seen through the message, the calendar and the date heading. Red: there is no field. Then the code.
2. **Comparison:** AC4, AC5, AC6, AC7 with their edges. Red: no total and no table. Then the code.
3. **AC8** and the other tests of absence: deliberate breaks.

A first run that fails only because there is no field or table does not show that a test about something left out would notice it. So each of these gets a deliberate break as well, one at a time, in which the test fails on its own assertion:

- the day of the earliest record is allowed; the day of loading is allowed (AC2, AC3)
- the comparison stays when a text that is not allowed follows a date; the message is missing for a text that is not a date in an empty field (AC3)
- `parse` is the native one (AC3, each text of the list that it reads as a date)
- `toDay` goes through `toISOString`; the limits are built with `new Date(day)` (time zones; name the zones in which it failed)
- an unfinished alert counts up to the time of loading (AC7)
- the average divides by the days with an alert (AC4)
- the picked date is left out of the average of its own year (AC4)
- the difference comes from the rounded average, or from two divided numbers (AC4)
- a difference that rounds to 0 has no sign (AC4)
- the average of 0 and total of 0 use the form of US-008 (AC6)
- results of the earlier date stay next to the new ones (AC5)
- the picker is outside the check of the loaded state (AC8)
- the comparison is on every tab (AC4)

If a break in shared code makes tests of other stories fail, filter so that only the named tests run. Record what was broken, the test and the failure. Undo each at once and compare the hashes of the files. Repeat a break if the code that it covers changes later. Mark each test that passed at its first run in `tdd.md`, either as a guard test, with the test of its criterion that has a normal red run, or as a test of absence.

## Changes to existing tests

`app.loading.spec.ts` (US-002-AC10) expects no button on any tab after loading. It now leaves out the button that opens the calendar; every other button still fails it. The other tests of tab isolation expect no table on this tab, and without a date there is none.
