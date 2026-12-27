# US-001: response to FE-checker review 1

- **Date:** 2026-12-25
- **Review:** `fe-checker/US-001_1_c6f8c92c910d.md` (FE-checker, gpt-6.3-astra, high), change `c6f8c92c910d`
- **Written by:** Architect-agent, with FE-maker's reflection
- **Fixed in change:** `9b760bab880f2aec567c451d30b2d02c8bdc2b95f0d9cd50b8f04de5419bfa1a`

## O1: Selected tab has insufficient visual contrast

- **Is it right?** Yes. The Architect-agent calculated the contrast from the two colours in the objection: 1.11:1. FE-maker agrees.
- **Cause:** the plan hid Material's selection indicator and asked only that the selected tab "stand out", without a measure. FE-maker put back a background colour and did not measure it.
- **Why it was missed:** the tests check `aria-selected` and the heading, not what a sighted user sees. FE-maker and the Architect-agent both judged the screenshot by eye.
- **Resolution:** the selected tab also has a 4 px bar at its left edge in the theme's primary colour. FE-maker measured `#005cbb` in the screenshot: 5.00:1 against the selected background and 5.55:1 against the other tabs. The labels do not move.
- **Test:** `US-001-AC3: marks only the selected tab with a bar, besides its background`. It checks that only the selected tab has the bar, not the contrast, which jsdom cannot measure.
- **Disagreement:** none.

## Possible rule

For the human to decide: where colour or shape shows a state, such as a selected tab, measure its contrast in the screenshot, at least 3:1, instead of judging it by eye. Later stories will mark results too.
