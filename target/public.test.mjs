import { strict as assert } from 'node:assert';
import { importOrders } from './parse.mjs';

assert.deepEqual(importOrders('id,address,quantity\n7,Kyiv,2\n8,Lviv,1'), {
  orders: [{ id: '7', address: 'Kyiv', quantity: 2 }, { id: '8', address: 'Lviv', quantity: 1 }],
  errors: []
});
assert.deepEqual(importOrders('id,address,quantity\n7,Kyiv,2\n8,Lviv,abc\n9,Odesa,3'), {
  orders: [{ id: '7', address: 'Kyiv', quantity: 2 }, { id: '9', address: 'Odesa', quantity: 3 }],
  errors: [{ line: 3, code: 'BAD_DATA' }]
});
