import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cases, evaluate, uncovered } from './control/evaluate.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const fixture = name => join(root, 'control', `${name}.mjs`);
const card = readFileSync(join(root, 'task-card-booking.md'), 'utf8');

test('known defect is rejected for the duplicate, before holdouts', () => {
  const result = evaluate(fixture('broken'), cases);
  assert.equal(result.verdict, 'REJECTED');
  assert.deepEqual(result.gates.map(({ name, passed, total }) => [name, passed, total]), [['public', 1, 2]]);
});
test('public green does not imply acceptance', () => {
  const result = evaluate(fixture('public-only'), cases);
  assert.equal(result.verdict, 'REJECTED');
  assert.deepEqual(result.gates.map(gate => gate.passed), [2, 2]);
  assert.equal(evaluate(fixture('public-only'), cases.filter(({ criterion }) => criterion !== 5)).verdict, 'ACCEPTED');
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
test('every criterion of the card has a case', () => {
  assert.deepEqual(uncovered(card, cases), []);
  assert.deepEqual(uncovered(card, cases.filter(({ criterion }) => criterion !== 4)), [4]);
  assert.notDeepEqual(uncovered('без критеріїв', cases), []);
});

// Замість моделі — підставний `claude` у PATH. Контролер і межі справжні.
function factory(context, agentScript) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-test-'));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ['control', 'target', 'factory.mjs', 'package.json', 'task-card-booking.md']) cpSync(join(root, name), join(dir, name), { recursive: true });
  cpSync(fixture('broken'), join(dir, 'target/book.mjs'));
  const bin = join(dir, 'bin');
  cpSync(join(dir, 'control'), bin, { recursive: true });
  writeFileSync(join(bin, 'package.json'), '{"type":"commonjs"}');
  const calls = join(dir, 'calls.txt');
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs'), number = (fs.existsSync(${JSON.stringify(calls)}) ? fs.readFileSync(${JSON.stringify(calls)}, 'utf8').length : 0) + 1;
fs.appendFileSync(${JSON.stringify(calls)}, 'x');
const use = name => fs.copyFileSync(${JSON.stringify(bin)} + '/' + name + '.mjs', 'book.mjs');
const input = fs.readFileSync(0, 'utf8');
${agentScript}
console.log(JSON.stringify({ is_error: false, result: 'done', total_cost_usd: 0.01, modelUsage: { fake: {} }, permission_denials: [] }));`);
  chmodSync(join(bin, 'claude'), 0o755);
  const go = (...args) => spawnSync(process.execPath, ['factory.mjs', ...args], { cwd: dir, encoding: 'utf8',
    env: { ...process.env, PATH: bin + delimiter + process.env.PATH } });
  return { dir, go, calls: () => existsSync(calls) ? readFileSync(calls, 'utf8').length : 0,
    target: () => readFileSync(join(dir, 'target/book.mjs'), 'utf8') };
}
const posix = { skip: process.platform === 'win32' && 'підставний claude потребує POSIX' };

test('agent does not start without a current human approval, or with STOP', posix, context => {
  const lab = factory(context, `use('fixed');`);
  assert.match(lab.go('run').stdout, /NOT_EARNED немає погодження/);
  lab.go('approve', 'Test');
  const path = join(lab.dir, 'task-card-booking.md');
  writeFileSync(path, card + '\n6. Нова вимога');
  assert.match(lab.go('run').stdout, /NOT_EARNED після погодження змінено: card/);
  writeFileSync(path, card);
  writeFileSync(join(lab.dir, 'STOP'), '');
  assert.match(lab.go('run').stdout, /NOT_EARNED є файл STOP/);
  assert.equal(lab.calls(), 0);
});
test('"done" from the agent changes nothing; two attempts, then a human', posix, context => {
  const lab = factory(context, '');
  lab.go('approve', 'Test');
  const result = lab.go('run');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Підсумок: NEEDS_HUMAN/);
  assert.equal(lab.calls(), 2);
  assert.equal(lab.target(), readFileSync(fixture('broken'), 'utf8'));
});
test('retry gets counts only; accepted candidate lands in target', posix, context => {
  const prompts = join(tmpdir(), `prompts-${process.pid}`);
  const lab = factory(context, `fs.appendFileSync(${JSON.stringify(prompts)}, input + '\\n---\\n'); use(number === 1 ? 'public-only' : 'fixed');`);
  context.after(() => rmSync(prompts, { force: true }));
  lab.go('approve', 'Test');
  const result = lab.go('run');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(lab.target(), readFileSync(fixture('fixed'), 'utf8'));
  const second = readFileSync(prompts, 'utf8').split('---')[1];
  assert.match(second, /REJECTED, public 2\/2 · holdout 2\/3/);
  assert.doesNotMatch(second, /пробіл|дефіс|\+380/);
  const series = join(lab.dir, 'runs/run', readdirSync(join(lab.dir, 'runs/run'))[0]);
  assert.match(readFileSync(join(series, 'index.html'), 'utf8'), /На прийняту версію: \$0\.0200/);
});
test('a change outside book.mjs is not accepted even with a correct fix', posix, context => {
  const lab = factory(context, `use('fixed'); fs.writeFileSync('public.test.mjs', '');`);
  lab.go('approve', 'Test');
  assert.match(lab.go('run').stdout, /Підсумок: NEEDS_HUMAN/);
});
test('agent workspace holds only target/', posix, context => {
  const lab = factory(context, `use(fs.readdirSync('.').sort().join() === 'book.mjs,public.test.mjs,task.md' ? 'fixed' : 'broken');`);
  lab.go('approve', 'Test');
  assert.equal(lab.go('run').status, 0);
});
test('chosen model reaches the agent; a flag instead of a name is refused', posix, context => {
  const lab = factory(context, `use(process.argv.at(-2) === '--model' && process.argv.at(-1) === 'opus' ? 'fixed' : 'broken');`);
  lab.go('approve', 'Test');
  assert.equal(lab.go('run', 'opus').status, 0);
  assert.notEqual(lab.go('run', '--add-dir').status, 0);
  assert.equal(lab.calls(), 1);
});
