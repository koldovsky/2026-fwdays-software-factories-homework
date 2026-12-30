// These tests start real containers: a boundary that is only simulated proves nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInContainer } from '../lib/sandbox.mjs';

const { image } = JSON.parse(readFileSync(new URL('../policy.json', import.meta.url), 'utf8'));
const run = (source, inputs, seconds = 15) => {
  const dir = mkdtempSync(join(tmpdir(), 'sandbox-'));
  writeFileSync(join(dir, 'guard.mjs'), source);
  return runInContainer({ dir, entry: 'guard.mjs', image, inputs, seconds });
};

test('answers come back in the order of the inputs', async () => {
  assert.deepEqual(await run('export const decide = text => ({ text });', ['a', 'b']), [{ text: 'a' }, { text: 'b' }]);
});
test('an exception is the answer for its own input only', async () => {
  const source = "export const decide = text => { if (text === 'a') throw new TypeError('x'); return 1; };";
  assert.deepEqual(await run(source, ['a', 'b']), [{ thrown: 'TypeError' }, 1]);
});
test('a candidate without decide answers wrongly instead of breaking the check', async () => {
  assert.deepEqual(await run('export const other = 1;', ['a']), [{ thrown: 'TypeError' }]);
});
test('a value that JSON would silently change is not passed off as the changed one', async () => {
  assert.deepEqual(await run('export const decide = () => ({ rule: NaN });', ['a']), [{ thrown: 'NotJson' }]);
  assert.deepEqual(await run('export const decide = () => ({ rule: null, extra: undefined });', ['a']), [{ thrown: 'NotJson' }]);
});
test('a candidate that hangs or exits early gives no answer', async () => {
  assert.equal(await run('export const decide = () => { for (;;); };', ['a'], 3), null);
  assert.equal(await run('process.exit(0);', ['a']), null);
});
