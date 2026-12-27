# 0003: Role definitions and how they are limited

- **Date:** 2026-12-25
- **Requested by:** the human
- **Design choices by:** Claude, awaiting the human's review

## Context

The roles existed only as a table. Each needs a definition that sets its model and effort and limits what it can do.

## Decision

- The Claude roles are subagents in `.claude/agents/`, with exact model IDs. FE-checker runs in Codex, so its settings, start command and instructions are in `roles/fe-checker.md`.
- Subagents cannot ask the human directly. The main chat starts the PO-agent and the Architect-agent and passes questions and answers on, word for word. It is not a role and makes no decisions for them.
- An agent's tool list can only allow or remove a whole tool. `hooks/role-path-guard.mjs` therefore limits the folders in which each role can change files.
- The PO-agent records the human's approval of a story hash in `decisions/` (since [decision 0007](0007-gate-script.md): in `stories/approvals.md`). Story versions are saved in `stories/versions/`.
- FE-checker's answer starts with `OBJECTIONS: <number>`, so that the gate script can read it.

## Consequences

- The hook covers file tools only. Every Claude role has a shell, so a role could still change other files with a command. Auto mode and FE-checker's review are the remaining protection.
- The hook runs only when the workspace is trusted in Claude Code.
- `gpt-6.3-astra` needs Codex CLI 0.177.1 or later. Version 0.157.1 was refused, so the human approved updating the global CLI to 0.180.0 on 2026-12-25.
- UI changes need saved screenshots, but no role has a tool that saves them yet.

## Tested on 2026-12-25

- The path guard gave the expected result in 19 direct runs, including `..` paths, different letter case, unknown roles and broken input.
- Claude Code 2.1.358 lists all three Claude roles in a new process.
- With Codex CLI 0.180.0, `gpt-6.3-astra` at high effort responds, follows the answer format in a dry run, and cannot create a file in the workspace.
- Live, each Claude role ran on its intended model and effort and was held to its folders, and the Architect-agent started FE-maker and continued it. See [decision 0004](0004-tool-hooks-and-action-log.md).
- **Not tested:** the roles doing real work, and an FE-checker review of a real change.
