# 0006: Who may call data sources

- **Date:** 2026-12-25
- **Decided by:** the human
- **Recorded by:** Claude

## Context

The PO-agent writes stories about data from external sources, such as the alerts API. It could try the API to find out what it returns.

## Decision

The PO-agent does not call the APIs of the sources it is given. It works from contracts that the human provides. If a contract is missing or incomplete, it asks the human. It is not told what other agents observed about the API.

The technical roles, the Architect-agent and FE-maker, may explore the APIs with read-only requests. Tests still use saved fixtures only.

## Consequences

- Requirements rest on what the human provided or confirmed, not on what one response happened to contain.
- The notes on the alerts API moved from `AGENTS.md`, which every role loads, to the Architect-agent's definition. It passes on what FE-maker needs in the plan.
- No contract for the alerts API has been provided yet, so the PO-agent will ask for one.
- This is an instruction. No hook enforces it: the PO-agent has a shell and could still make a request or open the notes.
