import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluate, holdoutCases, publicCases } from '../control/evaluate.mjs';
import { expected } from '../control/reference.mjs';
import { defect, good, lab, source } from './lab.mjs';

test('еталонна модель збігається з прикладами, які написано вручну', () => {
  for (const c of [...publicCases, ...holdoutCases]) assert.deepEqual(expected(c.messages), { replies: c.replies, requests: c.requests }, c.id);
});

test('кожен відомий дефект проходить публічні тести й блокується з очікуваної причини', () => {
  const wanted = { 'accepted-no-dedupe': ['holdout', 'R2'], 'no-dedupe': ['holdout', 'R2'], 'id-without-chat': ['holdout', 'R3'], 'same-text': ['holdout', 'R4'], 'memory-only': ['holdout', 'R2'], 'foreign-status': ['holdout', 'R7'], 'last-only': ['property', 'PROPERTY'] };
  for (const [name, [gate, requirement]] of Object.entries(wanted)) {
    const result = evaluate(defect(name));
    assert.equal(result.verdict, 'REJECTED', name);
    assert.equal(result.gates[1].passed, publicCases.length, name);
    assert.equal(result.gates.at(-1).name, gate, name);
    assert.ok(result.gates.at(-1).failed.includes(requirement), name);
  }
  assert.equal(evaluate(good).verdict, 'ACCEPTED');
});

test('дешева перевірка зупиняє дорожчі', t => {
  const file = join(lab(t).root, 'bad.mjs');
  writeFileSync(file, 'import "node:fs"; export const x = (');
  const { gates } = evaluate(file);
  assert.deepEqual(gates.map(g => g.name), ['static']);
  assert.deepEqual(gates[0].failed, ['SYNTAX', 'FORBIDDEN_WORD']);
});

test('збій середовища або відсутній holdout не дають ні приймання, ні відмови за правилом', () => {
  assert.equal(evaluate(join(source, 'missing.mjs')).verdict, 'NOT_EARNED');
  assert.equal(evaluate(good, { holdout: [] }).verdict, 'NOT_EARNED');
});
