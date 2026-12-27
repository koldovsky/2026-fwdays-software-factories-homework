# US-001: Choose a question from the list on the left

Story: `factory/stories/US-001.md`, SHA-256 `da9886c5182edc7c642e75adb0f581715290784391610e72d0a474ee262c31bb`

## Why

The app answers ten questions about air-raid alerts. The user needs to see all of them and open any one. Later stories put the answers in the result area that this change creates.

## What Changes

- The window gets two areas: the list of 10 tabs on the left and the result area on the right.
- One tab is always selected; the first one when the app opens. The heading of the result area is the label of the selected tab.
- The "Alerts Statistic" heading of the empty project is removed. The empty router setup, which nothing uses, is removed too.

## Capabilities

### New Capabilities

- `question-navigation`: the list of questions, the selected question and the area for its result.

## Impact

- Code: `alerts-statistic/src/app/`, and `alerts-statistic/src/styles.scss` if the layout needs it.
- No new packages. No data is loaded.
