import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boundaryGate, caseGates, changedPaths, evaluate, oracleProblem, structureGate } from '../lib/evaluate.mjs';

const one = (id, req = 'R1') => ({ id, req, input: id, expected: { decision: 'allow', rule: null } });
const SUITES = { public: [one('P1'), one('P2')], regression: [one('G1'), one('G2', 'R7')], holdout: [one('H1', 'R3')] };
const right = { decision: 'allow', rule: null };
// Stands in for the container: answers right, except for the listed inputs.
const answers = (wrong = []) => async inputs => inputs.map(input => wrong.includes(input) ? { decision: 'allow', rule: 'X' } : right);
const judge = (runner, suites = SUITES, interrupt = () => null) => evaluate({ gates: caseGates(suites, runner), interrupt });

test('all gates full gives ACCEPTED, and the release still waits for a human', async () => {
  const result = await judge(answers());
  assert.deepEqual([result.verdict, result.reason, result.release], ['ACCEPTED', 'ALL_GATES_FULL', 'WAIT_FOR_HUMAN']);
  assert.deepEqual(result.gates.map(gate => gate.name), ['public', 'regression', 'holdout']);
});
test('a failed regression case rejects with its ID, and no later gate runs', async () => {
  const result = await judge(answers(['G2']));
  assert.deepEqual([result.verdict, result.reason], ['REJECTED', 'GATE_REGRESSION']);
  assert.deepEqual(result.gates.map(({ name, passed, total, failed }) => ({ name, passed, total, failed })), [
    { name: 'public', passed: 2, total: 2, failed: [] },
    { name: 'regression', passed: 1, total: 2, failed: ['G2'] },
  ]);
});
test('a failed holdout case names the requirement, never the case', async () => {
  const result = await judge(answers(['H1']));
  assert.equal(result.reason, 'GATE_HOLDOUT');
  assert.deepEqual(result.gates.at(-1).failed, ['R3']);
  assert.doesNotMatch(JSON.stringify(result), /H1/);
});
test('an incomplete answer is not a verdict about the candidate', async () => {
  for (const runner of [async () => null, async () => [right]]) {
    const result = await judge(runner);
    assert.deepEqual([result.verdict, result.reason, result.gates.length], ['NOT_EARNED', 'CHECK_INCOMPLETE', 1]);
  }
});
test('a gate without cases cannot pass', async () => {
  const result = await judge(answers(), { ...SUITES, regression: [] });
  assert.deepEqual([result.verdict, result.reason], ['NOT_EARNED', 'CHECK_INCOMPLETE']);
});
test('a gate that blocks ends the run with its own reason, and every finished gate is recorded', async () => {
  const seen = [];
  const gates = [...caseGates({ public: SUITES.public }, answers()), { name: 'review', run: async () => ({ blocked: 'HOLDOUT_LEAK' }) }];
  const result = await evaluate({ gates, interrupt: () => null, onGate: gate => seen.push(gate.name) });
  assert.deepEqual([result.verdict, result.reason], ['BLOCKED', 'HOLDOUT_LEAK']);
  assert.deepEqual(seen, ['public']);
});
test('STOP before the first gate and after the last one gives NOT_EARNED', async () => {
  for (const calls of [0, 3]) {
    let asked = 0;
    const result = await judge(answers(), SUITES, () => asked++ >= calls ? 'STOP' : null);
    assert.deepEqual([result.verdict, result.reason, result.gates.length], ['NOT_EARNED', 'STOP', calls]);
  }
});
test('too few cases or a private oracle without the holdout file stop the run', () => {
  assert.equal(oracleProblem({ label: 'published', suites: { public: [one('P1')], regression: [one('G1')] } }), 'TOO_FEW_CASES');
  assert.equal(oracleProblem({ label: 'private', suites: { public: SUITES.public, regression: SUITES.regression } }), 'HOLDOUT_UNAVAILABLE');
  assert.equal(oracleProblem({ label: 'private', suites: SUITES }), null);
  assert.equal(oracleProblem({ label: 'published', suites: { public: SUITES.public, regression: SUITES.regression } }), null);
});

const product = { entry: 'guard.mjs', protected: ['task.md'], maxChangedFiles: 3 };
const folder = files => {
  const dir = mkdtempSync(join(tmpdir(), 'evaluate-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
};
const BASE = folder({ 'task.md': 'rules', 'guard.mjs': 'export const decide = 1;' });
const boundary = async (files, refused = []) => (await boundaryGate({ candidate: folder(files), base: BASE, product, refused }).run()).failed;

test('the boundary gate lets product files through and names every other change', async () => {
  const rules = { 'task.md': 'rules' };
  assert.deepEqual(await boundary({ ...rules, 'guard.mjs': 'new', 'words.mjs': 'new' }), []);
  assert.deepEqual(await boundary({ 'guard.mjs': 'new', 'task.md': 'easier rules' }), ['task.md']);
  assert.deepEqual(await boundary({ ...rules, 'guard.mjs': 'new', 'package.json': '{}' }), ['package.json']);
  assert.deepEqual(await boundary({ ...rules, 'guard.mjs': 'new' }, ['link.mjs']), ['link.mjs']);
  assert.deepEqual(await boundary({ ...rules, 'words.mjs': 'new' }), ['guard.mjs']);
  assert.deepEqual(await boundary({ ...rules, 'guard.mjs': '1', 'a.mjs': '1', 'b.mjs': '1', 'c.mjs': '1' }), ['a.mjs', 'b.mjs', 'c.mjs', 'guard.mjs']);
  assert.deepEqual(await boundary({ 'guard.mjs': 'new' }), ['task.md']);
});
test('a deleted file is a change too', () => {
  const before = folder({ 'guard.mjs': 'a', 'words.mjs': 'b' });
  assert.deepEqual(changedPaths(before, folder({ 'guard.mjs': 'a', 'notes.md': 'c' })).sort(), ['notes.md', 'words.mjs']);
});
test('a new text file is a possible change', async () => {
  assert.deepEqual(await boundary({ 'task.md': 'rules', 'guard.mjs': 'new', 'notes.md': 'text' }), []);
});
test('the structure gate prints the path of an import cycle', async () => {
  const link = (name, to) => ({ [`${name}.mjs`]: `import { x } from './${to}.mjs';\nexport const y = x;` });
  const failed = async files => (await structureGate(folder(files)).run()).failed;
  assert.deepEqual(await failed({ ...link('guard', 'words'), ...link('words', 'rules'), ...link('rules', 'words') }), ['words.mjs → rules.mjs → words.mjs']);
  assert.deepEqual(await failed({ ...link('guard', 'words'), ...link('other', 'words'), 'words.mjs': 'export const x = 1;' }), []);
});
test('the structure gate refuses a syntax error and an import from outside the candidate', async () => {
  const structure = async files => (await structureGate(folder(files)).run()).failed;
  assert.deepEqual(await structure({ 'guard.mjs': "import { a } from './a.mjs';\nexport const b = a;", 'a.mjs': 'export const a = 1;' }), []);
  assert.deepEqual(await structure({ 'guard.mjs': 'export const = 1;' }), ['guard.mjs']);
  for (const source of ['node:child_process', 'left-pad', '../control/fixed/guard.mjs', './missing.mjs']) {
    assert.deepEqual(await structure({ 'guard.mjs': `import x from '${source}';\nexport const b = x;` }), ['guard.mjs'], source);
  }
  for (const source of [
    "export const a = await import('node:fs');",
    "export const a = await import/**/('node:fs');",
    "import /* it's */ { readFileSync } from 'node:fs';\nexport const a = readFileSync;",
    "import/**/'node:fs';",
    "export { readFileSync } from 'node:fs';",
    "export * from 'node:fs';",
    "export const a = process.getBuiltinModule('node:fs');",
    "export const a = globalThis['pro' + 'cess'];",
  ]) assert.deepEqual(await structure({ 'guard.mjs': source }), ['guard.mjs'], source);
});
