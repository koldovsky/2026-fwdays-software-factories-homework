# 0016: Complete days, split alerts and the ranking table

- **Date:** 2026-12-26
- **Decided by:** Architect-agent, for US-003
- **Status:** technical decision, open to the human's review

## Context

US-003 to US-010 share rules from [decision 0009](0009-alerts-contract-and-mvp-answers.md): complete days in Kyiv time, alerts split at midnight, and the forms of dates and durations. US-003 is the first of them, so it decides where the shared parts live. US-002 left one point open: the time of loading.

## Decision

1. **A day is a text `YYYY-MM-DD`**, the date in Kyiv. Such texts sort in the order of time and do not depend on the computer's time zone. The next day is found by counting dates, not by adding 24 hours, because a day in Kyiv can last 23 or 25 hours.
2. **The time of loading** is the moment when the answer of a successful request has arrived, read from the computer's clock and turned into Kyiv time. The app reads the clock as soon as Angular's HTTP client hands over the answer, before it reads the records (FE-checker review 1 of US-003, O2). The app keeps the first and the last complete day of that load next to the alerts. If the page stays open after midnight, they do not change until the history is loaded again.
3. **The earliest record** is the earliest of all records, also when it is an end record that belongs to no alert. The stories say "record", not "alert".
4. **A part of an alert on a day** runs from the later of the alert's start and the day's start to the earlier of the alert's end and the day's end, measured in time that really passed.
5. **Answers are plain functions** that get the alerts and the complete days and return rows. A small component for each question shows them, and only while its tab is selected and the history is loaded.
6. **Rankings are shown in a Material table** with a header row and a row for each place. It is not shown when there are no rows.

## Alternatives not chosen

| Alternative | Why not |
| --- | --- |
| `Date` objects for days | They bring in the computer's time zone |
| The start of the request as the time of loading | The stories say "loaded". The two differ only if the load runs over midnight, and then by the seconds of the request |
| The time in the server's answer | Neither the contract nor a story names it |
| A numbered HTML list | The place would come from the browser's style, and the dates and durations would not line up in columns |

## Consequences

- If the computer's clock is wrong, "yesterday" is wrong too.
- US-004 to US-010 can use the same days, forms and table. Each story adds only what it needs.
- With no alert time on any complete day, the tab shows only its heading. US-003 leaves that case out of scope.
