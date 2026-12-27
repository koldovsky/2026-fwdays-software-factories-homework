# US-010: Statistics for a date

Story: `factory/stories/US-010.md`, SHA-256 `b7a15c7250f4a8ad2a3105b3304bf1fadd0c2c7646ed36f02d4862ab7c9ba384`

## Why

The last of the ten answers: what happened on one day, without working through raw records.

## What Changes

- The tab "Statistics for a date" shows the date picker of US-009.
- For a picked date it shows four figures and a list of its alerts with start, end, full duration and causes, or "No alerts on this date."

## Capabilities

### New Capabilities

- `date-statistics`: the figures and the alerts of one complete day.

### Modified Capabilities

None.

## Impact

- Code: `alerts-statistic/src/app/`.
- No new packages.
