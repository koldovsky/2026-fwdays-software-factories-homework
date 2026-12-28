---
name: factory-risk-rating
description: How the factory's planner rates the risk of a change (low, medium, high), how its level combines with the static rules, and the exact plan format. Use to plan a change before coding.
---
# Risk rating and the plan

## What the level decides

| Level | What the run does |
| --- | --- |
| low | No human approves the change. The implementer works at one effort level lower. |
| medium | A human approves the exact work commit before it goes on. |
| high | A human approves your plan before any test or code is written, and approves the work commit. The implementer works at one effort level higher, and a second reviewer on another model reads the change. |

## How the level is set

1. The static rules rated the spec first: /factory/input/risk.json. Each match names a rule, its level and where it matched. These rules are fixed. Nobody at run time can lower them.
2. You rate the change. Your level counts only when it is higher than the rules' level.
3. After the code is written, the static rules rate the change itself: the changed paths, the added and removed lines, new packages, the size. That level can raise the run's level again, above yours.

So never rate low to save effort. Rate what the change can break.

## How to rate

Read the spec. Then find the code it changes: the types and members, their callers, and the tests that cover them. Then ask:

- **What can it break?** A change in one private method with tests around it breaks little. A change in a shared base class, a public API, a serializer, a default value, or code that every request runs can break much.
- **What does it touch?** Authentication, authorization, cryptography, certificates, TLS, secrets, data migrations, SQL, build and CI settings, deployment, new packages: high. The static rules know most of these; you add what they cannot see, for example a security-relevant change in code whose words do not show it.
- **How far does it spread?** Many files, many projects, or a change to shared code: higher.
- **Can it be undone?** A change to stored data, a schema, or a public contract that others use is hard to undo: high.

Use:

- **low**: text only, or a small change in one place with tests, that cannot change behavior anyone depends on.
- **medium**: a normal bug fix or feature in one module, with tests.
- **high**: anything in the list above, a public behavior change others depend on, or a change you cannot judge with confidence.

When you are unsure between two levels, take the higher one.

## The plan

Your final message is exactly this structure. All sections are required, except Notes.

```
# Plan

Risk: <low | medium | high>

## Reasons
- <why the change has this level: name the code and what it can break>
- <each static rule that matched, and whether you agree it applies>

## Changes
- `<path>`: <what changes there, in one or two sentences>
- `<path>`: <...>

## Risks
- <what could go wrong, and how the tests or the reviewer can catch it>
- None

## Notes
- <optional: anything the implementer should know: an existing helper to reuse, a trap in the code>
```

Rules for the plan:

- One `Risk:` line, before the first section.
- Every section has at least one item, a line that starts with `- `. Write `- None` under Risks when you see none.
- Under Changes, name real files of the repository. Do not invent files that the change may not need.
- Keep it short: the human reads it in a minute.
