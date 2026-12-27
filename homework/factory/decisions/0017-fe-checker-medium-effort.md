# 0017: FE-checker runs at medium effort

- **Date:** 2026-12-26
- **Decided by:** the human
- **Recorded by:** Claude

## Context

Vision and the factory rules set FE-checker to GPT Astra 6.3 at high effort.

## Decision

FE-checker uses GPT Astra 6.3 at medium effort. The model does not change. This replaces the effort that Vision names for FE-checker.

The gate also stops for the human when the Codex usage limit is reached, instead of asking for another try.

## Consequences

- Reviews should be faster and use less, and may find less. The external review still follows.
- Earlier reviews ran at high effort, and their records stay as they are. Each review names the effort it ran with.
