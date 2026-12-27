import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blocked, build, good, lab } from './lab.mjs';

test('випуск вимагає людського дозволу для того самого SHA', t => {
  const other = join(tmpdir(), `intake-other-${process.pid}.mjs`);
  t.after(() => rmSync(other, { force: true }));
  writeFileSync(other, readFileSync(good, 'utf8') + '\n');
  const { root, approved } = lab(t, { builder: build(good, other) });
  const factory = approved();
  const [a, b] = [factory.build().report.sha256, factory.build().report.sha256];
  assert.notEqual(a, b);
  assert.throws(() => factory.build(), blocked('REVIEW_QUEUE_FULL'));
  assert.throws(() => factory.release(a), blocked('NO_APPROVAL'));
  assert.throws(() => factory.approve(a, 'claude:haiku'), blocked('SELF_APPROVAL'));
  factory.approve(a, 'Тест');
  assert.throws(() => factory.release(b), blocked('NO_APPROVAL'));
  factory.release(a);
  factory.approve(b, 'Тест');
  factory.release(b);
  assert.equal(factory.rollback('Тест'), a);
  assert.equal(JSON.parse(readFileSync(join(root, 'product/current.json'))).sha256, a);
  appendFileSync(join(root, `product/intake-${b.slice(0, 12)}.mjs`), '\n');
  assert.throws(() => factory.rollback('Тест'), blocked('UNHEALTHY'));
});
