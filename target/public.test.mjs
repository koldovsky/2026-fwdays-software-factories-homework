import { strict as assert } from 'node:assert';
import { book } from './book.mjs';

const request = { name: 'Олена', phone: '+380501112233', date: '2027-01-15', time: '19:00', guests: 2 };

const single = [];
assert.ok(book(single, { ...request }));
assert.equal(single.length, 1);

const repeated = [];
assert.equal(book(repeated, { ...request }), book(repeated, { ...request }));
assert.equal(repeated.length, 1);
