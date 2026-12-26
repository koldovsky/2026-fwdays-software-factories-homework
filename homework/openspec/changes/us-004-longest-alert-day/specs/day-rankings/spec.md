# day-rankings

## ADDED Requirements

### Requirement: Days with the longest single alert

The tab "Day with the longest single alert" SHALL list at most three different complete days on which an ended alert started, each with the full duration of its longest alert, longest first and the later day first for equal durations. Each row SHALL show the place, the date and the duration.

#### Scenario: The example of the story (US-004-AC1)

- **WHEN** the history of the example is loaded on 20 May 2024 at 12:00
- **THEN** the rows are 1, 2 May 2024, 5 h 0 min; 2, 5 May 2024, 4 h 0 min; 3, 14 May 2024, 3 h 30 min

#### Scenario: An alert that ended on the day of loading (US-004-AC2)

- **WHEN** the last alert runs from 19 May 20:00 to 20 May 06:00
- **THEN** the rows are 19 May 2024, 10 h 0 min; 2 May 2024, 5 h 0 min; 5 May 2024, 4 h 0 min

#### Scenario: Fewer than three days (US-004-AC3)

- **WHEN** the alerts of 9 and 14 May are left out
- **THEN** only 2 May and 5 May are listed

#### Scenario: An alert that has not ended (US-004-AC4)

- **WHEN** an alert started on 19 May at 22:00 and has not ended
- **THEN** the rows stay as in the example

#### Scenario: No data (US-004-AC5)

- **WHEN** the history is loading or could not be loaded
- **THEN** the tab shows no list
