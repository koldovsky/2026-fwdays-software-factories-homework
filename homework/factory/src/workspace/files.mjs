import { readdirSync, readFileSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { inspect } from '../storage/tasks.mjs';
import { ensure, json, sha256 } from '../verification/gates.mjs';

export function folder(parent, name, create = false) {
  const path = join(parent, name);
  if (create && !inspect(path)) mkdirSync(path);
  ensure(inspect(path)?.isDirectory() && relative(path, realpathSync.native(path)) === '',
    'Небезпечний або відсутній каталог ' + path);
  return path;
}

export function validateRunId(runId) {
  ensure(typeof runId === 'string' && /^RUN-(?!000$)(?:\d{3}|[1-9]\d{3,})$/.test(runId),
    'Некоректний ID запуску.');
}

export function location(root, runId, create = false, reserved = false) {
  validateRunId(runId);
  root = resolve(root);
  const workspaces = folder(root, 'workspaces', create);
  const runs = folder(root, 'runs', create);
  if (create) {
    ensure(!inspect(join(workspaces, runId)), 'Run вже існує.');
    if (reserved) folder(runs, runId);
    else mkdirSync(join(runs, runId));
    mkdirSync(join(workspaces, runId));
  }
  const work = folder(workspaces, runId);
  const evidence = folder(runs, runId);
  return { work, evidence, source: join(work, 'source') };
}

export function read(path) {
  const stat = inspect(path);
  ensure(stat?.isFile() && stat.nlink === 1, 'Відсутній або підмінений файл ' + path);
  return readFileSync(path);
}

export function save(path, data) {
  writeFileSync(path, data, { flag: 'wx', flush: true });
  return sha256(data);
}

// Перед видаленням обходимо також .git, context та output. Junction заборонені на будь-якій глибині.
export function scan(dir, visit, prefix = '') {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const stat = inspect(path);
    const key = prefix + name;
    if (visit && name.toLowerCase() === '.git') {
      ensure(!prefix && stat.isDirectory(), 'Вкладене сховище Git не підтримується.');
      continue;
    }
    if (stat.isDirectory()) scan(path, visit, key + '/');
    else {
      ensure(stat.isFile() && stat.nlink === 1, 'Заборонений тип файлу або жорстке посилання.');
      if (visit) visit(key, path, stat);
    }
  }
}

export function fingerprint(source) {
  const files = [];
  const stamps = [];
  scan(source, (path, file, stat) => {
    files.push({ path, sha256: sha256(read(file)), executable: !!(stat.mode & 0o111) });
    stamps.push([stat.ino, stat.ctimeMs, stat.mtimeMs]);
  });
  return { files, candidateHash: sha256(json(files)), stamp: sha256(json(stamps)) };
}
