# 0023: Temporary files in the session's scratchpad folder

- **Date:** 2026-12-27
- **Decided by:** the human, with the words "Allow it from now on"
- **Recorded by:** Architect-agent

## Context

"Workspace" in `AGENTS.md` said not to read or modify anything outside `homework/`, and named no exception. FE-checker objected (US-010, review 1, O1) that FE-maker had prepared test drafts in an external temporary folder and generated the test file from there. By the text of the rule the objection was right.

The folder was the scratchpad that Claude Code gives a session. The instruction to use it came from the main chat's brief, which said that new temporary files go there and never into `homework/`, and which named test drafts there. The Architect-agent passed it on to FE-maker. Earlier stories used the folder too: the action log shows it from 2026-12-25 on.

The Architect-agent named three options: allow the folder from now on, US-010 included; accept it once, for US-010 only; or repeat the test work inside `homework/`.

## Decision

The Claude roles and the main chat may use the scratchpad folder of their own Claude session for temporary files and drafts, test drafts included. This covers US-010.

The limits, as the option was put to the human:

1. Only that folder. Everything else outside `homework/` stays off limits, the course files in the repository root included.
2. Only temporary files and drafts. The final tests and all records are in `homework/`.
3. Nothing in the folder is evidence. What a review or a gate relies on has to be checkable inside `homework/`.

## Consequences

- O1 of US-010 needs no change of code or tests.
- FE-checker still does not read outside `homework/`. If a record names a hash of an earlier version of a file, the record or the response to the review has to say how to check it from the files in `homework/`.
- No hook checks this for shell commands. The action log shows the paths, and FE-checker can look there.
