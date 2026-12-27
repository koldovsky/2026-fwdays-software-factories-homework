# 0019: Days of the week: which day it is, and how a percentage is rounded

- **Date:** 2026-12-26
- **Decided by:** Architect-agent, for US-007
- **Status:** technical decision, open to the human's review

## Context

US-007 ranks the seven days of the week. Days are Kyiv dates as texts ([decision 0016](0016-complete-days-and-rankings.md)). The story says how a duration is rounded, but for percentages only that they have one decimal.

## Decision

1. **The day of the week belongs to the date.** It is calculated from the text `YYYY-MM-DD` as if it were UTC, so neither the computer's time zone nor the length of the day matters.
2. **Percentages** are rounded to the nearest tenth, halves up, like the durations of the story: 6.25% is "6.3%".
3. **One component shows both lists**, with the kind of value as its input, as for the two streaks of US-005.

## Alternatives not chosen

| Alternative | Why not |
| --- | --- |
| `getDay()` of a `Date` | It uses the computer's time zone: in New York a Kyiv Monday would be a Sunday |
| `toFixed(1)` of the percentage | It rounds the binary number, so a half can go down |

## Consequences

- Two days of the week can show the same value in different places, because the order uses the values before rounding.
- With less than one complete week, which the story leaves out of scope, only the days of the week that have a complete day are listed.
