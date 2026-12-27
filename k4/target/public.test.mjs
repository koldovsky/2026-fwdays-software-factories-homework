import { strict as assert } from 'node:assert';
import { calculate } from './calculate.mjs';

assert.deepEqual(calculate([
  { type: 'buy', quantity: 100, price: 10 },
  { type: 'buy', quantity: 100, price: 12 },
  { type: 'sell', quantity: 50, price: 13 },
]), {
  gains: { quantity: 50, proceeds: 650, cost: 550, result: 100 },
  losses: { quantity: 0, proceeds: 0, cost: 0, result: 0 },
  held: { quantity: 150, cost: 1650 },
});
