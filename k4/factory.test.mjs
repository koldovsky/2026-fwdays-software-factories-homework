import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attemptReports, attemptsExhausted, cases, evaluate } from './control/evaluate.mjs';

const path = file => fileURLToPath(new URL(file, import.meta.url));
const check = (name, ...rest) => evaluate(path(`control/${name}.mjs`), cases, ...rest);
const scores = result => result.gates.map(gate => gate.passed);

test('correct version is accepted but not released', () => {
  const result = check('fixed');
  assert.equal(result.verdict, 'ACCEPTED');
  assert.equal(result.release, 'WAIT_FOR_HUMAN');
});
test('first-price defect is rejected by the public example', () => {
  const result = check('broken-first-price');
  assert.equal(result.verdict, 'REJECTED');
  assert.deepEqual(scores(result), [0]);
});
test('simple-average defect passes the public example and is rejected by holdouts', () => {
  const result = check('broken-simple-average');
  assert.equal(result.verdict, 'REJECTED');
  assert.equal(result.gates[0].passed, 1);
  assert.ok(result.gates[1].passed < result.gates[1].total);
});
test('the code accepted under version 1 is rejected by the version 2 rules', () => {
  const result = check('broken-no-validation');
  assert.equal(result.verdict, 'REJECTED');
  assert.equal(result.gates[0].passed, 1);
  assert.equal(result.gates[1].passed, 5);
});
test('missing code, missing examples or STOP cannot pass', () => {
  assert.equal(check('missing').verdict, 'NOT_EARNED');
  assert.equal(evaluate(path('control/fixed.mjs'), { public: cases.public, holdout: [] }).verdict, 'NOT_EARNED');
  assert.equal(check('fixed', () => true).verdict, 'NOT_EARNED');
});
test('two failed attempts hand over to a human', () => {
  assert.equal(attemptsExhausted([{ verdict: 'REJECTED' }]), false);
  assert.equal(attemptsExhausted([{ verdict: 'REJECTED' }, { verdict: 'NOT_EARNED' }]), true);
});
test('a changed task file does not reset the attempt count', () => {
  const root = mkdtempSync(join(tmpdir(), 'k4-'));
  for (const series of ['old-contract', 'new-contract']) {
    mkdirSync(join(root, series));
    writeFileSync(join(root, series, 'report.json'), JSON.stringify({ task: 'K4-01', verdict: 'REJECTED' }));
  }
  assert.equal(attemptsExhausted(attemptReports(root, 'K4-01')), true);
  assert.equal(attemptReports(root, 'K4-02').length, 0);
  assert.equal(attemptReports(join(root, 'missing'), 'K4-01').length, 0);
  rmSync(root, { recursive: true });
});
test('code that never returns is stopped by the time limit', () => {
  const result = check('probe-endless-loop');
  assert.equal(result.verdict, 'NOT_EARNED');
  assert.equal(result.gates[0].reason, 'ETIMEDOUT');
  assert.ok(result.gates[0].ms >= 2900 && result.gates[0].ms < 10000);
});
test('code under check cannot read the hidden examples', async () => {
  // Without the restriction the same file can read them, so the refusal below means something.
  await import('./control/probe-reads-answers.mjs');
  const result = check('probe-reads-answers');
  assert.equal(result.verdict, 'NOT_EARNED');
  assert.equal(result.gates[0].reason, 'ERR_ACCESS_DENIED');
});
test('a task changed after approval is refused before anything runs', () => {
  const copy = mkdtempSync(join(tmpdir(), 'k4-approval-'));
  cpSync(path('.'), copy, { recursive: true, filter: source => !source.endsWith('/runs') });
  const factory = () => spawnSync(process.execPath, [join(copy, 'factory.mjs'), 'demo'], { encoding: 'utf8' });
  assert.equal(factory().status, 0);
  rmSync(join(copy, 'runs'), { recursive: true });
  appendFileSync(join(copy, 'target/task.md'), 'one more word');
  const refused = factory();
  assert.equal(refused.status, 3);
  assert.match(refused.stdout, /NOT_APPROVED: target\/task\.md/);
  assert.equal(existsSync(join(copy, 'runs')), false);
  rmSync(copy, { recursive: true });
});
