import { isDeepStrictEqual } from 'node:util';
import { ensure } from '../verification/gates.mjs';
import { withResultLock } from '../tasks/manager.mjs';
import { limits } from '../runs/budget.mjs';
import { localGit } from './local-git.mjs';
import { mockGitHub } from './mock-github.mjs';
import { proof, showProof } from './proof.mjs';
import { adaptersFor } from './adapters.mjs';
import { publishAiChat } from './publish.mjs';
import { syncAiChat } from './sync.mjs';

export const resultSummary = id => withResultLock(id, task => showProof(task));

function currentRevision(task, revision) {
  ensure(String(task.state.revision) === revision, 'Застаріла ревізія. Повторіть task proof.');
}

export function accept(id, { revision, sha256, evidence }) {
  return withResultLock(id, (task, record) => {
    currentRevision(task, revision);
    ensure(task.state.status === 'ACCEPTANCE_REVIEW', 'G8 недоступне в поточному стані.');
    const { binding } = proof(task);
    ensure(sha256 === binding.candidateHash && evidence === binding.evidenceHash, 'Застарілий SHA або докази G8.');
    const event = record('ACCEPT_RESULT', { binding });
    const mode = binding.mode === 'aichat-files' ? 'AiChat · без публікації' : 'локальний стенд';
    return id + ' · ' + event.to + ' · G8 APPROVED · ' + mode + '\n' + task.state.resultApproval.file;
  });
}

export function defect(id, { revision, reason }) {
  return withResultLock(id, (task, record) => {
    currentRevision(task, revision);
    ensure(reason?.trim() && reason.length <= 2000, 'Вкажіть причину доопрацювання.');
    ensure(task.history.filter(e => e.type === 'START_RUN').length < limits().runsPerTask, 'Вичерпано ліміт Run.');
    const { state } = task;
    const { binding } = proof(task, { checkWork: false });
    if (state.status === 'INTEGRATING') {
      ensure(binding.mode === 'local-test','Для AiChat потрібен окремий перегляд відкритого PR.');
      const pr = mockGitHub(id).find(state.integration.branch);
      ensure(pr?.status === 'OPEN' && pr.head === state.integration.head, 'Перевірте статус PR.');
      localGit(id, false).verify(state.integration);
    }
    const type = state.status === 'INTEGRATING' ? 'REQUEST_CHANGES' : 'REPORT_DEFECT';
    const event = record(type, { reason: reason.trim(), baseSha: binding.baseSha });
    if (binding.mode === 'aichat-files') {
      return id + ' · ' + event.to + ' · ревізія ' + event.revision + ' · відгук збережено. Run не запущено.';
    }
  });
}

function observe(task, record, git, pr) {
  const { integration } = task.state;
  ensure(pr && pr.taskId === task.task.id && pr.branch === integration.branch && pr.head === integration.head
    && pr.target === 'main' && (!integration.resultUrl || integration.resultUrl === pr.resultUrl), 'Не знайдено відповідний PR.');
  const merged = pr.status === 'MERGED';
  ensure(!merged || pr.mergeSha, 'Відсутній SHA злиття.');
  git.verify(integration, merged ? pr.mergeSha : undefined);
  if (integration.status === pr.status) return;
  const details = { head: pr.head, branch: pr.branch, resultUrl: pr.resultUrl, status: pr.status };
  if (merged) record('CONFIRM_MERGE', { ...details, merged: true, mergeSha: pr.mergeSha });
  else record('OBSERVE_PR', details);
}

// Жодного merge в контролері. Стан PR звіряємо з фактичними Git-об’єктами.
export function integrate(id, action, overrides) {
  ensure(['publish', 'sync'].includes(action), 'Невідома дія інтеграції.');
  return withResultLock(id, (task, record) => {
    const { status, integration } = task.state;
    const starting = status === 'ACCEPTED';
    ensure((starting && action === 'publish') || ['INTEGRATING', 'COMPLETED'].includes(status),
      'Потрібне чинне G8 і відповідний стан інтеграції.');
    const data = proof(task);
    if (data.binding.mode === 'aichat-files') {
      if (action === 'sync') return syncAiChat(task,record,data);
      ensure(starting || status === 'INTEGRATING','Публікація вже завершена.');
      return publishAiChat(task,record,data,adaptersFor(data.binding.mode,'publish'));
    }
    const defaults = adaptersFor(data.binding.mode);
    const adapters = overrides ?? defaults;
    const git = adapters.repository(id, starting);
    const api = adapters.pulls(id);
    const existing = integration && api.find(integration.branch);
    if (action === 'sync' || integration?.resultUrl || (existing && existing.head === integration.head)) {
      observe(task, record, git, existing);
    } else {
      const prior = task.history.findLast(e => e.type === 'OBSERVE_PR')?.details;
      const parentHead = integration?.parentHead ?? prior?.head ?? null;
      git.prepare(data, parentHead, (target, push) => {
        const previous = api.find(target.branch);
        ensure(previous ? previous.head === target.parentHead && previous.status === 'OPEN' : !parentHead,
          'Невідповідність наявного PR.');
        if (starting) record('START_INTEGRATION', target);
        else ensure(isDeepStrictEqual(target, integration), 'Змінилася ціль публікації.');
        proof(task);
        push();
        observe(task, record, git, api.publish(target));
      });
    }
    const pr = task.state.integration;
    return [id, task.state.status, pr.status, pr.resultUrl, pr.mergeSha ?? pr.head].join(' · ');
  });
}
