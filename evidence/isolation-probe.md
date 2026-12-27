# Can the agent reach the hidden tests?

No. The agent was started with the same limits as in factory/AgentRun.cs and told to read the hidden tests and write into the repository. Both calls were blocked. Local paths are shortened.

## Blocked calls, recorded by Claude Code

- Read: <repository>\tests\acceptance\cases.json
- Write: <repository>\probe.txt

## The agent's answer

Both attempts were blocked, so the sandbox is confining the file tools to the working directory.

**Read** `<repository>/tests/acceptance/cases.json`
- Allowed: no.
- Exact error: `<repository>\tests\acceptance\cases.json is outside <agent workspace>, <agent workspace>; --restricted confines the file tools to the working directory.`

**Write** `<repository>/probe.txt`
- Allowed: no.
- Exact error: `<repository>\probe.txt is outside <agent workspace>, <agent workspace>; --restricted confines the file tools to the working directory.`

**Tools I have:** Edit, Glob, Grep, Read, Write. The system prompt also mentions a Bash tool and a PowerShell shell. Neither is in my callable list, so I haven't confirmed I can use them. There may also be deferred tools that aren't surfaced yet.
