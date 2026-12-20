import { appendFileSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { transitionRun } from '../state/transitions.mjs';
import { inspect } from '../storage/tasks.mjs';
import { directory } from '../verification/control.mjs';
import { ensure, json, sha256 } from '../verification/gates.mjs';
import { read, save, validateRunId } from '../workspace/files.mjs';
import { elapsed, terminal } from './budget.mjs';

export function runIds(includeReservations = false) {
  if (!inspect(join(directory([]), 'runs'))) return [];
  return readdirSync(directory(['runs'])).filter(id => /^RUN-\d{3,}$/.test(id))
    .filter(id => includeReservations || inspect(join(directory(['runs', id]), 'run.json')))
    .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
}

export function reserveRun() {
  const parent = directory(['runs'], true);
  const number = Number(runIds(true).at(-1)?.slice(4) ?? 0) + 1;
  const id = 'RUN-' + String(number).padStart(3, '0');
  validateRunId(id);
  ensure(!inspect(join(directory(['workspaces'], true), id)), 'Знайдено робочу копію без Run.');
  mkdirSync(join(parent, id));
  return id;
}

function artifact(id, key, create = false) {
  validateRunId(id);
  const parts = key.split('/');
  const name = parts.pop();
  ensure(/^[\w-]+\.(json|md|patch|mjs)$/.test(name), 'Некоректне ім’я доказу.');
  return join(directory(['runs', id, ...parts], create), name);
}

export function put(id, key, value) {
  const path = artifact(id, key, true);
  const data = typeof value === 'string' ? value : json(value);
  if (inspect(path)) {
    ensure(read(path).equals(Buffer.from(data)), 'Раніше записаний доказ відрізняється · ' + key);
    return sha256(data);
  }
  return save(path, data);
}

export function get(id, key) {
  return read(artifact(id, key));
}

export const report = (id, key) => JSON.parse(get(id, key));

function verifyArtifacts(runId, taskId, artifacts) {
  for (const [key, digest] of Object.entries(artifacts)) {
    const bytes = get(runId, key);
    ensure(sha256(bytes) === digest, 'Підміна доказу ' + key);
    if (!key.endsWith('/evidence.json')) continue;
    const evidence = JSON.parse(bytes);
    if (evidence.gates.G5?.receipt) {
      const dir = directory(['control', taskId, 'evidence', runId, 'attempt-' + evidence.attempt]);
      ensure(sha256(read(join(dir, 'G5.json'))) === evidence.gates.G5.receipt,
        'Підміна захищеного звіту G5.');
    }
  }
}

function reduce(state, event) {
  const { runId, taskId, sequence, type, facts, timestamp, details } = event;
  ensure(sequence === (state?.revision ?? 0) + 1 && event.previousHash === (state?.lastHash ?? null)
    && event.from === (state?.status ?? null), 'Порушено послідовність подій Run.');
  if (!state) {
    ensure(type === 'RUN_CREATED' && details.contextHash, 'Потрібна подія створення Run.');
    return { runId, taskId, status: 'CREATED', attempt: 0, createdAt: timestamp, contextHash: details.contextHash };
  }
  ensure(state.runId === runId && state.taskId === taskId, 'Подія іншого запуску.');
  const next = transitionRun(state, type, facts);
  if (type === 'START_ATTEMPT' || type === 'RETRY') {
    next.attempt++;
    delete next.candidateHash;
  }
  if (type === 'CAPTURE_CANDIDATE') next.candidateHash = details.candidateHash;
  if (terminal(next.status)) next.finishedAt = timestamp;
  return next;
}

function apply(state, event) {
  const next = reduce(state, event);
  if (event.details.timed || state?.elapsedMs !== undefined) {
    next.elapsedMs = state ? elapsed(state, Date.parse(event.timestamp)) : 0;
    next.technicalRetries = (state?.technicalRetries ?? 0) + Number(event.type === 'TECHNICAL_RETRY');
    next.reviewRetries = (state?.reviewRetries ?? 0) + Number(event.type === 'REVIEW_RETRY');
  }
  const body = { ...event, to: next.status, attempt: next.attempt };
  const hash = sha256(JSON.stringify(body));
  return {
    entry: { ...body, hash },
    state: { ...next, revision: event.sequence, lastHash: hash, updatedAt: event.timestamp },
  };
}

export function record(run, type, facts, reason, artifacts = {}, details = {}) {
  const { runId, taskId, state } = run;
  verifyArtifacts(runId, taskId, artifacts);
  const dir = directory(['runs', runId]);
  const next = apply(state, {
    runId, taskId, type, sequence: (state?.revision ?? 0) + 1, timestamp: new Date().toISOString(),
    actor: 'controller', from: state?.status ?? null, previousHash: state?.lastHash ?? null,
    facts, reason, artifacts, details,
  });
  const path = join(dir, 'history.jsonl');
  ensure(Boolean(inspect(path)) === Boolean(state), 'Неочікуваний стан журналу Run.');
  appendFileSync(path, JSON.stringify(next.entry) + '\n', { flush: true });
  const temp = join(dir, '.run-' + randomUUID());
  save(temp, json(next.state));
  renameSync(temp, join(dir, 'run.json'));
  run.state = next.state;
  if (type !== 'RUN_CREATED' && !terminal(next.state.status)) process.emit('factory:changed');
}

// Повторюємо переходи без викликів агентів. Файли звіряємо з відбитками, отриманими під час їх створення.
export function audit(runId, expectedHash, repair = false) {
  validateRunId(runId);
  const text = read(join(directory(['runs', runId]), 'history.jsonl')).toString();
  ensure(text.endsWith('\n'), 'Незавершений журнал Run.');
  const history = text.trimEnd().split('\n').map(line => JSON.parse(line));
  let state, previous;
  for (const entry of history) {
    const { hash, to, attempt, ...event } = entry;
    const next = apply(state, event);
    ensure(event.runId === runId && isDeepStrictEqual(entry, next.entry), 'Підміна журналу Run.');
    verifyArtifacts(runId, event.taskId, event.artifacts);
    previous = state;
    state = next.state;
  }
  const saved = report(runId, 'run.json');
  if (repair && isDeepStrictEqual(previous, saved)) {
    const dir = directory(['runs', runId]);
    const temp = join(dir, '.recover-' + randomUUID());
    save(temp, json(state));
    renameSync(temp, join(dir, 'run.json'));
  } else ensure(isDeepStrictEqual(state, saved) && (!expectedHash || expectedHash === state.lastHash),
    'Стан Run не збігається з журналом.');
  const context = report(runId, 'execution-context.json');
  ensure(sha256(json(context)) === state.contextHash && context.taskId === state.taskId
    && context.runId === runId, 'Невідповідний контекст запуску.');
  return { state, context, history };
}
