# date-comparison

## ADDED Requirements

### Requirement: Picking a complete day

The tab "Compare a date with yearly averages" SHALL have a date picker that allows only complete days in Kyiv time. For a text that is not one of these days it SHALL show the message "Choose a date from <first complete day> to <last complete day>." and no comparison.

#### Scenario: Before a date is picked (US-009-AC1)

- **WHEN** the history is loaded and no date is picked
- **THEN** the tab shows the date picker and no comparison

#### Scenario: Allowed dates (US-009-AC2)

- **WHEN** the history of the example is loaded on 5 January 2024 at 12:00
- **THEN** the picker allows every date from 30 December 2023 to 4 January 2024, and not 29 December 2023 or 5 January 2024

#### Scenario: Another text (US-009-AC3)

- **WHEN** the user types 5 January 2024, or a text that is not a date
- **THEN** the tab shows "Choose a date from 30 December 2023 to 4 January 2024." and no comparison

#### Scenario: Typed forms of a date (US-009-AC3, decision 0021)

- **WHEN** the user types 3 January 2024 as "3 January 2024", "3 Jan 2024", "2024-01-03" or "03.01.2024"
- **THEN** the tab compares 3 January 2024
- **AND** "03/01/2024" gives the message

#### Scenario: No data (US-009-AC8)

- **WHEN** the history is loading or could not be loaded
- **THEN** the tab shows neither the date picker nor a comparison

### Requirement: Comparison with the average day of each year

For a picked date the tab SHALL show the date, its total alert time and every calendar year that has a complete day, oldest first, with its average total alert time per day and the signed difference of the date, calculated before rounding, in minutes and in percent of the average. Days without an alert SHALL count as 0 minutes.

#### Scenario: Results in the example of the story (US-009-AC4)

- **WHEN** the user picks 3 January 2024 in the example
- **THEN** the total is 1 h 20 min, "2023 (incomplete)" shows 30 min and "+50 min (+166.7%)", and "2024 (incomplete)" shows 50 min and "+30 min (+60.0%)"

#### Scenario: Another date (US-009-AC5)

- **WHEN** the user picks another date
- **THEN** the tab shows only the results for the new date

#### Scenario: A year without alert time (US-009-AC6)

- **WHEN** the example has no alert from 31 December 2023, and the user picks 3 January 2024
- **THEN** the average of 2023 is 0 min and the difference is "+1 h 20 min" without a percentage

#### Scenario: An alert that has not ended (US-009-AC7)

- **WHEN** the example also has an alert from 4 January 2024 at 22:00 that has not ended
- **THEN** the results stay the same
