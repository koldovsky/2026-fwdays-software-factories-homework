# Token numbers near a unit border use the right unit

## Outcome

The owner of the dashboard reads token numbers quickly. A number near the border between two
units shows the next unit, and not a text such as `1000K`.

## Behavior

All rules are for `formatTokens` in `lib/token-math.ts`. The value is a number from 0. It can have a
fraction, because the page also shows averages.

- AC-1: 999,500 tokens show as `1.0M`. 999,499 tokens show as `999K`.
- AC-2: The function first rounds and then selects the unit. It uses the first form that fits:
  1. a whole number without a unit, up to `999`;
  2. whole thousands, up to `999K`;
  3. millions with one decimal, up to `99.9M`;
  4. whole millions, without an upper limit.
- AC-3: All other values show the same text as before. For example, 1,602,000,000 tokens still show
  as `1602M`, and 18,400,000 as `18.4M`.

## Not included

- No new unit for billions.
- No change of a stored number, a total or a percentage. Only the shown text changes.
- No change in another file.
