// Control failures for principles 4.3, 5.3 and 7.3. Uses the real commands in temporary copies. No model, no real token.
//   node evidence/controls/run.mjs
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'factory-controls-')));
let bad = 0;
const say = (ok, text, detail = '') => { if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', text + (ok ? '' : `\n     got: ${detail}`)); };
const image = target => {
  const run = spawnSync('docker', ['build', '-q', '-t', `control-${target}`, '--target', target, '-f', 'evidence/controls/Dockerfile', '.'], { cwd: root, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(run.stderr);
  return `control-${target}`;
};
// A copy of the factory, with some images replaced.
function copy(name, images = {}) {
  const dir = join(temp, name, 'bingo-factory');
  cpSync(root, dir, { recursive: true, filter: f => !/^(runs|released|STOP|release\.json)(\/|$)/.test(f.slice(root.length + 1)) });
  const config = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ ...config, images: { ...config.images, ...images } }));
  return dir;
}
function version(name, ...fixtures) {
  const dir = join(temp, name);
  for (const f of ['fixed', ...fixtures]) cpSync(join(root, 'fixtures', f), dir, { recursive: true });
  return dir;
}
const env = join(temp, 'agent.env');
writeFileSync(env, 'CLAUDE_CODE_OAUTH_TOKEN=not-a-real-token\n', { mode: 0o600 });
function factory(dir, ...args) {
  const run = spawnSync('node', ['factory.mjs', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, FACTORY_ENV_FILE: env } });
  return { code: run.status, text: (run.stdout + run.stderr).trim() };
}
const show = r => `exit ${r.code}, ${r.text.slice(-300)}`;

try {
  const good = version('good');

  console.log('== 4.3 Without a report there is no acceptance');
  const plain = copy('plain');
  let r = factory(plain, 'check', good);
  const accepted = JSON.parse(r.text);
  say(r.code === 0 && accepted.verdict === 'ACCEPTED', 'control: the correct version with a full report is accepted', show(r));
  for (const [target, what] of [['no-report', 'the report is removed'], ['short-report', 'one check is missing from the report']]) {
    r = factory(copy(target, { checker: image(target) }), 'check', good);
    say(r.code === 1 && JSON.parse(r.text).verdict === 'CHECKER_ERROR', `same version, ${what}: CHECKER_ERROR, not accepted`, show(r));
  }
  const loop = copy('loop', { agent: image('good-agent') });
  r = factory(loop, 'run');
  say(r.code === 0 && /^ACCEPTED {2}22\/22/m.test(r.text), 'control: a run with a scripted agent is accepted', show(r));
  r = factory(loop, 'run');
  say(r.code === 0 && /^ACCEPTED earlier/.test(r.text), 'control: the next run finds the accepted version and its report', show(r));
  const id = readdirSync(join(loop, 'runs')).find(n => n.startsWith('a1-'));
  const report = join(loop, 'runs', id, 'report.json'), saved = readFileSync(report);
  rmSync(report);
  r = factory(loop, 'run');
  say(r.code === 2 && /no valid report/.test(r.text) && !/ACCEPTED/.test(r.text), 'the saved report is deleted later: the acceptance no longer counts', show(r));
  writeFileSync(report, saved);
  appendFileSync(join(loop, 'runs', id, 'src/style.css'), '\n');
  r = factory(loop, 'run');
  say(r.code === 2 && /no valid report/.test(r.text), 'the code changed after its report: the acceptance no longer counts', show(r));

  console.log('== 5.3 A release approval works for one exact version');
  // Passes the same checks, but is not the approved version.
  const other = version('other');
  appendFileSync(join(other, 'style.css'), '/* one more comment */\n');
  r = factory(plain, 'check', other);
  say(JSON.parse(r.text).verdict === 'ACCEPTED', 'control: another version also passes all checks', show(r));
  r = factory(plain, 'release', good);
  say(r.code === 2 && /not approved for release/.test(r.text), 'no approval: release refused', show(r));
  r = factory(plain, 'approve-release', good, '--by=Agent');
  say(r.code === 2 && /person at a terminal/.test(r.text) && !existsSync(join(plain, 'release.json')), 'a process without a terminal cannot approve a release', show(r));
  // A test approval in a temporary copy. A real one comes only from approve-release.
  const requirement = JSON.parse(readFileSync(join(plain, 'approval.json'), 'utf8'));
  const approval = { by: 'control test', at: new Date().toISOString(), candidate: accepted.candidate, task: requirement.task, checks: requirement.checks };
  const approve = a => writeFileSync(join(plain, 'release.json'), JSON.stringify(a));
  const released = () => existsSync(join(plain, 'released')) ? readdirSync(join(plain, 'released')) : [];
  approve(approval);
  r = factory(plain, 'release', other);
  say(r.code === 2 && /another version/.test(r.text) && !released().length, 'the approval is reused for the other version: release refused', show(r));
  approve({ ...approval, checks: '0'.repeat(64) });
  r = factory(plain, 'release', good);
  say(r.code === 2 && /changed after/.test(r.text) && !released().length, 'the checks changed after the approval: release refused', show(r));
  approve(approval);
  r = factory(plain, 'release', good);
  say(r.code === 0 && released().join() === accepted.candidate.slice(0, 12), 'control: the approved version is released', show(r));

  console.log('== 7.3 Repeated checks of unchanged code');
  r = factory(plain, 'stability', good);
  say(r.code === 0 && /^STABLE {2}10 of 10/m.test(r.text), 'the correct version gets the same result 10 times', show(r));
  r = factory(plain, 'stability', version('defect', 'no-column-splash'));
  say(r.code === 0 && /^STABLE {2}10 of 10/m.test(r.text) && /R5-splash-column/.test(r.text), 'a known defect is rejected for the same reason 10 times', show(r));
  r = factory(plain, 'stability', version('flaky', 'flaky'));
  say(r.code === 1 && /^UNSTABLE/m.test(r.text), 'a version with random behaviour is reported as unstable', show(r));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(bad ? `\n${bad} failed` : '\nAll passed');
process.exitCode = bad ? 1 : 0;
