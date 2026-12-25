import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseContract, classify } from './contract.mjs';

const file = new URL('../contract.json', import.meta.url);
const base = () => JSON.parse(readFileSync(file, 'utf8'));
const parse = value => parseContract(JSON.stringify(value));

test('контракт фабрики коректний', () => assert.equal(parse(base()).version, 1));
test('нова перевірка додається лише даними', () => {
  const c = base();
  c.checks.size = { type: 'command', run: ['node', 'size.mjs'] };
  c.risk.high.checks.push('size');
  assert.ok(parse(c).risk.high.checks.includes('size'));
});
test('невідомий ключ відхилено на кожному рівні', () => {
  for (const spoil of [c => { c.extra = 1; }, c => { c.limits.hours = 1; }, c => { c.checks.spec.skip = true; }, c => { c.risk.low.skip = 1; }, c => { c.risk.none = c.risk.low; }]) {
    const c = base(); spoil(c);
    assert.throws(() => parse(c), /невідомий ключ/);
  }
});
test('неописана перевірка: повідомлення називає рівень і перевірку', () => {
  const c = base(); c.risk.high.checks.push('ghost');
  assert.throws(() => parse(c), /high.*ghost/);
});
test('некоректний ліміт відхилено', () => {
  for (const value of [0, -1, '2', null, 1.5]) {
    const c = base(); c.limits.attempts = value;
    assert.throws(() => parse(c), /limits\.attempts/);
  }
});
test('вищий рівень не може бути слабшим', () => {
  const c = base(); c.risk.high.checks = c.risk.high.checks.filter(name => name !== 'public');
  assert.throws(() => parse(c), /high.*public/);
});
test('базові гарантії не вимикаються', () => {
  for (const name of ['spec', 'hidden']) {
    const c = base();
    for (const level of Object.values(c.risk)) level.checks = level.checks.filter(x => x !== name);
    assert.throws(() => parse(c), /обов'язков/);
  }
  const c = base(); c.checks.hidden.secret = false;
  assert.throws(() => parse(c), /обов'язков/);
});
test('ризик визначають файли: діє найсуворіший', () => {
  const c = parse(base());
  assert.equal(classify(c, ['docs/a/b.md']), 'low');
  assert.equal(classify(c, ['src/util.mjs']), 'medium');
  assert.equal(classify(c, ['docs/a.md', 'src/decide.mjs']), 'high');
});
test('невідомий файл отримує найвищий ризик', () => {
  assert.equal(classify(parse(base()), ['docs/a.md', 'package.json']), 'high');
});
