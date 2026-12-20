import { readdirSync, renameSync, rmSync, utimesSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { claimLock, inspect } from '../storage/tasks.mjs';
import { directory } from '../verification/control.mjs';
import { ensure, json, sha256 } from '../verification/gates.mjs';
import { read, save, scan } from '../workspace/files.mjs';
import { project } from './project.mjs';

const base = ['exports', 'dashboard'];
export const configPath = join(directory([]), ...base, 'dashboard.json');
const generation = /^v-[0-9a-f-]{36}$/;

function configuration(view, version, publishedAt) {
  const path = './' + version + '/';
  return {
    sources: [{ name: 'AiChat', kind: 'next-store', path: path + 'next-store',
      control: view.controls.map(id => path + 'control/' + id) },
      ...(view.probes ? [{ name: 'CLI Lab', kind: 'next-store', path: path + 'lab' }] : [])],
    export: { version, publishedAt, fingerprint: view.fingerprint, count: view.count,
      issues: view.issues, metrics: path + 'metrics.json' },
  };
}

// Поточна копія має збігатися і з джерелом, і з фактичними файлами на диску.
function matches(view) {
  try {
    const config = JSON.parse(read(configPath));
    const { version, publishedAt } = config.export;
    if (!generation.test(version) || !isDeepStrictEqual(config, configuration(view, version, publishedAt))) return false;
    const dir = directory([...base, version]);
    directory([...base, version, 'next-store']);
    const seen = new Set();
    scan(dir, (key, path) => {
      ensure(Object.hasOwn(view.files, key) && read(path).equals(Buffer.from(json(view.files[key]))), 'Копію змінено.');
      seen.add(key);
    });
    return seen.size === Object.keys(view.files).length;
  } catch { return false; }
}

export function exportStatus() {
  const view = project();
  const stale = !matches(view);
  return { stale, ...view, metrics: view.files['metrics.json'] };
}

function collect(parent, keep) {
  for (const name of readdirSync(parent)) {
    if (!generation.test(name) || name === keep) continue;
    const path = join(parent, name);
    try {
      const stat = inspect(path);
      if (!stat.isDirectory()) continue;
      const receipt = join(parent, name + '.receipt');
      const mark = inspect(receipt);
      if (!mark?.isFile() || mark.nlink !== 1 || Date.now() - mark.mtimeMs < 60000) continue;
      const inventory = {};
      scan(path, (key, file) => { inventory[key] = sha256(read(file)); });
      if (!isDeepStrictEqual(inventory, JSON.parse(read(receipt)))) continue;
      scan(path);
      ensure(dirname(path) === parent, 'Межі експорту.');
      rmSync(path, { recursive: true });
      rmSync(receipt);
    } catch { /* Зайняті або змінені копії залишаємо без змін. */ }
  }
}

export function publish(force = false) {
  const parent = directory(base, true);
  let release;
  const until = Date.now() + (force ? 3000 : 0);
  while (!release) {
    try { release = claimLock(parent); }
    catch (error) {
      if (Date.now() >= until) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    const view = project();
    if (!force && matches(view)) return view;
    const version = 'v-' + randomUUID();
    directory([...base, version, 'next-store'], true);
    const inventory = {};
    for (const [key, data] of Object.entries(view.files)) {
      const parts = key.split('/');
      const name = parts.pop();
      const dir = directory([...base, version, ...parts], true);
      inventory[key] = save(join(dir, name), json(data));
    }
    save(join(parent, version + '.receipt'), json(inventory));
    // Новий читач бачить усі нові дані разом. Старий дочитує незмінну попередню версію.
    const temp = join(parent, '.config-' + randomUUID());
    save(temp, json(configuration(view, version, new Date().toISOString())));
    // Відраховуємо час для читачів від заміни конфігурації, навіть якщо копію створено давно.
    try {
      const old = JSON.parse(read(configPath)).export.version;
      if (generation.test(old)) {
        const receipt = join(parent, old + '.receipt');
        if (inspect(receipt)?.nlink === 1) utimesSync(receipt, new Date(), new Date());
      }
    } catch { /* Перший експорт або відновлення пошкодженої конфігурації. */ }
    renameSync(temp, configPath);
    collect(parent, version);
    return view;
  } finally { release(); }
}

export function refresh() {
  try {
    if (inspect(configPath)) publish();
  } catch (error) {
    // Збій проєкції не змінює вердикт Run. Сервер повторить публікацію під час наступної перевірки.
    if (!error.message.includes('заблоковано')) process.emitWarning('Dashboard · експорт не оновлено.');
  }
}
