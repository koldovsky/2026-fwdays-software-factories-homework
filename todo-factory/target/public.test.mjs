import { strict as assert } from 'node:assert';
import { createApp } from './server.mjs';

const server = createApp();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const alice = { 'x-user': 'alice', 'content-type': 'application/json' };

const created = await fetch(`${base}/tasks`, { method: 'POST', headers: alice, body: JSON.stringify({ title: 'Buy milk' }) });
assert.equal(created.status, 201);
assert.deepEqual(await created.json(), { id: 1, title: 'Buy milk', done: false });

const list = await fetch(`${base}/tasks`, { headers: alice });
assert.equal(list.status, 200);
assert.deepEqual(await list.json(), [{ id: 1, title: 'Buy milk', done: false }]);

server.close();
