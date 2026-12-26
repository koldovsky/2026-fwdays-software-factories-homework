# 0001: File-based review handoff replaces the Factory-controller

- **Date:** 2026-12-25
- **Decided by:** the human
- **Recorded by:** Claude

## Context

Vision.docx defines a Factory-controller role that judges whether a change is ready to commit. It left the details open.

## Decision

Remove the Factory-controller. When static checks pass, unit tests are green, FE-checker has no objections and the build succeeds, the factory writes a request file. An external reviewer writes an answer file with PASS or FAIL in a neighbouring folder. The factory waits at most 450 seconds, then escalates to the human. A FAIL leads to reflection on the comments; a PASS allows the next step. If FE-maker disagrees with a comment, it asks the Architect-agent first, and if both disagree with it, they escalate to the human. Who writes the answers is out of scope for the factory.

The naming and format are in [rules/review-handoff.md](../rules/review-handoff.md).

## Consequences

- This replaces the Factory-controller section of Vision.docx, which has not been edited.
- The verdict comes from outside the factory session and is tied to exact story and change hashes.
- Work stops whenever the external reviewer is not running or needs more than 450 seconds (600 since [decision 0015](0015-external-review-wait.md)).
