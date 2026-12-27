// Run from homework/ with: node --test "factory/**/*.test.mjs"
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, test } from 'node:test';
import { FACTORY, WORKSPACE, get, git, put } from './gate-fixture.mjs';

// Stands in for "npx --no -- stryker run": notes its arguments and writes the report from stryker.json.
put('bin/npx.mjs', `import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
writeFileSync('../npx-args.txt', process.argv.slice(2).join(' '));
if (existsSync('../stryker.json')) { mkdirSync('reports', { recursive: true }); writeFileSync('reports/mutation.json', readFileSync('../stryker.json')); }
else { console.error('ERROR broken'); process.exit(1); }`);
put('bin/npx.cmd', '@node "%~dp0npx.mjs" %*\r\n');
put('bin/npx', '#!/bin/sh\nexec node "$(dirname "$0")/npx.mjs" "$@"\n');
chmodSync(join(WORKSPACE, 'bin', 'npx'), 0o755);
const typescript = resolve(import.meta.dirname, '../../alerts-statistic/node_modules/typescript');
put('alerts-statistic/node_modules/typescript/index.js', `module.exports = require(${JSON.stringify(typescript)});`);
put('alerts-statistic/node_modules/typescript/package.json', { name: 'typescript', main: 'index.js' });

const mutation = (...args) => {
  rmSync(join(WORKSPACE, 'npx-args.txt'), { force: true });
  const r = spawnSync(process.execPath, [join(FACTORY, 'scripts', 'mutation.mjs'), 'US-001', ...args], { cwd: WORKSPACE, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return existsSync(join(WORKSPACE, 'npx-args.txt')) ? /--mutate (\S+)/.exec(get('npx-args.txt'))[1].replaceAll('"', '').split(',') : null;
};
const mutant = (line, status, extra = {}) => ({ id: `${line}`, mutatorName: 'EqualityOperator', replacement: `r${line}`, status, location: { start: { line, column: 10 }, end: { line, column: 15 } }, ...extra });
const report = (...mutants) =>
  put('stryker.json', { files: { 'src/count.ts': { mutants } }, testFiles: { 'spec.js': { tests: [{ id: '7', name: 'US-001-AC1 guards the limit' }] } } });
const log = () => get('factory/logs/mutation.md');

const OLD = `export function a(x: number) {
  if (x > 1) {
    return x;
  }
  return 0;
}
export const b = [1, 2]
  .filter((x) => x > 1)
  .map((x) => x * 2);
export const c = 3;
`;
beforeEach(() => {
  put('alerts-statistic/src/old.ts', OLD);
  git('add', '-f', 'alerts-statistic/src/old.ts');
  git('commit', '-q', '-m', 'old code');
  rmSync(join(WORKSPACE, 'stryker.json'), { force: true });
});

test('a new file is mutated completely', () => {
  report(mutant(1, 'Killed'));
  assert.deepEqual(mutation(), ['src/count.ts']);
});

test('in an existing file only the changed statements are mutated', () => {
  rmSync(join(WORKSPACE, 'alerts-statistic/src/count.ts'));
  report();
  put('alerts-statistic/src/old.ts', OLD.replace('return x;', 'return x + 1;'));
  assert.deepEqual(mutation(), ['src/old.ts:3-3']);
  put('alerts-statistic/src/old.ts', OLD.replace('x > 1);', 'x > 1)').replace('.filter((x) => x > 1)', '.filter((x) => x > 0)'));
  assert.deepEqual(mutation(), ['src/old.ts:7-9'], 'the whole statement around a changed line');
  put('alerts-statistic/src/old.ts', OLD.replace('return x;', 'return x + 1;').replace('c = 3', 'c = 4'));
  assert.deepEqual(mutation(), ['src/old.ts:3-3', 'src/old.ts:10-10']);
  put('alerts-statistic/src/old.ts', OLD.replace('x > 1) {', 'x > 2) {'));
  assert.deepEqual(mutation(), ['src/old.ts:2-4'], 'a changed condition brings its whole if');
});

test('files without a changed line of code are left out', () => {
  rmSync(join(WORKSPACE, 'alerts-statistic/src/count.ts'));
  put('alerts-statistic/src/old.ts', OLD.replace('export const c = 3;\n', ''));
  assert.equal(mutation(), null);
  assert.match(log(), /not run/);
});

test('after new tests only the survivors are checked again', () => {
  report(mutant(1, 'Killed'), mutant(2, 'Survived'), mutant(3, 'NoCoverage'));
  mutation();
  assert.match(log(), /33\.3% \(1 of 3/);
  put('alerts-statistic/src/count.spec.ts', "it('US-001-AC1 shows a count')\nit('US-001-AC1 guards the limit')\n");
  report(mutant(2, 'Killed', { killedBy: ['7'] }), mutant(3, 'Survived'), mutant(9, 'Survived'));
  assert.deepEqual(mutation(), ['src/count.ts:2:9-2:14', 'src/count.ts:3:9-3:14']);
  const last = log().slice(log().lastIndexOf('## US-001'));
  assert.match(last, /Recheck of 2 survivors/);
  assert.match(last, /66\.7% \(2 of 3/, 'the score counts the mutants caught before');
  assert.match(last, /count\.ts:2 \|.*US-001-AC1 guards the limit/);
  assert.match(last, /count\.ts:3 \|/);
  assert.match(last, /alerts-statistic\/src\/count\.spec\.ts/, 'names the changed test files');
  report(mutant(3, 'Killed', { killedBy: ['7'] }));
  assert.deepEqual(mutation(), ['src/count.ts:3:9-3:14']);
  assert.match(log(), /100\.0% \(3 of 3/);
  assert.equal(mutation(), null, 'nothing is left to check');
  assert.deepEqual(mutation('--full'), ['src/count.ts']);
});

test('a timeout is shown, and is no proof in a recheck', () => {
  report(mutant(1, 'Killed'), mutant(2, 'Survived'), mutant(3, 'Timeout'));
  mutation();
  assert.match(get('npx-args.txt'), /--timeoutMS 15000 --timeoutFactor 4/);
  assert.match(log(), /66\.7% \(2 of 3/);
  assert.match(log(), /Stopped by the time limit:\*\* alerts-statistic\/src\/count\.ts:3/);
  report(mutant(2, 'Timeout'));
  mutation();
  const last = log().slice(log().lastIndexOf('## US-001'));
  assert.match(last, /66\.7% \(2 of 3/);
  assert.doesNotMatch(last, /Caught now/);
  assert.match(last, /count\.ts:2 \|.*\| Timeout \|/);
});

test('changed code or a new base commit needs a full run', () => {
  report(mutant(1, 'Killed'), mutant(2, 'Survived'));
  mutation();
  put('alerts-statistic/src/count.ts', 'export const count = 2;\n');
  assert.deepEqual(mutation(), ['src/count.ts']);
  git('commit', '-q', '--allow-empty', '-m', 'other');
  assert.deepEqual(mutation(), ['src/count.ts']);
});

test('a run that fails is recorded and does not hide the last result', () => {
  report(mutant(1, 'Killed'), mutant(2, 'Survived'));
  mutation();
  rmSync(join(WORKSPACE, 'stryker.json'));
  mutation();
  assert.match(log(), /could not run/);
  report(mutant(2, 'Killed', { killedBy: ['7'] }));
  assert.deepEqual(mutation(), ['src/count.ts:2:9-2:14']);
});
