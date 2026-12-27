# US-008: Average alert duration by year

Story: `factory/stories/US-008.md`, SHA-256 `5a1c33a6ced73bde6a90819df19335eafb8c313a7772eebebba1a2c1ec045e61`

## Why

The eighth of the ten answers: whether alerts are getting longer or shorter.

## What Changes

- The tab "Average alert duration by year" shows a table with every calendar year that has a complete day: the year, the average duration of its alerts and the change from the year before.
- The table component can be used without the column "Place". The other tabs look and work as before.

## Capabilities

### New Capabilities

- `average-duration-by-year`: the mean duration of an alert in each year, and its change.

### Modified Capabilities

None.

## Impact

- Code: `alerts-statistic/src/app/`.
- No new packages.
