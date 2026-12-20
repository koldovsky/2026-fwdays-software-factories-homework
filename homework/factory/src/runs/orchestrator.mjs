import { join } from 'node:path';
import { renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { inspect } from '../storage/tasks.mjs';
import { fingerprint, scan } from '../workspace/files.mjs';
import { checkpoint, agentCall, interruption, terminal } from './budget.mjs';
import { isDeepStrictEqual } from 'node:util';
import { getTask, changeTask } from '../tasks/manager.mjs';
import { readDocument } from '../storage/documents.mjs';
import { directory, openControl } from '../verification/control.mjs';
import { preflight } from '../verification/demo.mjs';
import { ensure, json, sha256 } from '../verification/gates.mjs';
import { prepareWorkspace, captureSnapshot, verifySnapshot, restoreSnapshot } from '../workspace/index.mjs';
import { git } from '../workspace/git.mjs';
import { createTrainingBase, developer, testCommand } from './training.mjs';
import { checkCandidate, finishAttempt } from './checks.mjs';
import { reserveRun, record, audit, report, put } from './manager.mjs';
import { proofPack } from './proof.mjs';
import { createLive, validateLive, advanceLive } from './live.mjs';
import { requireMode, requireContext, requireCheck } from '../security/policy.mjs';

function freeze(taskId, state, project, runId, limits, source, bundle, security) {
  const artifacts = {};
  for (const kind of ['requirements', 'plan']) {
    const name = kind + '.md';
    const text = readDocument(taskId, name);
    ensure(sha256(text) === state.approvals[kind].sha256, 'Документ змінився до запуску.');
    artifacts['inputs/' + name] = put(runId, 'inputs/' + name, text);
  }
  const context = {
    taskId, runId, mode: 'training', taskRevision: state.revision, taskHash: state.lastEventHash,
    documentVersions: state.documentVersions, documentHashes: state.documentHashes,
    approvals: state.approvals, control: bundle.anchor, baseSha: project.baseSha,
    repository: 'logs/training/' + runId, profile: bundle.manifest.profile.name,
    ...(state.rework ? { rework: state.rework } : {}),
    allowedChanges: ['search.mjs'], simulatedRoles: ['Developer', 'QA', 'Reviewer'],
    checks: ['G1 scope', 'G2 node --check', 'G3 REG-001', 'G4 public', 'G5 holdout', 'G6 simulated', 'G7 simulated'],
    limits, source, security,
    tools: { node: process.version, git: git(project.repository, ['--version']).toString().trim() },
  };
  artifacts['execution-context.json'] = put(runId, 'execution-context.json', context);
  return { context, artifacts };
}


export function createRun(taskId, limits, retry) {
  const task = getTask(taskId);
  let { state } = task;
  ensure(!task.notice && !state.activeRunId, task.notice ?? 'У завдання вже є активний Run.');
  ensure(task.history.filter(e => e.type === 'START_RUN').length < limits.runsPerTask,
    'Вичерпано ліміт Run завдання. Потрібен перегляд бюджету.');
  ensure(state.status === 'READY' || state.status === 'NEEDS_ATTENTION', 'Потрібне завдання у READY.');
  const bundle = preflight(taskId, state);
  if (bundle.manifest.adapter === 'aichat-files') return createLive(taskId, state, limits, retry);
  const security = requireMode('training', 'feature');
  ensure(bundle.manifest.profile.name === 'search-model'
    && bundle.suites.G4.some(row => row.id === 'case-fold'), 'Підтримується навчальний пошук.');
  let source = null;
  if (state.status === 'NEEDS_ATTENTION') {
    ensure(retry, 'Оберіть --clean або --from RUN-001 --attempt 1.');
    if (retry.runId) {
      const old = inspectRun(retry.runId);
      ensure(old.state.taskId === taskId && terminal(old.state.status)
        && old.context.control.sha256 === state.control.sha256
        && old.history.some(e => e.artifacts['attempt-' + retry.attempt + '/builder.json']),
        'Потрібна зафіксована спроба цього завдання.');
      source = report(retry.runId, 'attempt-' + retry.attempt + '/builder.json').snapshot;
    }
  } else ensure(!retry, 'Повтор доступний у NEEDS_ATTENTION.');
  const runId = reserveRun();
  const run = { taskId, runId };
  const project = createTrainingBase(runId, source ?? state.rework);
  if (retry) {
    changeTask(taskId, 'retryRun', state.revision, { retryRequested: true, source });
    state = getTask(taskId).state;
  }
  const { context, artifacts } = freeze(taskId, state, project, runId, limits, source, bundle, security);
  const contextHash = artifacts['execution-context.json'];
  record(run, 'RUN_CREATED', {}, 'Зафіксовано навчальну базу та вхідні документи', artifacts,
    { contextHash, timed: true });
  changeTask(taskId, 'startRun', state.revision, {
    runId, contextHash, runHash: run.state.lastHash,
    approvalsValid: true, resourcesAvailable: true, dependenciesReady: true,
  });
  return { ...run, context };
}

export function finishTask(run) {
  const { state, taskId, runId } = run;
  const task = getTask(taskId);
  if (task.state.activeRunId !== runId) return;
  if (state.status === 'PASSED') openControl(taskId, task.state);
  audit(runId, state.lastHash);
  const command = { PASSED: 'passRun', FAILED: 'failRun', CANCELLED: 'cancelRun' }[state.status];
  ensure(command, 'Run не завершено.');
  changeTask(taskId, command, task.state.revision, { runId, runStatus: state.status,
    ...(run.context.mode === 'aichat-files' ? { mode: run.context.mode } : {}),
    runHash: state.lastHash, contextHash: state.contextHash,
    ...(state.status === 'PASSED' ? { candidateHash: state.candidateHash }
      : { reason: state.reason ?? 'Запуск скасовано за запитом' }) });
}

function workspace(run) {
  const { runId, context } = run;
  return { root: directory([]), repository: directory(['logs', 'training', runId]),
    runId, baseSha: context.baseSha, baselineHash: report(runId, 'G0.json').baselineHash };
}

// До G0 розробник ще не працював. Неповний клон зберігаємо окремо для діагностики.
function preservePartial(parent, name) {
  const path = join(parent, name);
  const stat = inspect(path);
  if (!stat) return;
  if (stat.isDirectory()) scan(path);
  renameSync(path, join(parent, '.interrupted-' + name + '-' + randomUUID()));
}

function prepare(run, bundle) {
  const { runId, context } = run;
  const dir = directory(['runs', runId]);
  preservePartial(directory(['workspaces'], true), runId);
  for (const name of ['baseline.json', 'G0.json', 'snapshots']) preservePartial(dir, name);
  const inputs = {};
  for (const name of ['requirements.md', 'plan.md']) inputs[name] = readDocument(run.taskId, name);
  inputs['public.json'] = json(bundle.suites.G4.map(({ id, criterion, input }) => ({ id, criterion, input })));
  if (context.rework) inputs['instructions.md'] = context.rework.reason;
  requireCheck(testCommand);
  const ws = prepareWorkspace({ repository: directory(['logs', 'training', runId]), baseSha: context.baseSha,
    runId, context: inputs, testCommand, reserved: true });
  const baseline = report(runId, 'baseline.json');
  ensure(baseline.tests.status === 'PASSED' && baseline.tests.stdout.trim() === 'REG-001 PASSED',
    'G0 BLOCKED · базовий тест не підтверджено.');
  if (context.source) restoreSnapshot(ws, context.source);
  const g0 = { status: 'PASSED', baseSha: ws.baseSha, control: bundle.anchor, baselineHash: ws.baselineHash,
    criteria: bundle.coverage.length, publicCases: bundle.suites.G4.length, hiddenCases: bundle.suites.G5.length };
  record(run, 'START_ATTEMPT', { workspaceReady: true, baselineReady: true, g0Passed: true },
    'G0 PASSED · перша спроба', { 'baseline.json': ws.baselineHash, 'G0.json': put(runId, 'G0.json', g0) });
}

function build(run) {
  const { runId, state, context } = run;
  const n = state.attempt;
  const source = directory(['workspaces', runId, 'source']);
  const feedback = n > 1 ? report(runId, 'attempt-' + (n - 1) + '/feedback.json') : null;
  const restored = n === 1 && context.source;
  if (restored) ensure(fingerprint(source).candidateHash === restored.candidateHash, 'Змінено відновлену спробу.');
  const builder = restored ? { role: 'Restore', source: restored, changed: [] }
    : agentCall(() => developer(source, feedback));
  const snapshots = directory(['runs', runId, 'snapshots']);
  const subdir = 'attempt-' + String(n).padStart(3, '0');
  preservePartial(snapshots, subdir);
  const ref = captureSnapshot(workspace(run), n);
  const key = 'snapshots/' + subdir + '/';
  const metadata = report(runId, key + 'metadata.json');
  ensure(sha256(json(metadata)) === ref.metadataHash, 'Підміна маніфесту.');
  const builderKey = 'attempt-' + n + '/builder.json';
  const attemptDir = directory(['runs', runId, 'attempt-' + n], true);
  preservePartial(attemptDir, 'builder.json');
  const builderHash = put(runId, builderKey, { ...builder, runId, attempt: n, snapshot: ref });
  record(run, 'CAPTURE_CANDIDATE', { developerFinished: true, snapshotSaved: true, diffSaved: true },
    'Зафіксовано кандидата', { [builderKey]: builderHash, [key + 'metadata.json']: ref.metadataHash,
      [key + 'changes.patch']: metadata.patchHash }, { candidateHash: ref.candidateHash });
}

async function verify(run, bundle) {
  const { runId, taskId, state } = run;
  const prefix = 'attempt-' + state.attempt + '/';
  const ref = report(runId, prefix + 'builder.json').snapshot;
  const result = await verifySnapshot(workspace(run), ref, target => checkCandidate(target, ref, bundle, taskId));
  if (result.feedback) {
    finishAttempt(ref, result);
    record(run, 'DEFECT', { defectConfirmed: result.gates.G4.status === 'FAILED' },
      'G4 FAILED · AC-001 · 1 ≠ 3. G5–G7 не запускали', result.artifacts);
    return;
  }
  const passed = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'].every(g => result.gates[g]?.status === 'PASSED');
  const key = prefix + 'verified.json';
  result.artifacts[key] = put(runId, key, { identity: result.identity, gates: result.gates });
  record(run, 'CHECKS_PASSED', { g1ThroughG6Passed: passed }, 'G1–G5 пройдено, G6 імітовано', result.artifacts);
}

function review(run) {
  const { runId, state, context } = run;
  const prefix = 'attempt-' + state.attempt + '/';
  const ref = report(runId, prefix + 'builder.json').snapshot;
  const result = { ...report(runId, prefix + 'verified.json'), artifacts: {} };
  const evidence = finishAttempt(ref, result);
  const attempts = Array.from({ length: state.attempt }, (_, i) => report(runId, 'attempt-' + (i + 1) + '/evidence.json'));
  result.artifacts['proof-pack.md'] = put(runId, 'proof-pack.md', proofPack(context, attempts));
  checkpoint();
  record(run, 'REVIEW_PASSED', { g7Passed: evidence.gates.G7.status === 'PASSED',
    integrityVerified: true, evidenceReady: true }, 'G7 імітовано. Пакет доказів готовий', result.artifacts);
}

export function validateInputs(run) {
  if (run.context.mode === 'aichat-files') validateLive(run.context);
  else requireContext(run.context);
  const { state } = getTask(run.taskId);
  ensure(state.activeRunId === run.runId && state.revision === run.context.taskRevision + 1
    && state.contextHash === run.state.contextHash, 'Змінився активний Run або версія Task.');
  audit(run.runId, run.state.lastHash);
  return openControl(run.taskId, state);
}

export async function advance(run) {
  checkpoint();
  const bundle = validateInputs(run);
  if (run.context.mode === 'aichat-files') return advanceLive(run, bundle, preservePartial);
  switch (run.state.status) {
    case 'CREATED': return record(run, 'PREPARE', { inputsFrozen: true }, 'Підготовка незалежного клону');
    case 'PREPARING': return prepare(run, bundle);
    case 'IMPLEMENTING': return build(run);
    case 'VERIFYING': return verify(run, bundle);
    case 'REVIEWING': return review(run);
    case 'REWORK':
      if (run.state.attempt >= run.context.limits.attempts) throw interruption('LIMIT', 'Вичерпано спроби розробника.');
      return record(run, 'RETRY', { feedbackSafe: true, resourcesAvailable: true }, 'Повтор із прикладом AC-001');
    default: throw new Error('Немає дії для стану ' + run.state.status);
  }
}

export function inspectRun(id) {
  const data = audit(id);
  return linkedRun(data, getTask(data.state.taskId));
}

export function linkedRun(data, task) {
  const { state, context, history } = data;
  const id = state.runId;
  const start = task.history.find(e => e.type === 'START_RUN' && e.details.runId === id);
  ensure(start?.details.runHash === history[0].hash && start.details.contextHash === state.contextHash
    && start.previousHash === context.taskHash, 'Порушено зв’язок Task і Run.');
  if (terminal(state.status)) {
    const finish = task.history.find(e => e.type === 'RUN_' + state.status && e.details.runId === id);
    ensure(finish?.details.runHash === state.lastHash && (state.status !== 'PASSED' || finish.details.candidateHash === state.candidateHash),
      'Task не підтверджує результат Run.');
  } else ensure(task.state.activeRunId === id, 'Task не підтверджує активний Run.');
  return { ...data, task: task.state };
}

export async function replayAttempt(id, number) {
  const { context, task, state } = inspectRun(id);
  if (context.mode === 'aichat-files') {
    validateLive(context);
    const { replayLive } = await import('./live-replay.mjs');
    const result = await replayLive({ context, task, state }, number);
    inspectRun(id);
    return result;
  }
  // Старі завершені навчальні Run передують фіксації політики.
  if (context.security) requireContext(context);
  else requireMode(context.mode, 'feature');
  ensure(terminal(state.status) && Number.isSafeInteger(number) && number >= 1 && number <= state.attempt,
    'Вкажіть наявну спробу завершеного навчального Run.');
  ensure(isDeepStrictEqual(task.control, context.control) && isDeepStrictEqual(task.approvals, context.approvals),
    'Поточне погодження або Control змінились.');
  const bundle = preflight(context.taskId, task);
  const evidence = report(id, 'attempt-' + number + '/evidence.json');
  const ref = evidence.snapshot;
  const ws = { root: directory([]), repository: directory(['logs', 'training', id]),
    runId: id, baseSha: context.baseSha, baselineHash: ref.baselineHash };
  const result = await verifySnapshot(ws, ref, target => checkCandidate(target, ref, bundle, context.taskId, true),
    { replay: true });
  for (const gate of ['G1', 'G2', 'G3', 'G4', 'G5']) {
    const expected = evidence.gates[gate];
    const actual = result.gates[gate];
    ensure(['status', 'passed', 'total'].every(key => expected?.[key] === actual?.[key]),
      'Повтор не збігається з доказами ' + gate);
  }
  inspectRun(id);
  return id + ' · спроба ' + number + ' · відтворено · G4 ' + result.gates.G4.status
    + ' · G5 ' + (result.gates.G5?.status ?? 'не запускали') + ' · ' + ref.candidateHash;
}
