# 0012: How the app loads the alert history and handles Kyiv time

- **Date:** 2026-12-26
- **Decided by:** Architect-agent, for US-002
- **Status:** technical decision, open to the human's review

## Context

US-002 loads the whole history once, turns the records into alerts and shows progress or an error. The contract is in [decision 0009](0009-alerts-contract-and-mvp-answers.md), the rules for unusual records in [decision 0011](0011-unusual-records-in-the-history.md).

Observed on 2026-12-26 with one read-only request, and in the response saved earlier. These are technical facts, not a contract:

- With `Accept: application/json` the API answers `{ "items": [{ "state": 0 | 1, "causes": string[], "created_at": "YYYY-MM-DD HH:mm:ss" }] }`. All 6,184 saved records have this shape, and records without causes have an empty array.
- The response is about 370 kB, has no CORS header and is marked `no-cache`. `x-ratelimit-limit` is 5.
- Node.js 24 has no `Temporal`.

## Decision

1. **JSON.** The app asks for JSON with the `Accept` header. It needs no XML parser.
2. **Dev-server proxy.** The app requests `/api/air-alert/history`, and `alerts-statistic/proxy.conf.json` sends that to `https://kyiv.digital/open-api/air-alert/history`. Without a CORS header, a browser cannot read the API directly.
3. **Strict reading.** Every record must have the shape of the contract and a date and time that exists in Kyiv. If one does not, loading fails: a record left out silently would make the answers wrong without a sign. Unknown causes are the exception that the story names.
4. **Kyiv time without a package.** `Intl.DateTimeFormat` with `Europe/Kyiv` gives the offset. Of two possible moments the earlier one is used, as decision 0011 says. The app never reads the computer's time zone. A moment keeps both the instant, for durations, and the Kyiv date and time as the source gave it, for days.
5. **State.** One service holds the state of loading and the alerts in signals. The app starts the load when it opens.
6. **Stryker runs tests in processes, not threads** (`vitest.pool: 'forks'`). AC7 and AC9 change the time zone of the test process, which has no effect in a worker thread. Vitest already uses processes for the normal test run.
7. **Font fallback.** The theme's font is `Roboto, sans-serif` instead of only `Roboto`. The app does not load Roboto. On the computer used for the screenshots its medium weight is missing, so the new "Retry" button appeared in a serif font.

## Alternatives not chosen

| Alternative | Why not |
| --- | --- |
| Skip records that cannot be read | The user would mistake missing data for "no alerts", which US-002 wants to prevent |
| A time-zone package, or `Temporal` with a polyfill | Needs an installation for one small function |
| Load Roboto with the app | Needs an installation or a request to another site, and no story asks for it |
| Our own time limit for the request | The story names none. If the server never answers, the browser ends the request in the end, and the app then shows the error |

## Consequences

- The app gets data only through `ng serve`. A build on a web server needs its own proxy; without one, the app shows the loading error.
- A time in the hour that is skipped in March does not exist in Kyiv, so loading fails, as for 30 February. The real history has none. The first version of this decision read such a time as an hour later. FE-checker showed that this can put the end of an alert before its start (review 1 of US-002, O2).
- When US-002 was built, `factory/scripts/screenshot.mjs` could not capture the loading state: its virtual clock stopped while a request was open. That screenshot was taken with the same browser and window size, without the virtual clock. The script has been fixed since; see [decision 0013](0013-red-runs-for-absence-tests-and-tab-screenshots.md).
