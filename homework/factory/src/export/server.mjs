import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { renameSync, unlinkSync } from 'node:fs';
import { claimLock, inspect } from '../storage/tasks.mjs';
import { directory } from '../verification/control.mjs';
import { json } from '../verification/gates.mjs';
import { save } from '../workspace/files.mjs';
import { publish } from './publish.mjs';
import { health, metadata, serviceDir } from './service.mjs';

const token = randomUUID();
const stop = join(serviceDir, 'stop-' + token);
let release;
try {
  release = claimLock(directory(['logs', 'dashboard'], true));
  const view = publish(true);
  // Оригінальний сервер читає --config, --host і --port та віддає оригінальну збірку dist.
  await import('../../dashboard/src/server/main.ts');
  await health();
  const temp = join(serviceDir, token);
  save(temp, json({ pid: process.pid, token }));
  renameSync(temp, metadata);
  if (process.connected) process.send({ count: view.count }, () => { if (process.connected) process.disconnect(); });
  setInterval(() => {
    if (!inspect(stop)) return;
    unlinkSync(stop);
    unlinkSync(metadata);
    release();
    process.exit(0);
  }, 125);
  // Ловимо позаштатні зміни й зникнення первинних доказів навіть без подій CLI.
  setInterval(() => {
    try { publish(); } catch { /* Повтор під час наступного опитування. Стан перевіряє dashboard status. */ }
  }, 1800);
} catch (error) {
  release?.();
  if (process.connected) process.send({ error: error.message }, () => process.exit(1));
  else process.exit(1);
}
