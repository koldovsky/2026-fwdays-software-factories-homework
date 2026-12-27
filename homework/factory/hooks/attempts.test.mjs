// Run from homework/ with: node --test "factory/**/*.test.mjs"
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FACTORY, WORKSPACE, run } from './test-workspace.mjs';

// Stands in for the real tools: prints text, writes a Vitest JSON report and exits as told by plan.json.
mkdirSync(join(WORKSPACE, 'alerts-statistic'));
mkdirSync(join(FACTORY, 'stories'));
writeFileSync(
  join(WORKSPACE, 'fake.mjs'),
  `import { readFileSync, writeFileSync } from 'node:fs';
const plan = JSON.parse(readFileSync('../plan.json', 'utf8'));
if (plan.report) writeFileSync('report.json', JSON.stringify(plan.report));
console.log(plan.output ?? '');
process.exit(plan.exit);`,
);
for (const story of ['US-001', 'US-002']) writeFileSync(join(FACTORY, 'stories', `${story}.md`), story);
const command = 'node ../fake.mjs';
writeFileSync(
  join(FACTORY, 'checks.json'),
  JSON.stringify({ 'unit-tests': { command, report: 'report.json' }, eslint: { command }, build: { command } }),
);

const attempts = (...args) => run('attempts.mjs', args);
const check = (plan, name = 'eslint', story = 'US-001') => {
  writeFileSync(join(WORKSPACE, 'plan.json'), JSON.stringify(plan));
  return attempts('run', story, name);
};
// tests: { name: 'passed' | 'failed' | 'skipped' }. A message means that the file itself could not run.
const unit = (tests, message) => {
  const assertionResults = Object.entries(tests).map(([title, status]) => ({
    ancestorTitles: ['Suite'],
    title,
    status,
    failureMessages: status === 'failed' ? ['expected 1 to be 2'] : [],
  }));
  const failed = Boolean(message) || Object.values(tests).includes('failed');
  const name = join(WORKSPACE, 'alerts-statistic', 'a.spec.ts');
  const report = { testResults: [{ name, status: failed ? 'failed' : 'passed', message, assertionResults }] };
  return check({ exit: failed ? 1 : 0, report }, 'unit-tests');
};
const answer = (round, verdict, story = 'US-001') => {
  const id = `${story}_r${round}_3f9a1c2b7d4e`;
  mkdirSync(join(FACTORY, 'handoff', 'answers'), { recursive: true });
  writeFileSync(join(FACTORY, 'handoff', 'answers', `${id}.json`), JSON.stringify({ requestId: id, verdict }));
};
const limit = () =>
  run('attempt-limit.mjs', [], { agent_type: 'fe-maker', tool_name: 'Bash', tool_input: { command: 'ls' } });
const status = () => attempts('status').stdout;
const failures = () => readFileSync(join(FACTORY, 'logs', 'failures.md'), 'utf8');

test('five failures of one check stop the role and are recorded', () => {
  for (let i = 1; i <= 4; i++)
    assert.match(check({ exit: 1, output: 'bad | code' }).stdout, new RegExp(`attempt ${i} of 5: US-001 eslint`));
  assert.equal(limit().status, 0);
  assert.match(check({ exit: 1 }).stdout, /LIMIT REACHED: US-001 eslint/);
  const blocked = limit();
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /US-001 eslint \(5\)/);
  assert.equal(check({ exit: 0 }).status, 64, 'no more checks once the limit is reached');
  assert.equal(failures().split('\n').filter((l) => l.includes('US-001 eslint')).length, 5);
  assert.ok(failures().includes('bad \\| code'));
});

test('checks and stories have separate counts', () => {
  for (let i = 0; i < 4; i++) check({ exit: 1 });
  check({ exit: 1 }, 'build');
  check({ exit: 1 }, 'eslint', 'US-002');
  assert.equal(limit().status, 0);
  assert.equal(status(), '4 of 5: US-001 eslint\n1 of 5: US-001 build\n1 of 5: US-002 eslint\n');
});

test('a pass sets the count back to zero', () => {
  for (let i = 0; i < 4; i++) check({ exit: 1 });
  assert.equal(check({ exit: 0 }).status, 0);
  assert.match(status(), /^No failed attempts/);
  assert.match(check({ exit: 1 }).stdout, /attempt 1 of 5/);
});

test('the first failure of a new test is its red run', () => {
  assert.match(unit({ new: 'failed' }).stdout, /red run, not counted: alerts-statistic\/a.spec.ts > Suite > new/);
  assert.match(status(), /^No failed attempts/);
  assert.match(unit({ new: 'failed' }).stdout, /attempt 1 of 5: alerts-statistic\/a.spec.ts > Suite > new/);
});

test('a test that passed before counts from its first failure', () => {
  unit({ old: 'passed' });
  assert.match(unit({ old: 'failed' }).stdout, /attempt 1 of 5/);
});

test('each unit test has its own count', () => {
  unit({ a: 'failed', b: 'failed' });
  for (let i = 0; i < 4; i++) unit({ a: 'failed', b: i % 2 ? 'failed' : 'passed' });
  assert.equal(limit().status, 0);
  assert.match(unit({ a: 'failed', b: 'passed' }).stdout, /LIMIT REACHED: alerts-statistic\/a.spec.ts > Suite > a\./);
});

test('skipping a failing test does not clear its count', () => {
  unit({ a: 'failed', b: 'passed' });
  unit({ a: 'failed', b: 'passed' });
  unit({ a: 'skipped', b: 'passed' });
  assert.match(status(), /1 of 5: .* > a/);
});

test('a test file that cannot run counts at once', () => {
  assert.match(unit({}, 'SyntaxError').stdout, /attempt 1 of 5: alerts-statistic\/a.spec.ts \(the file could not run\)/);
  unit({ a: 'passed' });
  assert.match(status(), /^No failed attempts/);
});

test('a test run without a fresh report is a failure', () => {
  unit({ a: 'passed' });
  const stale = check({ exit: 0 }, 'unit-tests');
  assert.equal(stale.status, 1);
  assert.match(stale.stdout, /attempt 1 of 5: US-001 unit-tests/);
});

test('the failure log leaves out where the workspace is', () => {
  const file = join(WORKSPACE, 'alerts-statistic', 'a.ts');
  check({ exit: 1, output: `${file} is wrong\n${file.replaceAll('\\', '/')} too` });
  assert.ok(failures().includes('a.ts is wrong'));
  assert.ok(!failures().replaceAll('\\\\', '/').includes(WORKSPACE.replaceAll('\\', '/')));
});

test('environment failures are recorded but not counted', () => {
  const result = check({ exit: 1, output: 'Error: listen EADDRINUSE: address already in use :::4200' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /environment failure, not counted/);
  assert.match(status(), /^No failed attempts/);
  assert.match(failures(), /not counted \(environment\).*EADDRINUSE/);
});

test('five external FAILs of one story stop the role', () => {
  for (let i = 1; i <= 4; i++) answer(i, 'FAIL');
  answer(9, 'PASS');
  answer(1, 'FAIL', 'US-002');
  assert.equal(limit().status, 0);
  answer(5, 'FAIL');
  assert.match(limit().stderr, /US-001 external review \(5\)/);
});

test('a reset needs an answer, frees the role and is recorded', () => {
  assert.equal(attempts('reset', '--answer', 'go on').status, 64, 'nothing to reset yet');
  for (let i = 0; i < 5; i++) check({ exit: 1 });
  for (let i = 1; i <= 5; i++) answer(i, 'FAIL');
  assert.equal(attempts('reset').status, 64);
  assert.equal(limit().status, 2);
  assert.equal(attempts('reset', '--answer', 'Try once more').status, 0);
  assert.equal(limit().status, 0);
  assert.match(failures(), /US-001 eslint \| reset by the human \| - \| Try once more/);
  answer(6, 'FAIL');
  assert.equal(status(), '1 of 5: US-001 external review\n');
});

test('a damaged count stops the role', () => {
  mkdirSync(join(FACTORY, 'logs', 'attempts'), { recursive: true });
  writeFileSync(join(FACTORY, 'logs', 'attempts', 'state.json'), '{');
  assert.equal(limit().status, 2);
  assert.notEqual(check({ exit: 0 }).status, 0);
});

test('unusable check requests are refused and not counted', () => {
  const requests = [
    ['US-009', 'eslint'],
    ['US-001', 'nope'],
    ['US-001', 'typecheck'],
    ['US-001', 'eslint', '--', 'src/a.ts'],
    ['US-001', 'unit-tests', '--', 'a & whoami'],
  ];
  for (const args of requests) assert.equal(attempts('run', ...args).status, 64, args.join(' '));
  assert.ok(!existsSync(join(FACTORY, 'logs')));
});
