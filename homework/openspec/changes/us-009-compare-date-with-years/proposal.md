# US-009: Compare a date with yearly averages

Story: `factory/stories/US-009.md`, SHA-256 `5c734852b56631b9a207c052c0db31b6f33bc63a490a6b2bf1bafdd8e1b1dbc9`

## Why

The ninth of the ten answers: how bad one day was, next to the average day of each year.

## What Changes

- The tab "Compare a date with yearly averages" shows a date picker that allows only complete days.
- For a picked date it shows the total alert time and a table with every calendar year that has a complete day: the year, its average total alert time per day and the difference of the date.
- For anything else in the field it shows a message with the allowed dates.

## Capabilities

### New Capabilities

- `date-comparison`: picking a complete day, and comparing its total alert time with the average day of each year.

### Modified Capabilities

None.

## Impact

- Code: `alerts-statistic/src/app/`.
- No new packages. The date picker, the form field and the forms module are part of packages that are installed.
