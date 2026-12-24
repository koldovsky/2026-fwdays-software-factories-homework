import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cases, evaluate } from './control/evaluate.mjs';
import { prepare } from './control/accept.mjs';
import { saveReview, versions } from './control/store.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const fixture = name => join(root, `control/${name}.mjs`);
test('public green does not imply acceptance', () => {
  const result = evaluate(fixture('broken'), cases);
  assert.equal(result.verdict, 'REJECTED');
  assert.equal(result.gates[0].passed, 2);
  assert.equal(result.gates[1].passed, 23); // the nine cases with a repeated order fail
  assert.equal(result.gates[1].failures[0].title, 'повтор того самого замовлення');
});
test('accepted is not released', () => {
  const result = evaluate(fixture('fixed'), cases);
  assert.equal(result.verdict, 'ACCEPTED');
  assert.equal(result.release, 'WAIT_FOR_HUMAN');
});
test('no oracle, interrupted run or missing builder output cannot pass', () => {
  for (const suite of [[], cases.slice(0, 2), [null, null, null]]) assert.equal(evaluate(fixture('fixed'), suite).verdict, 'NOT_EARNED');
  assert.equal(evaluate(fixture('fixed'), cases, () => true).verdict, 'NOT_EARNED');
  assert.equal(evaluate(fixture('missing'), cases).verdict, 'NOT_EARNED');
});
test('cheap failure short-circuits holdouts', () => {
  const result = evaluate(fixture('fixed'), [['a', { orders: ['b'], errors: [] }], ...cases]);
  assert.equal(result.gates.length, 1);
  assert.equal(result.verdict, 'REJECTED');
});

test('each role is refused outside its limits', () => {
  const call = (hook, tool_name, tool_input) => spawnSync(process.execPath, [join(root, `.claude/hooks/${hook}.mjs`)], {
    input: JSON.stringify({ tool_name, tool_input }), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root }
  }).status;
  const read = file_path => ['Read', { file_path }];
  const bash = command => ['Bash', { command }];
  const refused = 2;
  for (const hook of ['only-target', 'read-target']) {
    assert.equal(call(hook, ...read('target/task.md')), 0);
    assert.equal(call(hook, ...read('control/cases.json')), refused);
    assert.equal(call(hook, ...read('target/../control/cases.json')), refused);
    assert.equal(call(hook, 'Edit', { file_path: 'target/task.md' }), refused);
  }
  assert.equal(call('only-target', 'Edit', { file_path: 'target/parse.mjs' }), 0);
  assert.equal(call('read-target', 'Edit', { file_path: 'target/parse.mjs' }), refused);
  assert.equal(call('dispatcher', ...bash('node factory.mjs check')), 0);
  assert.equal(call('dispatcher', ...bash('node factory.mjs accept')), refused);
  assert.equal(call('dispatcher', ...bash('cat control/cases.json')), refused);
  assert.equal(call('dispatcher', ...read('control/cases.json')), refused);
});

test('a decision is valid only for the checked code and requirement', context => {
  const folder = mkdtempSync(join(tmpdir(), 'factory-'));
  const home = process.cwd();
  context.after(() => { process.chdir(home); rmSync(folder, { recursive: true, force: true }); });
  process.chdir(folder);
  mkdirSync('target');
  copyFileSync(join(root, 'target/task.md'), 'target/task.md');
  copyFileSync(fixture('fixed'), 'target/parse.mjs');
  const report = verdict => {
    mkdirSync('runs/check/series', { recursive: true });
    writeFileSync('runs/check/series/1.json', JSON.stringify({ ...versions(), started: new Date().toISOString(), verdict, gates: [] }));
  };

  assert.match(prepare().refusal, /немає звіту/);
  report('REJECTED');
  assert.match(prepare().refusal, /REJECTED/);
  report('ACCEPTED');
  assert.match(prepare().refusal, /немає висновку reviewer/);
  saveReview('Review: no defect found');
  assert.equal(prepare().refusal, undefined);

  const task = readFileSync('target/task.md', 'utf8');
  writeFileSync('target/task.md', `${task}\nнова вимога\n`);
  assert.match(prepare().refusal, /змінили після перевірки/);
  writeFileSync('target/task.md', task);
  writeFileSync('target/parse.mjs', `${readFileSync('target/parse.mjs', 'utf8')}// інша версія\n`);
  assert.match(prepare().refusal, /немає звіту/);
});
