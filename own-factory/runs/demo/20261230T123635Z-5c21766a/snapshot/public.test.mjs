// The visible examples. Run from the repository root: node --test own-factory/target/public.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decide } from './guard.mjs';

const examples = JSON.parse(readFileSync(new URL('examples.json', import.meta.url), 'utf8'));
for (const { id, input, expected } of examples) {
  test(`${id}: ${input}`, () => assert.deepEqual(decide(input), expected));
}
