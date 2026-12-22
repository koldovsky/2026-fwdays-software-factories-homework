# Evidence

All runs used the same approved requirement (`ffa8728faf4a…`) and the same hidden checks (`e69d338f3ba7…`).

| What | Version | Result | Proof |
| --- | --- | --- | --- |
| Known defect: a diagonal counts as a BINGO | `0f2327d119f5…` | REJECTED, 7/22, for `R4-diagonals` and `R4-several-lines` | [selftest](selftest/report.json) |
| Known defect: no splash for columns | see report | REJECTED only in the browser gate, for `R5-splash-column` | [selftest](selftest/report.json) |
| Agent's version | `70d2364a8a51…` | ACCEPTED, 22/22, first attempt | [report](a1-28d0a583/report.json), [agent's steps](a1-28d0a583/agent-steps.jsonl) |
| Agent repeats the defect twice | `0f2327d119f5…` | REJECTED twice, then ESCALATED | [output](scripted-agent/output.txt) |
| STOP while the agent works | none | STOPPED, container killed | [output](scripted-agent/output.txt) |
| Requirement changed after approval | none | Refused before the agent starts | [output](scripted-agent/output.txt) |
| Correct version, but the checker's report is removed or incomplete | `91dda5667b0e…` | CHECKER_ERROR, not accepted | [output](controls/output.txt) |
| Accepted version, report deleted or code changed later | none | No longer counts as accepted | [output](controls/output.txt) |
| Release approval reused for another version that also passes | none | Release refused | [output](controls/output.txt) |
| Agent's version, checks repeated 10 times | `70d2364a8a51…` | STABLE, 10 of 10 ACCEPTED 22/22 | [output](stability/output.txt), [report](stability/report.json) |
| Known defect: random result on every load | none | UNSTABLE | [output](controls/output.txt) |

- The accepted version came from a real run of Claude Code. The rows that link to `scripted-agent` or `controls` use a scripted agent or no agent, never the model. The release approval in [controls](controls/run.mjs) is a test approval in a temporary copy.
- `agent-steps.jsonl` is a shortened copy of the agent's log: its messages, tool calls and results cut to 600 characters. The full log is not published. Its SHA-256 is `37cc8d5fb995a2ea95193dda50018444e8074294671239e585058816194c5999`.
- After the accepted run, `factory.mjs` got the `check`, `stability`, `approve-release` and `release` commands, a saved selftest report and the rule that an acceptance needs a matching report. The selftest and the scripted-agent test passed again after these changes. The task and the checks did not change.
- "Hidden" means hidden from the agent: the `checks/` folder is never mounted in its container. The checks are public in this repository.
