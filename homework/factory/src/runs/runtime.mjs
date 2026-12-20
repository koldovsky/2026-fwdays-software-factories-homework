import { join } from 'node:path';
import { unlinkSync, writeFileSync, existsSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { inspect, claimLock } from '../storage/tasks.mjs';
import { owner } from './ownership.mjs';
import { directory } from '../verification/control.mjs';
import { validateRunId } from '../workspace/files.mjs';
import { ensure } from '../verification/gates.mjs';
import { getTask } from '../tasks/manager.mjs';
import { limits, stopPath, suspended, terminal, watch } from './budget.mjs';
import { report, record, runIds, audit } from './manager.mjs';
import { advance, createRun, finishTask, validateInputs } from './orchestrator.mjs';

function controlDir(id) {
  validateRunId(id);
  return directory(['logs', 'runtime', id], true);
}

async function exclusive(fn) {
  const dir = directory(['logs', 'runtime'], true);
  const until = Date.now() + 15000;
  let release;
  while (!release) {
    try { release = claimLock(dir); }
    catch (e) {
      if (Date.now() >= until || (e.code && !['EEXIST', 'ENOENT'].includes(e.code))) throw e;
      await wait(25);
    }
  }
  try { return fn(); } finally { release(); }
}

function request(dir, name) {
  const path = join(dir, name);
  if (!inspect(path)) writeFileSync(path, '', { flag: 'wx' });
}

function consume(dir, name) {
  const file = join(dir, name);
  if (inspect(file)?.isFile()) unlinkSync(file);
}

function load(id) {
  const { state, context, history } = audit(id, undefined, true);
  const task = getTask(state.taskId);
  const link = task.history.find(e => e.type === 'START_RUN' && e.details.runId === id);
  ensure(link?.details.runHash === history[0].hash && link.details.contextHash === state.contextHash
    && link.previousHash === context.taskHash, 'Немає зв’язку з погодженим Task.');
  return { runId: id, taskId: state.taskId, context, state };
}

function cancel(run) {
  record(run, 'CANCEL', { cancelRequested: true, processesStopped: true, evidenceSaved: true,
    resourcesReleased: true }, 'Run скасовано. Попередні знімки збережено.');
}

function recoverOwner(run) {
  if (terminal(run.state.status)) return finishTask(run);
  const dir = controlDir(run.runId);
  if (existsSync(join(dir, 'cancel'))) {
    cancel(run);
    finishTask(run);
  } else if (!suspended(run.state.status)) {
    const reason = 'Процес завершився без кінцевого запису. Потрібне явне відновлення.';
    record(run, 'PAUSE', { pauseRequested: true, reason }, reason);
  }
}

// Відновлення припустиме лише за відсутності живого власника і під блокуванням.
export async function reconcile(id) {
  validateRunId(id);
  if (owner(id)) return;
  const saved = report(id, 'run.json');
  if (terminal(saved.status) && getTask(saved.taskId).state.activeRunId !== id) return;
  await exclusive(() => {
    if (owner(id)) return;
    const release = claimLock(controlDir(id));
    try { recoverOwner(load(id)); } finally { release(); }
  });
}

function capacity(policy, exclude) {
  let count = 0;
  let ceiling = policy.parallelRuns;
  for (const id of runIds()) {
    if (id === exclude) continue;
    const state = report(id, 'run.json');
    if (terminal(state.status) || suspended(state.status)) continue;
    if (!owner(id)) {
      const release = claimLock(controlDir(id));
      try { recoverOwner(load(id)); } finally { release(); }
      continue;
    }
    count++;
    ceiling = Math.min(ceiling, report(id, 'execution-context.json').limits.parallelRuns);
  }
  ensure(count < ceiling, 'Вичерпано паралельні слоти фабрики.');
}

function begin({ action, id, retry }) {
  ensure(!existsSync(stopPath), 'STOP активний. Нові дії заборонені.');
  let run;
  if (action === 'start') {
    const { state, notice } = getTask(id);
    ensure(!notice, notice + ' Команду не застосовано. Перевірте task show.');
    const active = state.activeRunId;
    if (active) {
      if (!owner(active)) {
        const release = claimLock(controlDir(active));
        try { recoverOwner(load(active)); } finally { release(); }
      }
      return { existing: active };
    }
    const policy = limits();
    capacity(policy);
    run = createRun(id, policy, retry);
  } else {
    validateRunId(id);
    if (owner(id)) return { existing: id };
    run = load(id);
    recoverOwner(run);
    ensure(suspended(run.state.status), 'Відновити можна тільки PAUSED або BLOCKED.');
    capacity(run.context.limits, id);
    validateInputs(run);
  }

  const dir = controlDir(run.runId);
  const release = claimLock(dir);
  try {
    if (action === 'resume') {
      ensure(!existsSync(stopPath), 'STOP активний.');
      consume(dir, 'pause');
      if (run.state.status === 'BLOCKED') {
        record(run, 'UNBLOCK', { obstacleRemoved: true, stop: false }, 'Явний повтор після блокування');
      } else {
        record(run, 'RESUME', { resumeRequested: true, snapshotVerified: true, stop: false },
          'Відновлення після перевірки зафіксованого стану');
      }
    }
    return { run, release, dir };
  } catch (error) { release(); throw error; }
}

function handleError(run, e) {
  const { state, context } = run;
  if (e.code === 'CANCEL') return cancel(run);
  if (['PAUSE', 'STOP'].includes(e.code)) {
    return record(run, 'PAUSE', { pauseRequested: true, stop: e.code === 'STOP', reason: e.message }, e.message);
  }
  const review = state.status === 'REVIEWING';
  if (['EAGAIN', 'EBUSY', 'ETIMEDOUT', 'ECONNRESET'].includes(e.code)) {
    const count = review ? state.reviewRetries : state.technicalRetries;
    const max = review ? context.limits.reviewRetries : context.limits.technicalRetries;
    if (count < max) {
      return record(run, review ? 'REVIEW_RETRY' : 'TECHNICAL_RETRY', { safe: true },
        'Повтор без зміни спроби · ' + e.code);
    }
    return record(run, 'EXHAUST_LIMIT', { limitReached: true, reason: 'Вичерпано повтори ' + e.code },
      'Вичерпано повтори ' + e.code);
  }
  if (e.code === 'LIMIT') {
    return record(run, 'EXHAUST_LIMIT', { limitReached: true, reason: e.message }, e.message);
  }
  record(run, 'BLOCK', { reason: e.message }, e.message);
}

export async function execute(options, notify = () => {}) {
  const { existing, run, release, dir } = await exclusive(() => begin(options));
  if (existing) {
    notify(existing);
    return existing;
  }
  try {
    notify(run.runId);
    watch(run, run.context.limits, dir);
    while (!terminal(run.state.status) && !suspended(run.state.status)) {
      try { await advance(run); } catch (error) { handleError(run, error); }
    }
    if (terminal(run.state.status)) finishTask(run);
    return run.runId;
  } finally {
    watch(null);
    release();
    process.emit('factory:changed');
  }
}

export async function control(id, action) {
  validateRunId(id);
  await exclusive(() => {
    const state = report(id, 'run.json');
    if (terminal(state.status) || (action === 'pause' && suspended(state.status))) return;
    const dir = controlDir(id);
    request(dir, action);
    if (!owner(id)) {
      const release = claimLock(dir);
      try { recoverOwner(load(id)); } finally { release(); }
    }
  });
  const until = Date.now() + 15000;
  while (owner(id) && Date.now() < until) await wait(35);
  ensure(!owner(id), 'Запит збережено, очікується зупинка процесу.');
  await reconcile(id);
}

export async function stopAll() {
  writeFileSync(stopPath, '', { flag: 'a' });
  const ids = await exclusive(() => runIds().filter(id => !terminal(report(id, 'run.json').status)));
  await Promise.all(ids.map(id => control(id, 'pause')));
  return 'STOP активний. Після видалення файла STOP відновлюйте кожен Run явно.';
}
