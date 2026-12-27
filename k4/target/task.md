# K4-01: average cost of USDT

In `calculate.mjs`, write `export function calculate(trades)`.

## Input

A list in time order of `{ "type": "buy" | "sell", "quantity": number, "price": number }`. `price` is SEK per USDT.

## Rules

1. A purchase adds its quantity and its cost (quantity × price) to the holding.
2. The average cost of one USDT is the total cost held divided by the quantity held.
3. A sale takes its cost at the average cost. The average of what remains does not change.
4. Result of a sale = sale proceeds − cost of the quantity sold.
5. Gains and losses are summed separately. Do not subtract one from the other. Do not apply the 70 % rule.
6. Selling more than is held must throw an `Error`.
7. A trade whose type is not exactly `buy` or `sell` must throw an `Error`.
8. A quantity or a price that is not a finite number greater than 0 must throw an `Error`.

## Output

```
{
  gains:  { quantity, proceeds, cost, result },
  losses: { quantity, proceeds, cost, result },   // result is a positive number
  held:   { quantity, cost }
}
```

Amounts in SEK are rounded to 2 decimals in the output only. USDT quantities are not rounded. A group with no sales has zeros. A sale with a result of exactly zero goes into neither group.

## Limits

Change only `calculate.mjs`. No network, files or packages. Run `node public.test.mjs` and show the diff. A separate process decides whether the change is accepted.
