// Принцип 4.5: дефект поза chunk() проходить модульні тести, його ловить наскрізна перевірка. Потрібен Docker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { verify } from './checker/pipeline.mjs';

const path = name => fileURLToPath(new URL(name, import.meta.url));

test('індексатор, що обрізає пробіли: модульний рівень зелений, наскрізний червоний', () => {
  const report = verify(path('defects/index-trims.mjs'));
  assert.deepEqual(report.layers.map(layer => [layer.name, layer.status]), [['unit', 'PASS'], ['end-to-end', 'FAIL']]);
  assert.equal(report.verdict, 'REJECTED');
  assert.match(report.reason, /текст з індексу не збігається/);
});

test('справний індексатор проходить обидва рівні з тим самим chunk()', () => {
  const good = verify(path('app/index.mjs'));
  assert.equal(good.verdict, 'PASSED');
  assert.equal(good.chunkSha256, verify(path('defects/index-trims.mjs')).chunkSha256);
});

test('індексатор, що не створив файл, не отримує PASSED', () => {
  const report = verify(path('checker/runner.mjs'));
  assert.equal(report.verdict, 'NOT_EARNED');
});
