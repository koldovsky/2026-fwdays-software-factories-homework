# alert-free-periods

## ADDED Requirements

### Requirement: Longest alert-free periods

The tab "Longest alert-free period" SHALL list at most three periods from the end of one alert to the start of the next, longest first and the later one first for equal lengths before rounding. Each row SHALL show the place, the start, the end and the length.

#### Scenario: The example of the story (US-006-AC1)

- **WHEN** the history of the example is loaded on 20 March 2024 at 12:00
- **THEN** the rows are 1, 4 March 2024, 01:30, 8 March 2024, 06:00, 4 d 4 h 30 min; 2, 10 March 2024, 07:00, 13 March 2024, 08:15, 3 d 1 h 15 min; 3, 8 March 2024, 06:20, 10 March 2024, 06:20, 2 d 0 h 0 min

#### Scenario: An alert that has not ended (US-006-AC2)

- **WHEN** the example also has an alert that started on 20 March at 11:00 and has not ended
- **THEN** the first row is 14 March 2024, 10:00 to 20 March 2024, 11:00 with 6 d 1 h 0 min, followed by the first two periods of the example

#### Scenario: An end record without a start (US-006-AC3)

- **WHEN** the history also has an end record from 20 February 2024 at 10:00 without a start record
- **THEN** the list stays as in the example

#### Scenario: The clocks go forward (US-006-AC4)

- **WHEN** the only alerts are from 30 March 2024 11:00 to 12:00 and from 31 March 2024 12:00 to 13:00
- **THEN** the tab lists one period of 23 h 0 min

#### Scenario: No data (US-006-AC5)

- **WHEN** the history is loading or could not be loaded
- **THEN** the tab shows no list
