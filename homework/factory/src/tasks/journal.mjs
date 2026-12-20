import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { transitionTask } from '../state/transitions.mjs';
import { applyReview, availableActions } from './review.mjs';

export function fingerprint(text) {
  return createHash('sha256').update(text).digest('hex');
}

const digest = object => fingerprint(JSON.stringify(object));

function seal(task, state, entry, previous) {
  const revision = entry.sequence;
  const body = {
    ...entry, revision, id: `${task.id}:${revision}`,
    taskHash: digest(task), previousHash: previous ? previous.hash ?? digest(previous) : null,
  };
  const event = { ...body, hash: digest(body) };
  const nextActions = availableActions(state.status, state.questions)
    .filter(action => state.resultApproval?.binding.mode !== 'aichat-files'
      || (state.status === 'INTEGRATING' ? ['task show','history','task proof','integration publish'].includes(action)
        : action !== 'integration publish'));
  return {
    event,
    state: { ...state, revision, nextActions, lastEventHash: event.hash },
  };
}

/** Формат кроку 1 розпізнаємо тільки за точним збігом першого запису і стану. */
export function initialRecord(task) {
  const state = {
    status: 'DRAFT', revision: 1, documentVersions: {}, activeRunId: null,
    questions: [], nextActions: ['task show', 'history'],
  };
  const event = {
    sequence: 1, timestamp: task.createdAt, type: 'TASK_CREATED', actor: task.author,
    taskId: task.id, from: null, to: state.status, reason: 'Збережено початковий запит',
    artifacts: ['task.json', 'request.md', 'state.json'], previousEventId: null,
  };
  if (task.schemaVersion === 1) return { state, event };
  if (task.schemaVersion !== 2) throw new Error('Невідома версія паспорта завдання.');
  return seal(task, state, event, null);
}

/** Чиста функція для запису та перевірки історії. Не запускає зовнішніх дій. */
export function nextRecord(task, request, previous, type, actor, timestamp, details) {
  const { state, event } = previous;
  const { state: next, reason } = details ? applyReview(state, type, details) : {
    state: transitionTask(state, type, { request, cancelRequested: type === 'CANCEL' }),
    reason: {
      START_ANALYSIS: 'Початковий запит готовий до аналізу',
      CANCEL: 'Завдання скасовано за запитом користувача',
    }[type],
  };
  if (!reason) throw new Error(`Подія ${type} ще не підтримує запис.`);
  return seal(task, next, {
    sequence: state.revision + 1, timestamp, type, actor, taskId: task.id,
    from: state.status, to: next.status, reason, artifacts: ['state.json', ...Object.keys(details?.files ?? {})],
    previousEventId: event.id ?? `${task.id}:${state.revision}`,
    ...(details && { details }),
  }, event);
}

/** Журнал може випереджати перевірений стан рівно на один завершений запис. */
export function verifyRecord(id, record) {
  const { task, request, history, state } = record;
  if (task.id !== id || !request.trim() || fingerprint(request) !== task.requestSha256) {
    throw new Error(`Початковий запит ${id} змінено. Перевірте request.md та паспорт.`);
  }
  const invalid = new Error(`Порушено цілісність журналу або стану ${id}. Зміни зупинено.`);
  if (!history.length || !Number.isSafeInteger(state.revision) || state.revision < 1
      || ![state.revision, state.revision + 1].includes(history.length)) throw invalid;

  let current = initialRecord(task);
  for (const [index, event] of history.entries()) {
    if (!event || typeof event.actor !== 'string' || !event.actor.trim()
        || !Number.isFinite(Date.parse(event.timestamp))
        || new Date(event.timestamp).toISOString() !== event.timestamp) throw invalid;
    if (index > 0) {
      current = nextRecord(task, request, current, event.type, event.actor, event.timestamp, event.details);
    }
    if (JSON.stringify(event) !== JSON.stringify(current.event)) throw invalid;
    if (index + 1 === state.revision && !isDeepStrictEqual(state, current.state)) {
      // У кроці 2 для ANALYZING ще не було команд роботи з документами.
      const legacy = { ...current.state, nextActions: ['task show', 'history', 'task cancel'] };
      if (event.type !== 'START_ANALYSIS' || !isDeepStrictEqual(state, legacy)) throw invalid;
    }
  }
  return current;
}
