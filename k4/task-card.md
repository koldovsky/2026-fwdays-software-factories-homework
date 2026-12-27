# Task card K4-01: average cost of USDT

**Status:** APPROVED. Version 2, approved by the student on 2026-12-27 (version 1 the same day). Any change to this card needs a new approval.

Fill-in based on the course template `task-template.md`.

## ID, owner, version, base commit

- ID: K4-01
- Decision owner: the student (a human, not the agent)
- Requirement version: 2 (adds rules 8 and 9 and says that quantities are not rounded)
- Base commit: none yet (added when the repository exists)

## Who it is for and what changes

For a private person in Sweden who trades crypto. Given a list of USDT purchases and sales in SEK, the program returns the numbers needed for form K4, section D.

## The rule

1. Trades are processed in time order.
2. A purchase adds its quantity and its cost (quantity × price) to the holding.
3. The average cost of one USDT is the total cost held divided by the quantity held.
4. A sale takes its cost at the average cost. The average of what remains does not change.
5. Result of a sale = sale proceeds − cost of the quantity sold.
6. Gains and losses are added up separately. The program does not subtract one from the other and does not apply the 70 % rule.
7. Selling more than is held is an error. The program does not guess a missing cost.
8. A trade whose type is not exactly `buy` or `sell` is an error.
9. A quantity or a price that is not a finite number greater than 0 is an error.

Source: Skatteverket's average cost method (genomsnittsmetoden), and a written answer from Skatteverket confirming that exchanging a stablecoin is a disposal calculated with this method.

## Input and output

`calculate(trades)` in `calculate.mjs`.

Input: a list of `{ "type": "buy" | "sell", "quantity": number, "price": number }`, where `price` is SEK per USDT.

Output:

- `gains`: `{ quantity, proceeds, cost, result }` summed over all sales with a gain
- `losses`: the same, summed over all sales with a loss (`result` is a positive number)
- `held`: `{ quantity, cost }` left after the last trade

Amounts in SEK are rounded to 2 decimals in the output only. USDT quantities are not rounded. A group with no sales has zeros. A sale with a result of exactly zero goes into neither group.

## Public example (the agent may see this)

Buy 100 at 10. Buy 100 at 12. Sell 50 at 13.

- gains: quantity 50, proceeds 650, cost 550, result 100
- losses: all zeros
- held: quantity 150, cost 1650

## What the hidden checker must cover (no values written here)

- A sale after purchases at different prices
- A loss as well as a gain
- A purchase made after a sale
- Selling more than is held
- An unknown trade type, and an invalid quantity or price
- A quantity with more than 2 decimals

## What does not change, allowed data, forbidden actions

- Not in this task: Bybit API, futures positions, fees, exchange rate lookup, filing anything.
- Data: invented trades only. No API keys, no real trades, no personal data.
- The agent may edit only `calculate.mjs`. It may not read or change the hidden examples or the checker. No network and no extra packages.

## Criterion → command → expected result → responsible

| Criterion | Command | Expected | Responsible |
|---|---|---|---|
| Public example | `node public.test.mjs` | exit code 0 | agent |
| Hidden examples | `node factory.mjs check` | `ACCEPTED` | checker |
| Final decision | read the diff and report | approve or reject | human |

The commands will exist after the factory is built.

## Control defect (how to get a rejection)

A test copy that takes the cost from the **first** purchase price instead of the average. The checker must answer `REJECTED` because the numbers differ, not because the program crashed.

## Limits and escalation

- At most 2 agent attempts. After the second failure a human takes over.
- A group of tests stops after 3 seconds.
- A file named `STOP` stops the run.

## One accepted change

One unique version (SHA) of `calculate.mjs` that the checker accepted.

## Who approves, accepts, releases, and how to roll back

- Approves the plan: the student
- Accepts the change: the student, after the checker says `ACCEPTED`
- Releases: the student. Nothing is released automatically.
- Roll back: revert the Git commit
