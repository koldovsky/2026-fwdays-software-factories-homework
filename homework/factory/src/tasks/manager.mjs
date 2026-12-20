import { userInfo } from 'node:os';
import { listTaskIds, readTask, saveNewTask, withTaskLock } from '../storage/tasks.mjs';
import { fingerprint, initialRecord, nextRecord, verifyRecord } from './journal.mjs';
import { changedDocument, prepareDocuments } from './documents.mjs';
import { stageDocuments, verifyArchive } from '../storage/documents.mjs';
import { preflight } from '../verification/demo.mjs';

const resultEvent = Symbol('resultEvent');
const types = [
  'feature', 'bugfix', 'refactoring', 'improvement',
  'performance', 'documentation', 'research', 'maintenance',
];

function actorName() {
  try { return userInfo().username; }
  catch (error) {
    // У Windows під обмеженим токеном Codex libuv інколи не повертає запис користувача.
    if (process.platform !== 'win32' || !error.message.includes('uv_os_get_passwd')) throw error;
    return process.env.USERNAME?.trim() || 'windows-sandbox';
  }
}

/**
 * @param {{title: string, request: string, type?: string, author?: string, synthetic?: boolean}} input
 * @returns {string} ID нового завдання
 */
export function createTask({ title, request, type = 'feature', author = actorName(), synthetic = false }) {
  if (!title?.trim()) throw new Error('Вкажіть назву завдання через --title.');
  if (!request.trim()) throw new Error('Запит порожній. Додайте текст завдання.');
  if (!author.trim()) throw new Error('Ім’я автора не може бути порожнім.');
  if (!types.includes(type)) throw new Error(`Допустимі типи завдань — ${types.join(', ')}.`);

  const last = listTaskIds().at(-1);
  const number = last ? BigInt(last.slice(5)) + 1n : 1n;
  const id = 'TASK-' + String(number).padStart(3, '0');
  const task = {
    schemaVersion: 2, id, title: title.trim(), type, author: author.trim(),
    ...(synthetic === true ? { synthetic: true } : {}),
    createdAt: new Date().toISOString(), requestSha256: fingerprint(request),
  };
  saveNewTask({ task, request, ...initialRecord(task) });
  process.emit('factory:changed');
  return id;
}

function commit(record, current, storage, command, options) {
  const { task, request } = record;
  const actor = actorName();
  const timestamp = new Date().toISOString();
  const basic = { continue: 'START_ANALYSIS', cancel: 'CANCEL' }[command];
  let change;
  const runEvents = { startRun: 'START_RUN', passRun: 'RUN_PASSED', failRun: 'RUN_FAILED',
    cancelRun: 'RUN_CANCELLED', retryRun: 'RETRY' };
  if (command === resultEvent) {
    change = options;
    if (change.type === 'ACCEPT_RESULT') {
      const file = 'approvals/result-v' + (current.state.revision + 1) + '.json';
      const content = JSON.stringify({ decision: 'APPROVED', actor, timestamp, taskId: task.id,
        revision: current.state.revision + 1, submittedEventHash: current.state.lastEventHash,
        ...change.details.binding }, null, 2) + '\n';
      change.files = { [file]: content };
      change.details.files = { [file]: fingerprint(content) };
    }
  } else if (Object.hasOwn(runEvents, command)) {
    change = { type: runEvents[command], details: options };
  } else if (command === 'seal') {
    const { anchor, coverage, manifest } = preflight(task.id, current.state, options.anchor);
    change = { type: 'SEAL_CHECKS', details: { anchor, criteria: coverage.length, explicit: options.explicit } };
    if (current.state.status === 'READY') {
      if (!manifest.hybrid || manifest.hybrid.revision !== current.state.revision
          || record.history.some(e => e.type === 'START_RUN')) throw new Error('Заміна Control доступна до першого Run.');
      change.details.previous = manifest.hybrid.previous;
    }
    if (options.execution && options.usage) Object.assign(change.details,
      { execution: options.execution, usage: options.usage });
  } else {
    change = basic ? { type: basic } :
      prepareDocuments(task.id, current.state, command, options, actor, timestamp);
    if (command === 'ask') {
      const question = change.details.question;
      if ((question.match(/\?/g) ?? []).length > 1) throw new Error('Ставте по одному питанню.');
      const key = text => text.split('?')[0].trim().replace(/\s+/g, ' ').toLowerCase();
      if (record.history.some(e => e.type === 'REQUEST_CLARIFICATION' && key(e.details.question) === key(question))) {
        throw new Error('Питання вже збережене. Перевірте task resume.');
      }
    }
    if (options.execution && ['ask', 'submit'].includes(command)) {
      change.details.execution = options.execution;
      change.details.usage = options.usage;
    }
  }
  const next = nextRecord(task, request, current, change.type, actor, timestamp, change.details);
  const publish = stageDocuments(task.id, next.event, change.files);
  storage.append(next.event);
  publish();
  storage.replaceState(next.state);
  process.emit('factory:changed');
  return next;
}

/** Повторна перевірка під блокуванням для відновлення або повернення на доопрацювання. */
function synchronize(id, record, storage) {
  const current = verifyRecord(id, record);
  const recovery = current.state.revision !== record.state.revision;
  if (recovery) {
    verifyArchive(id, record.history.slice(0, -1));
    stageDocuments(id, current.event)();
  }
  verifyArchive(id, record.history);
  if (recovery) storage.replaceState(current.state);
  const kind = changedDocument(id, current.state);
  if (!kind) {
    const notice = recovery ? `Відновлено ${id} до ревізії ${current.state.revision}.` : undefined;
    return { current, notice };
  }
  const reason = `Вміст ${kind}.md змінився після подання`;
  if (current.state.activeRunId) throw new Error(reason + '. Активний Run потребує перевірки.');
  const next = commit(record, current, storage, 'revise', { kind, reason });
  return { current: next, notice: `${reason}. Завдання повернуто в ${next.state.status}.` };
}

/** @param {string} id */
export function getTask(id) {
  const record = readTask(id);
  const current = verifyRecord(id, record);
  if (current.state.revision === record.state.revision) {
    verifyArchive(id, record.history);
    if (!changedDocument(id, current.state)) return { ...record, state: current.state };
  }
  return withTaskLock(id, (fresh, storage) => {
    const { current, notice } = synchronize(id, fresh, storage);
    const history = fresh.history.slice(0, current.state.revision - 1).concat(current.event);
    return { ...fresh, state: current.state, history, notice };
  });
}

/**
 * @param {string} id
 * @param {string} command
 * @param {number} [expectedRevision] Ревізія, яку бачив ініціатор.
 * @param {object} [options]
 */
export function changeTask(id, command, expectedRevision, options = {}) {
  const observed = readTask(id);
  const expected = expectedRevision ?? observed.state.revision;
  return withTaskLock(id, (record, storage) => {
    const { current, notice } = synchronize(id, record, storage);
    const { revision, status } = current.state;
    if (notice) throw new Error(`${notice} Команду не застосовано. Перевірте task show.`);
    if (revision !== expected) {
      throw new Error(`Застаріла ревізія ${expected}. Поточна ревізія ${revision}. Перевірте task show.`);
    }
    if (command === 'continue' && status === 'ANALYZING') {
      throw new Error('Завдання вже в ANALYZING. Використайте task ask або task submit.');
    }
    return commit(record, current, storage, command, options).event;
  });
}

export function listTasks() {
  return listTaskIds().map(id => {
    const { task, state } = getTask(id);
    return { id, title: task.title, status: state.status };
  });
}

// Під тим самим блокуванням звіряємо докази та записуємо рішення або квитанцію Git.
export function withResultLock(id, update) {
  return withTaskLock(id, (record, storage) => {
    let { current, notice } = synchronize(id, record, storage);
    if (notice) throw new Error(notice + ' Перевірте task show.');
    const task = { ...record, state: current.state };
    return update(task, (type, details) => {
      current = commit(record, current, storage, resultEvent, { type, details });
      task.history.push(current.event);
      task.state = current.state;
      return current.event;
    });
  });
}
