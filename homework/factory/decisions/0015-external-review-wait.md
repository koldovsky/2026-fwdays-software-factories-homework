# 0015: Wait up to 600 seconds for the external review

- **Date:** 2026-12-26
- **Decided by:** the human
- **Recorded by:** Claude

## Context

The factory waited up to 450 seconds for the external reviewer's answer ([decision 0001](0001-file-based-review-handoff.md)).

## Decision

Wait up to 600 seconds, counted from the moment the request is written. Everything else about the wait stays the same: no valid answer in time still goes to the human.

## Consequences

- The shell tool stops a command after 600 seconds at most, so it can end the wait just before the gate does. The Architect-agent then runs the same `wait` again. The time does not start over.
- Older records that mention 450 seconds stay as they are.
