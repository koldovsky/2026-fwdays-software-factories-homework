# 0021: The date picker of "Compare a date with yearly averages" and "Statistics for a date"

- **Date:** 2026-12-27
- **Decided by:** the human for point 1, with the word "C"; the Architect-agent for the other points, for US-009 and US-010
- **Status:** point 1 is a decision of the human. The other points are technical decisions, open to the human's review

## Context

US-009 and US-010 have the same Angular Material date picker with the same allowed dates and the same message. The app's days are Kyiv dates as texts ([decision 0016](0016-complete-days-and-rankings.md)). Material's native date adapter uses JavaScript dates in the computer's time zone and reads typed text with `Date.parse`: "5" and "2024" become dates, and "03/01/2024" becomes 1 March.

The stories say what happens when the user types something that is not an allowed day, but not in which forms a date can be typed. The Architect-agent asked, and the main chat put it to the human as "Which typed dates should the field accept, A, B or C, with the stories left unchanged?":

- A: only the form in which the app writes dates, "3 January 2024".
- B: A, plus "3 Jan 2024" and "2024-01-03", which can only be read one way.
- C: B, plus "03.01.2024" with dots, always read as day.month.year. "03/01/2024" with slashes still gives the message, because it can also be read as 1 March.

## Decision

1. **Typed forms: C.** The stories stay as they are, without a new version. This applies to US-009 and US-010.
2. **Details of these forms** that C does not name. Each is read in the only way that a user can mean, or gives the message:
   - Accepted: upper or lower case, extra spaces around or between the words, "03 January 2024", "3.1.2024" without zeros, and "3 Sept 2024" next to "3 Sep 2024", because the calendar itself writes "SEPT".
   - The message: a year with two digits, "2024-1-3", "3. 1. 2024", "3 Jan. 2024", a date with a time or other text, and a date that does not exist.
   - When the user leaves the field, it shows the date in the form of the app, so the user sees how it was read.
3. **One component** for the field, the calendar and the message. It gets the complete days and gives the picked day as `YYYY-MM-DD`, or nothing.
4. **A JavaScript date only carries year, month and day** between the app and Material. It is built from these three numbers and read back as these three numbers, so the computer's time zone does not matter. The calendar marks today's date in Kyiv.
5. **The result follows the text at once**, not only after the user leaves the field. So the tab never shows a result next to a text that does not belong to it.
6. **An empty field** is the same as before a date is picked: no message and no result.
7. **Without a complete day** the tab shows only its heading, because there is no date to pick and none to name in the message.

## Alternatives not chosen

| Alternative | Why not |
| --- | --- |
| Material's native adapter without changes | It selects days that the user did not write, and reads 03/01/2024 in the American order without a sign |
| An adapter for days as texts | It has to rebuild the whole calendar arithmetic for no visible difference |
| A date library with its adapter | Needs an installation |

## Consequences

- While the user types a date, the message is visible until the date is complete.
- The picked date is gone when the user opens another tab. Both stories leave taking it over to another tab out of scope.
