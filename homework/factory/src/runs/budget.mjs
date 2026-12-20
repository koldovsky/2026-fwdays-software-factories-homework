import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { deserialize, serialize } from 'node:v8';
import { existsSync, readFileSync } from 'node:fs';
import { ensure } from '../verification/gates.mjs';

export const root = resolve(import.meta.dirname, '../..');
export const stopPath = join(root, 'STOP');
export const terminal = status => ['PASSED', 'CANCELLED', 'FAILED'].includes(status);
export const suspended = status => ['PAUSED', 'BLOCKED'].includes(status);

export function limits() {
  const policy = JSON.parse(readFileSync(join(root, 'config', 'limits.json')));
  const keys = ['parallelRuns', 'runsPerTask', 'attempts', 'runMs', 'agentMs', 'checkMs',
    'reviewRetries', 'technicalRetries'];
  ensure(Object.keys(policy).length === keys.length && keys.every(k => Number.isSafeInteger(policy[k])
    && policy[k] >= (k.endsWith('Retries') ? 0 : 1)), 'Перевірте config/limits.json.');
  return policy;
}

export function elapsed(state, now = Date.now()) {
  const running = !suspended(state.status) && !terminal(state.status);
  return (state.elapsedMs ?? 0) + (running ? Math.max(0, now - Date.parse(state.updatedAt)) : 0);
}

export function interruption(code, message) {
  return Object.assign(new Error(message), { code });
}

export function signal(dir) {
  if (existsSync(join(dir, 'cancel'))) return 'CANCEL';
  if (existsSync(stopPath)) return 'STOP';
  if (existsSync(join(dir, 'pause'))) return 'PAUSE';
}

let session;
export function watch(run, policy, dir) {
  session = run ? { run, policy, dir } : undefined;
}

export function checkpoint() {
  if (!session) return;
  const { run, policy, dir } = session;
  const request = signal(dir);
  if (request) throw interruption(request, request === 'STOP' ? 'Отримано STOP' : 'Запит ' + request);
  const left = policy.runMs - elapsed(run.state);
  if (left <= 0) throw interruption('LIMIT', 'Вичерпано час Run.');
  return left;
}

// Не копіюємо stderr, підказки чи повідомлення виконавця до журналу Run.
function invokeAgent(fn) {
  try { return fn(); }
  catch (error) {
    const code = error?.code;
    if (code === 'QUOTA') throw interruption(code, 'Квота провайдера вичерпана.');
    if (['EAGAIN', 'EBUSY', 'ETIMEDOUT', 'ECONNRESET'].includes(code)) {
      throw interruption(code, 'Тимчасова помилка агента.');
    }
    throw interruption('AGENT_ERROR', 'Помилка агента. Вивід не включено до журналу.');
  }
}

export function agentCall(fn) {
  if (!session) return invokeAgent(fn);
  checkpoint();
  const start = Date.now();
  session.agentUntil = start + session.policy.agentMs;
  try {
    const result = invokeAgent(fn);
    checkpoint();
    if (Date.now() >= session.agentUntil) throw interruption('LIMIT', 'Вичерпано час агента.');
    return result;
  } finally {
    delete session.agentUntil;
  }
}

// Синхронний API для Git і тестів. Наглядач залишається чутливим до сигналів під час виклику.
export function command(program, args, options) {
  if (!session) {
    ensure(!existsSync(stopPath), 'STOP активний. Нові виклики заборонені.');
    return spawnSync(program, args, options);
  }
  const left = checkpoint();
  const { policy, dir, agentUntil } = session;
  const duration = Math.min(left, agentUntil ? agentUntil - Date.now() : policy.checkMs, options.timeout);
  const deadline = Date.now() + duration;
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./child.mjs', import.meta.url))], {
    input: serialize({ program, args, options, deadline, dir, owner: process.pid }),
    maxBuffer: 2 * options.maxBuffer + 65536, windowsHide: true,
  });
  if (result.error) throw result.error;
  ensure(result.status === 0, 'Не вдалося завершити контрольований процес.');
  const response = deserialize(result.stdout);
  if (response.code) throw interruption(response.code, response.message);
  checkpoint();
  return response;
}
