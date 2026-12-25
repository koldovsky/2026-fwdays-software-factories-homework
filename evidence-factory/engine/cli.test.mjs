import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../factory.mjs', import.meta.url)), ...args], { encoding: 'utf8' });
test('невідома команда пояснює використання', () => {
  const r = cli('launch'); assert.equal(r.status, 2); assert.match(r.stderr, /build/);
});
test('погодження без імені неможливе', () => {
  const r = cli('approve-order'); assert.equal(r.status, 2); assert.match(r.stderr, /--by/);
});
test('status показує хеші та гроші без вигаданого нуля', () => {
  const r = cli('status'); assert.equal(r.status, 0); assert.match(r.stdout, /вимога\s+[0-9a-f]{12}/); assert.doesNotMatch(r.stdout, /undefined|null/);
});
