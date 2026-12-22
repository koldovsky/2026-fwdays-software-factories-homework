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

- The accepted version came from a real run of Claude Code. The last three rows use a [scripted agent](scripted-agent/run.sh) in place of the model.
- `agent-steps.jsonl` is a shortened copy of the agent's log: its messages, tool calls and results cut to 600 characters. The full log is not published. Its SHA-256 is `37cc8d5fb995a2ea95193dda50018444e8074294671239e585058816194c5999`.
- After the accepted run, `factory.mjs` got the `check` command and a saved selftest report. The task and the checks did not change.
- "Hidden" means hidden from the agent: the `checks/` folder is never mounted in its container. The checks are public in this repository.
