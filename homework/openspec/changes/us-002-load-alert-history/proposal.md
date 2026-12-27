# US-002: Load the alert history

Story: `factory/stories/US-002.md`, SHA-256 `435282697066135aa8a872e47460c3ae926f88796da29000dcbecee372ce9174`. Built from version `674c231cb316`; the later version adds US-002-AC10, which describes what the app already did

## Why

Every answer needs the alert history. The user must be able to tell "still loading" and "could not be loaded" from "no alerts".

## What Changes

- The app loads the whole history once, when it opens, and turns the records into alerts in Kyiv time.
- Under the heading, the result area shows a progress indicator while loading, and a message with a "Retry" button after a failure. After a successful load it shows only the heading, until later stories add the answers.
- `ng serve` gets a proxy to the API.

## Capabilities

### New Capabilities

- `alert-history`: loading the history, its states, and turning records into alerts.

### Modified Capabilities

None. The list of questions and the headings stay as US-001 made them.

## Impact

- Code: `alerts-statistic/src/app/`. Configuration: `angular.json`, `proxy.conf.json`, `stryker.config.mjs`.
- No new packages: Angular's HTTP client and the Material button and progress spinner are already installed.
