# US-006: Longest alert-free period

Story: `factory/stories/US-006.md`, SHA-256 `2b13d49b063a4ec9d5a7f4da03d0fdbb52f2060fdc7ba34ccb925b78e3966d42`

## Why

The fourth of the ten answers: how long the calm lasted, from its exact start to its exact end.

## What Changes

- The tab "Longest alert-free period" shows a table with at most three periods: start, end and length.
- The table of the rankings can have more than one column between the place and the value. The other tabs look and work as before.

## Capabilities

### New Capabilities

- `alert-free-periods`: the longest times between two alerts.

### Modified Capabilities

None.

## Impact

- Code: `alerts-statistic/src/app/`.
- No new packages.
