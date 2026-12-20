import {
  appendFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../tasks');
const idPattern = /^TASK-(?!000$)(?:\d{3}|[1-9]\d{3,})$/;

/** @param {string} path */
export function inspect(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) {
    throw new Error(`Сховище не підтримує символічні посилання та junction (${path}).`);
  }
  return stat;
}

/** @param {string} id */
function taskPath(id) {
  if (!idPattern.test(id)) throw new Error('Некоректний ID. Приклад правильного ID — TASK-001.');
  return join(root, id);
}

/** @returns {string[]} Ідентифікатори у порядку створення. */
export function listTaskIds() {
  if (!inspect(root)) return [];
  return readdirSync(root).filter(name => idPattern.test(name))
    .sort((a, b) => a.length - b.length || a.localeCompare(b));
}

/** @param {string} id */
export function existingDirectory(id) {
  const dir = taskPath(id);
  if (!inspect(root)?.isDirectory() || !inspect(dir)?.isDirectory()) {
    throw new Error(`Завдання ${id} не знайдено.`);
  }
  return dir;
}

function parseHistory(text) {
  if (!text.endsWith('\n')) throw new Error('Незавершений запис у журналі. Перевірте history.jsonl.');
  try {
    return text.slice(0, -1).split('\n').map(line => {
      const event = JSON.parse(line);
      if (JSON.stringify(event) !== line) throw new Error();
      return event;
    });
  } catch {
    throw new Error('Порушено формат журналу history.jsonl.');
  }
}

/** @param {string} id */
export function readTask(id) {
  const dir = existingDirectory(id);

  function read(name) {
    const path = join(dir, name);
    const stat = inspect(path);
    if (!stat?.isFile() || stat.nlink !== 1) throw new Error(`У ${id} немає окремого файла ${name}.`);
    return readFileSync(path, 'utf8');
  }

  return {
    task: JSON.parse(read('task.json')),
    request: read('request.md'),
    state: JSON.parse(read('state.json')),
    history: parseHistory(read('history.jsonl')),
  };
}

export function ownerExited(name) {
  const match = /^([1-9]\d*)-[a-f0-9-]{36}$/.exec(name);
  if (!match) return false;
  try {
    process.kill(Number(match[1]), 0); // Перевірка існування процесу без надсилання сигналу.
    return false;
  } catch (error) {
    return error.code === 'ESRCH';
  }
}

// Час очікування не є доказом того, що попередній процес завершився.
export function claimLock(dir) {
  const lock = join(dir, '.lock');
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const busy = new Error('Завдання заблоковано. Перевірте активний процес і ревізію.');
    if (!inspect(lock)?.isDirectory()) throw busy;
    try {
      const owners = readdirSync(lock);
      if (owners.length !== 1 || !ownerExited(owners[0])) throw busy;
      // Якщо конкурують два відновлювачі, лише один видалить старий маркер.
      unlinkSync(join(lock, owners[0]));
      rmdirSync(lock);
      mkdirSync(lock);
    } catch (cause) {
      if (cause.code === 'ENOENT' || cause.code === 'EEXIST') throw busy;
      throw cause;
    }
  }
  const owner = join(lock, `${process.pid}-${randomUUID()}`);
  writeFileSync(owner, '', { flag: 'wx' });
  return () => {
    unlinkSync(owner);
    rmdirSync(lock);
  };
}

/** Синхронна критична секція. Зчитуємо актуальну ревізію вже після блокування. */
export function withTaskLock(id, update) {
  const dir = existingDirectory(id);
  const release = claimLock(dir);
  try {
    return update(readTask(id), {
      append(event) {
        appendFileSync(join(dir, 'history.jsonl'), JSON.stringify(event) + '\n', { flush: true });
      },
      replaceState(state) {
        const temp = join(dir, `.state-${randomUUID()}.tmp`);
        writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', flush: true });
        try {
          renameSync(temp, join(dir, 'state.json'));
        } catch (error) {
          unlinkSync(temp);
          throw error;
        }
      },
    });
  } finally {
    release();
  }
}

/**
 * Готовий каталог стає видимим для task list лише після запису всіх файлів.
 * @param {{task: {id: string}, request: string, state: object, event: object}} draft
 */
export function saveNewTask({ task, request, state, event }) {
  const dest = taskPath(task.id);
  if (!inspect(root)) mkdirSync(root, { recursive: true });
  if (inspect(dest)) throw new Error(`Завдання ${task.id} уже існує.`);
  const temp = mkdtempSync(join(root, '.creating-'));
  try {
    writeFileSync(join(temp, 'task.json'), JSON.stringify(task, null, 2) + '\n');
    writeFileSync(join(temp, 'request.md'), request);
    writeFileSync(join(temp, 'state.json'), JSON.stringify(state, null, 2) + '\n');
    writeFileSync(join(temp, 'history.jsonl'), JSON.stringify(event) + '\n');
    renameSync(temp, dest);
  } catch (error) {
    if (dirname(temp) === root) rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}
