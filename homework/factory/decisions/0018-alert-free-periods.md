# 0018: Alert-free periods: table columns, times and lengths

- **Date:** 2026-12-26
- **Decided by:** Architect-agent, for US-006
- **Status:** technical decision, open to the human's review. The human confirmed point 2 on 2026-12-26 ("Keep them cut"): times are cut to the minute, not rounded. This also applies to the times in US-010

## Context

US-006 lists periods from the end of one alert to the start of the next. Its rows have a start, an end and a length, but the table of [decision 0016](0016-complete-days-and-rankings.md) has one column for the dates and one for the value. The story writes a time as "4 March 2024, 01:30" and a length as "4 d 4 h 30 min". The times of the source have seconds, and the story says how to round a length but not what happens to the seconds of a start or end.

## Decision

1. **Table.** A ranking has the column "Place" and then any number of text columns with their headings. The tables of US-003 to US-005 keep their two.
2. **Start and end** are written without the seconds and are not rounded, as a clock with hours and minutes shows them: 01:30:45 is "01:30". The story asks for rounding only for lengths.
3. **Lengths** use the exact times, are rounded to minutes and are then written. 23 h 59 min 30 s is "1 d 0 h 0 min".
4. **Alerts, not records, limit a period.** How records become alerts was settled in US-002, so an end record without an alert does not begin a period, and an unfinished alert ends the one before it.

## Alternatives not chosen

| Alternative | Why not |
| --- | --- |
| Start and end in one column, "4 March 2024, 01:30 – 8 March 2024, 06:00" | The story lists start and end as separate columns |
| Round a start or end to the nearest minute | An alert that began at 23:59:40 would be shown on the next day |
| Show the seconds | The story's form has none |

## Consequences

- A length can differ by up to a minute from the difference of the two times shown, because the seconds are not shown.
- US-010 shows times too. It can use the same form.
