import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { blocked, lab } from './lab.mjs';

test('пошкоджений або вилучений доказ блокує випуск', t => {
  const { root, approved } = lab(t);
  const factory = approved();
  const { run, report } = factory.build();
  const folder = join(root, 'store/runs', run, 'attempt-1');
  factory.verify(report.sha256);
  appendFileSync(join(folder, 'candidate.mjs'), '\n');
  assert.throws(() => factory.verify(report.sha256), blocked('SHA_MISMATCH'));
  rmSync(join(folder, 'report.json'));
  assert.throws(() => factory.verify(report.sha256), blocked('NO_EVIDENCE'));
  assert.ok(existsSync(join(folder, 'candidate.mjs')));
});
