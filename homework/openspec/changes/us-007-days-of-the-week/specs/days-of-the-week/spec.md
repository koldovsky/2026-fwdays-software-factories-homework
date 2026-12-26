# days-of-the-week

## ADDED Requirements

### Requirement: Days of the week ranked by probability and by average

The two tabs SHALL list all seven days of the week, highest value before rounding first and equal values from Monday to Sunday. The value SHALL be the share of the complete days with an alert on one tab, and the alert time for each complete day on the other. Each row SHALL show the place, the English name of the day and the value.

#### Scenario: Probability in the example of the story (US-007-AC1)

- **WHEN** the history of the example is loaded on 19 February 2024 at 12:00
- **THEN** the rows are 1 Monday 100.0%, 2 Wednesday 50.0%, 3 Thursday 50.0%, 4 Saturday 50.0%, 5 Tuesday 0.0%, 6 Friday 0.0%, 7 Sunday 0.0%

#### Scenario: Average in the example of the story (US-007-AC2)

- **WHEN** the history of the example is loaded on 19 February 2024 at 12:00
- **THEN** the rows are 1 Monday 1 h 30 min, 2 Thursday 1 h 0 min, 3 Wednesday 30 min, 4 Saturday 23 min, 5 Tuesday 0 min, 6 Friday 0 min, 7 Sunday 0 min

#### Scenario: One of three (US-007-AC3)

- **WHEN** one of three complete Mondays has an alert
- **THEN** the probability for Monday is "33.3%"

#### Scenario: Two alerts on one day (US-007-AC4)

- **WHEN** a day has two alerts
- **THEN** it counts as one day with an alert, and both alerts add to the total alert time

#### Scenario: An alert that has not ended (US-007-AC5)

- **WHEN** the example has an alert from 18 February at 22:00 that has not ended, and not the alert of 19 February
- **THEN** both lists stay as in the example

#### Scenario: An alert from before the first complete day (US-007-AC6)

- **WHEN** the first alert of the example ends on 5 February at 01:00 instead
- **THEN** the average for Monday is 2 h 0 min and the probability for Sunday is 0.0%

#### Scenario: No data (US-007-AC7)

- **WHEN** the history is loading or could not be loaded
- **THEN** neither tab shows a list
