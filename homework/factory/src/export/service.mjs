import { fork } from 'node:child_process';
import { join } from 'node:path';
import { readdirSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { inspect, ownerExited } from '../storage/tasks.mjs';
import { directory } from '../verification/control.mjs';
import { ensure } from '../verification/gates.mjs';
import { read, save } from '../workspace/files.mjs';
import { configPath } from './publish.mjs';

export const url = 'http://127.0.0.1:4318';
export const serviceDir = join(directory([]), 'logs', 'dashboard');
export const metadata = join(serviceDir, 'service.json');

export function running() {
  const lock = join(serviceDir, '.lock');
  try {
    if (!inspect(lock)?.isDirectory()) return null;
    const [name] = readdirSync(lock);
    if (!name || ownerExited(name)) return null;
    const info = JSON.parse(read(metadata));
    ensure(name.startsWith(info.pid + '-') && /^[a-f0-9-]{36}$/.test(info.token), 'Інший власник Dashboard.');
    return info;
  } catch (e) {
    if (e.code === 'ENOENT' || !inspect(metadata) || !inspect(lock)) return null;
    throw e;
  }
}

export async function health() {
  const response = await fetch(url + '/api/snapshot', { signal: AbortSignal.timeout(5000), redirect: 'error' });
  ensure(response.ok, 'Dashboard API недоступне.');
  const data = await response.json();
  ensure(data.sources?.[0]?.name === 'AiChat' && data.sources[0].ok, 'Dashboard не прочитав експорт AiChat.');
  return data;
}

export async function start() {
  const active = running();
  if (active) {
    await health();
    return 'Dashboard уже працює · ' + url + ' · PID ' + active.pid;
  }
  const root = directory([]);
  ensure(inspect(join(root, 'dashboard', 'src', 'server', 'main.ts'))?.isFile()
    && inspect(join(root, 'dashboard', 'dist', 'index.html'))?.isFile(),
    'Потрібні локальний Dashboard і його збірка dashboard/dist.');
  return new Promise((resolve, reject) => {
    const worker = fork(new URL('./server.mjs', import.meta.url),
      ['--config', configPath, '--host', '127.0.0.1', '--port', '4318'], {
        cwd: root, detached: true, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      });
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('Dashboard не запустився. Перевірте порт 4318 і локальну збірку.')));
    worker.once('message', reply => {
      worker.unref();
      worker.channel?.unref();
      if (reply.error) reject(new Error(reply.error));
      else resolve('Dashboard · ' + url + ' · PID ' + worker.pid + ' · Run ' + reply.count);
    });
  });
}

export async function stop() {
  const active = running();
  if (!active) return 'Dashboard зупинено.';
  // Не надсилаємо сигнали за PID із файла. Сеанс сам обробляє тільки власний маркер.
  const file = join(serviceDir, 'stop-' + active.token);
  if (!inspect(file)) save(file, '');
  for (let i = 0; i < 100; i++) {
    await wait(50);
    if (ownerExited(active.pid + '-' + active.token)) return 'Dashboard зупинено.';
  }
  throw new Error('Зупинку Dashboard ще не підтверджено.');
}
