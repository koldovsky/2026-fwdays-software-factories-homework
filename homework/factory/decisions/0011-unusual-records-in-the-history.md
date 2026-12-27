# 0011: Unusual records in the alert history

- **Date:** 2026-12-26
- **Decided by:** the human
- **Recorded by:** PO-agent

## Context

The Architect-agent checked the real history. The main chat put three findings to the human as questions, with options:

1. One record, from 13 November 2026, has the cause `missile-drone`, which is not in the contract in [decision 0009](0009-alerts-contract-and-mvp-answers.md). US-002 could be read as saying that the whole load then fails.
2. The records give one alert of about 73 hours, from 25 February 2022 07:19 to 28 February 2022 08:26, with 14 start records and one end record. End records are probably missing. It makes 26 and 27 February 2022 the two worst days, with 24 hours each.
3. When the clocks go back in October, 03:00 to 03:59 happens twice, and `created_at` does not say which one is meant.

## Decision

| No. | Decision | The human's words |
| --- | --- | --- |
| 1 | An alert with an unknown cause is not ignored. The unknown cause is classified as "misaligned". Causes matter only in "Statistics for a date" | "1 not ignore the alert, causes are not telling something special in all cases except Statistics for a date. Classify them as misaligned" |
| 2 | The rules stay as they are, and 26 and 27 February 2022 may be shown as the worst days. This is a decision **for now** and may be revisited | "2 for now A" |
| 3 | A time in the repeated hour always means the first of the two hours. A duration can be wrong by up to an hour | "3 A" |

The options offered to the human but not chosen were:

- For 1: show `missile-drone` as "missile" and "drone", show it as a cause of its own, or ignore unknown causes.
- For 2: start the statistics on 1 March 2022, or leave out only this alert.
- For 3: always use the second hour.

The PO-agent reads answer 1 as follows, and the human confirms it by approving the stories: loading does not fail because of an unknown cause, the alert counts in every answer like any other, and "Statistics for a date" shows "misaligned" in place of the unknown cause, next to any known causes.

## Consequences

- US-002 and US-010 change and need a new approval. The other stories have no requirement or criterion about causes or the repeated hour and stay as approved.
- Answer 2 changes no story. If it is revisited, the rule about which days count changes in US-003 to US-005 and US-007 to US-010. US-006 would need its own rule, because it does not depend on days.
- Answer 3 has a gap: an alert that starts in the first repeated hour and ends in the second can have an end that looks earlier than its start, for example 03:50 to 03:10. US-002 leaves this out of scope. If the real history contains such a case, it goes back to the human.
