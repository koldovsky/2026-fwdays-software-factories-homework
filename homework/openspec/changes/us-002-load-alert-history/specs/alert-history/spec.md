# alert-history

## ADDED Requirements

### Requirement: Load once

The app SHALL load the whole history once when it opens. Only reloading the page and "Retry" SHALL load it again.

#### Scenario: Opening and changing tabs (US-002-AC2)

- **WHEN** the app opens and the user selects all 10 tabs one after another
- **THEN** exactly one request for the history is sent

### Requirement: Progress

While the history is loading, the result area SHALL show an Angular Material progress indicator under the heading, whichever tab is selected.

#### Scenario: Loading (US-002-AC1)

- **WHEN** the history is loading
- **THEN** each of the 10 tabs shows its heading and the indicator, and no error message

#### Scenario: Loaded (US-002-AC1)

- **WHEN** loading succeeds
- **THEN** the indicator disappears

### Requirement: Failure and retry

If the history cannot be loaded or read, the result area SHALL show "The alert history could not be loaded." and a "Retry" button, whichever tab is selected, and no answers.

#### Scenario: Loading fails (US-002-AC3)

- **WHEN** there is a network error, an error status, a response that cannot be read, or a response without records
- **THEN** every tab shows the message and "Retry", and no indicator

#### Scenario: Retry (US-002-AC4)

- **WHEN** the user clicks "Retry"
- **THEN** exactly one new request is sent, the message and the button are replaced by the indicator, and the result of that request decides what is shown next

### Requirement: Records become alerts

The app SHALL turn the records into alerts in order of `created_at`, as requirement 5 of US-002 says.

#### Scenario: Records that do not alternate (US-002-AC5)

- **WHEN** the records contain repeated start and end records and a last alert without an end
- **THEN** the alerts are exactly those that the story lists

#### Scenario: Any order (US-002-AC6)

- **WHEN** the same records come from newest to oldest or mixed
- **THEN** the alerts are the same

#### Scenario: Unknown causes (US-002-AC8)

- **WHEN** records of one alert name causes that are not in the contract
- **THEN** loading succeeds, and the alert has "misaligned" once, next to its known causes

#### Scenario: More than four causes (US-002-AC10)

- **WHEN** the only record is a start record with the causes drone, ballistic, missile, massive-drone and drone
- **THEN** loading succeeds, and there is exactly one alert, not ended, with each of the four causes once

### Requirement: Kyiv time

The app SHALL read `created_at` as Kyiv time, using the first of two repeated hours. Durations SHALL be the time that really passed. The computer's time zone SHALL NOT change any result.

#### Scenario: Clocks go forward, and midnight (US-002-AC7)

- **WHEN** an alert runs from 2024-03-31 02:00 to 05:00, and another from 2024-07-01 23:30 to 2024-07-02 00:30, with the computer in UTC, Europe/Kyiv or America/New_York
- **THEN** the first lasts 120 minutes, and the second starts on 1 July and ends on 2 July

#### Scenario: Clocks go back (US-002-AC9)

- **WHEN** alerts on 2024-10-27 run from 02:30 to 03:30 and from 03:45 to 05:00, in the same three time zones
- **THEN** they last 60 and 135 minutes
