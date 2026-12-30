import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approvalValid, requirementDigest } from '../lib/admit.mjs';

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
