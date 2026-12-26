# day-rankings

## ADDED Requirements

### Requirement: Worst days by total alert time

The tab "Worst day by total alert time" SHALL list at most three complete days with alert time, highest total first and the later day first for equal totals. Each row SHALL show the place, the date and the total. Only ended alerts SHALL count, and an alert that crosses midnight in Kyiv SHALL be split between its days.

#### Scenario: The example of the story (US-003-AC1)

- **WHEN** the history of the example is loaded on 20 May 2024 at 12:00
- **THEN** the rows are 1, 2 May 2024, 4 h 30 min; 2, 9 May 2024, 3 h 0 min; 3, 6 May 2024, 3 h 0 min

#### Scenario: More equal totals than places (US-003-AC2)

- **WHEN** 14 May also has an alert of 3 hours
- **THEN** the days are 2 May, 14 May and 9 May, and 6 May is not listed

#### Scenario: Fewer than three days (US-003-AC3)

- **WHEN** the alerts that started on 5 and 12 May are left out
- **THEN** only 2 May and 9 May are listed

#### Scenario: An alert from before the first complete day (US-003-AC4)

- **WHEN** the first alert ends on 30 April at 05:00
- **THEN** the first row is 30 April 2024 with 5 h 0 min

#### Scenario: An alert that has not ended (US-003-AC5)

- **WHEN** an alert started on 19 May at 22:00 and has not ended
- **THEN** the rows stay as in the example

#### Scenario: No data (US-003-AC6)

- **WHEN** the history is loading or could not be loaded
- **THEN** the tab shows no list
