# Hooks

Hooks are small Node scripts in `factory/hooks/` that Claude Code runs around each tool call. They need no packages. Agents do not change them; propose a change to the human instead.

| Script | Event | Tools | Does |
| --- | --- | --- | --- |
| `role-path-guard.mjs <role>` | PreToolUse | Write, Edit, NotebookEdit | Blocks a change outside the role's folders |
| `command-guard.mjs` | PreToolUse | Bash, PowerShell | Blocks `git push`, package installation, checks that bypass the attempt counter, resetting the count, `git commit` and `codex` outside the gate script, and the last gate steps for every role but the Architect-agent |
| `attempt-limit.mjs` | PreToolUse | Write, Edit, NotebookEdit, Bash, PowerShell, Agent | Stops the Architect-agent and FE-maker after 5 failed attempts; see [escalation.md](escalation.md) |
| `action-log.mjs` | PreToolUse, PostToolUse, PostToolUseFailure | All | Adds a line to the action log |

`attempts.mjs` is not a hook but the command that runs the checks and counts failures. `shared.mjs` and `attempts-state.mjs` hold common code. If a guard fails or cannot read its input, it blocks the call. If the action log cannot write, it reports the problem and the work goes on.

`PostToolUse` runs only when a call succeeds, so failed commands and tests are recorded through `PostToolUseFailure`.

## Action log

One file a day, `factory/logs/actions/<UTC date>.jsonl`, one JSON object a line:

| Field | Meaning |
| --- | --- |
| `time` | UTC time |
| `role`, `agentId`, `sessionId` | Who made the call |
| `model`, `effort` | As reported by Claude Code, or `null` |
| `callId` | The same for all lines about one call |
| `tool`, `target` | The tool, and its file, command, search or agent |
| `outcome` | `requested`, `succeeded`, `failed` or `blocked` |
| `durationMs`, `detail` | How long it took; the error or the reason for a block |

- A call with only `requested` was refused by Claude Code's permissions, was interrupted, or is still running.
- A blocked call has both `requested` and `blocked`.
- File contents, prompts and messages are left out, and common secret formats are hidden. Unusual secrets can still get through, so do not put secrets in commands.
- The log shows what was called, not whether the result was right. It does not replace `logs/failures.md`, `logs/tdd.md` or the reviews.
- Git ignores the log, because every call changes it.

## Where they are connected

Each Claude role connects the hooks in its own definition, `homework/.claude/agents/<role>.md`, so they run only while that role works. They need the workspace to be trusted in Claude Code.

They do not cover:

- **The main chat and other agents**, unless the human adds the settings below.
- **FE-checker.** It runs in Codex, which limits it with a read-only sandbox.
- **Hidden commands.** The guards catch ordinary mistakes. A script, an alias or a command inside a string can get past them, and shell commands can still change files outside a role's folders.

### Logging the main chat

Agents cannot change Claude's settings files. To log the main chat too, the human adds this to `homework/.claude/settings.json`, next to `"permissions"`:

```json
"hooks": {
  "PreToolUse": [{ "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PROJECT_DIR}/factory/hooks/action-log.mjs", "--others"] }] }],
  "PostToolUse": [{ "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PROJECT_DIR}/factory/hooks/action-log.mjs", "--others"] }] }],
  "PostToolUseFailure": [{ "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PROJECT_DIR}/factory/hooks/action-log.mjs", "--others"] }] }]
}
```

`--others` skips the factory roles, which already log their own calls. The main chat has no command guard, because it runs the installations the human approves; the settings already block `git push` there.

## Changing a hook

Add a case to a test file in `factory/hooks/` first, then run from `homework/`:

```bash
node --test "factory/**/*.test.mjs"
```
