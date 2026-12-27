# US-005: Longest streaks of days without and with alerts

Story: `factory/stories/US-005.md`, SHA-256 `259d4269d177672bbedbfa1961ad87d856d347f08bd916fc9994b72174d1231a`

## Why

The third and the fifth of the ten answers: the calmest and the hardest runs of whole days.

## What Changes

- The tabs "Longest alert-free streak" and "Longest streak with alerts" each show a table with at most three streaks: first and last date, and the number of days.
- The other tabs stay as they are.

## Capabilities

### New Capabilities

- `alert-streaks`: the longest runs of complete days of the same kind, without or with alerts.

### Modified Capabilities

None.

## Impact

- Code: `alerts-statistic/src/app/`.
- No new packages.
