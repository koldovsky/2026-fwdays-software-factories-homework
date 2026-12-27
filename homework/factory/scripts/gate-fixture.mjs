// For the gate tests: a temporary git repository with a story, a change, and stand-ins for the checks and Codex.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { beforeEach } from 'node:test';
import { FACTORY, WORKSPACE } from '../hooks/test-workspace.mjs';

export const put = (path, text) => {
  mkdirSync(dirname(join(WORKSPACE, path)), { recursive: true });
  writeFileSync(join(WORKSPACE, path), typeof text === 'string' ? text : JSON.stringify(text));
};
export const get = (path) => readFileSync(join(WORKSPACE, path), 'utf8');
export const sha = (text) => createHash('sha256').update(text).digest('hex');
export const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd: WORKSPACE, encoding: 'utf8' });
export const gate = (...args) => {
  const r = spawnSync(process.execPath, [join(FACTORY, 'scripts', 'gate.mjs'), ...args], { cwd: WORKSPACE, encoding: 'utf8' });
  return { status: r.status, text: r.stdout + r.stderr };
};

// Stand-ins for the checks and for Codex. plan.json says how they behave.
put('fake.mjs', `import { readFileSync, writeFileSync } from 'node:fs';
export const plan = JSON.parse(readFileSync('../plan.json', 'utf8'));
const name = process.argv[2];
if (name === 'unit') writeFileSync('report.json', JSON.stringify({ testResults: [{ name: 'a.spec.ts', status: 'passed', assertionResults: plan.tests.map((title) => ({ title, status: 'passed' })) }] }));
if (plan.touch === name) writeFileSync('src/late.ts', 'x');
process.exit(plan.fail === name ? 1 : 0);`);
put('bin/codex.mjs', `import { readFileSync, writeFileSync } from 'node:fs';
export const plan = JSON.parse(readFileSync('plan.json', 'utf8'));
writeFileSync('prompt.txt', process.argv.slice(2).join(' ') + '\\n' + readFileSync(0, 'utf8'));
if (plan.codexError) { console.error(plan.codexError); process.exit(1); }
writeFileSync(process.argv[process.argv.indexOf('-o') + 1], plan.review);`);
put('bin/codex.cmd', '@node "%~dp0codex.mjs" %*\r\n');
put('bin/codex', '#!/bin/sh\nexec node "$(dirname "$0")/codex.mjs" "$@"\n');
chmodSync(join(WORKSPACE, 'bin', 'codex'), 0o755);
process.env.PATH = `${join(WORKSPACE, 'bin')}${delimiter}${process.env.PATH}`;
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test' });

const command = (name) => `node ../fake.mjs ${name}`;
put('factory/checks.json', { eslint: { command: command('eslint') }, typecheck: { command: command('types') }, 'unit-tests': { command: command('unit'), report: 'report.json' }, build: { command: command('build') } });
put('.gitignore', 'node_modules/\nreports/\nstryker.json\nnpx-args.txt\nfactory/logs/mutation-state/\nplan.json\nprompt.txt\nreport.json\nbin/\nfake.mjs\nfactory/logs/attempts/\n');
put('alerts-statistic/src/old.ts', 'old\n');
git('init', '-q', '-b', 'homework');
git('config', 'core.autocrlf', 'false');
git('add', '.');
git('commit', '-q', '-m', 'base');
export const BASE = git('rev-parse', 'HEAD').trim();

export const STORY = 'US-001: Count alerts\n- US-001-AC1: shows a count\n';
export const plan = (values = {}) => put('plan.json', { tests: ['US-001-AC1 shows a count'], review: 'OBJECTIONS: 0\n', ...values });
export const approve = (hash = sha(STORY)) => put('factory/stories/approvals.md', `| Date | Story | SHA-256 | Words |\n| --- | --- | --- | --- |\n| 2026-12-25 | US-001 | ${hash} | yes |\n`);
export const hash = () => /change hash: ([0-9a-f]{64})/.exec(gate('hash').text)[1];
export const trace = () => put('factory/logs/traceability.md', `change ${hash().slice(0, 12)}`);
export const SEND = ['handoff', 'US-001', '--summary', 'Adds a count'];

beforeEach(() => {
  git('reset', '-q', '--hard', BASE);
  git('clean', '-fdq');
  for (const f of ['gates', 'reviews']) rmSync(join(FACTORY, f), { recursive: true, force: true });
  plan();
  put('factory/stories/US-001.md', STORY);
  approve();
  put('alerts-statistic/src/count.ts', 'export const count = 1;\n');
  put('alerts-statistic/src/count.spec.ts', "it('US-001-AC1 shows a count')\n");
  put('factory/logs/tdd.md', 'US-001-AC1 red');
  trace();
});
export const reviewed = () => {
  assert.equal(gate('pre-review', 'US-001').status, 0);
  assert.equal(gate('review', 'US-001').status, 0);
};
export const sent = () => {
  reviewed();
  const r = gate(...SEND);
  assert.equal(r.status, 0, r.text);
  const name = readdirSync(join(FACTORY, 'handoff', 'requests')).sort().at(-1);
  return JSON.parse(get(`factory/handoff/requests/${name}`));
};
export const reply = (request, values = {}) =>
  put(`factory/handoff/answers/${request.id}.json`, {
    schemaVersion: 1, requestId: request.id, storySha256: request.story.sha256, changeSha256: request.change.sha256, verdict: 'PASS', reviewer: 'r', model: null, answeredAt: '2026-12-25T18:32:00+02:00', comments: [], ...values,
  });
export const COMMENT = { id: 'C1', file: 'a.ts', line: 1, problem: 'Wrong total.', reproduce: 'Run it.' };

export { FACTORY, WORKSPACE };
