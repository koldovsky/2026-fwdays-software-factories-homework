# alert-streaks

## ADDED Requirements

### Requirement: Days with and without an alert

A complete day SHALL count as a day with an alert if any part of an ended alert falls on it, in Kyiv time. Every other complete day SHALL count as a day without an alert.

#### Scenario: An alert that ends at midnight (US-005-AC3)

- **WHEN** the alert of 13 June ends on 14 June at 00:00
- **THEN** the third alert-free streak is 14 June 2024 – 15 June 2024, 2 days, and the third streak with alerts is 13 June 2024, 1 day

#### Scenario: An alert that has not ended (US-005-AC5)

- **WHEN** an alert started on 20 June at 22:00 and has not ended, and the alert of 21 June is left out
- **THEN** both lists stay as in the example

### Requirement: Longest streaks

The tabs "Longest alert-free streak" and "Longest streak with alerts" SHALL each list at most three unbroken runs of complete days of their kind, longest first and the later one first for equal lengths. Each row SHALL show the place, the first and the last date, and the number of days.

#### Scenario: Alert-free streaks of the example (US-005-AC1)

- **WHEN** the history of the example is loaded on 21 June 2024 at 12:00
- **THEN** "Longest alert-free streak" lists 1, 6 June 2024 – 9 June 2024, 4 days; 2, 18 June 2024 – 20 June 2024, 3 days; 3, 11 June 2024 – 12 June 2024, 2 days

#### Scenario: Streaks with alerts of the example (US-005-AC2)

- **WHEN** the history of the example is loaded on 21 June 2024 at 12:00
- **THEN** "Longest streak with alerts" lists 1, 3 June 2024 – 5 June 2024, 3 days; 2, 16 June 2024 – 17 June 2024, 2 days; 3, 13 June 2024 – 14 June 2024, 2 days

#### Scenario: Fewer than three streaks (US-005-AC4)

- **WHEN** the alerts of 10, 16 and 17 June are left out
- **THEN** "Longest streak with alerts" lists only 3 June 2024 – 5 June 2024 and 13 June 2024 – 14 June 2024

#### Scenario: No data (US-005-AC6)

- **WHEN** the history is loading or could not be loaded
- **THEN** neither tab shows a list
