import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approvalValid, classify, requirementDigest, requirementIds, rulesApproved, uncovered } from '../lib/admit.mjs';

const bundle = (task, card) => {
  const root = mkdtempSync(join(tmpdir(), 'admit-'));
  mkdirSync(join(root, 'target'));
  writeFileSync(join(root, 'target', 'task.md'), task);
  writeFileSync(join(root, 'task-card.md'), card);
  return requirementDigest(root);
};
const digest = bundle('task\n', 'card\n');
const approval = { task: 'T1', requirement: digest, by: 'Olena' };

test('an approval by another person for the full digest is valid', () => {
  assert.equal(approvalValid(approval, digest, 'claude-code'), true);
});
test('a changed line ending in either file makes the approval invalid', () => {
  assert.equal(approvalValid(approval, bundle('task\r\n', 'card\n'), 'claude-code'), false);
  assert.equal(approvalValid(approval, bundle('task\n', 'card\r\n'), 'claude-code'), false);
});
test('a short digest, a missing approval or the maker as approver is refused', () => {
  const short = digest.slice(0, 12);
  assert.equal(approvalValid({ ...approval, requirement: short }, short, 'claude-code'), false);
  assert.equal(approvalValid(undefined, digest, 'claude-code'), false);
  assert.equal(approvalValid(approval, digest, 'Olena'), false);
});
test('the rules need the approval of their owner for the full digest', () => {
  const rules = 'c'.repeat(64);
  assert.equal(rulesApproved({ rules, by: 'Olena' }, rules, 'Olena'), true);
  assert.equal(rulesApproved({ rules, by: 'Taras' }, rules, 'Olena'), false);
  assert.equal(rulesApproved({ rules, by: 'Olena' }, 'd'.repeat(64), 'Olena'), false);
  assert.equal(rulesApproved(undefined, rules, 'Olena'), false);
});
test('a requirement needs a visible case and a case from the saved or the private set', () => {
  const ids = requirementIds('# T\n- R1. one\n- R2. two\ntext R3. no\n');
  assert.deepEqual(ids, ['R1', 'R2']);
  const cases = (...list) => list.map(req => ({ req }));
  assert.deepEqual(uncovered(ids, { public: cases('R1', 'R2'), regression: cases('R1'), holdout: cases('R2') }), []);
  assert.deepEqual(uncovered(ids, { public: cases('R1', 'R2'), regression: cases('R1') }), ['R2']);
  assert.deepEqual(uncovered(ids, { public: cases('R2'), regression: cases('R1', 'R2') }), ['R1']);
});
test('a mixed change takes the strictest class, and an unknown or empty change is forbidden', () => {
  const PROTECTED = ['task.md'];
  assert.equal(classify(['notes.md'], PROTECTED), 'docs');
  assert.equal(classify(['notes.md', 'guard.mjs'], PROTECTED), 'logic');
  assert.equal(classify(['guard.mjs', 'control/public.json'], PROTECTED), 'forbidden');
  assert.equal(classify(['notes.md', 'task.md'], PROTECTED), 'forbidden');
  assert.equal(classify(['package.json'], PROTECTED), 'forbidden');
  assert.equal(classify([], PROTECTED), 'forbidden');
});
