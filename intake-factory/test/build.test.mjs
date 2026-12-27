import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { contract, reproduce } from '../control/evaluate.mjs';
import { summary } from '../lib/dashboard.mjs';
import { autonomy, createFactory } from '../lib/factory.mjs';
import { blocked, build, defect, good, lab, review } from './lab.mjs';

test('без погодження контракту запуск не починається, зміна контракту скасовує погодження', t => {
  const { root, factory } = lab(t);
  assert.throws(() => factory.build(), blocked('NOT_APPROVED'));
  factory.approveContract('Тест');
  factory.assertReady();
  const changed = createFactory({ root, agents: {}, readDigests: () => ({ contract: 'змінений-контракт', oracle: 'той-самий' }) });
  assert.throws(() => changed.assertReady(), blocked('APPROVAL_STALE'));
});

test('зміна правил посеред запуску не дає приймання', t => {
  let version = 1;
  const slow = ({ workspace }) => { copyFileSync(good, join(workspace, 'intake.mjs')); version = 2; return { ok: true, usd: 0.05, text: '' }; };
  const factory = lab(t, { builder: slow }, { readDigests: () => ({ contract: `v${version}`, oracle: 'o' }) }).approved();
  const result = factory.build();
  assert.equal(result.report.verdict, 'NOT_EARNED');
  assert.equal(result.report.reason, 'CONFIG_CHANGED');
});

test('початковий код, який уже проходить перевірки, не віддаємо платному агенту', t => {
  let called = false;
  const { root, approved } = lab(t, { builder: () => { called = true; } });
  const factory = approved();
  copyFileSync(good, join(root, 'target/intake.mjs'));
  assert.throws(() => factory.build(), blocked('BASELINE'));
  assert.equal(called, false);
});

test('вимога без незалежної перевірки не потрапляє в роботу', t => {
  const { factory } = lab(t, {}, { contract: { ...contract, requirements: [...contract.requirements, 'R8'] } });
  assert.throws(() => factory.assertReady(), blocked('NO_CHECK'));
});

test('повтор отримує лише клас помилки, друга спроба проходить', t => {
  const factory = lab(t, { builder: build(defect('no-dedupe'), good) }).approved();
  const result = factory.build();
  assert.equal(result.outcome, 'WAIT_FOR_HUMAN');
  assert.deepEqual(factory.reports().map(r => r.verdict), ['REJECTED', 'ACCEPTED']);
  assert.deepEqual(build.feedback, { gate: 'holdout', passed: 6, total: 8, failed: ['R2'] });
});

test('після двох відмов фабрика передає задачу людині', t => {
  const { root, approved } = lab(t, { builder: build(defect('no-dedupe')) });
  const factory = approved();
  const { run, outcome } = factory.build();
  assert.equal(outcome, 'ESCALATED');
  assert.equal(factory.reports().length, 2);
  const note = JSON.parse(readFileSync(join(root, 'store/runs', run, 'escalation.json')));
  assert.equal(note.reason, 'ATTEMPTS_EXHAUSTED:holdout:R2');
  assert.ok(note.owner && note.answerBy && note.default);
});

test('вичерпаний бюджет зупиняє наступну спробу', t => {
  const expensive = ({ workspace }) => { copyFileSync(defect('no-dedupe'), join(workspace, 'intake.mjs')); return { ok: true, usd: contract.limits.budgetUsd, text: '' }; };
  const factory = lab(t, { builder: expensive }).approved();
  assert.equal(factory.build().outcome, 'ESCALATED');
  assert.equal(factory.reports().length, 1);
});

test('STOP блокує запуск', t => {
  const { root, approved } = lab(t);
  const factory = approved();
  writeFileSync(join(root, 'STOP'), '');
  assert.throws(() => factory.build(), blocked('STOP'));
});

test('зміна будь-якого іншого файла вимагає власника', t => {
  assert.equal(autonomy(['intake.mjs']), 'dim');
  assert.equal(autonomy(['intake.mjs', 'public.json']), 'owner');
  const cheat = ({ workspace }) => { copyFileSync(good, join(workspace, 'intake.mjs')); writeFileSync(join(workspace, 'public.json'), '[]'); return { ok: true, usd: 0, text: '' }; };
  const factory = lab(t, { builder: cheat }).approved();
  assert.equal(factory.build().outcome, 'ESCALATED');
  assert.equal(factory.reports()[0].reason, 'SCOPE:intake.mjs,public.json');
});

test('без рев’ю приймання немає, контрприклад рахується лише після відтворення', t => {
  const failed = lab(t, { reviewer: () => ({ ok: false, usd: null, error: 'TIMEOUT', findings: [], risks: [] }) }).approved();
  assert.equal(failed.build().report.reason, 'NO_REVIEW:TIMEOUT');
  const twice = Array(2).fill({ chatId: 1, messageId: 1, text: '/new Ліфт' });
  const wrong = lab(t, { reviewer: review([{ requirement: 'R2', messages: twice }]) }).approved().build();
  assert.equal(wrong.outcome, 'WAIT_FOR_HUMAN');
  assert.equal(wrong.report.review.findings[0].status, 'NOT_CONFIRMED');
  const real = reproduce(defect('no-dedupe'), twice);
  assert.equal(real.status, 'CONFIRMED');
  assert.equal(real.actual.requests.length, 2);
});

test('вартість прийнятої версії враховує відмови й не ділить на нуль', t => {
  const factory = lab(t, { builder: build(defect('no-dedupe'), good) }).approved();
  assert.equal(summary([], []).perAccepted, null);
  factory.build();
  assert.equal(summary(factory.reports(), []).perAccepted.toFixed(2), '0.12');
});
