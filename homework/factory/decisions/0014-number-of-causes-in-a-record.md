# 0014: A record with more than four causes still loads

- **Date:** 2026-12-26
- **Decided by:** the human, with the words "Agree to all four"
- **Recorded by:** Architect-agent

## Context

The contract in [decision 0009](0009-alerts-contract-and-mvp-answers.md) says that `causes` holds "0 to 4 of `missile`, `drone`, `ballistic`, `massive-drone`". FE-checker read this as a limit for each record: with more than four causes, loading should fail (US-002, review 1, O3). FE-maker and the Architect-agent disagreed, so the question went to the human with two options:

- A: leave it as it is; the record loads.
- B: loading fails if a record has more than four causes. This would also change the story.

## Decision

A. The number of causes in a record is not checked. "0 to 4" says how many of the four listed causes a record can name.

## Consequences

- A record with all four known causes and an unknown one loads, as requirement 3 of US-002 says about unknown causes.
- A cause that is there twice counts once, as requirement 5 of US-002 says.
- The code of US-002 does not change.
- The story changes. At first this decision left it as it was, and the external reviewer raised the same point again (`factory/reviews/US-002_external-review-1.md`). The PO-agent then added the decision to requirement 3 and as US-002-AC10. The human approved that version on 2026-12-26 with the words "Approve both".
