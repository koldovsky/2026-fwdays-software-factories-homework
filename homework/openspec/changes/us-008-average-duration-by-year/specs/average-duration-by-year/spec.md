# average-duration-by-year

## ADDED Requirements

### Requirement: Average duration of an alert by year

The tab "Average alert duration by year" SHALL list every calendar year that has at least one complete day, oldest first, with the mean duration of the alerts that started on its complete days and have ended, and SHALL mark a year in which not every day is complete. It SHALL show the change from the previous year in the list, calculated before rounding, in minutes and in percent.

#### Scenario: Years and averages in the example of the story (US-008-AC1)

- **WHEN** the history of the example is loaded on 1 March 2025 at 13:00
- **THEN** the list is "2023 (incomplete)" 2 h 0 min, "2024" 1 h 10 min, "2025 (incomplete)" 1 h 17 min

#### Scenario: Changes in the example of the story (US-008-AC2)

- **WHEN** the history of the example is loaded on 1 March 2025 at 13:00
- **THEN** the changes are "–", "-50 min (-41.7%)" and "+7 min (+10.0%)"

#### Scenario: A change that rounds to 0 (US-008-AC2, decision 0020)

- **WHEN** the average is 20 seconds longer than 1 h 10 min in the year before
- **THEN** the change is "+0 min (+0.5%)"

#### Scenario: An alert that has not ended (US-008-AC3)

- **WHEN** the example has an alert from 28 February 2025 at 22:00 that has not ended, and not the alert of 1 March
- **THEN** the list stays as in the example

#### Scenario: A year without alerts (US-008-AC4)

- **WHEN** the example has no alerts that started in 2024
- **THEN** 2024 shows "No alerts", and the change is "–" for 2024 and 2025

#### Scenario: Loaded on the first day of a year (US-008-AC5)

- **WHEN** the example without the alerts of 2025 is loaded on 1 January 2025
- **THEN** the list shows only 2023 and 2024

#### Scenario: No data (US-008-AC6)

- **WHEN** the history is loading or could not be loaded
- **THEN** the tab shows no list
