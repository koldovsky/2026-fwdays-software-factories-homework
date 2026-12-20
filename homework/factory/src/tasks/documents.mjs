import { render, draft, validateMarkdown } from '../documents/markdown.mjs';
import { readDocument } from '../storage/documents.mjs';
import { fingerprint } from './journal.mjs';
import { nextVersion } from './review.mjs';

function required(text, label) {
  if (!text?.trim()) throw new Error(`Вкажіть ${label}.`);
  return text.trim();
}

function checkKind(kind) {
  if (!['requirements', 'plan'].includes(kind)) throw new Error('Вкажіть requirements або plan.');
}

function snapshot(kind, version, text) {
  return { [kind + '.md']: text, [`versions/${kind}/v${version}.md`]: text };
}

/** Порівнюємо лише чинні документи. Чернетки в ANALYZING і PLANNING можна редагувати. */
export function changedDocument(id, state) {
  const { status, approvals = {}, documentHashes = {} } = state;
  if (status === 'CANCELLED') return;
  for (const kind of ['decisions', 'requirements', 'plan']) {
    if (!documentHashes[kind]) continue;
    if (kind !== 'decisions' && !approvals[kind] && status !== kind.toUpperCase() + '_REVIEW') continue;
    const text = readDocument(id, kind + '.md');
    if (text !== null && fingerprint(text) === documentHashes[kind]) continue;
    if (kind === 'decisions') throw new Error('Змінено decisions.md. Відновіть останню архівну версію рішень.');
    return kind;
  }
}

export function validateDraft(id, state, kind, options) {
  checkKind(kind);
  if (state.questions.length) throw new Error('Є відкриті питання. Спочатку дайте відповідь.');
  if (kind === 'plan' && !state.approvals?.requirements) throw new Error('Спочатку погодьте вимоги.');
  const text = draft(kind, options, state, name => readDocument(id, name));
  if (!text) throw new Error(`Немає ${kind}.md. Вкажіть --file або --example search.`);
  validateMarkdown(kind, text, state);
  return text;
}

function decision(id, state, actor, timestamp, options, kind) {
  const version = nextVersion(state, 'decisions');
  const existing = readDocument(id, 'decisions.md');
  if (version === 1 && existing !== null) throw new Error('Уже є незареєстрований файл decisions.md.');
  const previous = existing ?? '# Рішення\n';
  const entry = render('decisions', {
    number: String(version).padStart(3, '0'), timestamp, actor,
    title: kind ? `Перегляд ${kind} v${state.documentVersions[kind]}` : state.questions[0],
    choice: kind ? 'Повернути на доопрацювання' : options.answer,
    alternatives: options.alternatives || (kind ? 'Залишити поточну версію' : 'Не зазначено'),
    reason: options.reason || 'Відповідь на уточнення',
    links: options.links || (kind ? 'Увесь документ' : 'До присвоєння ID'),
  });
  return snapshot('decisions', version, previous + '\n' + entry);
}

/** Готуємо зміни під блокуванням. Жоден файл не записуємо до перевірки переходу. */
export function prepareDocuments(id, state, command, options, actor, timestamp) {
  const { kind } = options;
  const files = {};
  const details = {};
  let type;
  if (command === 'ask') {
    type = 'REQUEST_CLARIFICATION';
    details.question = required(options.question, '--question');
  } else if (command === 'answer') {
    if (!state.questions.length) throw new Error('Немає відкритого питання.');
    type = 'ANSWER';
    details.answer = required(options.answer, '--answer');
    Object.assign(files, decision(id, state, actor, timestamp, options));
  } else {
    checkKind(kind);
    details.kind = kind;
    if (kind === 'plan') {
      if (!state.approvals?.requirements) throw new Error('Спочатку погодьте вимоги.');
      details.requirementsVersion = state.approvals.requirements.version;
    }
    type = command.toUpperCase() + '_' + kind.toUpperCase();
    if (command === 'submit') {
      const text = validateDraft(id, state, kind, options);
      details.version = nextVersion(state, kind);
      details.sha256 = fingerprint(text);
      if (options.example) details.example = options.example;
      Object.assign(files, snapshot(kind, details.version, text));
    } else if (command === 'approve') {
      const version = state.documentVersions[kind];
      if (!version || options.version !== version) throw new Error('Застаріла або відсутня версія документа.');
      const text = validateDraft(id, state, kind, {});
      details.version = version;
      details.sha256 = fingerprint(text);
      const approval = {
        taskId: id, kind, version, sha256: details.sha256, actor, timestamp,
        decision: 'APPROVED', revision: state.revision + 1,
        submittedEventHash: state.lastEventHash,
        requirements: kind === 'plan' ? state.approvals.requirements : null,
        decisions: state.documentVersions.decisions
          ? { version: state.documentVersions.decisions, sha256: state.documentHashes.decisions } : null,
      };
      files[`approvals/${kind}-v${version}.json`] = JSON.stringify(approval, null, 2) + '\n';
    } else if (command === 'revise') {
      details.reason = required(options.reason, '--reason');
      Object.assign(files, decision(id, state, actor, timestamp, options, kind));
    } else {
      throw new Error('Невідома операція з документом.');
    }
  }
  details.files = Object.fromEntries(Object.entries(files).map(([path, text]) => [path, fingerprint(text)]));
  return { type, details, files };
}
