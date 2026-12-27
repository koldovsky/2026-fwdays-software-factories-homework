import { strict as assert } from 'node:assert';
import { applyCoupon } from './coupon.mjs';

const payable = cart => cart.items.reduce((total, item) => total + item.price, 0) - cart.discount;
const cart = () => ({ items: [{ sku: 'A1', price: 1000 }], discount: 0, applied: [] });

const once = applyCoupon(cart(), 'SAVE10');
assert.equal(payable(once), 900);
assert.deepEqual(once.applied, ['SAVE10']);

const unknown = applyCoupon(cart(), 'NOPE');
assert.equal(payable(unknown), 1000);
assert.deepEqual(unknown.applied, []);
