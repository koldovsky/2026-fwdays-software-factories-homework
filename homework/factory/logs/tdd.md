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
