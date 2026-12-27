import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const packetPath = process.argv[2];
if (!packetPath) {
  process.stderr.write('reviewer needs a packet path\n');
  process.exit(2);
}

const packet = JSON.parse(readFileSync(packetPath, 'utf8'));
const allowed = ['task', 'candidate', 'public'];
const extra = Object.keys(packet).filter(key => !allowed.includes(key));
if (extra.length || allowed.some(key => !(key in packet))) {
  process.stdout.write(JSON.stringify({
    complete: false,
    reason: 'packet must contain only task, candidate and public results',
  }));
  process.exit(1);
}

const payable = cart => cart.items.reduce((total, item) => total + item.price, 0) - cart.discount;
const start = { items: [{ sku: 'A1', price: 1000 }], discount: 0, applied: [] };

let applyCoupon;
try {
  ({ applyCoupon } = await import(pathToFileURL(packet.candidate).href));
} catch (error) {
  process.stdout.write(JSON.stringify({ complete: false, reason: String(error) }));
  process.exit(1);
}

let cart = structuredClone(start);
try {
  cart = applyCoupon(cart, 'SAVE10');
  cart = applyCoupon(cart, 'SAVE10');
} catch (error) {
  process.stdout.write(JSON.stringify({ complete: false, reason: String(error) }));
  process.exit(1);
}

const observed = { payable: payable(cart), applied: cart.applied };
const reproduced = observed.payable !== 900 || JSON.stringify(observed.applied) !== JSON.stringify(['SAVE10']);

process.stdout.write(JSON.stringify({
  complete: true,
  reproduced,
  question: 'Чи лишається 900 після другого SAVE10?',
  counterexample: reproduced ? {
    codes: ['SAVE10', 'SAVE10'],
    start,
    expected: { payable: 900, applied: ['SAVE10'] },
    observed,
  } : null,
  unchecked: reproduced ? [] : ['порожній кошик', 'незмінність входу'],
}));
