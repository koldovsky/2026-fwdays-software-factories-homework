# 0004: Tool hooks and an action log

- **Date:** 2026-12-25
- **Requested by:** the human (PreToolUse, PostToolUse and action-log hooks)
- **Design choices by:** Claude, awaiting the human's review

## Context

Rules in a prompt can be missed. Hooks run on every tool call, so they can enforce some rules and show afterwards what each role did.

## Decision

- PreToolUse runs the path guard and a new command guard, which blocks `git push` and package installation.
- PreToolUse, PostToolUse and PostToolUseFailure write the action log. The third is needed because PostToolUse runs only for successful calls.
- The guards block when they fail. The action log does not stop work when it fails.
- The hooks are connected in the role definitions, because agents cannot change Claude's settings files. The human can add main-chat logging to the settings.
- After the human approves an installation, the main chat runs it.
- Git ignores the action log, because every call changes it. It leaves out file contents and prompts.

Details are in [rules/hooks.md](../rules/hooks.md).

## Consequences

- The command guard catches ordinary mistakes, not deliberately hidden commands.
- Each tool call starts one or two short Node processes before it and one after it.
- The 5-attempt escalation hook was still missing at this point. [Decision 0005](0005-escalation-hook.md) adds it.

## Tested on 2026-12-25

- All 8 tests in `hooks/hooks.test.mjs` pass.
- Live, with all three roles: the path guard blocked a write outside each role's folders and allowed one inside, also for an FE-maker started by the Architect-agent. The log recorded the requested and blocked calls with the right role, model and effort. This used a temporary script, since removed, because the session still had older role definitions loaded.
- Later the same day, also live: the command guard refused FE-maker's `npx` and direct ESLint calls, the log recorded succeeded and failed calls, and the human added main-chat logging to the settings.
