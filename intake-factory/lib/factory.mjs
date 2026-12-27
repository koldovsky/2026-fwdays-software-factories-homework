import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import * as control from '../control/evaluate.mjs';

const json = path => JSON.parse(readFileSync(path, 'utf8'));
const list = path => existsSync(path) ? readdirSync(path).sort() : [];
export class Blocked extends Error { constructor(code, text) { super(`${code}: ${text}`); this.code = code; } }

export function autonomy(files, map = control.contract.autonomy) {
  return files.every(file => (map[file] ?? map['*']) === 'dim') ? 'dim' : 'owner';
}

export function createFactory({ root, store = join(root, 'store'), product = join(root, 'product'), approval = join(root, 'control/approval.json'), agents, contract = control.contract, readDigests = control.readDigests }) {
  const target = join(root, 'target');
  const { contract: contractDigest, oracle: oracleDigest } = readDigests();
  const configChanged = () => { const now = readDigests(); return now.contract !== contractDigest || now.oracle !== oracleDigest; };
  const runs = join(store, 'runs');
  const releases = join(store, 'releases');
  for (const path of [runs, releases]) mkdirSync(path, { recursive: true });
  const stopped = () => existsSync(join(root, 'STOP'));
  const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  const log = (run, role, stage, status, extra = {}) => appendFileSync(join(store, 'events.jsonl'), JSON.stringify({ at: new Date().toISOString(), run, role, stage, status, ...extra }) + '\n');

  const reports = () => list(runs).flatMap(run => list(join(runs, run)).filter(name => name.startsWith('attempt-'))
    .map(name => join(runs, run, name, 'report.json')).filter(existsSync).map(json)).sort((a, b) => a.started.localeCompare(b.started));
  const releaseLog = () => list(releases).filter(name => /^\d{4}-/.test(name)).map(name => json(join(releases, name)));
  const waiting = () => {
    const last = releaseLog().at(-1)?.at ?? '';
    return new Set(reports().filter(r => r.kind === 'build' && r.verdict === 'ACCEPTED' && r.started > last).map(r => r.sha256)).size;
  };

  function approveContract(by) {
    writeFileSync(approval, JSON.stringify({ task: contract.id, version: contract.version, contract: contractDigest, oracle: oracleDigest, by, at: new Date().toISOString() }, null, 2) + '\n');
    log(null, `human:${by}`, 'contract', 'APPROVED', { contract: contractDigest.slice(0, 12), oracle: oracleDigest.slice(0, 12) });
  }

  function assertReady() {
    if (stopped()) throw new Blocked('STOP', 'знайдено файл STOP');
    const uncovered = contract.requirements.filter(id => !control.holdoutCases.some(c => c.req === id));
    if (uncovered.length) throw new Blocked('NO_CHECK', `вимоги без незалежної перевірки: ${uncovered.join(', ')}`);
    const signed = existsSync(approval) ? json(approval) : null;
    if (!signed) throw new Blocked('NOT_APPROVED', 'людина ще не погодила контракт');
    if (signed.contract !== contractDigest || signed.oracle !== oracleDigest) throw new Blocked('APPROVAL_STALE', 'контракт або перевірки змінилися після погодження');
    if (waiting() >= contract.limits.waitingReleases) throw new Blocked('REVIEW_QUEUE_FULL', 'спочатку розгляньте прийняті версії');
  }

  function attempt({ run, number, kind, maker, source, build = null, review = false, changed = ['intake.mjs'], budgetUsd = 0 }) {
    const folder = join(runs, run, `attempt-${number}`);
    mkdirSync(folder, { recursive: true });
    const candidate = join(folder, 'candidate.mjs');
    copyFileSync(source, candidate);
    const sha256 = control.digest(readFileSync(candidate));
    const diff = spawnSync('git', ['diff', '--no-index', '--no-color', 'target/intake.mjs', relative(root, candidate)], { cwd: root, encoding: 'utf8' }).stdout;
    writeFileSync(join(folder, 'change.diff'), diff, { flag: 'wx' });
    const report = { run, attempt: number, kind, task: contract.id, started: new Date().toISOString(), maker, sha256, contract: contractDigest, oracle: oracleDigest, isolation: control.isolation, verdict: 'NOT_EARNED', reason: null, gates: [], build, review: null, release: 'WAIT_FOR_HUMAN' };

    if (autonomy(changed) !== 'dim') Object.assign(report, { verdict: 'REJECTED', reason: `SCOPE:${changed.join(',')}` });
    else {
      Object.assign(report, control.evaluate(candidate, { stopped }));
      if (configChanged()) report.verdict = 'NOT_EARNED';
      const last = report.gates.at(-1);
      if (configChanged()) report.reason = 'CONFIG_CHANGED';
      else if (report.verdict !== 'ACCEPTED') report.reason = last ? `${last.name}:${last.failed.join(',') || 'NO_RESULT'}` : 'STOP_OR_MISSING';
      for (const gate of report.gates) log(run, 'controller', `gate:${gate.name}`, gate.passed === gate.total ? 'PASS' : 'FAIL', { attempt: number, sha: sha256.slice(0, 12), passed: gate.passed, total: gate.total });
    }
    if (review && report.verdict === 'ACCEPTED' && budgetUsd < contract.limits.reviewReserveUsd) Object.assign(report, { verdict: 'NOT_EARNED', reason: 'NO_REVIEW:BUDGET' });
    if (review && report.verdict === 'ACCEPTED') {
      const answer = agents.reviewer({ task: control.task, code: readFileSync(candidate, 'utf8'), gates: report.gates, role: contract.reviewer, budgetUsd });
      const findings = answer.findings.map(finding => ({ ...finding, ...control.reproduce(candidate, finding.messages) }));
      report.review = { ...answer, sha256, findings };
      if (!answer.ok) Object.assign(report, { verdict: 'NOT_EARNED', reason: `NO_REVIEW:${answer.error}` });
      else if (findings.some(f => f.status === 'CONFIRMED')) Object.assign(report, { verdict: 'REJECTED', reason: `review:${findings.filter(f => f.status === 'CONFIRMED').map(f => f.requirement).join(',')}` });
      log(run, `reviewer:${contract.reviewer.model}`, 'review', answer.ok ? 'DONE' : 'FAILED', { attempt: number, sha: sha256.slice(0, 12), findings: findings.length, confirmed: findings.filter(f => f.status === 'CONFIRMED').length });
    }
    save(join(folder, 'report.json'), report);
    log(run, 'controller', 'verdict', report.verdict, { attempt: number, sha: sha256.slice(0, 12), reason: report.reason });
    return report;
  }

  const newRun = () => `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${randomUUID().slice(0, 6)}`;
  const check = (source, maker, kind = 'check') => attempt({ run: newRun(), number: 1, kind, maker, source });

  function build() {
    assertReady();
    const run = newRun();
    const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'intake-build-')));
    const files = () => Object.fromEntries(readdirSync(workspace, { recursive: true, withFileTypes: true }).filter(e => !e.isDirectory())
      .map(e => { const path = join(e.parentPath, e.name); return [path.slice(workspace.length + 1), e.isFile() ? control.digest(readFileSync(path)) : 'not-a-file']; }));
    let spent = 0, feedback = null, report, why = null;
    const baseline = control.evaluate(join(target, 'intake.mjs'));
    log(run, 'controller', 'baseline', baseline.verdict, { reason: baseline.gates.at(-1)?.name });
    if (baseline.verdict !== 'REJECTED') throw new Blocked('BASELINE', `початковий код мав бути відхилений, отримано ${baseline.verdict}`);
    log(run, 'controller', 'build', 'STARTED', { contract: contractDigest.slice(0, 12) });
    try {
      cpSync(target, workspace, { recursive: true });
      const original = files();
      for (let number = 1; number <= contract.limits.attempts; number++) {
        if (stopped()) { why = 'STOP'; break; }
        const left = contract.limits.budgetUsd - spent - contract.limits.reviewReserveUsd;
        if (left < 0.03) { why = 'BUDGET_EXHAUSTED'; break; }
        const made = agents.builder({ workspace, feedback, role: contract.builder, budgetUsd: left });
        spent += made.usd ?? left;
        log(run, `builder:${contract.builder.model}`, 'change', made.ok ? 'DONE' : 'FAILED', { attempt: number, usd: made.usd, error: made.error ?? undefined });
        if (!made.ok) { why = `BUILDER_FAILED:${made.error}`; break; }
        const now = files();
        const changed = [...new Set([...Object.keys(original), ...Object.keys(now)])].filter(name => original[name] !== now[name]);
        if (now['intake.mjs'] === 'not-a-file' || !now['intake.mjs']) { why = 'NO_CANDIDATE'; break; }
        const { text, ...build } = made;
        report = attempt({ run, number, kind: 'build', maker: `claude:${contract.builder.model}`, source: join(workspace, 'intake.mjs'), build, review: true, changed: changed.length ? changed : ['intake.mjs'], budgetUsd: contract.limits.budgetUsd - spent });
        writeFileSync(join(runs, run, `attempt-${number}`, 'maker-note.txt'), (text ?? '').replaceAll(workspace, '<workspace>') + '\n', { flag: 'wx' });
        spent += report.review?.usd ?? 0;
        if (report.verdict !== 'REJECTED') break;
        const gate = report.gates.at(-1);
        feedback = report.reason.startsWith('review:') ? { gate: 'review', passed: 0, total: 1, failed: [report.reason.slice(7)] } : gate ? { gate: gate.name, passed: gate.passed, total: gate.total, failed: gate.failed } : { gate: 'scope', passed: 0, total: 1, failed: ['змінено зайві файли'] };
      }
    } finally { rmSync(workspace, { recursive: true, force: true }); }
    const accepted = report?.verdict === 'ACCEPTED';
    if (!accepted) {
      const { owner, answerWithinHours, default: fallback } = contract.escalation;
      why ??= report?.verdict === 'REJECTED' ? `ATTEMPTS_EXHAUSTED:${report.reason}` : report?.reason;
      mkdirSync(join(runs, run), { recursive: true });
      save(join(runs, run, 'escalation.json'), { run, reason: why, lastSha256: report?.sha256 ?? null, spentUsd: Number(spent.toFixed(4)), owner, answerBy: new Date(Date.now() + answerWithinHours * 36e5).toISOString(), default: fallback });
    }
    log(run, 'controller', 'build', accepted ? 'WAIT_FOR_HUMAN' : 'ESCALATED', { usd: Number(spent.toFixed(4)), reason: accepted ? undefined : why });
    return { run, outcome: accepted ? 'WAIT_FOR_HUMAN' : 'ESCALATED', report, spent };
  }

  // Перевіряє пакет доказів: знімок, хеші, рев’ю того самого SHA і повторний запуск детермінованих перевірок.
  function verify(sha) {
    const report = reports().filter(r => r.kind === 'build' && r.sha256.startsWith(sha) && r.verdict === 'ACCEPTED').at(-1);
    if (!report || sha.length < 12) throw new Blocked('NO_EVIDENCE', 'немає прийнятого звіту для цього SHA');
    const folder = join(runs, report.run, `attempt-${report.attempt}`);
    const candidate = join(folder, 'candidate.mjs');
    if (!existsSync(candidate) || control.digest(readFileSync(candidate)) !== report.sha256) throw new Blocked('SHA_MISMATCH', 'знімок коду не відповідає звіту');
    if (report.contract !== contractDigest || report.oracle !== oracleDigest) throw new Blocked('EVIDENCE_STALE', 'звіт належить іншій версії контракту або перевірок');
    if (!report.review?.ok || report.review.sha256 !== report.sha256) throw new Blocked('NO_REVIEW', 'немає рев’ю саме цієї версії');
    if (control.evaluate(candidate, { stopped }).verdict !== 'ACCEPTED') throw new Blocked('REPLAY_FAILED', 'повторна перевірка не пройшла');
    return { report, candidate };
  }

  const approvalFile = sha => join(releases, `approval-${sha.slice(0, 12)}.json`);
  function approve(sha, by) {
    const { report } = verify(sha);
    if (!by || by === report.maker || by.startsWith('claude')) throw new Blocked('SELF_APPROVAL', 'виконавець не дозволяє власний випуск');
    save(approvalFile(report.sha256), { sha256: report.sha256, run: report.run, by, at: new Date().toISOString() });
    log(report.run, `human:${by}`, 'approval', 'APPROVED', { sha: report.sha256.slice(0, 12) });
  }

  function activate(action, report, by) {
    const at = new Date().toISOString();
    save(join(releases, `${at.replace(/[:.]/g, '-')}-${action}.json`), { action, at, sha256: report.sha256, run: report.run, by });
    writeFileSync(join(product, 'current.json'), JSON.stringify({ sha256: report.sha256, run: report.run, at }, null, 2) + '\n');
    log(report.run, `human:${by}`, action, 'DONE', { sha: report.sha256.slice(0, 12) });
    // Успішної відповіді команди замало: перевіряємо файл, який тепер справді активний.
    const active = json(join(product, 'current.json')).sha256;
    const file = join(product, `intake-${active.slice(0, 12)}.mjs`);
    const healthy = active === report.sha256 && existsSync(file) && control.digest(readFileSync(file)) === active && control.evaluate(file).verdict === 'ACCEPTED';
    log(report.run, 'controller', `${action}:check`, healthy ? 'PASS' : 'FAIL', { sha: active.slice(0, 12) });
    if (!healthy) throw new Blocked('UNHEALTHY', 'активна версія не пройшла перевірку');
  }

  function release(sha) {
    if (stopped()) throw new Blocked('STOP', 'знайдено файл STOP');
    const { report, candidate } = verify(sha);
    const permit = existsSync(approvalFile(report.sha256)) ? json(approvalFile(report.sha256)) : null;
    if (permit?.sha256 !== report.sha256) throw new Blocked('NO_APPROVAL', 'людина не дозволяла випуск саме цього SHA');
    copyFileSync(candidate, join(product, `intake-${report.sha256.slice(0, 12)}.mjs`));
    activate('release', report, permit.by);
  }

  function rollback(by) {
    const current = existsSync(join(product, 'current.json')) ? json(join(product, 'current.json')).sha256 : null;
    const previous = releaseLog().filter(r => r.action === 'release' && r.sha256 !== current).at(-1);
    if (!previous) throw new Blocked('NOTHING_TO_ROLL_BACK', 'немає попереднього випуску');
    activate('rollback', previous, by);
    return previous.sha256;
  }

  return { approveContract, assertReady, attempt, build, check, verify, approve, release, rollback, reports, releaseLog, waiting };
}
