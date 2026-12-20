import { readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { existingDirectory, inspect } from './tasks.mjs';
import { fingerprint } from '../tasks/journal.mjs';

const working = /^(requirements|plan|decisions)\.md$/;
const snapshot = /^versions\/(requirements|plan|decisions)\/v[1-9]\d*\.md$/;
const approval = /^approvals\/(requirements|plan|result)-v[1-9]\d*\.json$/;

// Жодне ім’я з журналу або незавершеного запису не є довіреним шляхом.
function artifactPath(id, name, create = false) {
  if (![working, snapshot, approval].some(pattern => pattern.test(name))) {
    throw new Error(`Невідомий артефакт ${name}.`);
  }
  const parts = name.split('/');
  const file = parts.pop();
  let path = existingDirectory(id);
  for (const part of parts) {
    path = join(path, part);
    const stat = inspect(path);
    if (!stat && create) mkdirSync(path);
    if (stat && !stat.isDirectory()) throw new Error(`Очікувався каталог ${part}.`);
  }
  return join(path, file);
}

function read(path) {
  const stat = inspect(path);
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('Потрібен окремий звичайний файл.');
  return readFileSync(path, 'utf8');
}

export function readDocument(id, name) {
  return read(artifactPath(id, name));
}

function replace(path, content) {
  const temp = path + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, content, { flag: 'wx', flush: true });
  try {
    renameSync(temp, path);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}

export function verifyArchive(id, history) {
  for (const event of history) {
    for (const [name, hash] of Object.entries(event.details?.files ?? {})) {
      if (working.test(name)) continue;
      const text = readDocument(id, name);
      if (text === null || fingerprint(text) !== hash) {
        throw new Error(`Порушено цілісність архіву ${id}/${name}.`);
      }
    }
  }
}

/**
 * Під блокуванням готуємо вміст до запису події. Після події дозволено
 * відновлювати лише файли з указаними в ній відбитками. Стан оновлюємо останнім.
 */
export function stageDocuments(id, event, files) {
  const hashes = event.details?.files;
  if (!hashes || !Object.keys(hashes).length) return () => {};
  const pending = join(existingDirectory(id), '.pending.json');
  const saved = read(pending);
  const recovery = files === undefined;
  const batch = recovery ? JSON.parse(saved) : { event: event.hash, files, before: {} };
  if (batch && batch.event !== event.hash) throw new Error('Невідповідність незавершеного запису.');
  const writes = [];
  for (const [name, hash] of Object.entries(hashes)) {
    const path = artifactPath(id, name, true);
    const old = read(path);
    const previous = old === null ? null : fingerprint(old);
    if (previous === hash && (recovery || working.test(name))) continue;
    if (!working.test(name) && old !== null) throw new Error(`Архівний файл ${name} вже існує.`);
    const text = batch?.files?.[name];
    if (typeof text !== 'string' || fingerprint(text) !== hash
        || (recovery && batch.before[name] !== previous)) {
      throw new Error(`Не вдалося безпечно відновити ${name}.`);
    }
    batch.before[name] = previous;
    writes.push({ path, text });
  }
  if (!recovery) replace(pending, JSON.stringify(batch));
  return () => {
    for (const { path, text } of writes) replace(path, text);
    if (batch) unlinkSync(pending);
  };
}
