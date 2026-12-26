# US-007: Rank the days of the week

Story: `factory/stories/US-007.md`, SHA-256 `3571650c93fa951a5bf25909558a56dc4de7bb7db41b8111d002372e9c29039d`

## Why

The sixth and seventh of the ten answers: which days of the week usually have an alert, and which have the most alert time.

## What Changes

- The tab "Days of the week by alert probability" shows a table with the seven days of the week and their probability, highest first.
- The tab "Days of the week by average total alert time" shows the same table with their average, highest first.

## Capabilities

### New Capabilities

- `days-of-the-week`: the days of the week ranked by alert probability and by average total alert time.

### Modified Capabilities

None.

## Impact

- Code: `alerts-statistic/src/app/`.
- No new packages.
