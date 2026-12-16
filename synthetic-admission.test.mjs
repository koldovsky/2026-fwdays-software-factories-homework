import { test } from 'node:test';
import assert from 'node:assert/strict';

function admit(requirements, checks) {
  for (const id of requirements) {
    if (!Object.hasOwn(checks, id) || typeof checks[id] !== 'function') {
      throw new Error('BLOCKED ' + id);
    }
  }
  return 'ACCEPTED';
}

const requirements = ['R1', 'R2'];
const checks = {
  R1: value => assert.equal(value.length, 2),
  R2: value => assert.ok(value.startsWith('A')),
};

test('REJECT when R2 has no check', () => {
  assert.throws(() => admit(requirements, { R1: checks.R1 }), { message: 'BLOCKED R2' });
});

test('ACCEPT when both checks are present', () => {
  assert.equal(admit(requirements, checks), 'ACCEPTED');
  for (const id of requirements) checks[id]('AB');
});
