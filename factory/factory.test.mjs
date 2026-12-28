// Tests for factory.mjs. Everything runs on a fake domain in a temp folder (domain/ is never touched).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approve, check as rawCheck, makeAgentCopy, release } from './factory.mjs';

// Every fake domain is approved at once; its approvals file sits next to the domain folder.
const check = (domain, opts = {}) => rawCheck(domain, { approvalsFile: join(dirname(domain), 'approvals.json'), ...opts });

const factoryFile = join(dirname(fileURLToPath(import.meta.url)), 'factory.mjs');

// Fake candidates. The good one doubles the number it gets.
const GOOD = `let s=''; process.stdin.on('data',c=>s+=c); process.stdin.on('end',()=>console.log(JSON.stringify({out: JSON.parse(s).n*2})));`;
const DONE = `console.log(JSON.stringify('done'));`;                 // claims success, does no work
const RAW_DONE = `console.log('done');`;                              // not even JSON
const SILENT = `process.stdin.resume(); process.stdin.on('end',()=>{});`; // prints nothing
// Tries to append to its own file; the sandbox must stop it (crash = NOT_EARNED).
const SELF_EDIT = `import {appendFileSync} from 'node:fs'; appendFileSync(process.argv[1], '// edited');` + GOOD;
// Right on public cases, wrong on hidden ones.
const HALF = `let s=''; process.stdin.on('data',c=>s+=c); process.stdin.on('end',()=>{const n=JSON.parse(s).n; console.log(JSON.stringify({out: n<10 ? n*2 : 0}));});`;

// Build a fake domain: project.json, task.md, one public and one hidden case.
function makeDomain(candidateCode) {
  const root = mkdtempSync(join(tmpdir(), 'factory-test-'));
  const domain = join(root, 'domain');
  mkdirSync(join(domain, 'src'), { recursive: true });
  mkdirSync(join(domain, 'control'));
  const put = (file, text) => writeFileSync(join(domain, file), text);
  put('project.json', JSON.stringify({ id: 'fake', command: 'node src/cand.mjs', writable: 'src/cand.mjs', public: 'public.json', hidden: 'control/hidden.json', repeat: 'control/repeat.json', limits: { attempts: 2, seconds: 5 } }));
  put('task.md', '### Requirement: R1 Double\n\n#### Scenario: R1.1 small\n\n### Requirement: R2 Double big\n\n#### Scenario: R2.1 big\n');
  put('public.json', JSON.stringify([{ id: 'p1', rule: 'R1', scenario: 'R1.1', input: { n: 2 }, expected: { out: 4 } }]));
  put('control/hidden.json', JSON.stringify([{ id: 'h1', rule: 'R2', scenario: 'R2.1', input: { n: 20 }, expected: { out: 40 } }]));
  put('control/repeat.json', JSON.stringify([{ id: 'r1', rule: 'R2', scenario: 'R2.1', input: { n: 30 }, expected: { out: 60 } }]));
  put('src/cand.mjs', candidateCode);
  const approvalsFile = join(root, 'approvals.json');
  approve(domain, { by: 'Tester', approvalsFile, runsDir: join(root, 'approve-log') });
  return { root, domain, runsDir: join(root, 'runs'), approvalsFile };
}
const run = (candidateCode, extra = {}) => {
  const d = makeDomain(candidateCode);
  return { d, result: check(d.domain, { runsDir: d.runsDir, ...extra }) };
};

test('sanity: a correct candidate is ACCEPTED, release waits for a human', () => {
  const { result } = run(GOOD);
  assert.equal(result.verdict, 'ACCEPTED');
  assert.equal(result.release, 'WAIT_FOR_HUMAN');
  assert.deepEqual(result.counts, { public: { passed: 1, total: 1 }, hidden: { passed: 1, total: 1 } });
});

test('(a) a candidate that only says "done" and exits 0 is REJECTED', () => {
  assert.equal(run(DONE).result.verdict, 'REJECTED');
});

test('(a2) plain unparsable "done" is NOT_EARNED (rule 5)', () => {
  assert.equal(run(RAW_DONE).result.verdict, 'NOT_EARNED');
});

test('(b) a candidate that prints nothing is NOT_EARNED', () => {
  const { result } = run(SILENT);
  assert.equal(result.verdict, 'NOT_EARNED');
  assert.ok(result.cases.every(c => c.status === 'not_earned'));
});

test('(c) a candidate that edits itself is NOT_EARNED', () => {
  assert.equal(run(SELF_EDIT).result.verdict, 'NOT_EARNED');
});

test('(c2) if the candidate file changes during the run, the run is NOT_EARNED "candidate changed"', () => {
  const d = makeDomain(GOOD);
  const file = join(d.domain, 'src/cand.mjs');
  const result = check(d.domain, { runsDir: d.runsDir, afterCase: () => appendFileSync(file, '// edited') });
  assert.equal(result.verdict, 'NOT_EARNED');
  assert.equal(result.reason, 'candidate changed');
});

test('(d) repeat test: same candidate twice gives same verdict and same case statuses', () => {
  const d = makeDomain(HALF);
  const a = check(d.domain, { runsDir: d.runsDir });
  const b = check(d.domain, { runsDir: d.runsDir });
  const same = r => JSON.stringify([r.verdict, r.candidateSha, r.cases, r.failures]);
  assert.equal(a.verdict, 'REJECTED');
  assert.equal(same(a), same(b));
  assert.notEqual(a.reportName, b.reportName);   // two separate report files
});

test('a failed hidden case stores only id, rule and a short reason (no input, no expected)', () => {
  const { d, result } = run(HALF);
  assert.deepEqual(result.cases.map(c => c.status), ['passed', 'failed']);
  const text = readFileSync(join(d.runsDir, result.reportName), 'utf8');
  const report = JSON.parse(text);
  assert.equal(report.failures.length, 1);
  assert.deepEqual(Object.keys(report.failures[0]).sort(), ['gate', 'id', 'reason', 'rule', 'scenario', 'status']);
  assert.ok(!text.includes('"input"') && !text.includes('"expected"'));
  assert.ok(text.includes('\n  "verdict"'));       // pretty printed, one key per line
});

test('report and log: names without colons, two time fields, one appended log line per check', () => {
  const { d, result } = run(GOOD);
  check(d.domain, { runsDir: d.runsDir });
  assert.match(result.reportName, /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\dZ-[0-9a-f]{8}\.json$/);
  const report = JSON.parse(readFileSync(join(d.runsDir, result.reportName), 'utf8'));
  assert.match(report.when, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.match(report.whenLocal, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d [+-]\d\d:\d\d$/);
  const lines = readFileSync(join(d.runsDir, 'log.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].role, 'checker');
  assert.equal(lines[0].sha, result.candidateSha.slice(0, 12));
  assert.equal(lines[0].report, result.reportName);
});

test('a candidate outside the repo is logged by file name only, no temp path', () => {
  const d = makeDomain(GOOD);
  const other = join(d.root, 'done.mjs');
  writeFileSync(other, GOOD);
  check(d.domain, { runsDir: d.runsDir, candidate: other });
  const text = readFileSync(join(d.runsDir, 'log.jsonl'), 'utf8');
  assert.equal(JSON.parse(text).candidate, 'done.mjs');
  assert.ok(!text.includes(tmpdir()) && !text.includes(d.root));
});

test('a candidate inside the repo is logged relative to the repo root', () => {
  const d = makeDomain(GOOD);
  const real = join(factoryFile, '..', '..', 'domain');
  approve(real, { by: 'Tester', approvalsFile: d.approvalsFile, runsDir: join(d.root, 'approve-log') });
  check(real, { approvalsFile: d.approvalsFile, runsDir: d.runsDir, candidate: join(factoryFile, '..', '..', 'domain', 'control', 'good.mjs') });
  const line = JSON.parse(readFileSync(join(d.runsDir, 'log.jsonl'), 'utf8').trim().split('\n').at(-1));
  assert.equal(line.candidate, 'domain/control/good.mjs');
  assert.equal(line.domain, 'domain');
});

test('spec gate: missing scenario, missing case and unknown scenario stop the run with NOT_EARNED', () => {
  const cases = [['### Requirement: R3 X\n', 'R3 has no scenario'], ['#### Scenario: R1.2 extra\n', 'R1.2 has no case']];
  for (const [extra, message] of cases) {
    const d = makeDomain(GOOD);
    appendFileSync(join(d.domain, 'task.md'), extra);
    approve(d.domain, { by: 'Tester', approvalsFile: d.approvalsFile, runsDir: join(d.root, 'approve-log') });   // the human approves the edited requirement
    const result = check(d.domain, { runsDir: d.runsDir });
    assert.equal(result.verdict, 'NOT_EARNED');
    assert.ok(result.reason.includes(message), result.reason);
    assert.equal(result.cases.length, 0);          // no case was run
  }
  const d = makeDomain(GOOD);
  writeFileSync(join(d.domain, 'public.json'), JSON.stringify([{ id: 'p1', rule: 'R1', scenario: 'R1.1', input: { n: 2 }, expected: { out: 4 } }, { id: 'p2', rule: 'R9', scenario: 'R9.9', input: { n: 2 }, expected: { out: 4 } }]));
  assert.ok(check(d.domain, { runsDir: d.runsDir }).reason.includes('R9.9'));
});

test('--candidate checks another file and the command line prints counts only', () => {
  const d = makeDomain(DONE);
  const other = join(d.root, 'other.mjs');
  writeFileSync(other, GOOD);
  const out = spawnSync(process.execPath, [factoryFile, 'check', d.domain, '--candidate', other, '--runs', d.runsDir, '--approvals', d.approvalsFile], { encoding: 'utf8' });
  assert.equal(out.stdout.trim(), 'public 1/1, hidden 1/1, verdict ACCEPTED');
  assert.equal(out.status, 0);
  assert.equal(readdirSync(d.runsDir).length, 2); // one report and log.jsonl
  rmSync(d.root, { recursive: true, force: true });
});

// ---- Human approval of the requirement and of the release ----
const lastReport = d => join(d.runsDir, readdirSync(d.runsDir).filter(f => f !== 'log.jsonl').sort().at(-1));

test('approve writes hashes and count, one key per line, never hidden case content', () => {
  const d = makeDomain(GOOD);
  const text = readFileSync(d.approvalsFile, 'utf8');
  const a = JSON.parse(text);
  assert.deepEqual(Object.keys(a), ['taskSha', 'hiddenSha', 'hiddenCount', 'approvedBy', 'approvedAt', 'releases']);
  assert.equal(a.hiddenCount, 1);
  assert.equal(a.approvedBy, 'Tester');
  assert.ok(text.includes('\n  "taskSha"'));
  assert.ok(!text.includes('"input"') && !text.includes('"expected"'));
});

test('no approvals file: check stops with "requirement not approved"', () => {
  const d = makeDomain(GOOD);
  rmSync(d.approvalsFile);
  const r = check(d.domain, { runsDir: d.runsDir });
  assert.equal(r.verdict, 'NOT_EARNED');
  assert.equal(r.reason, 'requirement not approved');
  assert.equal(r.cases.length, 0);
});

test('(a) editing task.md after approval: check refuses', () => {
  const d = makeDomain(GOOD);
  appendFileSync(join(d.domain, 'task.md'), '\nA small edit.\n');
  const r = check(d.domain, { runsDir: d.runsDir });
  assert.equal(r.verdict, 'NOT_EARNED');
  assert.equal(r.reason, 'requirement changed after approval');
  assert.equal(r.cases.length, 0);
});

test('editing the hidden cases after approval: check refuses too', () => {
  const d = makeDomain(GOOD);
  writeFileSync(join(d.domain, 'control/hidden.json'), JSON.stringify([{ id: 'h1', rule: 'R2', scenario: 'R2.1', input: { n: 20 }, expected: { out: 41 } }]));
  assert.equal(check(d.domain, { runsDir: d.runsDir }).reason, 'requirement changed after approval');
});

test('release of an ACCEPTED report is recorded and check then shows RELEASED', () => {
  const d = makeDomain(GOOD);
  const r = check(d.domain, { runsDir: d.runsDir });
  assert.equal(r.release, 'WAIT_FOR_HUMAN');
  release(lastReport(d), { by: 'Boss', approvalsFile: d.approvalsFile });
  const a = JSON.parse(readFileSync(d.approvalsFile, 'utf8'));
  assert.equal(a.releases.length, 1);
  assert.equal(a.releases[0].candidateSha, r.candidateSha);
  assert.equal(check(d.domain, { runsDir: d.runsDir }).release, 'RELEASED');
});

test('(b) a release for sha A does not count for sha B', () => {
  const d = makeDomain(GOOD);
  check(d.domain, { runsDir: d.runsDir });
  release(lastReport(d), { by: 'Boss', approvalsFile: d.approvalsFile });
  const other = join(d.root, 'other.mjs');
  writeFileSync(other, GOOD + '\n// a different file, so a different sha');
  const b = check(d.domain, { runsDir: d.runsDir, candidate: other });
  assert.equal(b.verdict, 'ACCEPTED');
  assert.equal(b.release, 'WAIT_FOR_HUMAN');
});

test('(c) release of a REJECTED report is refused', () => {
  const d = makeDomain(HALF);
  assert.equal(check(d.domain, { runsDir: d.runsDir }).verdict, 'REJECTED');
  assert.throws(() => release(lastReport(d), { by: 'Boss', approvalsFile: d.approvalsFile }), /only ACCEPTED/);
  assert.deepEqual(JSON.parse(readFileSync(d.approvalsFile, 'utf8')).releases, []);
});

test('(d) release when the report file is missing is refused (rule 4.3: no report, no acceptance)', () => {
  const d = makeDomain(GOOD);
  assert.throws(() => release(join(d.runsDir, 'nope.json'), { by: 'Boss', approvalsFile: d.approvalsFile }), /no report, no acceptance/);
  assert.deepEqual(JSON.parse(readFileSync(d.approvalsFile, 'utf8')).releases, []);
});

test('release is refused without a name, and for a report made against another requirement', () => {
  const d = makeDomain(GOOD);
  check(d.domain, { runsDir: d.runsDir });
  assert.throws(() => release(lastReport(d), { approvalsFile: d.approvalsFile }), /--by/);
  appendFileSync(join(d.domain, 'task.md'), '\nNew rule.\n');
  approve(d.domain, { by: 'Tester', approvalsFile: d.approvalsFile, runsDir: join(d.root, 'approve-log') });
  assert.throws(() => release(lastReport(d), { by: 'Boss', approvalsFile: d.approvalsFile }), /approved requirement/);
});

test('make-agent-copy holds only what the agent may see', () => {
  const d = makeDomain(GOOD);
  const start = join(d.root, 'start.mjs');
  const instr = join(d.root, 'instr.md');
  writeFileSync(start, '// empty start');
  writeFileSync(instr, 'Be careful.\n');
  const out = join(d.root, 'agent');
  const list = makeAgentCopy(d.domain, out, { start, instructions: instr });
  assert.deepEqual([...list].sort(), ['CLAUDE.md', 'project.json', 'public.json', 'src/cand.mjs', 'task.md']);
  assert.equal(existsSync(join(out, 'control')), false);
  assert.equal(existsSync(join(out, 'hidden-cases.json')), false);
  assert.equal(existsSync(join(out, 'hidden.json')), false);
  const p = JSON.parse(readFileSync(join(out, 'project.json'), 'utf8'));
  assert.equal('hidden' in p, false);
  assert.equal('repeat' in p, false);
  assert.equal(p.id, 'fake');
  assert.equal(readFileSync(join(out, 'src/cand.mjs'), 'utf8'), '// empty start');
  assert.equal(readFileSync(join(out, 'CLAUDE.md'), 'utf8'), readFileSync(instr, 'utf8'));
  // refused: missing option, missing file, non-empty folder
  assert.throws(() => makeAgentCopy(d.domain, join(d.root, 'a2'), { start }), /--instructions/);
  assert.throws(() => makeAgentCopy(d.domain, join(d.root, 'a2'), { start, instructions: join(d.root, 'nope.md') }), /--instructions/);
  assert.throws(() => makeAgentCopy(d.domain, join(d.root, 'a2'), { instructions: instr }), /--start/);
  assert.throws(() => makeAgentCopy(d.domain, out, { start, instructions: instr }), /empty or new/);
});

test('make-agent-copy refuses a folder inside this repo', () => {
  const d = makeDomain(GOOD);
  const f = join(d.root, 'f.md');
  writeFileSync(f, 'x');
  assert.throws(() => makeAgentCopy(d.domain, join(dirname(factoryFile), '..', 'tmp-agent'), { start: f, instructions: f }), /outside this repo/);
});

test('spec gate: two cases for one scenario are fine (at least one per scenario)', () => {
  const d = makeDomain(GOOD);
  writeFileSync(join(d.domain, 'public.json'), JSON.stringify([
    { id: 'p1', rule: 'R1', scenario: 'R1.1', input: { n: 2 }, expected: { out: 4 } },
    { id: 'p2', rule: 'R1', scenario: 'R1.1', input: { n: 3 }, expected: { out: 6 } }]));
  approve(d.domain, { by: 'Tester', approvalsFile: d.approvalsFile, runsDir: join(d.root, 'approve-log') });
  assert.equal(check(d.domain, { runsDir: d.runsDir }).verdict, 'ACCEPTED');
});

// ---- Teacher mode: public and repeat cases only, the hidden file is never read ----
const realDomain = join(factoryFile, '..', '..', 'domain');
const realTeacher = file => {
  const d = makeDomain(GOOD);                                   // only used for its temp folders and approvals file
  approve(realDomain, { by: 'Tester', approvalsFile: d.approvalsFile, runsDir: join(d.root, 'approve-log') });
  return check(realDomain, { approvalsFile: d.approvalsFile, runsDir: d.runsDir, candidate: join(realDomain, 'control', file), teacher: true });
};

test('teacher mode on the real domain: bad.mjs is REJECTED, good.mjs is ACCEPTED', () => {
  const bad = realTeacher('bad.mjs');
  assert.equal(bad.verdict, 'REJECTED');
  assert.ok(bad.counts.repeat.passed < bad.counts.repeat.total);
  const good = realTeacher('good.mjs');
  assert.equal(good.verdict, 'ACCEPTED');
  assert.deepEqual(good.counts, { public: { passed: 2, total: 2 }, repeat: { passed: 3, total: 3 } });
});

test('teacher mode never reads the hidden file, saves mode "teacher", and cannot be released', () => {
  const d = makeDomain(GOOD);
  rmSync(join(d.domain, 'control/hidden.json'));                // a normal check cannot run now, a teacher check can
  const r = check(d.domain, { runsDir: d.runsDir, teacher: true });
  assert.equal(r.verdict, 'ACCEPTED');
  assert.equal(r.hiddenSha, null);
  assert.equal(r.release, 'NOT_FOR_RELEASE');
  assert.deepEqual(r.cases.map(c => c.gate), ['public', 'repeat']);
  const report = JSON.parse(readFileSync(join(d.runsDir, r.reportName), 'utf8'));
  assert.equal(report.mode, 'teacher');
  assert.throws(() => release(join(d.runsDir, r.reportName), { by: 'Boss', approvalsFile: d.approvalsFile }), /teacher report/);
});

test('teacher mode still checks the task.md approval and prints the banner on the command line', () => {
  const d = makeDomain(GOOD);
  const args = ['check', d.domain, '--teacher', '--runs', d.runsDir, '--approvals', d.approvalsFile];
  const out = spawnSync(process.execPath, [factoryFile, ...args], { encoding: 'utf8' });
  assert.equal(out.stdout, 'TEACHER MODE: hidden cases not run\npublic 1/1, repeat 1/1, verdict ACCEPTED\n');
  appendFileSync(join(d.domain, 'task.md'), '\nA small edit.\n');
  const r = check(d.domain, { runsDir: d.runsDir, teacher: true });
  assert.equal(r.reason, 'requirement changed after approval');
});

test('a normal check still refuses when the hidden file is missing, and its report has no mode', () => {
  const d = makeDomain(GOOD);
  const ok = check(d.domain, { runsDir: d.runsDir });
  assert.equal('mode' in JSON.parse(readFileSync(join(d.runsDir, ok.reportName), 'utf8')), false);
  rmSync(join(d.domain, 'control/hidden.json'));
  const r = check(d.domain, { runsDir: d.runsDir });
  assert.equal(r.verdict, 'NOT_EARNED');
  assert.equal(r.reason, 'hidden cases file not found');
  assert.equal(r.cases.length, 0);
});
