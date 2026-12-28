---
name: factory-handoff-contract
description: What a factory role gets as input and what it must hand over at the end. Use for every step and every final summary.
---
# Handoff contract

The orchestrator decides each step from evidence: git commits, exit codes and check results. Your summary does not decide the step. Write it for the human and for the next role.

## What you get

- The task and the step context are in the user message. A copy is in `/factory/input/prompt.md`.
- `/factory/input/` holds the other inputs of this step. It is read-only.
- `/workspace` is your clone of the target repository, on the work branch of the run. It holds the work of earlier steps.

## What you hand over

1. **Your change, in `/workspace`.** You do not have to commit. The orchestrator commits everything that you leave in `/workspace`, and it delivers the branch. Do not leave temporary files, build output or logs in the workspace.
2. **A final message: the summary.** Use exactly these four headings, in this order:

```
## Changes
- <file>: <what changed and why>

## Verification
- <command that you ran>: <result>

## Not done
- <what you did not do>: <why>

## Open questions
- <a question for the human, or "None">
```

## Rules for the summary

- Write in Simplified Technical English: short sentences, active voice, one fact in each sentence.
- Give facts that a person can check: file names, commands and their results. Do not write "all tests pass" if you did not run them. Write which tests you ran.
- Report a problem that was there before your change as "before the change". Do not hide it and do not claim it.
- Do not put secrets, tokens or personal data in the summary.
