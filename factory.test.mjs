import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { cases, evaluate, PUBLIC } from './control/evaluate.mjs';

const fixture = name => fileURLToPath(new URL(`control/${name}.mjs`, import.meta.url));
const valid = cases.filter(([, expected]) => Array.isArray(expected));
test('public green does not imply acceptance', () => {
  const easy = [...valid.slice(0, 2), ['x', ['x']], ...valid.slice(2)];
  const result = evaluate(fixture('broken'), easy);
  assert.equal(result.verdict, 'REJECTED');
  assert.equal(result.gates[0].passed, PUBLIC);
  assert.equal(result.gates[1].passed, 0);
});
test('parser without the unclosed quote check is rejected only for that reason', () => {
  assert.equal(evaluate(fixture('unguarded'), valid).verdict, 'ACCEPTED');
  const result = evaluate(fixture('unguarded'), cases);
  assert.equal(result.verdict, 'REJECTED');
  assert.equal(result.gates[0].passed, PUBLIC - 1);
});
test('wrong position or error type is rejected', () => {
  const wrong = (error) => [...cases.slice(0, 2), ['7,"Київ', { error }], ...cases.slice(3)];
  for (const error of ['SyntaxError: Незакриті лапки: позиція 2', 'Error: Незакриті лапки: позиція 3']) {
    assert.equal(evaluate(fixture('fixed'), wrong(error)).verdict, 'REJECTED');
  }
});
test('accepted is not released', () => {
  const result = evaluate(fixture('fixed'), cases);
  assert.equal(result.verdict, 'ACCEPTED');
  assert.equal(result.release, 'WAIT_FOR_HUMAN');
});
test('no oracle, interrupted run or missing builder output cannot pass', () => {
  for (const suite of [[], cases.slice(0, PUBLIC), [null, null, null, null]]) assert.equal(evaluate(fixture('fixed'), suite).verdict, 'NOT_EARNED');
  assert.equal(evaluate(fixture('fixed'), cases, () => true).verdict, 'NOT_EARNED');
  assert.equal(evaluate(fixture('missing'), cases).verdict, 'NOT_EARNED');
});
test('cheap failure short-circuits holdouts', () => {
  const result = evaluate(fixture('fixed'), [['a', ['b']], ...cases]);
  assert.equal(result.gates.length, 1);
  assert.equal(result.verdict, 'REJECTED');
});
const defect = name => fileURLToPath(new URL(`evidence/defects/${name}.mjs`, import.meta.url));
test('constant position passes the public suite and fails the holdout', () => {
  const result = evaluate(defect('constant-position'), cases);
  assert.equal(result.verdict, 'REJECTED');
  assert.equal(result.gates[0].passed, PUBLIC);
  assert.equal(result.gates[1].passed, result.gates[1].total - 2);
});
test('position counted in code points fails only the emoji case', () => {
  const emoji = cases.filter(([line]) => /\p{Extended_Pictographic}/u.test(line));
  assert.equal(emoji.length, 1);
  const rest = cases.filter(test => !emoji.includes(test));
  assert.equal(evaluate(defect('code-point-position'), rest).verdict, 'ACCEPTED');
  const result = evaluate(defect('code-point-position'), cases);
  assert.equal(result.verdict, 'REJECTED');
  assert.equal(result.gates[0].passed, PUBLIC);
  assert.equal(result.gates[1].passed, result.gates[1].total - 1);
});
test('silent unclosed quote is rejected before the holdout', () => {
  const result = evaluate(defect('silent-unclosed'), cases);
  assert.equal(result.verdict, 'REJECTED');
  assert.equal(result.gates.length, 1);
});
