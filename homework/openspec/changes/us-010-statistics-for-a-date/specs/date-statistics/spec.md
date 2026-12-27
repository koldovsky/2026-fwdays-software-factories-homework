# date-statistics

## ADDED Requirements

### Requirement: Picking a complete day for its statistics

The tab "Statistics for a date" SHALL have a date picker that allows only complete days in Kyiv time. For a text that is not one of these days it SHALL show the message "Choose a date from <first complete day> to <last complete day>." and no statistics.

#### Scenario: Before a date is picked (US-010-AC1)

- **WHEN** the history is loaded and no date is picked
- **THEN** the tab shows the date picker and no statistics

#### Scenario: Allowed dates (US-010-AC2)

- **WHEN** the history of the example is loaded on 12 February 2024 at 12:00
- **THEN** the picker allows every date from 2 to 11 February 2024, and not 1 or 12 February 2024

#### Scenario: Another text (US-010-AC3)

- **WHEN** the user types 12 February 2024, or a text that is not a date
- **THEN** the tab shows "Choose a date from 2 February 2024 to 11 February 2024." and no statistics

#### Scenario: No data (US-010-AC10)

- **WHEN** the history is loading or could not be loaded
- **THEN** the tab shows neither the date picker nor statistics

### Requirement: Figures and alerts of a date

For a picked date the tab SHALL show the number of alerts that started on it, the alert time that falls on it, and the average and the longest full duration of the alerts that started on it. It SHALL list the carried-over alerts and the alerts that started on the date, earliest first, with start, end, full duration and causes. Only alerts that have ended SHALL count.

#### Scenario: Figures of the example (US-010-AC4)

- **WHEN** the user picks 8 February 2024 in the example
- **THEN** the tab shows Alerts started 3, Total alert time 4 h 15 min, Average alert duration 55 min, Longest alert 1 h 0 min

#### Scenario: List of the example (US-010-AC5)

- **WHEN** the user picks 8 February 2024 in the example
- **THEN** the list has the four rows of the story, the carried-over alert first

#### Scenario: Only a carried-over alert (US-010-AC6)

- **WHEN** the user picks 9 February 2024 in the example
- **THEN** the tab shows Alerts started 0, Total alert time 30 min, "–" for the average and the longest alert, and one row

#### Scenario: A date without alerts (US-010-AC7)

- **WHEN** the user picks 5 February 2024 in the example
- **THEN** the tab shows the date and "No alerts on this date.", and no figures or list

#### Scenario: Another date (US-010-AC8)

- **WHEN** the user picks another date
- **THEN** the tab shows only the results for the new date

#### Scenario: An alert that has not ended (US-010-AC9)

- **WHEN** the example also has an alert from 11 February 2024 at 22:00 that has not ended, and the user picks that date
- **THEN** the tab shows "No alerts on this date."

#### Scenario: An unknown cause (US-010-AC11)

- **WHEN** an alert has the causes missile-drone and drone, and another only missile-drone
- **THEN** their causes are "drone, misaligned" and "misaligned"
