# 0013: Red runs for tests of absence, and screenshots of any tab

- **Date:** 2026-12-26
- **Approved by:** the human, with the words "Agree to all four"
- **Written by:** the main chat

## Context

Two gaps in the harness came up while US-002 was built:

- FE-checker objected (US-002, review 1, O4) that a test had no red run. It checks that no error message appears, so it passed at its first run: the message did not exist yet. No order of work gives such a test a natural red run.
- `scripts/screenshot.mjs` opened an address and could not click. The selected tab is not in the address (decision 0010), so only the first tab could be captured. US-004 and later stories show their answers on other tabs.

## Decision

1. **Red run by a deliberate break.** When a test of absence passes at its first run, FE-maker breaks the code on purpose for one run, records the failure, and that counts as the red run. The rule is in `AGENTS.md` under "TDD".
2. **The screenshot script may click a tab** and type a date into the date field. The alternative, an address for each tab, would have changed the approved behaviour of US-001.

In the same answer the human accepted the missing red run in US-002 and decided that a record with more than four causes still loads. The Architect-agent records those two with the review of US-002.

## Consequences

- FE-checker accepts a recorded deliberate break as a red run only for a test of absence or a guard test (see below).
- The open point in decision 0010 about screenshots of other tabs is closed.
- `--tab "<label>"` needs exactly one element with the role `option` or `tab` and that label, and fails without an image if the click does not select it.
- To click, the script now controls the browser through its DevTools connection instead of the browser's one-shot screenshot option. This also fixes two problems found in US-002: a page with an open request can be captured, so the loading state no longer needs a workaround, and a temporary profile that Windows still holds gives a note instead of an error. `scripts/screenshot.test.mjs` tests this and needs Edge or Chrome.
- US-009 and US-010 show their results only after a date is entered. The human therefore also allowed the script to type a date, with the words "Yes, allow it". `--date "<text>"` needs exactly one visible input field that accepts typing. It does not check that the app accepts the date, so whoever takes the image looks at it.

## Extension on 2026-12-26: guard tests

FE-checker objected (US-002, review 2, O1) to two tests of the times next to the clock changes. They were added after the code already handled those times, so they passed at their first run. The same happens with every test added for a surviving mutant, which `AGENTS.md` asks for.

The human chose, with the words "A for both":

1. **US-002:** the exception for these two tests is accepted, and the deliberate break of the March test (US-002-AC7) is repeated so that it fails on its own assertion. Before, it had failed with a `TypeError`.
2. **From now on:** a deliberate break also counts as the red run of a test that guards behaviour which already exists, if the criterion already has a test with a normal red run. The rule is in `AGENTS.md` under "TDD".

## Change on 2026-12-27: mutants as red runs

A guard test that catches a mutant which survived before needs no deliberate break: the recheck is its red run. See [decision 0022](0022-faster-stories.md).

## Extension on 2026-12-26: criteria that describe existing behaviour

After the external review of US-002 the human's decision 0014 was written into the story as US-002-AC10. The app already behaved that way, so its test passes at its first run, and the criterion has no other test with a normal red run.

The human allowed, with the words "Approve both", a deliberate break as the red run for US-002-AC10 and for any later criterion that only writes down what the app already does. It does not apply to a criterion that needs new or changed code.
