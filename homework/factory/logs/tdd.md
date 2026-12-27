# TDD evidence

Red runs, recorded before the code that satisfies them. All runs: `node factory/hooks/attempts.mjs run US-001 unit-tests`, from `homework/`. Test file: `alerts-statistic/src/app/app.spec.ts`; the hash is the SHA-256 of the file at the red run.

## US-001

### US-001-AC1

- Test: `App > US-001-AC1: shows exactly 10 tabs with the labels of the story, in order`
- Test file SHA-256: `ca82b5bec9dcd0f8de144ede30e65a1dad89a03ca4d154c9d792269b1e1aa440`
- Failure: `AssertionError: expected [] to deeply equal [ …(10) ]` (the app has no tabs)

### US-001-AC2

- Test: `App > US-001-AC2: opens with tab 1 as the only selected tab and as the heading of the result area`
- Test file SHA-256: `38d1d2e4541b2ecd63043efa7870a77171739845d7cb331b55357bdf2fcefa72`
- Failure: `AssertionError: expected [] to deeply equal [ 'Worst day by total alert time' ]` (no tab is marked as selected)

### US-001-AC3

- Test: `App > US-001-AC3: after a click on "<label>" it is the only selected tab and the heading`, one case for each of the 10 labels
- Test file SHA-256: `c48ee5da5c3758bdfacf9a524a38f6a9bd61766ee0dde6e1e3e91f6b55f70181`
- Failure: all 10 cases failed, because a click changes neither the selection nor the heading. Messages as the run printed them, in case order; `Array(1)` is Vitest's own shortening:

| Case | Failed assertion on the selected tab | Message |
| --- | --- | --- |
| 1 | first: the tab clicked first is selected | `AssertionError: expected [ 'Worst day by total alert time' ] to deeply equal [ 'Day with the longest single alert' ]` |
| 2 | second: the clicked tab is selected | `AssertionError: expected [ 'Worst day by total alert time' ] to deeply equal [ 'Day with the longest single alert' ]` |
| 3 | second | `AssertionError: expected [ 'Worst day by total alert time' ] to deeply equal [ 'Longest alert-free streak' ]` |
| 4 | second | `AssertionError: expected [ 'Worst day by total alert time' ] to deeply equal [ 'Longest alert-free period' ]` |
| 5 | second | `AssertionError: expected [ 'Worst day by total alert time' ] to deeply equal [ 'Longest streak with alerts' ]` |
| 6 | second | `AssertionError: expected [ 'Worst day by total alert time' ] to deeply equal [ Array(1) ]` |
| 7 | second | `AssertionError: expected [ 'Worst day by total alert time' ] to deeply equal [ Array(1) ]` |
| 8 | second | `AssertionError: expected [ 'Worst day by total alert time' ] to deeply equal [ 'Average alert duration by year' ]` |
| 9 | second | `AssertionError: expected [ 'Worst day by total alert time' ] to deeply equal [ Array(1) ]` |
| 10 | second | `AssertionError: expected [ 'Worst day by total alert time' ] to deeply equal [ 'Statistics for a date' ]` |

- The heading assertion was not reached in any case.
- Corrected after review by the Architect-agent: the first version of this entry said that all 10 cases failed on the tab clicked first. That is true only for case 1. In cases 2 to 10 the tab clicked first is tab 1, which is already selected, so that assertion passed and the case failed after the second click. The messages above are taken from the output of the red run; the assertion that each one belongs to follows from the test's code.

### US-001-AC4

- Test: `App > US-001-AC4: has only the list and then the result area, and keeps all tabs after every click`
- Test file SHA-256: `fff453172519636801c4fa10acf3013be2424f53a13f228f682f063890665e2e`
- Failure: `AssertionError: expected <h1></h1> …(3) to have a length of 2 but got 4` (besides the list and the result area, the app shows the "Alerts Statistic" heading and the router outlet)
- The position on the screen is not part of this test; the screenshot shows it.

### Removed test: `App > shows the app name`

Removed when US-001-AC4 was made to pass, after its red run. It checked the "Alerts Statistic" heading of the empty project. Requirement 1 of US-001 removes that heading, so the test contradicts the approved story. The US-001-AC4 test now checks that no such text is shown. The `<title>` in `index.html` stays.

### US-001-AC5

- Test: `App > US-001-AC5: renders the list and each of its 10 tabs with Angular Material components`
- Test file SHA-256: `f3dabe87a60c48ecf43984da598e2ff661e9d21337132a7f214cd60c85e791fb`
- Failure: `AssertionError: expected [] to have a length of 1 but got +0` (the Material harness finds no selection list; the tabs were plain list items)

### Review O1 (FE-checker, change c6f8c92c910d): a second sign of the selected tab

- Test: `App > US-001-AC3: marks only the selected tab with a bar, besides its background` (new; the existing tests are unchanged)
- Test file SHA-256: `b18a5bf355f7a71cb544a79459c37d64469de24b87f7e907f8570e99b61db935`
- Failure: `AssertionError: expected [] to deeply equal [ 'Worst day by total alert time' ]` (no tab has a mark besides its background colour)
- Limit of the test: jsdom cannot measure contrast or show the bar on a screen. The contrast is measured from the pixels of the screenshot.

The test above was wrong and is corrected: it looked for a computed `box-shadow` that starts with `inset`. jsdom lists `inset` last, and drops the value when the colour is a `var()`, so it failed with the fix in place too (attempt 1 in `failures.md`). The corrected test looks for a solid left border and also checks that every label starts at the same place. It was run red again, with the style rule taken out:

- Test: the same name
- Test file SHA-256: `8f8f8064aae9e22018b6cf0e6b31911ae2939e93cbad8eb3611e78ee97938d7d`
- Failure: `AssertionError: expected [] to deeply equal [ 'Worst day by total alert time' ]` (no tab has a bar). The counter counted this run, as attempt 2, because the test name had already run once.

Green: 15 of 15 passed with the bar written as three `border-left` longhands. With the `border-left` shorthand the browser showed the bar, but the test still failed (attempt 3 in `failures.md`), because jsdom drops a shorthand that contains `var()`.

Pixels of `US-001_first-tab_9b760bab880f.png`: bar `#005cbb` (x 0 to 3), selected background `#dae2f9`, other tabs `#efedf0`. Contrast of the bar: 5.00:1 to the selected background, 5.55:1 to the other tabs. The backgrounds differ by 1.11:1, as O1 says.

## US-002

All runs: `node factory/hooks/attempts.mjs run US-002 unit-tests`, from `homework/`. Test files are in `alerts-statistic/src/app/`; the hash is the SHA-256 of the file at the red run. Before the first red run there was only a skeleton: the types, a service that sends the request, and a conversion that returned no alerts.

### US-002-AC5

- Test: `AlertHistory > US-002-AC5: makes exactly the three alerts of the story from its records`
- Test file: `alert-history.spec.ts`, SHA-256 `a43749c601e15d6a8285d53751ac5953b0e74e020b2c1ae19cd5c47115c53331`
- Failure: `AssertionError: expected [] to deeply equal [ { …(4) }, { …(4) }, { …(4) } ]`

### US-002-AC6

- Tests: `AlertHistory > US-002-AC6: makes the same three alerts from records listed from newest to oldest` and `... from a mixed order`
- Test file: `alert-history.spec.ts`, SHA-256 `141faa2827ea961a2ea20dca5b146d185a1fa2e9624e542a2265e4e33473b590`
- Failures (the app did not sort the records):
  - newest to oldest: `AssertionError: expected [ { …(4) }, { …(4) }, { …(4) } ] to deeply equal [ { …(4) }, { …(4) }, { …(4) } ]`
  - mixed order: `AssertionError: expected [ { …(4) } ] to deeply equal [ { …(4) }, { …(4) }, { …(4) } ]`

### US-002-AC7 and US-002-AC9

One red run for both. Until then `created_at` was read as UTC.

- Test file: `alert-history.spec.ts`, SHA-256 `b5fe764b31a460f018449ae6d8f0b1d1fcaae4799246807215b5265ad615eafa`
- Each test is in `AlertHistory > on a computer set to <zone>`, for UTC, Europe/Kyiv and America/New_York. All 9 cases failed on a duration; the time-zone check before it passed.

| Test | Failure, the same in each zone |
| --- | --- |
| `US-002-AC7: counts the time that passed when the clocks go forward, and keeps Kyiv days` | `AssertionError: expected 180 to be 120 // Object.is equality` |
| `US-002-AC9: takes the first of the two repeated hours when the clocks go back` | `AssertionError: expected 75 to be 135 // Object.is equality` (the 02:30 to 03:30 alert before it already gave 60) |
| `US-002-AC7: reads a time that the clocks skip as an hour later (decision 0012)` | `AssertionError: expected 90 to be 30 // Object.is equality` |

### US-002-AC8

- Test: `AlertHistory > US-002-AC8: makes one alert, with "misaligned" once in place of the unknown causes`
- Test file: `alert-history.spec.ts`, SHA-256 `c77316716f9dc433a30cd1d7c3e21afbc35cc0690634d753540e64f6d82f30ba`
- Failure: `AssertionError: expected [ { …(4) } ] to deeply equal [ { …(4) } ]`; the causes were `drone`, `missile-drone`, `something-new` instead of `drone`, `misaligned`
- The part of AC8 about the error message is tested in `app.loading.spec.ts`; see the note under US-002-AC3.

### US-002-AC1 and US-002-AC2

One red run for both.

- Test file: `app.loading.spec.ts`, SHA-256 `4c34a2c57a6768c8e358a5e263d3638b3e5fc63b1403447215994aa7e761e97e`

| Test (in `App loading the alert history`) | Failure |
| --- | --- |
| `US-002-AC1: while loading, every tab shows its heading and the progress indicator, without an error` | `AssertionError: expected null not to be null` (no indicator) |
| `US-002-AC1: removes the progress indicator when loading succeeds` | `AssertionError: expected null not to be null` (no indicator before the answer) |
| `US-002-AC2: sends exactly one request when it opens, and none when the tabs are selected` | `AssertionError: expected [] to have a length of 1 but got +0` |

Change to the US-001 tests in `app.spec.ts`, made after this red run: the app now loads the history, so their set-up provides `provideHttpClient()` and `provideHttpClientTesting()`, and `render()` answers the request before it waits. Their names and checks are unchanged.

### US-002-AC3

- Test: `App loading the alert history > US-002-AC3: on <case>, every tab shows the error and "Retry"`
- Test file: `app.loading.spec.ts`, SHA-256 `182f457df0567b3ffd7af7c34fbe191d370afae31730b55cb65460f4dda40f2a`
- All 25 cases of that run failed with `AssertionError: expected undefined to be 'The alert history could not be loaded.' // Object.is equality` (no message). The run also reported 11 unhandled errors, because the app did not yet handle a failed request. The cases: a network error; status 500; a body that is not JSON; an empty list of records; a body that is null; a list instead of an object; an object without items; items that are not a list; a record that is not an object; a record without causes; causes that are not a list; a cause that is not a text; state 2; state as a text; a record without state; a record without created_at; created_at that is not a text; created_at in another form; created_at with a time zone after it; created_at with text before it; 30 February; month 13; hour 24; minute 60; second 60.
- One case was added after that run, before any code for AC3: `a date that does not exist, in a record the alerts do not use`. Run alone with `-- --filter=alerts.do.not.use`; file SHA-256 `9e12d69e1285a655c073241b4f6862e045b1cc0c086a0341658e0eea637b2a48`; same failure message.

### US-002-AC8, the part about the error message

- Test: `App loading the alert history > US-002-AC8: loads records with unknown causes without showing an error`
- Test file: `app.loading.spec.ts`, SHA-256 `cff423e9e728e990c443c6f68512dfbe666fbe1fdc9aabcdf00efbe8304fc272`
- **This test passed at its first run; it has no red run before the code.** When AC8 was built there was no error message yet, and a cause that is not in the contract never made loading fail.
- To show that it can fail, `readRecord` was changed for one run to reject such a cause, after the test had passed. Failure: `AssertionError: expected <p _ngcontent-a-c2948140038 …(1)></p> to be null` (the message is shown). Because the test had passed once, the counter counted this run as attempt 1 (in `failures.md`). The code was then put back and the test passed.
- FE-checker objected to the missing red run (review 1, O4). **The human accepted this exception on 2026-12-26**, with the words "Agree to all four". The rule for such tests is in decision 0013.

### US-002-AC4

- Test file: `app.loading.spec.ts`, SHA-256 `530bed1cce38ba335260a237b86fbb6f10655867a8e0e555a5a79e6f23b7bddc`
- The "Retry" button existed and did nothing.

| Test (in `App loading the alert history`) | Failure |
| --- | --- |
| `US-002-AC4: "Retry" sends one new request and shows the indicator until it succeeds` | `AssertionError: expected [] to deeply equal [ '/api/air-alert/history' ]` |
| `US-002-AC4: shows the message and "Retry" again when the new request fails` | the same message |
| `US-002-AC4: two clicks on "Retry" before the page changes send one request` | the same message |

### Changes to test files after their red runs

The later tests were added to the same files, so the file hashes above differ from the final ones. No earlier test or expected value was changed. At the end, `app.loading.spec.ts` was formatted with Prettier (line breaks only).

### Tests added for surviving mutants (change d7f6b7f590ad)

**Guard tests** (`AGENTS.md` under "TDD", decision 0013). The run against the mutants, described below, is their deliberate break.

| Guard test | Test of the same criterion with a normal red run |
| --- | --- |
| `US-002-AC3: gives its caller no alerts before the answer, nor after a failure` | `US-002-AC3: on <case>, every tab shows the error and "Retry"` |
| `US-002-AC1: tells its caller that it is loading, and then that it has loaded` | `US-002-AC1: while loading, every tab shows its heading and the progress indicator, without an error` |

The behaviour already existed, so the two tests were run first against the two mutants, put into `alert-history.ts` by hand: the alerts started as `['Stryker was here']`, and a successful load set the state to `''`. The code was then put back, and all tests passed.

- Test file: `alert-history.spec.ts`, SHA-256 `b307e860e5ab3f8f6727f64aed05384f9f93bb150049d5713ce4c529b08677e3`
- `US-002-AC3: gives its caller no alerts before the answer, nor after a failure`: `AssertionError: expected [ 'Stryker was here' ] to deeply equal []`
- `US-002-AC1: tells its caller that it is loading, and then that it has loaded`: `AssertionError: expected '' to be 'loaded' // Object.is equality`

### Font of the "Retry" button (decision 0012, item 7)

- **No red run.** The unit tests do not load the global styles, so no test can fail for this.
- Evidence of the fault: `factory/reviews/screenshots/US-002_failed_d7f6b7f590ad.png` shows "Retry" in a serif font.
- Change: `typography: (Roboto, sans-serif)` in `styles.scss`. In the built CSS every `Roboto` is followed by `sans-serif`, including `--mat-sys-label-large`, which the button uses. The Architect-agent checks the look with a new screenshot.

### FE-checker review 1 (change 710ad824c8ec): O1 and O2

Red run of both, before the fixes.

- Test files: `alert-history.spec.ts`, SHA-256 `39e695548b95c4ea7ad90d63a43540d98d0e0c8a1c569e2c9f8a729701963a75`; `app.loading.spec.ts`, SHA-256 `3b3abcbb9a47e74b9b4a6d7e63d95bf1e4502b7f732d6e6b40e997f163e7bcfe`

| Test | Failure |
| --- | --- |
| O1: `US-002-AC5: gives an alert the causes of its end record too (requirement 5)` | `AssertionError: expected [ [ 'drone' ] ] to deeply equal [ Array(1) ]` (the causes of the end record are missing) |
| O2: `US-002-AC3: fails to load a time that the clocks skip, and gives no alerts`, in each of the three time zones | `AssertionError: expected [ { …(4) } ] to deeply equal []` (the time was accepted) |
| O2: `US-002-AC3: on a time that the clocks skip, every tab shows the error and "Retry"` | `AssertionError: expected undefined to be 'The alert history could not be loaded.' // Object.is equality` |

**A test was replaced.** `US-002-AC7: reads a time that the clocks skip as an hour later (decision 0012)` asserted that 03:30 to 05:00 on 31 March lasts 30 minutes. The Architect-agent changed decision 0012 after O2: such a time now fails the load. The old test contradicts the decision, so it is removed and `US-002-AC3: fails to load a time that the clocks skip, and gives no alerts` takes its place in the same three time zones.

Two tests for the times next to the changes of the clocks were added in the same run: `US-002-AC7: counts the time that passed between the seconds around the skipped hour` and `US-002-AC9: counts the time that passed at the edges of the repeated hour`. **They passed at their first run**, because the code already handled these times; they guard the fix of O2.

To show that these two tests can fail, the line of `instantOf` that returns the offset after a change of the clocks was taken out for one run, with `-- "--filter=passed.[ab][te]"`. All 6 cases failed: the AC7 one with `TypeError: Cannot read properties of undefined (reading 'minutes')` (the load failed, so there was no alert), the AC9 one with `AssertionError: expected 59.983333333333334 to be 60.016666666666666 // Object.is equality`. Because the tests had passed once, the counter counted this run as attempt 1 for each (in `failures.md`). The line was put back and all tests passed.

**Guard tests** (a deliberate break counts as their red run; `AGENTS.md` under "TDD", decision 0013):

| Guard test | Test of the same criterion with a normal red run | Deliberate break |
| --- | --- | --- |
| `US-002-AC7: counts the time that passed between the seconds around the skipped hour` | `US-002-AC7: counts the time that passed when the clocks go forward, and keeps Kyiv days` | the one below |
| `US-002-AC9: counts the time that passed at the edges of the repeated hour` | `US-002-AC9: takes the first of the two repeated hours when the clocks go back` | the one above: the after-change line of `instantOf` taken out; it failed on its assertion |

**Deliberate break for the AC7 guard test, repeated.** This run replaces the run above, with its `TypeError`, as the evidence for the AC7 test.

- Broken: in `instantOf` (`kyiv-time.ts`), `if (kyivTime(after) === time) return after;` was changed to `return before;`. A time after a change of the clocks then keeps the offset from before it: the load succeeds, with a wrong duration. Run with `-- --filter=seconds.around.the.skipped`, and undone at once.
- Test file: `alert-history.spec.ts`, SHA-256 `39e695548b95c4ea7ad90d63a43540d98d0e0c8a1c569e2c9f8a729701963a75` (not changed)
- Failure, in each of the three time zones: `AssertionError: expected 60.016666666666666 to be 0.016666666666666666 // Object.is equality`
- The counter counted it as attempt 1 for each case (in `failures.md`). After the undo, the change hash was `3a7c1da92f67` again, and a run of all tests passed, 71 of 71.

### US-002-AC10 (story version 435282697066, after external review 1)

**Guard tests.** AC10 is a new criterion that only writes down what the app already does (decision 0014). These are its first tests, so they are guard tests under the exception in `AGENTS.md` under "TDD" (decision 0013, "criteria that describe existing behaviour"). The app code did not change.

- `AlertHistory > US-002-AC10: makes one alert with each of the four causes once, from a record with five`
- `App loading the alert history > US-002-AC10: loads a record with five causes, and no tab shows an error or the indicator`
- Test files: `alert-history.spec.ts`, SHA-256 `a88fc550790c24bc8e350679a3a016f6139fab2df6942943dcbc11f5a28b180f`; `app.loading.spec.ts`, SHA-256 `93b31afc44bcd9f083f57d030046ee62eedb895ce8c17ed480dd1cf5b21f224d`
- First run, on the unchanged code (`-- --filter=US-002-AC10`): both passed.
- **Deliberate break:** `causes.length <= 4 &&` was added to the checks of `readRecord` (`alerts.ts`), so that a record with more than four causes made loading fail, as the external reviewer asked. One run with the same filter, then undone at once; the app files then had the same SHA-256 as before.
- Failures:
  - conversion test: `AssertionError: expected [] to deeply equal [ { …(4) } ]`
  - App test: `AssertionError: expected <p _ngcontent-a-c938288707 …(1)></p> to be null` (the error message is shown)
- The counter counted this run as attempt 1 for each test (in `failures.md`), because both had passed once. After the undo all tests passed, 73 of 73.

## US-003

Story version ee632a4ca303. All tests are in `alerts-statistic/src/app/worst-day.spec.ts` and go through `App`. `WD` below is the describe `App worst day by total alert time`; `TZ` stands for `on a computer set to <UTC, Europe/Kyiv, America/New_York>`.

### Step 1: which days count

Red run before any code (`-- --include=src/app/worst-day.spec.ts`). Test file SHA-256 `16eb90fd92e8028f08630bdb7423a3a1146d34ed46d69da182fe070047624128`. Every failure is the test's own `toEqual` on the rows of the table: the app shows no table yet, so the rows are `[]`.

| Criterion | Test (full name) | Failure |
| --- | --- | --- |
| US-003-AC3 | `WD > US-003-AC3: without the alerts of 5 and 12 May, lists only 2 May and 9 May` | `AssertionError: expected [] to deeply equal [ [ '1', '2 May 2024', …(1) ], …(1) ]` |
| US-003-AC1 | `WD > US-003-AC1: counts the day of the first alert when an end record without an alert is from an earlier day` | `AssertionError: expected [] to deeply equal [ [ '1', '29 April 2024', …(1) ], …(1) ]` |
| US-003-AC1 | `WD > US-003-AC1: takes the time of loading from the arrival of the answer, not from the request` | `AssertionError: expected [] to deeply equal [ [ '1', '19 May 2024', …(1) ] ]` |
| US-003-AC1 | `WD > TZ > US-003-AC1: loaded on 19 May at 23:59 in Kyiv, does not count 19 May` (3 cases) | `AssertionError: expected [] to deeply equal [ [ '1', '18 May 2024', '2 h 0 min' ] ]` |
| US-003-AC1 | `WD > TZ > US-003-AC1: loaded on 20 May at 00:00 in Kyiv, counts 19 May` (3 cases) | `AssertionError: expected [] to deeply equal [ [ '1', '18 May 2024', …(1) ], …(1) ]` |

### Step 2: splitting, order, limit and forms

One red run before the step 2 code (`-- --include=src/app/worst-day.spec.ts`), with the step 1 code in place: totals by the day an alert started, in the order of the records, all of them, as "h min". Test file SHA-256 `24a8f0cf405d20aad3d3e15be2bf500a6777fecdc2e849231d99669de9caabf8`. Every failure is the test's own assertion.

| Criterion | Test (full name) | Failure | Why |
| --- | --- | --- | --- |
| US-003-AC1 | `WD > US-003-AC1: lists for the example exactly the three rows of the story, with their headings` | `AssertionError: expected [ [ '1', '2 May 2024', …(1) ], …(3) ] to deeply equal [ [ '1', '2 May 2024', …(1) ], …(2) ]` | no split, no order, no limit |
| US-003-AC2 | `WD > US-003-AC2: with an alert on 14 May, lists 2, 14 and 9 May, and not 6 May with the same total` | `AssertionError: expected [ [ '1', '2 May 2024', …(1) ], …(4) ] to deeply equal [ [ '1', '2 May 2024', …(1) ], …(2) ]` | no order, no limit |
| US-003-AC4 | `WD > US-003-AC4: gives 30 April its 5 hours of an alert that began before the first complete day` | `AssertionError: expected [ '1', '2 May 2024', '4 h 30 min' ] to deeply equal [ '1', '30 April 2024', '5 h 0 min' ]` | no split |
| US-003-AC5 | `WD > US-003-AC5: does not count an alert that has not ended, and keeps the rows of the example` | `AssertionError: expected [ [ '1', '2 May 2024', …(1) ], …(3) ] to deeply equal [ [ '1', '2 May 2024', …(1) ], …(2) ]` | no split, no order, no limit |
| US-003-AC5 | `WD > US-003-AC5: gives 19 May its part of an alert that ran into the day of loading and has ended` | `AssertionError: expected [ [ '1', '19 May 2024', '2 h 0 min' ] ] to deeply equal [ [ '1', '19 May 2024', '1 h 0 min' ] ]` | no split |
| US-003-AC3 | `WD > US-003-AC3: does not list a day without alert time, on which an alert began and ended at once` | `AssertionError: expected [ …(2) ] to deeply equal [ [ '1', '2 May 2024', '1 h 0 min' ] ]` | a day with a total of 0 is listed |
| US-003-AC1 | `WD > US-003-AC1: orders totals that are written alike by their real length` | `AssertionError: expected [ …(3) ] to deeply equal [ …(3) ]` | rows in the order of the records |
| US-003-AC1 | `WD > US-003-AC1: rounds half a minute up, and writes a duration under an hour in minutes only` | `AssertionError: expected [ [ '1', '1 May 2024', …(1) ], …(2) ] to deeply equal [ …(3) ]` | "0 h 44 min", no order |
| US-003-AC1 | `WD > US-003-AC1: shows the table only on its tab, and the same rows after midnight` | `AssertionError: expected <table mat-table …(2)>…(3)</table> to be null` | the table is shown on every tab |
| US-003-AC4 | `WD > TZ > US-003-AC4: splits an alert over three days, and gives the middle day its full length` (3 cases) | `AssertionError: expected [ [ '1', '1 May 2024', '28 h 0 min' ] ] to deeply equal [ [ '1', '2 May 2024', …(1) ], …(2) ]` | no split |
| US-003-AC4 | `WD > TZ > US-003-AC4: gives 31 March, when the clocks go forward, its real length` (3 cases) | `AssertionError: expected [ [ '1', '30 March 2024', …(1) ] ] to deeply equal [ Array(3) ]` | no split |
| US-003-AC4 | `WD > TZ > US-003-AC4: gives 27 October, when the clocks go back, its real length` (3 cases) | `AssertionError: expected [ [ '1', '26 October 2024', …(1) ] ] to deeply equal [ …(3) ]` | no split |

`WD > US-003-AC4: gives nothing to the day that begins when an alert ends at 00:00` **passed at this run**: the step 1 code counts by the day an alert started. It is a guard test; its deliberate break is below.

**Guard test, deliberate break** (decision 0013). Test of US-003-AC4 with a normal red run: `WD > US-003-AC4: gives 30 April its 5 hours of an alert that began before the first complete day`.

- Guard test: `WD > US-003-AC4: gives nothing to the day that begins when an alert ends at 00:00`
- Broken: in `worstDays` (`worst-days.ts`), the line `.filter(({ ms }) => ms > 0)` was taken out, so that the part of length 0 on 3 May is listed. One run with `-- --include=src/app/worst-day.spec.ts --filter=ends.at.00`, undone at once; the file then had the same SHA-256 as before (`c28663863b61`).
- Test file SHA-256 `24a8f0cf405d20aad3d3e15be2bf500a6777fecdc2e849231d99669de9caabf8` (not changed)
- Failure: `AssertionError: expected [ …(2) ] to deeply equal [ [ '1', '2 May 2024', '2 h 0 min' ] ]`
- The counter counted it as attempt 1 (in `failures.md`), because the test had passed once.

### Step 3: US-003-AC6

`WD > US-003-AC6: shows no list while loading, after a failure and during a retry, and shows it after success` checks that something is absent. It **passed at its first run** (`-- --include=src/app/worst-day.spec.ts --filter=US-003-AC6`). Test file SHA-256 `4934e093e960ce3377b6b735d332ad2664ad663070a25d66e3761b89f02071d6`.

**Deliberate break** (decision 0013), one run with the same options, then undone at once:

- Broken: in `app.html`, `<app-worst-day />` was moved out of the `@case ('loaded')` to after the `@switch`, so that it is shown in every state; in `ranking.ts`, `@if (rows().length)` became `@if (true)`, so that the table is there without rows.
- Test file SHA-256 `4934e093e960ce3377b6b735d332ad2664ad663070a25d66e3761b89f02071d6` (not changed)
- Failure, at the first `toBeNull` (while loading): `AssertionError: expected <table mat-table …(2)>…(3)</table> to be null`
- After the undo, `app.html` (`e329402bbba5`) and `ranking.ts` (`0fd138b5afd9`) had the same SHA-256 as before. The counter counted the run as attempt 1 (in `failures.md`), because the test had passed once.

### Step 4: two tests split (Architect-agent's follow-up, to close evidence gaps before the gates)

The app code did not change. Test file `worst-day.spec.ts`: SHA-256 before `4934e093e960ce3377b6b735d332ad2664ad663070a25d66e3761b89f02071d6`, after `d6d594b87e07dd08cb176462f619647a1a0dd230154e4c4461e8feb408f82bdf`. All 32 cases of the file passed with the new tests on the unchanged code.

| Replaced test | Replaced by | Why |
| --- | --- | --- |
| `WD > US-003-AC1: shows the table only on its tab, and the same rows after midnight` | `WD > US-003-AC1: shows the table of this question only on its own tab` and `WD > US-003-AC1: shows the same rows after midnight, because the history was not loaded again` | The red run of step 2 failed on the first half only; the midnight check had never been seen to fail |
| `WD > US-003-AC6: shows no list while loading, after a failure and during a retry, and shows it after success` | `WD > US-003-AC6: shows no list while the history is loading`, `WD > US-003-AC6: shows no list after loading failed` and `WD > US-003-AC6: shows no list during a retry, and shows it after success` | The break of step 3 failed at the first check, so the other two had never been seen to fail |

What changed in the checks:

- "Only on its own tab" now clicks all nine other tabs (before: two), uses the rows of the example, and also checks the table and its rows after the return.
- It now looks for the table of this question, by its headings "Place", "Date" and "Total alert time", anywhere on the page, so that later stories can put other tables on other tabs. **This is narrower in one way:** before, any table under the heading on the two tabs failed the test.
- The midnight test makes the same assertions as before, with the same data.
- The three AC6 tests make the same `toBeNull` checks as before; the failure test also checks that the error message is shown, and the other two that the progress indicator is.

**Deliberate breaks** (decision 0013), one run each on test file `d6d594b87e07…`, each undone at once. The changed files then had the same SHA-256 as before: `app.html` `e329402bbba5`, `ranking.ts` `0fd138b5afd9`, `worst-day.ts` `8b7eb9cfab3c`. The counter counted each failure as attempt 1 for its test (in `failures.md`).

1. Tests of absence, US-003-AC6 (`--filter=US-003-AC6`). Broken: `<app-worst-day />` moved out of the `@case ('loaded')` to after the `@switch` in `app.html`, and `@if (rows().length)` made `@if (true)` in `ranking.ts`. All three failed, each on its own `toBeNull`:
   - `... while the history is loading` (line 290): `AssertionError: expected <table mat-table …(2)>…(3)</table> to be null`
   - `... after loading failed` (line 305): the same message
   - `... during a retry, and shows it after success` (line 314): the same message
2. New form of the tab test, US-003-AC1 (`--filter=only.on.its.own.tab`). Broken: `@if (selected() === worstDay)` taken away in `app.html`, so that the component is on every tab. Failure at `toHaveLength(0)` (line 258): `AssertionError: expected [ <table mat-table …(2)>…(3)</table> ] to have a length of +0 but got 1`
3. **Guard test**, US-003-AC1 midnight (`--filter=same.rows.after.midnight`); AC1 tests with a normal red run are those of steps 1 and 2. Broken: in `worst-day.ts`, the last complete day was taken from the clock when the rows are shown (`new Date(Date.now() - 86_400_000)`) in place of the day kept at the load. Failure at the second assertion on the rows (line 283), after the clock moved: `AssertionError: expected [ [ '1', '20 May 2024', …(1) ], …(1) ] to deeply equal [ [ '1', '2 May 2024', '3 h 0 min' ] ]`

### Step 5: guard tests for surviving mutants (mutation run of change 5d8cb6111321)

The app code did not change. Test file `worst-day.spec.ts`, SHA-256 `da445bc4db1993252fa0bf76b4ccc17be486e5cf6484edcc6a9e15b624ad82c3`. All 44 cases of the file passed at their first run on the unchanged code, so these are **guard tests** (decision 0013). Tests of US-003-AC1 with a normal red run are those of steps 1 and 2. Each break was one run, undone at once; the changed file then had the same SHA-256 as before (`days.ts` `083d45f8d743`, `format.ts` `3cbb4bb1a63a`). The counter counted each failure as attempt 1 or 2 for its test (in `failures.md`).

| Guard test | Deliberate break | Failure |
| --- | --- | --- |
| `WD > US-003-AC1: lists the rows of the example from records listed from newest to oldest` | `days.ts`: `at.kyiv < found` made `false`, so the first record counts as the earliest (`--filter=from.records.listed`) | `AssertionError: expected [] to deeply equal [ [ '1', '2 May 2024', …(1) ], …(2) ]` |
| `WD > US-003-AC1: lists the rows of the example from records listed in a mixed order` | the same run | `AssertionError: expected [ …(2) ] to deeply equal [ [ '1', '2 May 2024', …(1) ], …(2) ]` |
| `WD > US-003-AC1: names the months ... in the dates` (4 cases) | `format.ts`: the names January, February, June, July, August, September, November and December made `''` (`--filter=names.the.months`) | all 4 cases: `AssertionError: expected [ …(3) ] to deeply equal [ …(3) ]` (the month is missing in the dates) |
| `WD > TZ > US-003-AC1: counts from the day after an earliest record at 23:30 in Kyiv` and `... at 00:30 in Kyiv` (6 cases) | two runs with `--filter=earliest.record.at`, see below | see below |

The two breaks of the earliest-record tests, both in `completeDays` (`days.ts`):

1. The mutant, `addDays(earliest.slice(0, 10), 1)` made `addDays(earliest, 1)`. It failed **only two of the six cases**: `America/New_York` at 23:30 (`AssertionError: expected [] to deeply equal [ [ '1', '30 April 2024', …(1) ] ]`) and `Europe/Kyiv` at 00:30 (`AssertionError: expected [ Array(2) ] to deeply equal [ [ '1', '30 April 2024', …(1) ] ]`). The other four passed: with the computer in UTC the mutant gives the same day at any time.
2. So that every case has a failure of its own, `addDays(earliest.slice(0, 10), 1)` was made `addDays(earliest.slice(0, 10), 0)`: the day of the earliest record counts. All six failed with `AssertionError: expected [ Array(2) ] to deeply equal [ [ '1', '30 April 2024', …(1) ] ]`.

### Step 6: FE-checker review 1 (change c81fcf51793b)

**O2: the time of loading.** Red run before the fix (`-- --include=src/app/worst-day.spec.ts --filter=before.its.records.are.read`). Test file SHA-256 `8343062c3256a59d0ab0bff97639752141379fdb79e4a04ae4dd753e411af023`.

| Criterion | Test (full name) | Failure |
| --- | --- | --- |
| US-003-AC1 | `WD > US-003-AC1: takes the time of loading when the answer arrives, before its records are read` | `AssertionError: expected [ [ '1', '18 May 2024', …(1) ], …(1) ] to deeply equal [ [ '1', '18 May 2024', '2 h 0 min' ] ]` |

It failed on the assertion about the rows: 19 May was counted. The assertion before it, that the getter which moves the clock during the reading had run, passed.

Fix: in `AlertHistory.load` the clock is read as the first thing in `map`, before the records are read and converted. All 46 cases of the file passed after the fix, with test file SHA-256 `530449ca445e7d75b2e3a744a4db5bd4e2aafcf3345ae7fd096ea1a642b4e926` (which also has the O1 test below).

**O1: an unfinished alert.** Guard test (decision 0013); US-003-AC5 tests with a normal red run are those of step 2. It passed at its first run on the unchanged `worst-days.ts`.

- Guard test: `WD > US-003-AC5: does not count an unfinished alert that would win if it ran until midnight`
- Broken: in `worstDays` (`worst-days.ts`), an alert without an end was treated as ending at `2024-05-20 00:00:00`. One run with `-- --include=src/app/worst-day.spec.ts --filter=US-003-AC5`, undone at once; the file then had the same SHA-256 as before (`c28663863b61`).
- Test file SHA-256 `530449ca445e7d75b2e3a744a4db5bd4e2aafcf3345ae7fd096ea1a642b4e926`
- Failure: `AssertionError: expected [ [ '1', '19 May 2024', …(1) ], …(2) ] to deeply equal [ [ '1', '2 May 2024', …(1) ], …(2) ]`
- In the same run the older `WD > US-003-AC5: does not count an alert that has not ended, and keeps the rows of the example` still passed, as the review said. It is kept, because it holds the example of the story.
- The counter counted the failure as an attempt (in `failures.md`), because the test had passed once.

## US-004

Story version 8749e4fd7498. All tests are in `alerts-statistic/src/app/longest-alert.spec.ts` and go through `App`, on the tab "Day with the longest single alert". `LA` below is the describe `App day with the longest single alert`; `TZ` stands for `on a computer set to <UTC, Europe/Kyiv, America/New_York>`.

### Step 1: which alerts count, one row for a day

Red run before any code (`-- --include=src/app/longest-alert.spec.ts`), all 7 cases failed. Test file SHA-256 `e1c55c88aea929e6ace02f1465b99cfa3b1d8c0468593d9d2e9c5e22f84e75a5`. Every failure is the test's own assertion: the tab shows no table yet.

| Criterion | Test (full name) | Failure | Why |
| --- | --- | --- | --- |
| US-004-AC3 | `LA > US-004-AC3: without the alerts of 9 and 14 May, lists only 2 May and 5 May` | `AssertionError: expected [] to deeply equal [ …(2) ]` | no table |
| US-004-AC1 | `LA > US-004-AC1: gives a day its longest alert, also when that is not its first or last one` | `AssertionError: expected [] to deeply equal [ [ '1', '2 May 2024', '3 h 0 min' ] ]` | no table |
| US-004-AC1 | `LA > US-004-AC1: gives nothing to the day on which an alert of the day of the earliest record ended` | `AssertionError: expected [] to deeply equal [ [ '1', '2 May 2024', '1 h 0 min' ] ]` | no table |
| US-004-AC1 | `LA > US-004-AC1: shows the table of this question on its own tab only, and the first tab keeps its own` | `AssertionError: expected [] to have a length of 1 but got +0` | no table |
| US-004-AC2 | `LA > TZ > US-004-AC2: gives 30 March the real length of an alert into 31 March, when the clocks go forward` (3 cases) | `AssertionError: expected [] to deeply equal [ [ '1', '30 March 2024', …(1) ] ]` | no table |

The rules these tests name were not seen to fail at this run. Their deliberate breaks are in step 3 below.

### Step 2: order, limit and forms

One red run of the whole file before the step 2 code (`-- --include=src/app/longest-alert.spec.ts`), with the step 1 code in place: the longest alert of each day, in the order of the records, all of them. Test file SHA-256 `666e6d53c976df8b39f206d2e5980bdb992052044416c364fdf872c80bb996d4`. The six new tests failed, each on its own `toEqual` on the rows; the 7 cases of step 1 passed.

| Criterion | Test (full name) | Failure | Why |
| --- | --- | --- | --- |
| US-004-AC1 | `LA > US-004-AC1: lists for the example exactly the three rows of the story, with their headings` | `AssertionError: expected [ …(4) ] to deeply equal [ …(3) ]` | no order, no limit |
| US-004-AC2 | `LA > US-004-AC2: with an alert from 19 May into the day of loading, lists it first and drops 14 May` | `AssertionError: expected [ …(5) ] to deeply equal [ [ '1', '19 May 2024', …(1) ], …(2) ]` | no order, no limit |
| US-004-AC4 | `LA > US-004-AC4: does not count an alert that has not ended, and keeps the rows of the example` | `AssertionError: expected [ …(4) ] to deeply equal [ …(3) ]` | no order, no limit |
| US-004-AC4 | `LA > US-004-AC4: does not count an unfinished alert that would win if it ran until midnight` | `AssertionError: expected [ …(4) ] to deeply equal [ …(3) ]` | no order, no limit |
| US-004-AC1 | `LA > US-004-AC1: orders durations that are written alike by their real length` | `AssertionError: expected [ …(3) ] to deeply equal [ …(3) ]` | rows in the order of the records |
| US-004-AC1 | `LA > US-004-AC1: rounds half a minute up, and writes a duration under an hour in minutes only` | `AssertionError: expected [ …(3) ] to deeply equal [ …(3) ]` | rows in the order of the records |

Where a failure is only about order or the limit, the rule the test names is broken on purpose in step 3.

### Step 3: US-004-AC5, and deliberate breaks of the named rules

The three AC5 tests check that something is absent. All three **passed at their first run** (`-- --include=src/app/longest-alert.spec.ts --filter=US-004-AC5`), with the code of step 2. Test file SHA-256 `301ac866277439a6aedc362c6556d78056135bc8dfe0fd5545183a1703652f21`, which all runs below used.

**Deliberate breaks** (decision 0013), one run each with the named filter, each undone at once. The changed files then had the same SHA-256 as before: `longest-alerts.ts` `236ef155a50e`, `days.ts` `e515fefc1e8f`, `app.html` `68bbd7592658`, `ranking.ts` `0fd138b5afd9`, `format.ts` `3cbb4bb1a63a`. The counter counted each failure as attempt 1 or 2 for its test (in `failures.md`).

AC5, the red run of these three tests:

| Criterion | Test (full name) | Broken | Failure |
| --- | --- | --- | --- |
| US-004-AC5 | `LA > US-004-AC5: shows no list while the history is loading` | `app.html`: `<app-longest-alert />` moved out of `@case ('loaded')` to after the `@switch`; `ranking.ts`: `@if (rows().length)` made `@if (true)` | own `toBeNull` (line 231): `AssertionError: expected <table mat-table …(2)>…(3)</table> to be null` |
| US-004-AC5 | `LA > US-004-AC5: shows no list after loading failed` | the same run | own `toBeNull` (line 246): the same message |
| US-004-AC5 | `LA > US-004-AC5: shows no list during a retry, and shows it after success` | the same run | own `toBeNull` (line 255): the same message |

Rules that the red runs of steps 1 and 2 had not seen fail. Each test has a red run above.

| Test | Rule broken, and how (`--filter`) | Failure |
| --- | --- | --- |
| `LA > US-004-AC1: shows the table of this question on its own tab only, ...` | on other tabs: `app.html` `@if (selected() === longestAlert)` made `@if (true)` (`on.its.own.tab.only`) | `AssertionError: expected [ <table mat-table …(2)>…(3)</table> ] to have a length of +0 but got 1` (line 156) |
| `LA > US-004-AC1: gives a day its longest alert, ...` | the first alert of a day is kept, not the longest (`also.when.that.is.not`) | `AssertionError: expected [ [ '1', '2 May 2024', '1 h 0 min' ] ] to deeply equal [ [ '1', '2 May 2024', '3 h 0 min' ] ]` |
| `LA > US-004-AC1: gives nothing to the day on which an alert of the day of the earliest record ended` | an alert belongs to the day it ended (`the.earliest.record.ended`) | `AssertionError: expected [ Array(2) ] to deeply equal [ [ '1', '2 May 2024', '1 h 0 min' ] ]` |
| the same test | a second run: alerts before the first complete day count (`day < days.first` taken out) | the same message |
| `LA > TZ > US-004-AC2: gives 30 March the real length ...` (3 cases) | an alert belongs to the day it ended (`clocks.go.forward`) | `AssertionError: expected [ [ '1', '31 March 2024', …(1) ] ] to deeply equal [ [ '1', '30 March 2024', …(1) ] ]` |
| the same 3 cases | a second run: the duration is the difference of the times on the wall, 7 h (`clocks.go.forward`) | `AssertionError: expected [ [ '1', '30 March 2024', …(1) ] ] to deeply equal [ [ '1', '30 March 2024', …(1) ] ]` |
| `LA > US-004-AC4: ... would win if it ran until midnight` | an unfinished alert runs until the next midnight (`US-004-AC4`). The test with the story's data passed, as the plan expected | `AssertionError: expected [ [ '1', '19 May 2024', …(1) ], …(2) ] to deeply equal [ …(3) ]` |
| both `LA > US-004-AC4` tests | an unfinished alert runs until the time of loading (`US-004-AC4`) | both: `AssertionError: expected [ [ '1', '19 May 2024', …(1) ], …(2) ] to deeply equal [ …(3) ]` |
| `LA > US-004-AC1: lists for the example exactly the three rows ...` | the day of loading counts (`day > days.last` taken out) (`exactly.the.three.rows`) | `AssertionError: expected [ [ '1', '20 May 2024', …(1) ], …(2) ] to deeply equal [ …(3) ]` |
| the same test | a second run: of equal durations the earlier day comes first (`days.ts`) | `AssertionError: expected [ …(3) ] to deeply equal [ …(3) ]` |
| `LA > US-004-AC2: with an alert from 19 May into the day of loading, ...` | an alert that ended on the day of loading does not count (`into.the.day.of.loading`) | `AssertionError: expected [ …(3) ] to deeply equal [ [ '1', '19 May 2024', …(1) ], …(2) ]` |
| `LA > US-004-AC1: orders durations that are written alike by their real length` | the order uses whole minutes (`days.ts`) (`written.alike`) | `AssertionError: expected [ …(3) ] to deeply equal [ …(3) ]` |
| `LA > US-004-AC1: rounds half a minute up, ...` | `format.ts`: `Math.round` made `Math.floor` (`rounds.half`) | `AssertionError: expected [ …(3) ] to deeply equal [ …(3) ]` |

### Refactoring

After step 2 was green (all 132 tests), the order and the limit of three moved from `worst-days.ts` and `longest-alerts.ts` into `topThreeDays` in `days.ts`, and all 132 tests passed again. `worstDays` still leaves out days with a total of 0 before it. No test of an earlier story changed.

### Step 4: guard tests for two surviving mutants (mutation run of change 05bb15226ce9)

The app code did not change. Test file `longest-alert.spec.ts`, SHA-256 `2545d10a193ea4a4cccac5b1f1caf8d6d919aa6075072b6ef77c78be06266812`. All 18 cases of the file passed at their first run on the unchanged code, so the two new tests are **guard tests** (decision 0013). US-004-AC4 and US-004-AC1 have tests with a normal red run in steps 1 and 2. Each break is the mutant itself, one run with the named filter, undone at once; `longest-alerts.ts` then had the same SHA-256 as before (`236ef155a50e`). The counter counted each failure as attempt 1 (in `failures.md`).

| Guard test | Deliberate break in `longest-alerts.ts` (`--filter`) | Failure |
| --- | --- | --- |
| `LA > US-004-AC4: does not list a day whose only alert has not ended, when there is room for it` | `durationMs === null` made `false`, with `durationMs!` so that it compiles (`only.alert.has.not.ended`) | own `toEqual` (line 268): `AssertionError: expected [ …(2) ] to deeply equal [ [ '1', '2 May 2024', '1 h 0 min' ] ]` |
| `LA > US-004-AC1: counts an alert that started on the first complete day` | `day < days.first` made `day <= days.first` (`on.the.first.complete.day`) | own `toEqual` (line 277): `AssertionError: expected [] to deeply equal [ [ '1', '30 April 2024', …(1) ] ]` |

A first try of the first break, without `durationMs!`, did not compile, so no test ran. It is not evidence about the test. The counter counted it as attempt 1 of `US-004 unit-tests`.

## US-005

Story version 259d4269d177. The new tests are in `alerts-statistic/src/app/longest-streak.spec.ts` and go through `App`. `LS` below is the describe `App longest streaks`; `TZ` stands for `on a computer set to <UTC, Europe/Kyiv, America/New_York>`.

### Step 1: kinds of days and streaks

Red run before any code (`-- --include=src/app/longest-streak.spec.ts`), all 5 tests failed. Test file SHA-256 `c1f953f369d92c84d0abae487cb0887e529db3e10f275ff1d34e2a84cdaaaa3f`. Every failure is the test's own `toEqual` on the rows: `expected [] to deeply equal [...]`, because the tab shows no table yet.

| Criterion | Test (full name) |
| --- | --- |
| US-005-AC4 | `LS > US-005-AC4: without the alerts of 10, 16 and 17 June, lists only two streaks with alerts` |
| US-005-AC5 | `LS > US-005-AC5: does not count an alert that has not ended, when there is room for its day` |
| US-005-AC2 | `LS > US-005-AC2: begins a streak on the first complete day, with an alert from the day of the earliest record` |
| US-005-AC2 | `LS > US-005-AC2: counts the last complete day of an alert into the day of loading, not that day` |
| US-005-AC2 | `LS > US-005-AC2: counts the days between the midnights of one long alert` |

The AC5 test of this step leaves out the alert of 21 June, as AC5 does. With that record in the data, the alert of 20 June would have an end.

### Change of an existing test (`app.spec.ts`)

With the step 1 code, `App > US-001-AC4: has only the list and then the result area, and keeps all tabs after every click` failed (attempt 1, in `failures.md`). Its helper `render()` loaded one alert of 5 February 2024 and ran with the real clock, so "Longest alert-free streak" now has a streak of 1054 days to show. The test expects only the tab's label in the result area. US-001 puts the answers out of its scope ("Later stories add them to the result area. Until then it shows only the heading").

Change: only the record of the fixture in `render()`, now `2100-02-05 10:00:00`, so that there is no complete day and no answer. No assertion changed, and no test was removed or skipped. `render()` is used by all tests of the file. SHA-256 after the change `d3f8231fb2b75879b4e5c69cb33d5f30ff44ed52e4169d66c5ed4c7ed1206a12`. All 142 tests then passed.

### Step 2: order, limit and forms

A first try did not compile (`.sort()` widened the type of a list of alerts in the AC3 test), so no test ran and it is not a red run. The counter counted it as attempt 1 of `US-005 unit-tests`. The `.sort()` was removed; the app sorts the records itself.

Red run before the step 2 code (`-- --include=src/app/longest-streak.spec.ts`), with the step 1 code in place: all streaks in the order of time, always written "first – last" and "N days". Test file SHA-256 `d93efe5f80dfcbbc596dacd106f5bbde400f0012b22b3c944504cd09db596c66`. 6 tests failed, each on its own `toEqual` on the rows; the 5 tests of step 1 and the 9 clock change cases passed.

| Criterion | Test (full name) | Failure |
| --- | --- | --- |
| US-005-AC1 | `LS > US-005-AC1: lists for the example exactly the three alert-free streaks of the story, with their headings` | `AssertionError: expected [ …(5) ] to deeply equal [ …(3) ]` |
| US-005-AC2 | `LS > US-005-AC2: lists for the example exactly the three streaks with alerts of the story, with their headings` | `AssertionError: expected [ …(4) ] to deeply equal [ …(3) ]` |
| US-005-AC3 | `LS > US-005-AC3: gives the day that begins when an alert ends at midnight nothing of it, on both tabs` | the same form: more rows than three |
| US-005-AC5 | `LS > US-005-AC5: keeps both lists of the example with an alert that has not ended on the last complete day` | the same form: more rows than three |
| US-005-AC2 | `LS > US-005-AC2: of four streaks of the same length, lists the latest three, the latest first` | the same form: more rows than three |
| US-005-AC1 | `LS > US-005-AC1: shows each of the two tables on its own tab only, and the other tables stay on theirs` | the same form: more rows than three |

### Step 3: US-005-AC6, and deliberate breaks

The AC6 tests check that something is absent. All 6 (3 tests on each of the two tabs) **passed at their first run**, as did the clock change tests in step 2. Test file SHA-256 `c08be0a960b19860b31cded3203713e88e5644f7e00638b0996d381f69f8c512`, which all runs below used.

**Deliberate breaks** (decision 0013), one run each with the named `--filter` through the counter, each undone at once. After them `days.ts`, `streaks.ts`, `app.html` and `ranking.ts` had the same SHA-256 as before. The counter counted each failure as an attempt for its test (in `failures.md`); all 163 tests then passed.

Red runs of tests that passed at their first run:

| Test (`--filter`) | Broken | Failure |
| --- | --- | --- |
| 6 tests `LS > on the tab "<either tab>" > US-005-AC6: ...` (`US-005-AC6`) | `app.html`: both `<app-longest-streak />` moved out of `@case ('loaded')` to after the `@switch`; `ranking.ts`: `@if (rows().length)` made `@if (true)` | each on its own `toBeNull` for the table: `expected <table mat-table …(2)>…(3)</table> to be null` |
| 3 cases `LS > TZ > US-005-AC1: ... over 31 March ...` (`over.31.March`) | `streaks.ts`: the number of days is the hours between the midnights / 24, rounded down | own `toEqual`, `expected [ [ '1', …(2) ] ] to deeply equal [ [ '1', …(2) ] ]` |
| 3 cases `LS > TZ > US-005-AC1: ... over 27 October ...` (`over.27.October`) | the same, rounded up | the same form |
| 3 cases `LS > TZ > US-005-AC1: ... a new year and 29 February` (`over.a.new.year`) | `streaks.ts`: 29 February is not counted | the same form |

Tests about something left out, and rules that the red runs of steps 1 and 2 had not seen fail. Each has a red run above:

| Test (`--filter`) | Broken | Failure |
| --- | --- | --- |
| both `LS > US-005-AC5` tests (`US-005-AC5`) | `days.ts`: an alert without an end counts for the day it started | the test with room: `expected [ …(3) ] to deeply equal [ …(2) ]` (the row of 20 June appears); the test with the example: own `toEqual` on the rows of the first list |
| `LS > US-005-AC2: counts the last complete day ... not that day` (`into.the.day.of.loading`) | `days.ts`: the day of loading is a complete day | own `toEqual` |
| `LS > US-005-AC2: begins a streak on the first complete day ...` (`day.of.the.earliest.record`) | `days.ts`: the day of the earliest record is a complete day | own `toEqual` |
| the same test, second run | `days.ts`: an alert that began before the first complete day is not counted | `expected [ [ '1', '2 June 2024', '1 day' ] ] to deeply equal [ [ '1', …(2) ] ]` |
| `LS > US-005-AC2: counts the days between the midnights ...` (`between.the.midnights`) | `days.ts`: `partsByDay` gives only the first and the last day | `expected [ …(2) ] to deeply equal [ [ '1', …(2) ] ]` |
| `LS > US-005-AC3: ...` (`US-005-AC3`) | `days.ts`: `ms > 0` made `ms >= 0` | own `toEqual` |
| `LS > US-005-AC1: shows each of the two tables on its own tab only ...` (`on.its.own.tab.only`) | `app.html`: `@if (selected() === alertFreeStreak)` made `@if (true)` | `expected [ 'Place,Dates,Length', …(1) ] to deeply equal [ 'Place,Dates,Length' ]` |
| `LS > US-005-AC2: of four streaks of the same length ...` (`of.four.streaks`) | `days.ts`: of equal ones the earlier first | own `toEqual` |

### Refactoring

The alert time of each complete day moved from `worst-days.ts` into `alertTimeByDay` in `days.ts` (step 1). The order and the limit of three became `topThree` in `days.ts`, used by `topThreeDays` and `longestStreaks` (step 2). The tests of US-003 and US-004 did not change and passed.

### Marking of the tests that passed at their first run (FE-checker review 1, O1)

Added after the review. It changes no recorded run, hash or failure above. 15 test cases of US-005 passed at their first run; every other new test has a normal red run in step 1 or 2.

**Guard tests** (decision 0013), 9 cases. They guard behaviour that the step 1 code already had: the dates are counted as dates. US-005-AC1 has a test with a normal red run, `LS > US-005-AC1: lists for the example exactly the three alert-free streaks of the story, with their headings` (step 2, the same run in which these cases first ran). Their deliberate breaks are in step 3.

- `LS > TZ > US-005-AC1: counts the dates of a streak over 31 March, a day of 23 hours` (3 cases)
- `LS > TZ > US-005-AC1: counts the dates of a streak over 27 October, a day of 25 hours` (3 cases)
- `LS > TZ > US-005-AC1: counts the dates of a streak over a new year and 29 February` (3 cases)

**Tests of absence** (decision 0013), 6 cases, on each of the two tabs. Their deliberate break in step 3 counts as their red run.

- `LS > on the tab "<either tab>" > US-005-AC6: shows no list while the history is loading`
- `LS > on the tab "<either tab>" > US-005-AC6: shows no list after loading failed`
- `LS > on the tab "<either tab>" > US-005-AC6: shows no list during a retry, and shows it after success`

The retry test also checks that something does appear: the rows after the retry succeeds. That part is not a check of absence, and no break aimed at it: it passed because the code of steps 1 and 2 already showed the table. The same rows have a normal red run in the step 2 tests of US-005-AC1 and AC2.

## US-006

Story version 2b13d49b063a. The new tests are in `alerts-statistic/src/app/alert-free-period.spec.ts` and go through `App`. `AP` below is the describe `App longest alert-free periods`; `TZ` stands for `on a computer set to <UTC, Europe/Kyiv, America/New_York>`.

### Step 1: which periods count

Red run before any code (`-- --include=src/app/alert-free-period.spec.ts`), all 6 tests failed. Test file SHA-256 `cd0247d0e152ef4835d34b749f8c86dbf915bc8b0903f951a15277849aa21c15`. Every failure is the test's own `toEqual` on the rows: `expected [] to deeply equal [...]`, because the tab shows no table yet.

| Criterion | Test (full name) |
| --- | --- |
| US-006-AC3 | `AP > US-006-AC3: lists nothing before the first alert, when there is room for it` |
| US-006-AC1 | `AP > US-006-AC1: lists nothing after the last alert, when there is room for it` |
| US-006-AC2 | `AP > US-006-AC2: ends the period before an alert that has not ended, and lists nothing after its start` |
| US-006-AC4 | `AP > TZ > US-006-AC4: measures the time that really passed when the clocks go forward` (3 cases) |

### Change of an existing test (`longest-streak.spec.ts`)

Made with the step 1 code, as `design.md` names it: `LS > US-005-AC1: shows each of the two tables on its own tab only, and the other tables stay on theirs` expected no table on the tab "Longest alert-free period". It now expects the headings of that tab there (one entry added to `ownHeadings`). Nothing else in it changed, and it did not fail at any run. SHA-256 after the change `ccbad7e0834be13b684907a41d2c672f357e2478ebc3a16d8e180aea1f712cc1`.

With the step 1 code, the wider table and this change, all 169 tests passed. Step 1 code: the periods in the order of time, no limit, lengths written with `formatDuration` (no "d").

### Step 2: order, limit and forms

Red run before the step 2 code (`-- --include=src/app/alert-free-period.spec.ts`), with the step 1 code in place. Test file SHA-256 `07fca7f12efd22dbc6827e4b3b689bcdbcd9c88416ea7a5610ea3300c559b09b`. 10 test cases failed, each on its own `toEqual` on the rows; 8 passed (the 6 of step 1 and the 2 marked under "Marking of the tests that passed at their first run").

| Criterion | Test (full name) | Failure |
| --- | --- | --- |
| US-006-AC1 | `AP > US-006-AC1: lists for the example exactly the three periods of the story, with their headings` | more rows than three |
| US-006-AC2 | `AP > US-006-AC2: lists first the period that an alert without an end has ended` | more rows than three |
| US-006-AC3 | `AP > US-006-AC3: keeps the list of the example with an end record without a start record` | more rows than three |
| US-006-AC1 | `AP > US-006-AC1: of four periods of the same length, lists the latest three, the latest first` | four rows in the order of time |
| US-006-AC1 | `AP > US-006-AC1: rounds a length to minutes, half up, before it chooses hours and days` | rows in the order of time, "24 h 0 min" for "1 d 0 h 0 min" |
| US-006-AC1 | `AP > US-006-AC1: writes a length under an hour in minutes, and a time without its seconds` | rows in the order of time |
| US-006-AC1 | `AP > US-006-AC1: shows the table on its own tab only, and the other tables stay on theirs` | more rows than three |
| US-006-AC4 | `AP > TZ > US-006-AC4: measures the time that really passed when the clocks go back` (3 cases) | "25 h 0 min" for "1 d 1 h 0 min" |

### Step 3: US-006-AC5, and deliberate breaks

The 3 AC5 tests check that something is absent. They **passed at their first run**. Test file SHA-256 `ee38ad57d10a28153a1ad6782492b69f034a37ae866ce4289321c02503a05afd`, which all runs below used. The tests of steps 1 and 2 did not change after their red runs.

**Deliberate breaks** (decision 0013), one run each through the counter (`-- --include=src/app/alert-free-period.spec.ts --filter=<filter>`), each undone at once. After them `alert-free-periods.ts`, `alert-free-period.ts`, `app.html`, `ranking.ts`, `days.ts`, `format.ts` and the test file had the same SHA-256 as before. `alerts.ts` and `alert-history.ts` were not touched, also not for a break: what a record would do as a limit was put into `alert-free-periods.ts` at the time of that record. The counter counted each failure as an attempt for its test (in `failures.md`, at most 2 of 5); the whole run afterwards passed with 184 tests.

Red runs of tests that passed at their first run:

| Test (`--filter`) | Broken | Failure |
| --- | --- | --- |
| 3 tests `AP > US-006-AC5: ...` (`US-006-AC5`) | `app.html`: `<app-alert-free-period />` moved out of `@case ('loaded')` to after the `@switch`; `ranking.ts`: `@if (rows().length)` made `@if (true)` | each on its own `toBeNull` for the table: `expected <table mat-table …(2)>…(3)</table> to be null` |
| `AP > US-006-AC3: takes no extra end record and no second start record ...` (`no.extra.end.record`) | the time of the extra end record, 1 March 12:00, is a limit that splits the period | own `toEqual`: two rows, 12:00 to 15:30 and 09:00 to 12:00 |
| the same test, second run | the time of the second start record, 1 March 16:00, ends a period that began at 09:00 | own `toEqual`: an extra row 09:00 to 16:00 |
| `AP > US-006-AC1: orders lengths that are written alike by their real length` (`written.alike`) | the order uses the length rounded to minutes | own `toEqual`: the two rows the other way round |

Tests about something left out, and rules that the red runs of steps 1 and 2 had not seen fail. Each has a red run above:

| Test (`--filter`) | Broken | Failure |
| --- | --- | --- |
| `AP > US-006-AC3: lists nothing before the first alert ...` (`lists.nothing.before`) | a period from 20 February 10:00, the time of the end record, to the first alert | own `toEqual`: a row of 9 d 22 h 0 min |
| `AP > US-006-AC3: keeps the list of the example with an end record ...` (`end.record.without.a.start`) | the same | own `toEqual`: the same row first, the third row of AC1 gone |
| `AP > US-006-AC1: lists nothing after the last alert ...` (`lists.nothing.after.the.last`) | a period from the end of the last alert to the time of loading | own `toEqual`: a row up to 20 March 12:00 |
| `AP > US-006-AC1: lists for the example exactly the three periods ...` (`exactly.the.three.periods`) | the same | own `toEqual`: the row of 6 d 2 h 0 min since 14 March first |
| `AP > US-006-AC2: ends the period before an alert that has not ended ...` (`lists.nothing.after.its.start`) | a period from the start of the unfinished alert to the time of loading | own `toEqual`: a row from 1 March 15:30 |
| `AP > US-006-AC1: shows the table on its own tab only ...` (`on.its.own.tab.only`) | `app.html`: `@if (selected() === alertFreePeriod)` made `@if (true)` | own `toEqual`: `Place,Start,End,Length` on another tab |
| `AP > US-006-AC1: rounds a length to minutes, half up, before it chooses ...` (`rounds.a.length`) | "d" is chosen from the milliseconds, before rounding | own `toEqual`: "24 h 0 min" for "1 d 0 h 0 min" |
| `AP > US-006-AC1: writes a length under an hour ...` (`without.its.seconds`) | a start or end is rounded to the nearest minute | own `toEqual`: "10:45" for "10:44", "09:06" for "09:05" |
| `AP > TZ > US-006-AC4: ... the clocks go forward` (3 cases, `clocks.go.forward`) | the length is the difference of the Kyiv clock times | own `toEqual`: "1 d 0 h 0 min" for "23 h 0 min" |

### Marking of the tests that passed at their first run

5 tests of US-006 passed at their first run. Every other new test has a normal red run in step 1 or 2.

**Guard tests** (decision 0013), 2 tests. Their deliberate breaks are in step 3.

- `AP > US-006-AC3: takes no extra end record and no second start record as a limit of a period`. It guards what US-002 and the step 1 code already did. US-006-AC3 has a test with a normal red run: `AP > US-006-AC3: lists nothing before the first alert, when there is room for it` (step 1).
- `AP > US-006-AC1: orders lengths that are written alike by their real length`. The step 1 code, in the order of time, already gave these rows. US-006-AC1 has a test with a normal red run: `AP > US-006-AC1: lists for the example exactly the three periods of the story, with their headings` (step 2).

**Tests of absence** (decision 0013), 3 tests. Their deliberate break in step 3 counts as their red run.

- `AP > US-006-AC5: shows no list while the history is loading`
- `AP > US-006-AC5: shows no list after loading failed`
- `AP > US-006-AC5: shows no list during a retry, and shows it after success`

The retry test also checks that something does appear: the rows after the retry succeeds. That part is not a check of absence, and no break aimed at it: it passed because the code of steps 1 and 2 already showed the table. The same rows have a normal red run in step 2 (US-006-AC1).

### Refactoring

The table of `ranking.ts` takes any number of text columns after "Place" (`headings`, and a row is a list of texts); `worst-day.ts`, `longest-alert.ts` and `longest-streak.ts` use that form. In `topThree` of `days.ts` the parameter `day` is now `time`; its behaviour is the same. The tests of US-003 to US-005 passed, with the one change in `longest-streak.spec.ts` named under step 1.

## US-007

`WR` = `alerts-statistic/src/app/weekday-ranking.spec.ts`, suite "App days of the week". `TZ` = "on a computer set to <zone>", for UTC, Europe/Kyiv and America/New_York.

### Step 1: the probability tab, red run

Test file SHA-256 `aad0e73647121e4be89624d672fae1afdcc81df4b08fb63c61656d1b905f2800`, 16 tests, run through the counter (`-- --include=src/app/weekday-ranking.spec.ts`) before any code for US-007. All 16 failed on their own assertion: there is no table.

| Criterion | Test (full name) | Failure |
| --- | --- | --- |
| US-007-AC1 | `WR > US-007-AC1: lists for the example all seven days by their probability, with the headings` | `expected [] to deeply equal [ 'Place', 'Day of the week', …(1) ]` |
| US-007-AC1 | `WR > US-007-AC1: does not count the day of loading, when it has no alert` | no rows |
| US-007-AC1 | `WR > US-007-AC1: orders probabilities that are written alike by their real value` | no rows |
| US-007-AC1 | `WR > US-007-AC1: gives the day that begins when an alert ends at midnight nothing of it, for the probability` | no rows |
| US-007-AC1 | `WR > US-007-AC1: shows the probability table on its own tab only, and the other tables stay on theirs` | `expected [] to deeply equal [ 'Place,Day of the week,Probability' ]` |
| US-007-AC3 | `WR > US-007-AC3: writes one Monday with an alert of three as 33.3%` | no rows |
| US-007-AC3 | `WR > US-007-AC3: rounds half of a tenth of a percent up` | `expected undefined to deeply equal [ '1', 'Monday', '6.3%' ]` |
| US-007-AC4 | `WR > US-007-AC4: counts two alerts on one day as one day with an alert` | `expected undefined to deeply equal [ '1', 'Monday', '50.0%' ]` |
| US-007-AC5 | `WR > US-007-AC5: keeps the probabilities with an alert that has not ended, without the alert of 19 February` | no rows |
| US-007-AC6 | `WR > US-007-AC6: keeps the probabilities when the first alert ends on the first complete day` | no rows |
| US-007-AC1 | `WR > TZ > US-007-AC1: shows the right days of the week around the change to summer time` (3 cases) | no rows |
| US-007-AC1 | `WR > TZ > US-007-AC1: shows the right days of the week around the change to winter time` (3 cases) | no rows |

### Step 2: the average tab, red run

Test file SHA-256 `5752d5427f7aec185f23cd5f4f75ad2cce982076dcb7156ad73c162a60bce735`, 28 tests (the 16 of step 1, unchanged, and 12 new), run through the counter (`-- --include=src/app/weekday-ranking.spec.ts`) after the code of step 1 and before any code for the average tab. The 12 new tests failed on their own assertion: there is no table on the average tab. The 16 tests of step 1 passed.

| Criterion | Test (full name) | Failure |
| --- | --- | --- |
| US-007-AC2 | `WR > US-007-AC2: lists for the example all seven days by their average, with the headings` | `expected [] to deeply equal [ 'Place', 'Day of the week', …(1) ]` |
| US-007-AC2 | `WR > US-007-AC2: orders averages that are written alike by their real value` | no rows |
| US-007-AC1 | `WR > US-007-AC1: shows each of the two tables on its own tab, with its own rows and heading` | `expected +0 to be 1`: no table on the average tab |
| US-007-AC4 | `WR > US-007-AC4: adds both alerts of one day to the total alert time` | `expected undefined to deeply equal [ '1', 'Monday', '45 min' ]` |
| US-007-AC5 | `WR > US-007-AC5: keeps the averages with an alert that has not ended, without the alert of 19 February` | no rows |
| US-007-AC6 | `WR > US-007-AC6: adds the part of an alert from the day of the earliest record to Monday` | no rows |
| US-007-AC2 | `WR > TZ > US-007-AC2: gives a Sunday of 23 hours of alert 23 h 0 min` (3 cases) | no rows |
| US-007-AC2 | `WR > TZ > US-007-AC2: gives a Sunday of 25 hours of alert 25 h 0 min` (3 cases) | no rows |

After the code of step 1, the tests of tab isolation in `longest-streak.spec.ts` (US-005-AC1) and `alert-free-period.spec.ts` (US-006-AC1) got one entry each in `ownHeadings` for the probability tab, and after step 2 one for the average tab, as `design.md` says. Nothing else in them changed.

### Step 3: US-007-AC7, and deliberate breaks

The 6 AC7 tests check that something is absent. They **passed at their first run**. Test file SHA-256 `e83d1c9ba24690c7e4fff2ad671078c0a79e69fc20c43faaf40485aa9a7dbbdd`, 34 tests, which all runs below used. The tests of steps 1 and 2 did not change after their red runs.

**Deliberate breaks** (decision 0013), one run each through the counter (`-- --include=src/app/weekday-ranking.spec.ts --filter=<filter>`), each undone at once. After each, `weekday-ranking.spec.ts`, `weekdays.ts`, `weekday-ranking.ts`, `days.ts`, `format.ts`, `ranking.ts`, `app.html`, `app.ts` and `questions.ts` had the same SHA-256 as before. The counter counted each failure as an attempt for its test (at most 3 of 5, for the probability test of AC5); the whole run afterwards passed.

| Break (`--filter`) | Broken | Failed | Failure |
| --- | --- | --- | --- |
| `US-007-AC7` | `app.html`: both `<app-weekday-ranking>` moved after the `@switch`; `ranking.ts`: `@if (rows().length)` made `@if (true)` | the 6 AC7 tests | each on its own `toBeNull` for the table |
| `US-007-AC5` | `days.ts`: an unfinished alert counts up to the time of loading | both AC5 tests (probability and average) | own `toEqual` on the rows |
| `US-007-AC5` | `days.ts`: an unfinished alert makes its start day a day with an alert, without time | the probability test of AC5 | own `toEqual`. The average test of AC5 passed: a day with 0 ms does not change an average |
| `US-007-AC[125]:.[ldk]` | `days.ts`: the day of loading is a complete day | `AC1: does not count the day of loading ...` and AC5 probability ("66.7%" for "100.0%"), AC2 example and AC5 average | own `toEqual`. `AC1: lists for the example ...` passed: with the alert of 19 February, Monday stays at 100.0% |
| `US-007-AC[16]:.[lka]` | `days.ts`: the day of the earliest record is a complete day | AC1 example, both AC6 tests | own `toEqual` on the rows |
| `ends.at.midnight` | `days.ts`: `ms > 0` made `ms >= 0` | `AC1: gives the day that begins when an alert ends at midnight ...` | own `toEqual` |
| `written.alike` | `weekdays.ts`: the order uses the rounded values | the probability and the average test | own `toEqual`: Monday before Tuesday |
| `on.a.computer` | `weekdays.ts`: `getDay()` instead of `getUTCDay()` | the 4 clock-change tests in America/New_York | own `toEqual`: "Friday" first instead of "Monday" (and the same on the average tab). The 8 cases in UTC and Europe/Kyiv passed |

### Marking of the tests that passed at their first run

6 tests of US-007 passed at their first run. Every other new test has a normal red run in step 1 or 2.

**Tests of absence** (decision 0013), 6 tests. Their deliberate break in step 3 counts as their red run.

- `WR > on the tab "Days of the week by alert probability" > US-007-AC7: shows no list while the history is loading`
- `WR > on the tab "Days of the week by alert probability" > US-007-AC7: shows no list after loading failed`
- `WR > on the tab "Days of the week by alert probability" > US-007-AC7: shows no list during a retry, and shows it after success`
- `WR > on the tab "Days of the week by average total alert time" > US-007-AC7: shows no list while the history is loading`
- `WR > on the tab "Days of the week by average total alert time" > US-007-AC7: shows no list after loading failed`
- `WR > on the tab "Days of the week by average total alert time" > US-007-AC7: shows no list during a retry, and shows it after success`

The retry tests also check that something does appear: the rows after the retry succeeds. No break aimed at that part; the same rows have a normal red run in steps 1 and 2.

**Guard tests:** none.

### Refactoring

After the breaks, `weekdayValues` (`weekdays.ts`) leaves out a day of the week without a complete day by its value `NaN` instead of carrying the count along. No test changed. All unit tests passed afterwards. The breaks in `weekdays.ts` ran before this change.

### Fix found by the Architect-agent before the review: an exact half rounded down

`formatPercentage(fraction)` divided first and then multiplied: 201 of 400 days is 50.25%, but `Math.round(201 / 400 * 1000)` is 502. Decision 0019 rounds halves up. The test of 1 of 16 did not notice, because that fraction is exact in binary.

Red run: test file SHA-256 `ccb5ba51c4651cf8e3950330ff38fffe1cdaed148b6f147ee700080c7b4e2b86`, 35 tests (the 34 earlier ones unchanged, and 1 new), through the counter (`-- --include=src/app/weekday-ranking.spec.ts`), before the code of the fix. The other 34 passed.

| Criterion | Test (full name) | Failure |
| --- | --- | --- |
| US-007-AC3 | `WR > US-007-AC3: rounds an exact half up, also when a division first would lose it` | `expected [ '1', 'Monday', '50.2%' ] to deeply equal [ '1', 'Monday', '50.3%' ]` |

With this fix, `weekdayValues` leaves out a day of the week without a complete day by its count of 0, not by the value `NaN` as the note under "Refactoring" says. Afterwards `heading` (`weekday-ranking.ts`) got the type annotation `computed<string>`, with no change of behaviour and no new test, because Stryker could not build its copy: a mutant that emptied the function changed the inferred type and failed the template check.

## US-008

Story version 5a1c33a6ced7. The new tests are in `alerts-statistic/src/app/yearly-duration.spec.ts` and go through `App`. `YD` below is the describe `App average alert duration by year`; `TZ` stands for `on a computer set to <UTC, Europe/Kyiv, America/New_York>`.

### Step 1: years and averages

Red run before any code (`-- --include=src/app/yearly-duration.spec.ts`), through the counter. Test file SHA-256 `ceba14c7d56b7f04182eece3e9645ee8241d71e35fe63d2f71ae3e48a6576ba6`, 13 tests: 12 failed and 1 passed (the "no complete day" test, see "Marking of the tests that passed at their first run"). Every failure is the test's own `toEqual` on the first two columns of the rows: `expected [] to deeply equal [...]`, because the tab shows no table yet.

| Criterion | Test (full name) |
| --- | --- |
| US-008-AC1 | `YD > US-008-AC1: lists for the example exactly the three years with their averages, oldest first` |
| US-008-AC1 | `YD > US-008-AC1: does not mark a year whose first complete day is 1 January` |
| US-008-AC1 | `YD > US-008-AC1: marks a year whose first complete day is after 1 January` |
| US-008-AC1 | `YD > US-008-AC1: marks a year whose last complete day is before 31 December` |
| US-008-AC1 | `YD > US-008-AC1: counts in full an alert of the last complete day that ends on the day of loading` |
| US-008-AC1 | `YD > US-008-AC1: rounds an average to the nearest minute, half a minute up` |
| US-008-AC3 | `YD > US-008-AC3: keeps the years and averages with an alert that has not ended, without the alert of 1 March` |
| US-008-AC4 | `YD > US-008-AC4: shows "No alerts" for a year without alerts` |
| US-008-AC5 | `YD > US-008-AC5: lists only 2023 and 2024 when the example is loaded on 1 January 2025` |
| US-008-AC1 | `YD > TZ > US-008-AC1: takes the year of an alert from its date in Kyiv` (3 cases) |

### Step 2: changes

Red run before the step 2 code (`-- --include=src/app/yearly-duration.spec.ts`), with the step 1 code in place. Test file SHA-256 `a19949c29c0acfe945c194e8cc2a647176de43e35e855ed192bc4426a14a10e3`, 25 tests: 12 failed, each on its own `toEqual`, because the third column is missing; the 13 test cases of step 1, unchanged, passed.

| Criterion | Test (full name) | Failure |
| --- | --- | --- |
| US-008-AC2 | `YD > US-008-AC2: lists for the example exactly the three changes, with the headings` | two headings, not three |
| US-008-AC3 | `YD > US-008-AC3: keeps all three columns with an alert that has not ended, without the alert of 1 March` | rows of two columns |
| US-008-AC4 | `YD > US-008-AC4: shows "–" as the change for a year without alerts and for the year after it` | rows of two columns |
| US-008-AC2 | `YD > US-008-AC2: calculates the change from the averages before rounding` | rows of two columns |
| US-008-AC2 | `YD > US-008-AC2: rounds half a minute of change away from zero` | rows of two columns |
| US-008-AC2 | `YD > US-008-AC2: rounds half of a tenth of a percent of change away from zero` | rows of two columns |
| US-008-AC2 | `YD > US-008-AC2: rounds half a minute of change between means that are no whole numbers` | rows of two columns |
| US-008-AC2 | `YD > US-008-AC2: keeps the sign of a change that rounds to 0` | rows of two columns |
| US-008-AC2 | `YD > US-008-AC2: writes no change between equal averages of different numbers of alerts as "0 min (0.0%)"` | rows of two columns |
| US-008-AC2 | `YD > US-008-AC2: writes a change of an hour or more in hours and minutes` | rows of two columns |
| US-008-AC2 | `YD > US-008-AC2: shows only the minutes of a change from an average of 0` | rows of two columns |
| US-008-AC1 | `YD > US-008-AC1: shows the table on its own tab only, and the other tables stay on theirs` | `Year,Average duration` without the third heading |

### Changes of existing tests

Made with the step 2 code, as `design.md` names them: `longest-streak.spec.ts` (US-005-AC1), `alert-free-period.spec.ts` (US-006-AC1) and `weekday-ranking.spec.ts` (US-007-AC1) expected no table on the tab "Average alert duration by year". They now expect its headings there: one entry each in `ownHeadings`. Nothing else in them changed, and they did not fail at any run. Between the step 1 code and this change only the new spec file was run. SHA-256 after the change: `longest-streak.spec.ts` `af2b993c907618a69a82db9a189e52bdcb9686fc3d7ff6d2b02c88d9487d79eb`, `alert-free-period.spec.ts` `ac27d56ed1d01981e84f60daee6967b944694be0e9b7f30d65e3db5a13c9233f`, `weekday-ranking.spec.ts` `31ebc7338984a1b60abf99792edb91a674b91eaab7ef2f9197dbc2ea6721a545`. With the step 2 code and these changes all 244 tests passed.

### Step 3: US-008-AC6, and deliberate breaks

The 3 AC6 tests check that something is absent. They **passed at their first run**. Test file SHA-256 `d63591b6bdfb7db76462a63b9364ea1206aa23c9614590bb4de4235656ab0471`, 28 tests, which all runs below used. The tests of steps 1 and 2 did not change after their red runs.

**Deliberate breaks** (decision 0013), run against the final code, one run each through the counter (`-- --include=src/app/yearly-duration.spec.ts --filter=<filter>`), each undone at once. After each, every file in `alerts-statistic/src/app/` had the same SHA-256 as before. The counter counted each failure as an attempt for its test (at most 3 of 5, for the AC1 example); the whole run afterwards passed with 247 tests.

| Break (`--filter`) | Broken | Failed | Failure |
| --- | --- | --- | --- |
| `US-008-AC6` | `app.html`: `<app-yearly-duration />` moved after the `@switch`; `answer-table.ts`: `@if (rows().length)` made `@if (true)` | the 3 AC6 tests | each on its own `toBeNull` for the table |
| `US-008-AC3` | `yearly-durations.ts`: an unfinished alert counts up to the time of loading | both AC3 tests | own `toEqual`: "8 h 9 min" for "1 h 17 min" |
| `three.years` | `days.ts`: the day of loading is a complete day | `AC1: lists for the example exactly the three years ...` | own `toEqual`: "2 h 39 min" for "1 h 17 min" |
| `lists.only.2023` | the same | `AC5: lists only 2023 and 2024 ...` | own `toEqual`: an extra row "2025 (incomplete)", "No alerts" |
| `three.years` | `days.ts`: the day of the earliest record is a complete day | `AC1: lists for the example exactly the three years ...` | own `toEqual`: "4 h 40 min" for "2 h 0 min" |
| `three.years` | `yearly-durations.ts`: an alert belongs to the year in which it ended | the same | own `toEqual`: "1 h 0 min" for 2023, "1 h 47 min" for 2024 |
| `as.the.change` | `yearly-duration.ts`: the change skips a year without alerts and uses the one before it | `AC4: shows "–" as the change ...` | own `toEqual`: "-43 min (-35.8%)" for "–" |
| `without.a.complete.day` | `days.ts`: `if (first > last) return [];` removed | `AC1: shows no list without a complete day ...` | own `toBeNull`: a table |
| `before.rounding` | `yearly-duration.ts`: the change is the difference of the rounded averages | `AC2: calculates the change from the averages before rounding` | own `toEqual`: "+2 min (+3.3%)" for "+1 min (+1.7%)" |
| `no.whole.numbers` | `yearly-duration.ts`: the change is the difference of two divided means | `AC2: ... between means that are no whole numbers` | own `toEqual`: "-1 min (-15.0%)" for "-2 min (-15.0%)" |
| `rounds.to.0` | `format.ts`: a number that rounds to 0 has no sign | `AC2: keeps the sign of a change that rounds to 0` | own `toEqual`: "0 min (+0.5%)" for "+0 min (+0.5%)", and so on |
| `its.date.in.Kyiv` | `yearly-durations.ts`: the year is that of the start in the computer's time zone | the TZ test in UTC and in America/New_York; it passed in Europe/Kyiv | own `toEqual`: "30 min" for "20 min", "No alerts" for "40 min" |
| `on.its.own.tab.only` | `app.html`: `@if (selected() === yearlyDuration)` made `@if (true)` | `AC1: shows the table on its own tab only ...` | own `toEqual`: the headings of this tab on another tab |

### Marking of the tests that passed at their first run

5 tests of US-008 passed at their first run: the 4 below and the guard test added after mutation testing (last section). Every other new test has a normal red run in step 1 or 2.

**Tests of absence** (decision 0013), 4 tests. Their deliberate break in step 3 counts as their red run.

- `YD > US-008-AC1: shows no list without a complete day, also in the middle of a year` (step 1)
- `YD > US-008-AC6: shows no list while the history is loading`
- `YD > US-008-AC6: shows no list after loading failed`
- `YD > US-008-AC6: shows no list during a retry, and shows it after success`

The retry test also checks that something does appear: the rows after the retry succeeds. No break was aimed at that part; the same rows have a normal red run in step 2 (US-008-AC2).

### Refactoring

The table of `ranking.ts` moved to `answer-table.ts`; `Ranking` adds the column "Place" to it and keeps its inputs. The tests of US-003 to US-007 passed, with the changes of existing tests named above. Nothing was changed for the refactoring after the deliberate breaks. The one later change of the code is the fix below.

### Fix found before the review: no change between two averages of 0

`design.md` said that after an average of 0 only the minutes are shown, also when this year's average is 0 too. That contradicted requirement 8: no change is "0 min (0.0%)". The Architect-agent corrected `design.md` and decision 0020 point 3.

The expected change of 2024 in `YD > US-008-AC2: shows only the minutes of a change from an average of 0` went from "0 min" to "0 min (0.0%)". The name and the row of 2025 ("+10 min") did not change. The expectation is stricter, not weaker.

Red run before the code change (`-- --include=src/app/yearly-duration.spec.ts`), test file SHA-256 `ec00ec6b104627ca8399593940f17c5a824d45d74402d8b530abdcb6087c2e50`: 1 failed, 27 passed. Own `toEqual`: "0 min" for "0 min (0.0%)". The counter counted it as attempt 1 for this test, because the test existed already.

Code: `formatChange` in `format.ts` returns "0 min (0.0%)" for no change, before any division. Then `eslint`, `typecheck`, all 247 unit tests and `build` passed. Because the fix changed `formatChange`, the break `rounds.to.0` was run again against the new code: the same test failed on its own `toEqual`, and every file in `src/app/` had the same SHA-256 afterwards. All unit tests passed after it. The other breaks were not run again.

### Guard test for two surviving mutants

Mutation testing of change `db4f7c8abb1b` left `days.ts`: `first >= last` and `yearly-durations.ts`: `day <= days.first` alive: no test had exactly one complete day with an alert on it. One guard test was added (decision 0013):

- `YD > US-008-AC1: lists the year of a history with exactly one complete day, with the alert of that day`. US-008-AC1 has a test with a normal red run: `YD > US-008-AC1: lists for the example exactly the three years with their averages, oldest first` (step 1).

It **passed at its first run**. Test file SHA-256 `91896cb5cf2dcdcfcfc3a1885218bb7d26f2799314357ecdadc79a3773c160ea`, 29 tests, which both runs below used. No other test changed, and no code changed.

**Deliberate breaks**, one run each through the counter (`-- --include=src/app/yearly-duration.spec.ts --filter=exactly.one.complete.day`), each undone at once. After each, every file in `alerts-statistic/src/app/` had the same SHA-256 as before.

| Broken | Failure |
| --- | --- |
| `days.ts`: `if (first > last)` made `if (first >= last)` | own `toEqual`: no row |
| `yearly-durations.ts`: `day < days.first` made `day <= days.first` | own `toEqual`: "No alerts" for "1 h 0 min" |

With this test, US-008 has 29 test cases, and 5 of them passed at their first run: the 4 tests of absence named above and this guard test. The other counts above are those of the time of their runs.

## US-009

Story version 5c734852b566. The new tests are in `alerts-statistic/src/app/date-comparison.spec.ts` and go through `App`. `DC` below is the describe `App comparison of a date with yearly averages`; `TZ` stands for `on a computer set to <UTC, Europe/Kyiv, America/New_York, Pacific/Auckland, Africa/Cairo>`.

### Step 1: the date picker

Red run before any code (`-- --include=src/app/date-comparison.spec.ts`), through the counter. Test file SHA-256 `8431d16f6f85e445a67289e2041d7cf05780acfe1ddf81c0b623fefe1f884900`, 82 tests: 81 failed and 1 passed (the "no complete day" test, a test of absence). Each failure is the test's own assertion: `the date field: expected null not to be null` (41) or `the button of the calendar: expected null not to be null` (40), because the tab has no date picker.

| Criterion | Test (name, without the describe) |
| --- | --- |
| US-009-AC1 | `shows the date picker and no comparison before a date is picked` |
| US-009-AC1 | `shows no comparison and no message after the field is emptied` |
| US-009-AC2 | `allows in the calendar every date from 30 December 2023 to 4 January 2024` |
| US-009-AC2 | `does not allow %s in the calendar` (2 cases) |
| US-009-AC3 | `shows the message and no comparison for "%s" in the empty field` (7 cases) |
| US-009-AC3 | `shows the message and no comparison for "%s" after an allowed date` (7 cases) |
| US-009-AC3 | `keeps the message while one text that is not a date follows another` |
| US-009-AC3 | `takes the message away when an allowed date follows "%s"` (2 cases) |
| US-009-AC3 | `does not select a day for "%s"` (7 cases) |
| US-009-AC3 | `accepts "%s" and writes it in the usual form` (4 cases) |
| US-009-AC3 | `accepts 29 February 2024, and not 29 February 2023` |
| US-009-AC3 | `takes the text of a date in %s picked in the calendar, typed again` (12 cases) |
| US-009-AC2 | `TZ > gives the same limits from $first.0 to $last.0` (2 x 5 cases) |
| US-009-AC3 | `TZ > gives for %s the same date from the calendar and from typing` (4 x 5 cases) |
| US-009-AC2 | `TZ > marks today in Kyiv in the calendar` (5 cases) |

Passed at its first run: `DC > US-009-AC1: shows only the heading without a complete day`, a test of absence; see its deliberate break in step 3.

**Change of a test after its red run.** With the step 1 code, 77 passed and 5 failed: `TZ > US-009-AC2: gives the same limits from 10 March 2024 to 31 March 2024` in each of the 5 zones. The test was wrong: it looked in the calendar for 1 April 2024, and April has no allowed day, so the calendar cannot go there (`the calendar goes to the next month: expected 24290 not to be 24290`). For a day after the limit that is in another month, the test now checks that the "next month" button of the last allowed month is disabled. Typing 1 April 2024 is checked as before. The counter counted this as attempt 1 for these tests. With the changed file (SHA-256 `d58aaadeae60ea5de2847e6be3ed3a3542d8369f310aa74e38531f114741126b`) all 82 passed.

### Step 2: the comparison

Red run before the step 2 code (`-- --include=src/app/date-comparison.spec.ts`), with the step 1 code in place. Test file SHA-256 `a63dbec507f153e37f24c0da5b8fb2955cafbdd7d1712c0a6e3e11ca2d0c23a9`, 128 tests: 46 failed, each on its own `toEqual` or `toBe`, because the tab shows no total and no table; the 82 test cases of step 1, unchanged, passed.

| Criterion | Test (name, without the describe) | Failure |
| --- | --- | --- |
| US-009-AC4 | `compares $date, picked in the calendar, with the two years` (3 cases) | no total, no rows |
| US-009-AC4 | `compares $date, typed, with the two years` (3 cases) | no total, no rows |
| US-009-AC4 | `gives %s, when the clocks change, its real length` (2 cases) | no total |
| US-009-AC4 | `counts the part after midnight of an alert that began before the first complete day` | no total, no rows |
| US-009-AC4 | `counts the part before midnight of an alert that ends on the day of loading` | no total, no rows |
| US-009-AC4 | `gives nothing to the day that begins when an alert ends at 00:00` | no total |
| US-009-AC4 | `does not mark a whole year, and counts all its days, also in a year without alerts` | no rows |
| US-009-AC4 | `rounds a difference of half a minute away from zero in both directions` | no difference |
| US-009-AC4 | `gives %s for half a minute from an average that is no whole number of minutes` (2 cases) | no difference |
| US-009-AC4 | `calculates the difference from the average before rounding` | no difference |
| US-009-AC4 | `rounds half of a tenth of a percent away from zero` | no difference |
| US-009-AC4 | `keeps the sign of a difference that rounds to 0` | no difference |
| US-009-AC4 | `writes no difference from an average above 0 as "0 min (0.0%)"` | no difference |
| US-009-AC4 | `shows the comparison on its own tab only, and the other tables stay on theirs` | no total, no rows |
| US-009-AC4 | `TZ > gives for %s the same total from the calendar and from typing` (4 x 5 cases) | no total |
| US-009-AC5 | `shows only the results of the new date after another date` | no total, no rows |
| US-009-AC6 | `shows 0 min and no percentage for a year without alert time` | no rows |
| US-009-AC6 | `shows "0 min" as the difference of a date without alerts from an average of 0` | no rows |
| US-009-AC7 | `keeps the results of $date with an alert that has not ended` (3 cases) | no total, no rows |

**Change of a test after its red run.** With the step 2 code, 127 passed and 1 failed: `US-009-AC6: shows 0 min and no percentage for a year without alert time`. The expected 2024 row was wrong: the alert of 31 December 2023 that AC6 leaves out also gave 1 January 2024 its two hours, so the average of 2024 is 20 min ("+1 h 0 min (+300.0%)"), not 50 min. The 2023 row, which is what AC6 states, did not change. The counter counted this as attempt 1. With the changed file (SHA-256 `01f16cba667f821fc7d055cb19482726fedeea590feac78f871f05b015cecd59`) all 128 passed.

### Step 3: US-009-AC8, and deliberate breaks

3 AC8 tests were added: `shows no date picker while the history is loading`, `shows no date picker after loading failed` and `shows no date picker during a retry, and shows it after success`. They check that something is absent and **passed at their first run**, as did the "no complete day" test of step 1. Test file SHA-256 `9cfb1abf57ed6df77c4a70d75fe0d8812a1a144ab4443cf668c05b363f8a87be`, 131 tests, which all breaks below used.

**Deliberate breaks** (decision 0013), run against the final code, one run each through the counter (`-- --include=src/app/date-comparison.spec.ts --filter=<filter>`), each undone at once. After each, every file in `alerts-statistic/src/app/` had the same SHA-256 as before.

| Break (`--filter`) | Broken | Failed | Failure |
| --- | --- | --- | --- |
| `29.December.2023` | `days.ts`: the day of the earliest record is a complete day | 3 of 3 (AC2, AC3) | the date is shown; `aria-disabled` is null |
| `5.January.2024` | `days.ts`: the day of loading is a complete day | 4 of 4 (AC2, AC3) | the date is shown; no message |
| `after.an.allowed.date` | `day-picker.ts`: nothing is emitted for a text that is not allowed | 7 of 7 (AC3) | "3 January 2024" stays |
| `in.the.empty.field` | `day-picker.ts`: the error state leaves out a text that cannot be read | 5 of 7 (AC3); the 2 others are dates | no message |
| `takes.the.message.away` | `day-picker.ts`: the error state stays once it was set | 2 of 2 (AC3) | the message stays |
| `after.the.field.is.emptied` | `day-picker.ts`: nothing is emitted for an empty field | 1 of 1 (AC1) | "3 January 2024" stays |
| `before.a.date.is.picked` | `date-comparison.ts`: starts with 3 January 2024 picked | 1 of 1 (AC1) | a comparison is shown |
| `without.a.complete.day` | `day-picker.ts`: the field is shown without a complete day | 1 of 1 (AC1) | own `toBeNull` for the field |
| `does.not.select.a.day` | `day-adapter.ts`: `parse` is the native one | 7 of 7 (AC3) | read as: "5" 1 May 2001, "2024" 1 January 2024, "03/01/2024" 1 March 2024, "3 January" 3 January 2001, "3 January 24" 3 January 2024, "3 January 2024 10:00" 3 January 2024, "31 February 2024" 2 March 2024 |
| `on.a.computer.set.to` | `day-adapter.ts`: `toDay` goes through `toISOString` | 30 of 55, in Europe/Kyiv, Pacific/Auckland and Africa/Cairo | the day before |
| `on.a.computer.set.to` | `day-picker.ts`: the limits are built with `new Date(day)` | 2 of 55 (the AC2 limits), in America/New_York | `min` "2024-03-09" for "2024-03-10" |
| `US-009-AC7` | `days.ts`: an unfinished alert counts up to 12:00 on the day of loading | 3 of 3 (AC7) | own `toEqual` |
| `US-009-AC4:.compares` | `daily-averages.ts`: divides by the days with an alert | 6 of 6 (AC4) | own `toEqual` |
| `US-009-AC4:.compares` | `date-comparison.ts`: the picked date is left out of the average of its year | 6 of 6 (AC4) | own `toEqual` |
| `before.rounding` | `date-comparison.ts`: difference from the rounded average | 1 of 1 (AC4) | "+2 min (+196.7%)" for "+1 min (+100.0%)" |
| `tenth.of.a.percent` | `date-comparison.ts`: difference from two divided numbers | 1 of 1 (AC4) | "-0 min (-0.2%)" for "-0 min (-0.3%)" |
| `sign.of.a.difference` | `date-comparison.ts`: a difference that rounds to 0 has no sign | 1 of 1 (AC4) | "0 min (0.5%)" for "-0 min (-0.5%)" |
| `from.an.average.of.0` | `date-comparison.ts`: average and total of 0 use the form of US-008 | 1 of 1 (AC6) | own `toEqual` |
| `US-009-AC5` | `date-comparison.ts`: the rows of earlier dates stay | 1 of 1 (AC5) | own `toEqual` |
| `US-009-AC8` | `app.html`: the component is outside the check of the loaded state, and `date-comparison.ts` gives it days while none are loaded | 3 of 3 (AC8) | own `toBeNull` for the field |
| `own.tab.only` | `app.html`: the comparison is on every tab | 1 of 1 (AC4) | own `toBeNull` for the field |

After the breaks, `date-comparison.spec.ts` was formatted with Prettier (layout only). SHA-256 `ac318d494a09c03a0c55d059447efb86adf8f649c69fd88cb3bb8a065b721409`.

### Change of an existing test

`app.loading.spec.ts`, `US-002-AC10: loads a record with five causes, and no tab shows an error or the indicator` failed in the first run of all tests (attempt 1): it expected no `button` on any tab, and the tab of US-009 now has the button that opens the calendar, which requirement 1 of the story needs. `design.md` expected no change of existing tests. The assertion now leaves out buttons inside `mat-datepicker-toggle`; any other button, such as "Retry", still fails it. SHA-256 `1af6fae2b2dcb2efbbe981caa3cb923ee808aa28ce98d93ed618ca9a4fe7dfad`. After it all 379 tests passed.

### Follow-up: a text of spaces, and years below 1000

Red run before the code change (`-- --include=src/app/date-comparison.spec.ts`), test file SHA-256 `69ec4eab60ede97f4b16cd29f1a9c6067e0b486d524b39693cebceed5395e595`, 134 tests: 3 new cases failed, each on its own assertion, and the 131 others passed.

| Criterion | Test (name, without the describe) | Failure |
| --- | --- | --- |
| US-009-AC3 | `shows the message and no comparison for "   " in the empty field` | no message |
| US-009-AC3 | `shows the message and no comparison for "   " after an allowed date` | no message |
| US-009-AC3 | `does not select a day for "3 January 0024"` | the field was rewritten to "3 January 1924" |

Code: only an empty text is "nothing" in `day-adapter.ts`, and `parseDay` in `format.ts` reads only years from 1000. The form field also got a fixed width in `day-picker.ts`; it has no unit test, because jsdom has no layout.

**Deliberate break repeated**, because `parse` and `parseDay` changed (`--filter=does.not.select.a.day`, same test file): `parse` is the native one. 8 of 8 failed, each on the text of the field; "3 January 0024" was read as 3 January 2024. Every file in `alerts-statistic/src/app/` had the same SHA-256 as before. The other breaks cover code that did not change and were not run again. After it, `eslint`, `typecheck`, all 382 unit tests and `build` passed.

**Refactoring** for Stryker (it could not run: TS2322 on an inferred type): the `computed` calls in `date-comparison.ts` and `day-picker.ts` have explicit types; no test and no behaviour changed, and `eslint`, `typecheck` and all 382 unit tests passed.

### Guard tests for surviving mutants

Mutation testing of change `e3d6820c6145` left 19 mutants; what was done about each is in `mutation.md`. Guard tests (decision 0013); each criterion has tests with a normal red run.

| Criterion | Guard test (name, without the describe) | Test of the criterion with a normal red run |
| --- | --- | --- |
| US-009-AC3 | `does not select a day for "%s"`, new cases "0 January 2024", "on 3 January 2024" and "3 Januar 2024" | the other cases of the same test (step 1) |
| US-009-AC2 | `names the months in the calendar in words` | `allows in the calendar every date from 30 December 2023 to 4 January 2024` (step 1) |

They **passed at their first run**, 138 tests. Test file SHA-256 `89ad2d56dd73681bd1cad2526028e2a0b0d5cdf050009c451fd180348822c66b`, formatted with Prettier before that run, which all runs below used.

With them, two pieces of code without effect were removed: the `typeof value === 'string'` branch of `parse` in `day-adapter.ts`, which now takes a `string`, and the parameter with `?.` of the error matcher in `day-picker.ts`, which now reads `this.date.invalid`.

**Deliberate breaks**, one run each through the counter against the final code, each undone at once. After each, every file in `alerts-statistic/src/app/` had the same SHA-256 as before.

| Break (`--filter`) | Broken | Failed | Failure |
| --- | --- | --- | --- |
| `does.not.select.a.day` | `format.ts`: the form has no `^` | 1 of 11 | "on 3 January 2024" rewritten to "3 January 2024" |
| `does.not.select.a.day` | `format.ts`: no check of `Number(date) < 1` | 1 of 11 | "0 January 2024" rewritten to "31 December 2023" |
| `does.not.select.a.day` | `format.ts`: no check of `!month` | 1 of 11 | "3 Januar 2024" rewritten to "3 December 2023" |
| `names.the.months` | `day-adapter.ts`: `monthYearLabel: {}` | 1 of 1 | "04/01/2024" for "JAN 2024" |
| `names.the.months` | `day-adapter.ts`: `monthYearA11yLabel: {}` | 1 of 1 | "01/01/2024" for "January 2024" |
| `names.the.months` | `day-adapter.ts`: the `month` of `monthYearA11yLabel` is `''`, then its `year` | 1 of 1, both times | no label of a month |

Repeated because `day-adapter.ts` changed: `parse` is the native one (10 of 11 failed; native reading gives no date for "0 January 2024"), and `toDay` goes through `toISOString` (30 of 55 failed, in Europe/Kyiv, Pacific/Auckland and Africa/Cairo). Repeated because the error matcher changed: it leaves out a text that cannot be read (6 of 8 failed; the 2 others are dates), and it stays once it was set (2 of 2 failed).

After them, `eslint`, `typecheck` and all 386 unit tests passed.

### Typed forms "C" (decision 0021, points 1 and 2)

Red run before the code change (`-- --include=src/app/date-comparison.spec.ts`), test file SHA-256 `db446de1acf7142fffc1ad716f9dc68a4bc45ff4c8a223717c9ab38989706ea0`, 227 tests: 72 failed, each on its own assertion, and 155 passed.

| Criterion | Test (name, without the describe) | Failed at first | Failure |
| --- | --- | --- | --- |
| US-009-AC3 | `reads "%s" as %s` | 49 of 50 ("6 May 2023" is also the full name, and passed) | no date heading, the message |
| US-009-AC3 | `shows the message and no comparison for "%s", which is %s` | 7 of 7 | the field keeps the typed text instead of the date in the form of the app |
| US-009-AC3 | `accepts "%s" and writes it in the usual form`, new cases | 6 | no date heading |
| US-009-AC3 | `TZ > reads "%s" as %s there too` (2 x 5 cases) | 10 of 10 | the field keeps the typed text |

The new cases of `does not select a day for "%s"` (6 dates that do not exist, 10 forms that are not accepted) **passed at their first run**; see the deliberate breaks below.

**Change of a test after its red run:** "11.10.2023" and "12.11.2023" were in the table of typed forms twice, because the padded and the unpadded form are the same text. The second copy of each was removed; no other case changed.

The test file without the two copies has SHA-256 `15ed7d991e882aab0df4994b760c60053b08f39bf33231235f5a527016880c0d`, with 225 tests (473 in all).

**Deliberate breaks** (decision 0013), run against the final code and that test file, one run each through the counter (`-- --include=src/app/date-comparison.spec.ts --filter=<filter>`), each undone at once. After each, every file in `alerts-statistic/src/app/` had the same SHA-256 as before. A clean run of the whole test file followed at least every second break, each with exit code 0.

The 16 new cases of `does not select a day for "%s"` are **tests of absence**: they check that no day is selected, and passed at their first run. The breaks below, up to and including "no day", are their red runs; each of the 16 is named by at least one. The case `reads "6 May 2023" as 6 May 2023` also passed at its first run, because the full name was already accepted. It is a guard case; its test has normal red runs (the other cases of `reads "%s" as %s`).

**Deliberate break for that guard case** (added after FE-checker review 1, O1; run against the code of change `8695f2d1e32a`, test file SHA-256 `ce7906801b06d1e204c6b0d22b0bc98433289a092c3652c8e0d44ce7da6fab82`). One run through the counter, undone at once; every file in `alerts-statistic/src/app/` had the same SHA-256 as before, and a clean run of the whole test file passed (228 of 228).

| Break (`--filter`) | Broken | Failed | Failure |
| --- | --- | --- | --- |
| `reads.` | `format.ts`: "may" is not a typed month name (left out of both lists of `MONTH_NAMES`) | 1 of 58 (AC3): only `reads "6 May 2023" as 6 May 2023` | `expected [ Array(1) ] to deeply equal []` at the check that there is no message |

The new cases that failed: the text of the field was rewritten to the day shown instead of staying as typed.

| Break (`--filter`) | Broken | Failed | Failure |
| --- | --- | --- | --- |
| `does.not.select.a.day` | `format.ts`: `.` and `/` separate the dotted form | 1 of 27 (AC3) | "03/01/2024" (an older case) read as 3 January 2024 |
| `does.not.select.a.day` | `format.ts`: no check that the date exists | 10 of 27 (AC3) | new cases: "31.02.2024" read as 2 March 2024, "2023-02-29" 1 March 2023, "30 Feb 2024" 1 March 2024, "0.1.2024" 31 December 2023, "2024-00-10" 10 December 2023, "13.13.2024" 13 January 2025, "3 Janu 2024" 3 December 2023; older cases: "31 February 2024", "0 January 2024", "3 Januar 2024" |
| `does.not.select.a.day` | `format.ts`: a month name is found by its start | 2 of 27 (AC3) | "3 Janu 2024" and "3 Januar 2024" read as 3 January 2024 |
| `does.not.select.a.day` | `format.ts`: the dotted form also takes `-` and a space after the separator | 2 of 27 (AC3) | "3. 1. 2024" and "03-01-2024" read as 3 January 2024 |
| `does.not.select.a.day` | `format.ts`: a full stop may follow the month name | 1 of 27 (AC3) | "3 Jan. 2024" read as 3 January 2024 |
| `does.not.select.a.day` | `format.ts`: the dotted form takes a year of any length | 2 of 27 (AC3) | "03.01.24" and "03.01.0024" read as 3 January 1924 |
| `does.not.select.a.day` | `format.ts`: the ISO form takes one digit for month and day | 1 of 27 (AC3) | "2024-1-3" read as 3 January 2024 |
| `does.not.select.a.day` | `format.ts`: the ISO form has no `$` | 1 of 27 (AC3) | "2024-01-03T10:00" read as 3 January 2024 |
| `does.not.select.a.day` | `format.ts`: the ISO form also takes `.` | 1 of 27 (AC3) | "2024.01.03" read as 3 January 2024 |
| `does.not.select.a.day` | `format.ts`: the day of the dotted form may be left out, and is then 1 | 1 of 27 (AC3) | "01.2024" read as 1 January 2024 |

Extra evidence, for behaviour that also has a normal red run:

| Break (`--filter`) | Broken | Failed | Failure |
| --- | --- | --- | --- |
| `reads.` | `format.ts`: day and month of the dotted form are swapped | 28 of 58 (AC3): 23 cases of `reads "%s" as %s`, and `TZ > reads "26.04.2024"` in the 5 zones | for example "1 February 2023" for "02.01.2023"; in the zones the field kept "26.04.2024" |
| `which.is` | `day-picker.ts`: the day is emitted also when the field is not valid | 7 of 7 (AC3) | a comparison is shown for a date outside the complete days |

Older breaks repeated, because `format.ts` changed:

| Break (`--filter`) | Broken | Failed | Failure |
| --- | --- | --- | --- |
| `does.not.select.a.day` | `day-adapter.ts`: `parse` is the native one | 21 of 27 (AC3) | for example "5" read as 1 May 2001, "03/01/2024" as 1 March 2024 |
| `does.not.select.a.day` | `format.ts`: the form with a month name has no `^` | 1 of 27 (AC3) | "on 3 January 2024" rewritten to "3 January 2024" |
| `does.not.select.a.day` | `format.ts`: no check of `Number(date) < 1` | 2 of 27 (AC3) | "0 January 2024" and "0.1.2024" rewritten to "31 December 2023" |
| `does.not.select.a.day` | `format.ts`: no check of the month (`month < 1`, `month > 12`) | 4 of 27 (AC3) | "3 Januar 2024", "3 Janu 2024", "2024-00-10" and "13.13.2024" read as a day |

### Guard tests for surviving mutants of change `ca574e13d08b`

Mutation testing left 11 mutants; what was done about each is in `mutation.md`. Three of them (the ISO form without `^`, the dotted form without `^` or without `$`) showed gaps in the tests. Guard tests (decision 0013); the criterion has tests with a normal red run. No application code changed.

| Criterion | Guard test (name, without the describe) | Test of the criterion with a normal red run |
| --- | --- | --- |
| US-009-AC3 | `does not select a day for "%s"`, new cases "on 2024-01-03", "on 03.01.2024" and "03.01.2024 10:00" | the other cases of the same test (step 1) |

They **passed at their first run** (`--filter=does.not.select.a.day`: 30 of 30). Test file SHA-256 `ce7906801b06d1e204c6b0d22b0bc98433289a092c3652c8e0d44ce7da6fab82`, checked with Prettier before that run (unchanged), with 228 tests; all runs below used it.

**Deliberate breaks**, one run each through the counter (`-- --include=src/app/date-comparison.spec.ts --filter=does.not.select.a.day`) against the final code, each undone at once. After each, every file in `alerts-statistic/src/app/` had the same SHA-256 as before. Clean runs after the second and the third break passed.

| Break (`--filter`) | Broken | Failed | Failure |
| --- | --- | --- | --- |
| `does.not.select.a.day` | `format.ts`: the ISO form has no `^` | 1 of 30 (AC3) | "on 2024-01-03" rewritten to "3 January 2024" |
| `does.not.select.a.day` | `format.ts`: the dotted form has no `^` | 1 of 30 (AC3) | "on 03.01.2024" rewritten to "3 January 2024" |
| `does.not.select.a.day` | `format.ts`: the dotted form has no `$` | 1 of 30 (AC3) | "03.01.2024 10:00" rewritten to "3 January 2024" |

## US-010

Story version b7a15c7250f4. The new tests are in `alerts-statistic/src/app/date-statistics.spec.ts` and go through `App`. `DS` below is the describe `App statistics for a date`; `TZ` stands for `on a computer set to <UTC, Europe/Kyiv, America/New_York, Pacific/Auckland>`.

### Step 1: the date picker

Red run before any code (`-- --include=src/app/date-statistics.spec.ts`), through the counter. Test file SHA-256 `2ba93cb166321c4a3d271d9d273a7efa14e82cb887439119509aa389e428e171`, 9 tests: 8 failed and 1 passed. Each failure is the test's own assertion: `the date field: expected null not to be null` or `the button of the calendar: expected null not to be null`, because the tab has no date picker.

| Criterion | Test (name, without the describe) |
| --- | --- |
| US-010-AC1 | `shows the date picker and no statistics before a date is picked` |
| US-010-AC2 | `allows in the calendar every date from 2 to 11 February 2024` |
| US-010-AC2 | `does not allow %s in the calendar` (2 cases) |
| US-010-AC3 | `shows the message and no statistics for "%s" in the empty field` (4 cases) |

Passed at its first run: `DS > US-010-AC1: shows only the heading without a complete day`, a test of absence; see its deliberate break in step 3.

### Step 2: the statistics

Red run before the step 2 code (`-- --include=src/app/date-statistics.spec.ts`), with the step 1 code in place. Test file SHA-256 `94ebc578266cc5a341f294467192b29fc64f9e0ece6c01d6699282265cc5f5a2`, 55 tests: 46 failed, each on its own `toEqual`, because the tab shows no date heading, figures, list or text; the 9 test cases of step 1, unchanged, passed.

| Criterion | Test (name, without the describe) | Failure |
| --- | --- | --- |
| US-010-AC1 | `shows nothing of a date after the field is emptied` | no statistics before emptying |
| US-010-AC2 | `shows the date as a heading for the first and the last complete day` | no heading |
| US-010-AC3 | `takes the statistics away when "%s" follows an allowed date` (4 cases) | no statistics for the allowed date |
| US-010-AC3 | `gives the statistics of 8 February for "08.02.2024"` | no statistics |
| US-010-AC4 | `shows the figures of 8 February 2024, picked in the calendar` | no heading, no figures |
| US-010-AC4 | `counts an alert that starts at 00:00 as started on the date` | no figures |
| US-010-AC4 | `takes the full duration into the average and the longest, and the part into the total` | no figures |
| US-010-AC4 | `counts and lists an alert of no length at %s` (2 cases) | no statistics |
| US-010-AC4 | `takes the longest alert also from between the first and the last one` | no figures |
| US-010-AC4 | `rounds the duration of an alert that ends at %s to %s` (3 cases) | no figures |
| US-010-AC4 | `calculates the figures from exact durations` | no figures |
| US-010-AC4 | `shows the statistics on their own tab only, and the other tabs keep theirs` | no statistics |
| US-010-AC5 | `lists the alerts of 8 February 2024` | no headings, no rows |
| US-010-AC5 | `writes the causes in one order, whatever their order in the records` | no rows |
| US-010-AC5 | `lists the earliest start first, for records %s` (2 cases) | no statistics |
| US-010-AC5 | `cuts the times to the minute` | no rows |
| US-010-AC5 | `writes an end at midnight after the date with its date` | no rows |
| US-010-AC5 | `lists an alert that ends on the day of loading` | no statistics |
| US-010-AC5 | `writes the times of the repeated hour as the source gave them` | no statistics |
| US-010-AC5 | `TZ > shows the same for $dates.0 picked in the calendar and typed` (4 x 2 cases) | no statistics |
| US-010-AC6 | `shows the carried-over alert of 9 February 2024` | no statistics |
| US-010-AC6 | `counts an alert that ends one second after 00:00 as carried over` | no statistics |
| US-010-AC6 | `gives all of %s to an alert over the whole date` (3 cases) | no statistics |
| US-010-AC6 | `counts an alert that began before the first complete day` | no statistics |
| US-010-AC7 | `shows that there was no alert on 5 February 2024, and no figures or list` | no heading, no text |
| US-010-AC7 | `shows no alerts for the date on which an alert ends at 00:00` | no heading, no text |
| US-010-AC8 | `shows only the results of the new date after another date` | no statistics |
| US-010-AC9 | `shows no alerts for a date whose only alert has not ended` | no heading, no text |
| US-010-AC11 | `shows "misaligned" for another cause, without its name` | no statistics |
| US-010-AC11 | `writes "misaligned" once for two other causes` | no rows |

**Change of an existing test**, after the step 1 code and planned in `design.md`: `date-comparison.spec.ts`, `US-009-AC4: shows the comparison on its own tab only, and the other tables stay on theirs` expected no date field on any other tab, and "Statistics for a date" now has a date picker. It now expects a field on that tab only; the checks that no date, total or table of the comparison is shown are unchanged. SHA-256 `58e1356f5b7e0225e3bc4a5539db355b248d63075de9eb406ccf03d174ca8224`.

### Step 3: US-010-AC10, and deliberate breaks

3 AC10 tests were added: `shows no date picker while the history is loading`, `shows no date picker after loading failed` and `shows no date picker during a retry, and shows it after success`. Test file SHA-256 `bf5df2952d6e7b6afe64c16fd4224337f958c217d8bb15d64f67e2a55cf8dbec`, 58 tests, which all breaks below used.

**Passed at their first run**, each with the break in which exactly it fails (run of all 58 tests of the file):

| Test (`DS`) | Break | Result |
| --- | --- | --- |
| `US-010-AC1: shows only the heading without a complete day` | `nodays`: `day-picker.ts` shows the field without a complete day | only this test failed, on its own `toBeNull` for the field |
| `US-010-AC10: shows no date picker while the history is loading` | `loading`: the component gets days while none are loaded, and `app.html` shows it while loading, but not during a retry | only this test failed, on its own `toBeNull` |
| `US-010-AC10: shows no date picker after loading failed` | `failed`: the same days, and `app.html` shows the component after a failure | only this test failed, on its own `toBeNull` |
| `US-010-AC10: shows no date picker during a retry, and shows it after success` | `retry`: the same days, and `app.html` shows the component during a retry only | only this test failed, on its own `toBeNull` |

No other test of US-010 passed at its first run: of the 9 tests of step 1, 8 were red before their code and 1 is the first above; the 46 tests of step 2 were all red before their code; the 3 of step 3 are the others above.

**Breaks for what is left out** (decision 0013), against the final code, one run each through the counter (`-- --include=src/app/date-statistics.spec.ts --filter=<filter>`), each undone at once. After each, every file in `alerts-statistic/src/app/` had the same SHA-256 as before, and a run of the whole test file passed.

| Break (`--filter`) | Broken | Failed | Failure |
| --- | --- | --- | --- |
| `US-010-AC10` | the component is outside the check of the loaded state and gets days while none are loaded | 3 of 3 | own `toBeNull`; the retry test on its `not.toBeNull` for the loading indicator, because its first button was then that of the calendar, not "Retry" |
| `US-010-AC9` | `alerts-of-day.ts`: an unfinished alert counts up to the time of loading | 1 of 1 | own `toEqual` |
| `US-010-AC7` | `alerts-of-day.ts`: an alert that ends exactly at 00:00 counts as carried over | 1 of 2 | own `toEqual` |
| `US-010-AC6` | `alerts-of-day.ts`: a carried-over alert counts as started | 6 of 6 | own `toEqual` |
| `US-010-AC5` | `alerts-of-day.ts`: a carried-over alert is missing | 12 of 16 | own `toEqual` |
| `US-010-AC6` | the same | 6 of 6 | own `toEqual` |
| `US-010-AC4` | `alerts-of-day.ts`: the total uses full durations | 3 of 11 | own `toEqual` |
| `US-010-AC4` | `alerts-of-day.ts`: the total leaves out the carried-over part | 2 of 11 | own `toEqual` |
| `US-010-AC4` | `alerts-of-day.ts`: average and longest use only the part on the date | 3 of 11 | own `toEqual` |
| `US-010-AC5` | `format.ts`: times are rounded | 2 of 16 | own `toEqual` |
| `US-010-AC11` | `alerts.ts`, `format.ts`: the source's name of an unknown cause is shown | 2 of 2 | own `toEqual` |
| `US-010-AC11` | `alerts.ts`, `format.ts`: "misaligned" for each unknown cause | 2 of 2 | own `toEqual` |
| `US-010-AC7` | `date-statistics.ts`: figures next to "No alerts on this date." | 2 of 2 | own `toEqual` |
| `US-010-AC7` | `answer-table.ts`, `date-statistics.ts`: an empty list next to the text | 2 of 2 | own `toEqual` |
| `US-010-AC8` | `date-statistics.ts`: the rows of earlier dates stay | 1 of 1 | own `toEqual` |
| `US-010-AC3` | `date-statistics.ts`: the statistics stay after a text that is not allowed | 4 of 9 | own `toEqual` |
| `US-010-AC1:` | `day-picker.ts`: nothing is emitted for an emptied field | 1 of 3 | own `toEqual` |
| `own.tab.only` | `app.html`: the statistics are on every tab | 1 of 1 | own `toEqual` |
