// Контролер фабрики RAG-01. Лише він змінює статус; слова агента на рішення не впливають.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, review } from './agents.mjs';
import { digest, execute, matches, runGates } from './checker/gates.mjs';
import { render } from './dashboard.mjs';

const HERE = realpathSync(fileURLToPath(new URL('.', import.meta.url)));
const REPO = resolve(HERE, '..');
const MAX_ATTEMPTS = 2;
const LOCK = 'contract/approval.json';
const PRIVATE = 'checker/holdout.private.json';
const SAMPLE = 'checker/holdout.sample.json';
const LOCKED = ['contract/task.md', 'contract/public.json', SAMPLE, PRIVATE, 'checker/gates.mjs', 'checker/runner.mjs',
  'seed/chunk.mjs', 'agents.mjs', 'factory.mjs'];
process.chdir(HERE);

const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));
const stopped = () => existsSync('STOP');
const die = message => { console.error(message); process.exit(1); };
const log = (run, stage, role, status, extra = {}) =>
  appendFileSync('evidence/journal.jsonl', JSON.stringify({ at: new Date().toISOString(), run, stage, role, status, ...extra }) + '\n');

function approve(by) {
  if (!by) die('Вкажіть, хто погоджує: node factory.mjs approve <ім’я>');
  const requirements = [...read('contract/task.md').matchAll(/\*\*(R\d+)\*\*/g)].map(match => match[1]);
  const covered = new Set([...json('contract/public.json'), ...json(PRIVATE)].map(test => test.req));
  const missing = requirements.filter(id => !covered.has(id));
  if (!requirements.length || missing.length) die(`BLOCKED: вимоги без перевірки: ${missing.join(', ') || 'немає жодної вимоги'}`);
  const files = Object.fromEntries(LOCKED.map(path => [path, digest(readFileSync(path))]));
  const contract = digest(JSON.stringify(files));
  writeFileSync(LOCK, JSON.stringify({ contract, by, at: new Date().toISOString(), files }, null, 2) + '\n');
  log(null, 'approve', 'human', 'APPROVED', { by, contract });
  console.log(`APPROVED ${contract.slice(0, 12)} · ${by}`);
}

// Будь-яка зміна вимог, тестів або самої фабрики після погодження скасовує дозвіл.
function approval(suite) {
  if (!existsSync(LOCK)) die('BLOCKED: контракт не погоджено');
  const lock = json(LOCK);
  const changed = LOCKED.filter(path => !(path === PRIVATE && suite === 'sample') &&
    (!existsSync(path) || digest(readFileSync(path)) !== lock.files[path]));
  if (changed.length || digest(JSON.stringify(lock.files)) !== lock.contract) die(`BLOCKED: погодження втратило силу, змінено: ${changed.join(', ') || LOCK}`);
  return lock.contract;
}

function reviewed(candidate, id) {
  const cwd = mkdtempSync(join(realpathSync(tmpdir()), 'review-'));
  const result = review(read('contract/task.md'), read(candidate), cwd, REPO);
  rmSync(cwd, { recursive: true });
  const report = { usd: result.usd, model: result.model, ms: result.ms, ...result.data };
  // Контрприклад рев'юера контролер відтворює сам, у тому самому контейнері.
  if (result.ok && report.counterexample) {
    const { text, size, overlap, expected } = report.counterexample;
    const [actual] = execute(candidate, [[text, size, overlap]]) ?? [];
    report.actual = actual ?? null;
    report.reproduced = !matches(actual, expected === 'RangeError' ? { throws: expected } : { expect: expected });
  }
  report.ok = result.ok && typeof report.refuted === 'boolean';
  log(id, 'review', 'reviewer', !report.ok ? 'NO_RESULT' : report.refuted ? 'REFUTED' : 'NOT_REFUTED', { usd: report.usd });
  return report;
}

function decide(result, note) {
  if (!note) return result;
  if (!note.ok) return { ...result, verdict: 'NOT_EARNED', reason: 'рев’юер не дав результату' };
  if (!note.refuted) return { ...result, verdict: 'ACCEPTED', reason: 'перевірки пройдено, рев’юер не спростував' };
  if (note.counterexample && !note.reproduced) return { ...result, verdict: 'ACCEPTED', reason: 'перевірки пройдено, контрприклад рев’юера не відтворився' };
  return { ...result, verdict: 'NEEDS_HUMAN', reason: 'рев’юер заперечує приймання' };
}

// Єдиний шлях до вердикту: однаковий для агента, контрольного дефекту й ручної версії.
function judge(source, { maker, contract, suite = 'private', withReview = true, agent = null, group = null }) {
  const id = randomUUID();
  const folder = `evidence/runs/${id}`;
  mkdirSync(folder, { recursive: true });
  const candidate = resolve(folder, 'candidate.mjs');
  copyFileSync(source, candidate);
  const sha256 = digest(readFileSync(candidate));
  log(id, 'candidate', maker, 'RECEIVED', { sha256, usd: agent?.usd });
  const diff = spawnSync('git', ['diff', '--no-index', '--no-color', 'seed/chunk.mjs', `${folder}/candidate.mjs`], { encoding: 'utf8' }).stdout;
  writeFileSync(`${folder}/change.patch`, diff);

  const checked = runGates(candidate, json('contract/public.json'), json(suite === 'sample' ? SAMPLE : PRIVATE), stopped);
  for (const gate of checked.gates) log(id, gate.name, 'checker', gate.passed === gate.total ? 'PASS' : 'FAIL', { passed: gate.passed, total: gate.total });
  const note = checked.verdict === 'GATES_PASSED' && withReview && !stopped() ? reviewed(candidate, id) : null;
  const { feedback, ...result } = decide(checked, note);
  const report = { id, group, at: new Date().toISOString(), task: 'RAG-01', maker, contract, suite, sha256, ...result,
    review: note, agent, usd: agent || note ? (agent?.usd ?? 0) + (note?.usd ?? 0) : 0, release: 'WAIT_FOR_HUMAN' };
  writeFileSync(`${folder}/report.json`, JSON.stringify(report, null, 2) + '\n');
  log(id, 'verdict', 'controller', report.verdict, { sha256, reason: report.reason });
  console.log(`${report.verdict} · ${maker} · sha ${sha256.slice(0, 12)} · ${report.gates.map(gate => `${gate.name} ${gate.passed ?? '?'}/${gate.total}`).join(' · ')}\n  ${report.reason}\n  evidence/runs/${id}/report.json`);
  dashboard();
  return { ...report, feedback };
}

function buildLoop() {
  const contract = approval('private');
  const group = randomUUID();
  let feedback = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (stopped()) { log(null, 'build', 'controller', 'STOPPED', { group, attempt }); die('STOP: новий етап не почнеться'); }
    const workspace = mkdtempSync(join(realpathSync(tmpdir()), 'builder-'));
    for (const [from, to] of [['seed/chunk.mjs', 'chunk.mjs'], ['contract/task.md', 'task.md'], ['contract/public.json', 'public.json']]) copyFileSync(from, join(workspace, to));
    console.log(`Спроба ${attempt}/${MAX_ATTEMPTS}: агент працює в ${workspace}`);
    const { data, ...agent } = build(workspace, feedback, REPO);
    const extra = readdirSync(workspace).filter(name => !['chunk.mjs', 'task.md', 'public.json'].includes(name));
    if (!agent.ok || extra.length) {
      log(null, 'build', 'builder', 'NO_RESULT', { group, attempt, usd: agent.usd, extra });
      feedback = agent.ok ? `Зайві файли: ${extra.join(', ')}` : null;
      console.log('NOT_EARNED · агент не дав придатного результату');
    } else {
      const report = judge(join(workspace, 'chunk.mjs'), { maker: 'claude-builder', contract, agent: { ...agent, attempt }, group });
      if (report.verdict === 'ACCEPTED') { rmSync(workspace, { recursive: true }); return; }
      if (report.verdict === 'NEEDS_HUMAN') { rmSync(workspace, { recursive: true }); break; }
      feedback = report.feedback;
    }
    rmSync(workspace, { recursive: true });
  }
  log(null, 'build', 'controller', 'ESCALATED', { group });
  die('ESCALATED: автоматичні спроби завершено, рішення за людиною');
}

function release(id, sha, by) {
  if (!/^[0-9a-f-]{36}$/.test(id ?? '') || !sha || !by) die('node factory.mjs release <run-id> <повний-sha256> <ім’я>');
  const contract = approval('private');
  const folder = `evidence/runs/${id}`;
  const report = json(`${folder}/report.json`);
  const actual = digest(readFileSync(`${folder}/candidate.mjs`));
  const problem = report.verdict !== 'ACCEPTED' ? `вердикт ${report.verdict}`
    : report.suite !== 'private' ? 'перевірено лише відкритим набором'
    : report.contract !== contract ? 'звіт належить іншому контракту'
    : sha !== report.sha256 || sha !== actual ? 'дозвіл виданий для іншого SHA' : null;
  if (problem) { log(id, 'release', 'human', 'DENIED', { by, sha256: sha, reason: problem }); die(`RELEASE DENIED: ${problem}`); }
  mkdirSync('release', { recursive: true });
  copyFileSync(`${folder}/candidate.mjs`, 'release/chunk.mjs');
  writeFileSync('release/release.json', JSON.stringify({ run: id, sha256: sha, contract, by, at: new Date().toISOString() }, null, 2) + '\n');
  log(id, 'release', 'human', 'RELEASED', { by, sha256: sha });
  dashboard();
  console.log(`RELEASED ${sha.slice(0, 12)} · ${by}`);
}

function dashboard() {
  const reports = existsSync('evidence/runs') ? readdirSync('evidence/runs').map(id => `evidence/runs/${id}/report.json`).filter(existsSync).map(json) : [];
  const events = read('evidence/journal.jsonl').trim().split('\n').map(line => JSON.parse(line));
  writeFileSync('evidence/index.html', render(reports.sort((a, b) => a.at.localeCompare(b.at)), events));
}

const [command, ...args] = process.argv.slice(2);
const flags = new Set(args.filter(arg => arg.startsWith('--')));
const [first, second, ...rest] = args.filter(arg => !arg.startsWith('--'));
mkdirSync('evidence', { recursive: true });
if (command === 'approve') approve([first, second, ...rest].filter(Boolean).join(' '));
else if (command === 'build') buildLoop();
else if (command === 'check' && first) {
  const suite = flags.has('--sample') ? 'sample' : 'private';
  const report = judge(resolve(first), { maker: `file:${first.split('/').pop()}`, contract: approval(suite), suite, withReview: !flags.has('--no-review') });
  if (!['ACCEPTED', 'GATES_PASSED'].includes(report.verdict)) process.exitCode = 1;
} else if (command === 'review' && first) {
  approval('private');
  const note = reviewed(resolve(first), null);
  writeFileSync('evidence/review-control.json', JSON.stringify({ file: first, sha256: digest(readFileSync(first)), ...note }, null, 2) + '\n');
  console.log(JSON.stringify(note, null, 2));
} else if (command === 'release') release(first, second, rest.join(' '));
else die('node factory.mjs approve <ім’я> | build | check <файл> [--sample] [--no-review] | review <файл> | release <run-id> <sha256> <ім’я>');
