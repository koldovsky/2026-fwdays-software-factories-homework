import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, toCents } from '../lib/limits.mjs';

const LIMITS = { attempts: 2, runCents: 500 };

test('toCents reads decimal USD and refuses everything else', () => {
  assert.equal(toCents('0.12'), 12);
  assert.equal(toCents('1'), 100);
  assert.equal(toCents('0.1'), 10);
  for (const bad of ['0.005', '-1', 'abc', '', '1e2']) assert.throws(() => toCents(bad), /USD/);
});
test('decide names the first limit that forbids the next call', () => {
  const next = (spent, reserve, attempts, stop = false) => decide({ spent, reserve, attempts, stop }, LIMITS);
  assert.equal(next(0, 200, 0), 'RUN');
  assert.equal(next(300, 200, 1), 'RUN');
  assert.equal(next(0, 200, 0, true), 'STOP');
  assert.equal(next(0, 200, 2), 'LIMIT_ATTEMPTS');
  assert.equal(next(301, 200, 1), 'LIMIT_MONEY');
  assert.equal(next(-1, 200, 0), 'INVALID');
  assert.equal(next(0.5, 200, 0), 'INVALID');
  assert.equal(next(0, null, 0), 'INVALID');
});
