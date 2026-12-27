# US-004: Day with the longest single alert

Story: `factory/stories/US-004.md`, SHA-256 `8749e4fd7498717b8fac192b6e0c6b63bf918251ad277695851627074e8ad187`

## Why

The second of the ten answers: when an alert went on the longest without a break.

## What Changes

- The tab "Day with the longest single alert" shows a table with three different days and the duration of each day's longest alert.
- The other tabs stay as they are.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `day-rankings`: adds this ranking to the one of US-003.

## Impact

- Code: `alerts-statistic/src/app/`.
- No new packages.
