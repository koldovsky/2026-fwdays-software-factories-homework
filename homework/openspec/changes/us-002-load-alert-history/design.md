# Design

Architecture decision: `factory/decisions/0012-loading-the-alert-history.md`.

## Structure

| File in `alerts-statistic/src/app/` | Contents |
| --- | --- |
| `kyiv-time.ts` | Turns a `created_at` text into a moment: the instant in milliseconds and the Kyiv date and time as given. Rejects a text that is not in the form `YYYY-MM-DD HH:mm:ss` or not a date and time that exists in Kyiv |
| `alerts.ts` | The `Alert` type; reading the response body as records; turning records into alerts |
| `alert-history.ts` | The service `AlertHistory`: one request, the state `loading`, `failed` or `loaded`, and the alerts, all as signals |
| `app.config.ts` | Adds the HTTP client |
| `app.ts`, `app.html`, `app.scss` | Start the load when the app opens; progress indicator, message and "Retry" under the heading |
| `../styles.scss` | The theme's font gets the fallback `sans-serif`; checked with the screenshot of "Retry" |

File and function names inside these files may differ if that is clearer. Do not add what only later stories need.

## Behaviour

- **Request:** `GET /api/air-alert/history` with `Accept: application/json`.
- **Reading:** an object with a non-empty `items` array. Every record has `state` 0 or 1 (a number), `causes` as an array of texts, and a valid `created_at`. Anything else fails the whole load. An unknown cause does not, and the number of causes is not checked (decision 0014).
- **Records to alerts:** requirement 5 of the story. Sort a copy by `created_at` first.
- **An alert** has a start, an end or `null`, a duration in milliseconds or `null`, and its causes, each once. The end record is one of its records, so its causes count too.
- **Kyiv time:** take the text as if it were UTC, then subtract the Kyiv offset in force before a possible change of the clocks. If that gives the same Kyiv time back, use it. Otherwise use the offset after the change, if that one gives the time back. This picks the first of two repeated hours. If neither gives it back, the clocks skip this time: it does not exist, and loading fails. Use one shared formatter: the history has more than 6,000 records.
- **Nothing reads the computer's time zone:** no `new Date(text)` without an offset, no `getHours()` and the like.
- **Retry:** a load that starts while another is running does nothing, so that a fast second click sends no second request. A new load clears the earlier failure.
- **Interface:** an indeterminate `mat-progress-spinner` with an accessible name; the message in an element with `role="alert"`; "Retry" as a Material button of type `button`. All three are inside `main`, after the `h1`, and the same for every tab.

## Checks for the acceptance criteria

All tests use `HttpTestingController`; none calls the API. "Every tab" means a click on each of the 10 tabs, not only the first.

| Criterion | Check |
| --- | --- |
| US-002-AC1 | Unit test of `App`: with the request open, each tab shows its heading and the Material indicator, without the message and "Retry". After a valid answer the indicator is gone. Screenshot of the loading state |
| US-002-AC2 | Unit test of `App`: exactly one request when the app opens, and none after clicks on all 10 tabs, both while loading and after the answer |
| US-002-AC3 | Unit test of `App` for each case: network error, status 500, a body that is not JSON, an empty `items`. Every tab shows the exact message and "Retry", and no indicator. Also bodies that are JSON but not in the contract's form, one for each rule under "Reading". Screenshot of the failed state |
| US-002-AC4 | Unit test of `App`: a click on "Retry" sends exactly one request and shows only the indicator; then success and, separately, a second failure. Two clicks before the page updates still send one request |
| US-002-AC5 | Unit test through the service: the records of the story give exactly the three alerts |
| US-002-AC6 | The same expectation with the records reversed and in a fixed mixed order |
| US-002-AC7 | Unit test through the service for each time zone, set with `vi.stubEnv('TZ', …)` and undone afterwards. The test first checks `getTimezoneOffset()`, so that it fails if the zone was not set |
| US-002-AC8 | Unit tests: the alert through the service, and `App` without a message after the same answer |
| US-002-AC9 | As AC7, for the two alerts on 27 October 2024 |
| US-002-AC10 | Unit test through the service: exactly the one alert of the story, not ended, with each of the four causes once. Unit test of `App`: no tab shows the message, "Retry" or the indicator. The app already does this, so the red run of both is a deliberate break (decision 0013) |

`whenStable()` and the Material harnesses wait for open requests, so with a request open they never finish. Use `detectChanges()` there. The US-001 tests need the HTTP providers and an answered request in their set-up; their checks stay as they are.

The live API is checked once by hand through the proxy: a screenshot of the loaded state.

## Not in this change

- Any answer, or anything only later stories need, such as the time of loading.
- A time limit for the request; see the decision record.
