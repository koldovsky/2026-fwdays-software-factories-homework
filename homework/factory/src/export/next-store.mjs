import { ensure, json, sha256 } from '../verification/gates.mjs';
import { terminal, suspended } from '../runs/budget.mjs';
import { builderRecord } from './metrics.mjs';

export const digest = object => sha256(JSON.stringify(object));
const states = { CREATED: 'created', PREPARING: 'preparing', IMPLEMENTING: 'building', VERIFYING: 'evaluating',
  REVIEWING: 'reviewing', REWORK: 'attempt-failed', PASSED: 'passed', FAILED: 'failed',
  PAUSED: 'interrupted', BLOCKED: 'interrupted', CANCELLED: 'interrupted' };
const labels = { G0: 'Готовність', G1: 'Межі змін', G2: 'Синтаксис JavaScript', G3: 'Регресія',
  G4: 'Відкриті сценарії', G5: 'Приховані сценарії', G6: 'QA', G7: 'Рев’ю' };
const safeStatus = s => ['PASSED', 'FAILED', 'BLOCKED', 'NOT_EARNED', 'PENDING', 'NOT_APPLICABLE'].includes(s)
  ? s.toLowerCase() : 'unknown';

export function publicControl(id, version, files) {
  const examples = files['fixtures/public.json'];
  const requirements = files['coverage.json'].map(({ criterion, requirement }) => {
    const ids = examples.filter(row => row.criterion === criterion).map(row => row.id);
    ensure(ids.length && /^AC-\d+$/.test(criterion) && /^FR-\d+$/.test(requirement)
      && ids.every(key => /^[a-z0-9-]+$/i.test(key)), 'Некоректне покриття.');
    return { id: criterion, description: requirement + ' · ' + ids.join(', '), checkIds: ['G4.' + criterion] };
  });
  return {
    id: id + '-v' + version,
    title: files['manifest.json']?.adapter === 'aichat-files'
      ? 'AiChat · Сортування файлів за розміром' : 'Пошук у чаті · навчальний профіль',
    requirements,
    checks: Object.keys(labels).map((key, n) => ({
      id: key, kind: n >= 6 && files['manifest.json']?.adapter !== 'aichat-files' ? 'simulation' : 'check',
      dependsOn: n ? ['G' + (n - 1)] : [],
      expectedCases: [],
    })).concat(requirements.map(req => ({
      id: req.checkIds[0], kind: 'criterion', dependsOn: ['G3'],
      expectedCases: examples.filter(row => row.criterion === req.id).map(row => row.id),
    }))),
  };
}

function publicEvidence(run, event, original, rows) {
  const { attempt } = event;
  ensure(original.attempt === attempt && original.runId === run.id
    && original.taskId === run.executionSpec.taskId && original.controlHash === run.executionSpec.controlHash
    && original.candidateHash === original.snapshot.candidateHash, 'Інша спроба або політика.');
  const checks = [{ id: 'G0', status: 'passed', reason: labels.G0 + ' · до першої спроби' }];
  for (const [id, gate] of Object.entries(original.gates)) {
    ensure(Object.hasOwn(labels, id), 'Невідома перевірка.');
    const result = { id, status: safeStatus(gate.status), reason: labels[id] };
    if (id === 'G2' && gate.typecheck) result.reason = 'TypeScript і збірка';
    if (id === 'G3' && gate.comparison) result.reason = 'Регресія відносно бази Docker';
    if (gate.simulated) result.reason += ' · імітація';
    if (id === 'G4' || id === 'G5') {
      ensure(Number.isSafeInteger(gate.passed) && Number.isSafeInteger(gate.total) && gate.total > 0
        && gate.passed >= 0 && gate.passed <= gate.total, 'Помилка лічильника.');
      result.reason += ' · ' + gate.passed + '/' + gate.total;
    }
    if (id === 'G4') {
      ensure(rows.length === gate.total && rows.filter(r => r.passed).length === gate.passed,
        'Неповний звіт відкритих сценаріїв.');
      // Dashboard приписує критерію всі cases його check. Деталі групуємо окремо від вердикту G4.
      const groups = new Map();
      for (const r of rows) {
        ensure(/^[a-z0-9-]+$/i.test(r.id) && /^AC-\d+$/.test(r.criterion), 'Некоректний сценарій.');
        let details = r.criterion;
        if (r.id === 'case-fold') {
          const actual = r.actual.frames[0].count;
          const expected = r.expected.frames[0].count;
          ensure(Number.isSafeInteger(actual) && Number.isSafeInteger(expected), 'Немає кількості збігів.');
          details += ' · ' + actual + (actual === expected ? ' = ' : ' ≠ ') + expected;
          result.reason += ' · ' + details + (r.passed ? ' · регістр ігнорується' : ' · пошук врахував регістр');
        }
        if (!groups.has(r.criterion)) groups.set(r.criterion, []);
        groups.get(r.criterion).push({ id: r.id, status: r.passed ? 'passed' : 'failed', details });
      }
      checks.push(result);
      for (const [criterion, cases] of groups) {
        checks.push({ id: 'G4.' + criterion, cases,
          status: cases.every(item => item.status === 'passed') ? 'passed' : 'failed' });
      }
      continue;
    }
    checks.push(result);
  }
  return { runId: run.id, taskId: run.executionSpec.controlId, attempt, completedAt: event.timestamp,
    status: safeStatus(original.status), checks, candidateDigest: original.candidateHash, policyDigest: run.policyDigest };
}

function append(run, at, state, details) {
  const history = run.history;
  const entry = { sequence: history.length + 1, at, state, details, previous: history.at(-1)?.digest ?? null };
  history.push({ ...entry, digest: digest(entry) });
  run.state = state;
}

function base(id, taskId, controlId, controlHash, policyDigest, model) {
  const executionSpec = { taskId, controlId, controlHash, model };
  return { schemaVersion: 1, id, policyDigest, executionSpec, executionDigest: digest(executionSpec),
    candidateDir: '', agent: 'Навчальна імітація', attempt: 0, history: [], releaseAuthorized: false };
}

// Зіпсоване першоджерело вилучаємо з прийнятих результатів. Жодних даних із пошкодженого звіту.
export function unavailable(id) {
  const run = base(id, null, null, null, null, null);
  run.agent = 'Немає підтвердження';
  append(run, null, 'interrupted', { executionDigest: run.executionDigest,
    reason: 'Докази не підтверджено. Перевірте першоджерела через dashboard status.' });
  return { 'run.json': run };
}

// Окреме джерело синтетичних проб. Воно не створює Task і не впливає на приймання AiChat.
export function nextProbe(record) {
  const { runId, taskId, startedAt, endedAt, policyHash, verdict, channel, usage } = record;
  const run = base(runId, taskId, taskId, policyHash, policyHash, usage.model);
  run.agent = record.provider;
  run.attempt = 1;
  append(run, startedAt, 'created', { taskId, executionDigest: run.executionDigest, reason: 'CLI · синтетичне сортування' });
  append(run, startedAt, 'building', { attempt: 1, reason: record.provider + ' ' + record.version });
  const builder = builderRecord(record, record.durationMs);
  if (record.status !== 'COMPLETED') builder.status = 'interrupted';
  const files = { 'attempt-1/builder.json': builder };
  if (verdict === 'BLOCKED') {
    const reason = ['AUTH', 'QUOTA', 'TIMEOUT', 'STOP', 'BUDGET', 'PERMISSION', 'FORMAT', 'OUTPUT_LIMIT',
      'UNAVAILABLE', 'TRANSIENT', 'VERIFICATION'].includes(record.reason) ? record.reason : 'BLOCKED';
    append(run, endedAt, 'interrupted', { attempt: 1, reason });
  } else {
    const status = verdict === 'PASSED' ? 'passed' : 'failed';
    const reason = status === 'failed' ? 'Зміну не підтверджено'
      : channel === 'editor' ? 'Файл змінив агент' : 'Перевірену пропозицію застосував контролер';
    const evidence = { runId, taskId, attempt: 1, status, completedAt: endedAt, policyDigest: policyHash,
      candidateDigest: record.candidateHash, checks: [{ id: 'sort-size', status, reason }] };
    run.candidateDigest = record.candidateHash;
    run.evidencePath = 'attempt-1/evidence.json';
    files[run.evidencePath] = evidence;
    run.evidenceDigest = sha256(json(evidence));
    const hashes = { 'builder.json': sha256(json(builder)), 'evidence.json': run.evidenceDigest };
    run.attemptManifest = { files: hashes, digest: digest(hashes) };
    append(run, endedAt, status === 'passed' ? 'passed' : 'attempt-failed', { attempt: 1, reason });
    if (status === 'failed') append(run, endedAt, 'failed', { attempt: 1 });
  }
  return { ...files, 'run.json': run };
}

export function nextRun(data, control, pid, load, calls) {
  const { state, context, history, task } = data;
  const { runId, taskId } = state;
  const model = calls.find(c => c.runId === runId && c.role === 'Developer')?.model ?? null;
  const run = base(runId, taskId, control.id, context.control.sha256, digest(control), model);
  if (context.mode === 'aichat-files') run.agent = 'Codex + Claude Code';
  const files = {};
  run.attempt = state.attempt;
  const active = !terminal(state.status) && !suspended(state.status);
  if (active && pid) files['lock.json'] = { pid };
  for (const e of history) {
    const n = e.attempt;
    const prefix = 'attempt-' + n + '/';
    const details = n ? { attempt: n } : {};
    // Лише фактичний початок спроби відкриває builder. Resume не додає витрат повторно.
    let stage = states[e.to];
    ensure(stage, 'Невідомий стан.');
    if (e.sequence === 1) Object.assign(details, { taskId: control.id, executionDigest: run.executionDigest,
      reason: control.title });
    if (['RESUME', 'UNBLOCK', 'REVIEW_RETRY', 'TECHNICAL_RETRY'].includes(e.type)) {
      stage = e.type.toLowerCase().replaceAll('_', '-');
      details.reason = e.to;
    }
    if (stage === 'building') {
      const done = history.find(x => x.type === 'CAPTURE_CANDIDATE' && x.attempt === n);
      const builder = done ? load(prefix + 'builder.json') : null;
      const duration = done ? Date.parse(done.timestamp) - Date.parse(e.timestamp) : null;
      const record = builderRecord(builder, duration);
      if (!done && !active) record.status = 'interrupted';
      files[prefix + 'builder.json'] = record;
    }
    if (e.type === 'DEFECT' || e.type === 'REVIEW_PASSED') {
      const key = prefix + 'evidence.json';
      const evidence = publicEvidence(run, e, load(key), load(prefix + 'comparison.json'));
      ensure(evidence.status === (e.type === 'DEFECT' ? 'failed' : 'passed'), 'Суперечливий вердикт.');
      files[key] = evidence;
      run.candidateDigest = evidence.candidateDigest;
      run.evidencePath = key;
      run.evidenceDigest = sha256(json(evidence));
      const hashes = Object.fromEntries(Object.keys(files).filter(k => k.startsWith(prefix)).sort()
        .map(k => [k.slice(prefix.length), sha256(json(files[k]))]));
      run.attemptManifest = { files: hashes, digest: digest(hashes) };
      if (e.type === 'DEFECT') {
        details.failedChecks = evidence.checks.filter(g => g.status === 'failed').map(g => g.id);
        details.reason = context.mode === 'aichat-files' ? 'REWORK · AiChat' : 'REWORK · G5–G7 не запускали';
      } else {
        details.reason = 'Технічний успіх · G8 ' + (task.lastRunId === runId ? task.g8 ?? '—' : 'див. Task');
        if (task.lastRunId === runId && task.integration?.repository) {
          const { status, resultUrl, head, mergeSha } = task.integration;
          details.reason += ' · ' + task.status + ' · ' + (status ?? 'PENDING')
            + ' · ' + (mergeSha ?? head).slice(0,12) + (resultUrl ? ' · ' + resultUrl : '');
        }
      }
    }
    if (stage === 'interrupted' || stage === 'failed') {
      const reason = e.facts.stop || e.reason.includes('STOP') ? 'STOP'
        : e.to === 'CANCELLED' ? 'скасовано користувачем'
        : e.to === 'PAUSED' ? (e.reason.includes('без кінцевого запису') ? 'втрата процесу' : 'пауза')
        : e.to === 'FAILED' ? 'вичерпано ліміт' : 'технічна перешкода';
      details.reason = e.to + ' · ' + reason + ' · деталі в CLI';
    }
    append(run, e.timestamp, stage, details);
  }
  if (active && !pid) append(run, state.updatedAt, 'interrupted', { reason: 'Власник недоступний · перевірте run status' });
  if (run.state === 'passed') ensure(run.candidateDigest === state.candidateHash, 'Інший кандидат.');
  files['run.json'] = run;
  return files;
}
