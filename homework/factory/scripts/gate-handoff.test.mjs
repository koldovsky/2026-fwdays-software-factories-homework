// Run from homework/ with: node --test "factory/**/*.test.mjs"
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SEND, FACTORY, approve, gate, hash, plan, put, reviewed, trace } from './gate-fixture.mjs';

const refuses = (reason) => {
  const r = gate(...SEND);
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, reason);
  assert.ok(!existsSync(join(FACTORY, 'handoff', 'requests')), 'no request may be written');
};

test('the handoff gate refuses code changed after the review', () => {
  reviewed();
  put('alerts-statistic/src/count.ts', 'export const count = 3;\n');
  refuses(/code changed after the last FE-checker review/);
});

test('the handoff gate refuses a story without a current approval', () => {
  reviewed();
  approve('0'.repeat(64));
  refuses(/story changed after the human approved it/);
  rmSync(join(FACTORY, 'stories', 'approvals.md'));
  refuses(/has not approved/);
});

test('the handoff gate refuses missing records', () => {
  reviewed();
  put('factory/logs/tdd.md', 'US-001-AC10 red');
  refuses(/no red run for US-001-AC1/);
  put('factory/logs/tdd.md', 'US-001-AC1 red');
  put('factory/logs/traceability.md', 'nothing');
  refuses(/traceability\.md does not mention/);
});

test('the handoff gate refuses a criterion without a test', () => {
  put('alerts-statistic/src/count.spec.ts', "it('counts')\n");
  trace();
  reviewed();
  refuses(/no test names US-001-AC1/);
});

test('the handoff gate refuses Windows line endings', () => {
  put('alerts-statistic/src/count.ts', 'export const count = 1;\r\n');
  trace();
  reviewed();
  refuses(/Windows line endings/);
});

test('the handoff gate needs a screenshot of a UI change', () => {
  put('alerts-statistic/src/count.html', '<p>1</p>\n');
  trace();
  reviewed();
  refuses(/no screenshot/);
  put(`factory/reviews/screenshots/US-001_home_${hash().slice(0, 12)}.png`, 'png');
  assert.equal(gate(...SEND).status, 0);
});

test('the handoff gate refuses a failing build', () => {
  reviewed();
  plan({ fail: 'build' });
  refuses(/build failed/);
});
