# US-003: Worst day by total alert time

Story: `factory/stories/US-003.md`, SHA-256 `ee632a4ca303bda5017db8fe2952dd15c58c50a1f7ae0b6134e060e316417472`

## Why

This is the first of the ten answers: which days had the most alert time.

## What Changes

- The tab "Worst day by total alert time" shows a table with the three days with the highest total alert time: place, date and total.
- The app remembers which days of the loaded history are complete.
- The other nine tabs stay as they are.

## Capabilities

### New Capabilities

- `day-rankings`: rankings of days by their alerts.

### Modified Capabilities

None. Loading and its messages stay as US-002 made them.

## Impact

- Code: `alerts-statistic/src/app/`.
- No new packages: the Material table is already installed.
