import { randomUUID } from 'node:crypto';
import { existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { stopPath } from '../runs/budget.mjs';
import { inspect } from '../storage/tasks.mjs';
import { verifiedTask } from '../tasks/verified.mjs';
import { directory } from '../verification/control.mjs';
import { ensure, json, sha256 } from '../verification/gates.mjs';
import { read, save } from '../workspace/files.mjs';
import { draft } from './preview.mjs';
import { proof } from './proof.mjs';

// Зберігаємо лише цілі записи під блокуванням Task. Квитанція не замінює звірку з GitHub.
export function receipts(dir) {
  const path = key => join(dir,key + '.json');
  const has = key => Boolean(inspect(path(key)));
  function confirm(key, data) {
    if (has(key)) {
      ensure(equal(JSON.parse(read(path(key))),data),'Змінився запис публікації ' + key + '.');
      return;
    }
    const tmp = join(dir,randomUUID() + '.tmp');
    save(tmp,json(data));
    renameSync(tmp,path(key));
  }
  return { has, confirm };
}

export function deliver({ target, draft, api, push, log, guard, integration }) {
  const { branch, head, base, tree, repository, repositoryId } = target;
  const expected = { ...target, ...draft };
  const intent = { ...target, title:draft.title, bodyHash:sha256(draft.body) };
  const started = log.has('intent');
  const pushed = log.has('pushed');
  const opened = log.has('pull');
  ensure((started || !pushed) && (pushed || !opened) && (opened || !integration),
    'Відсутня квитанція публікації.');
  if (started) log.confirm('intent',intent);
  if (integration) {
    const { status, resultUrl, syncHash, mainSha, ...prior } = integration;
    ensure(equal(prior,intent),'Змінилася ціль інтеграції.');
  }
  function checkAccess() {
    const remote = api.access(base);
    ensure(remote.repository === repository && remote.repositoryId === repositoryId,
      'Інший репозиторій публікації.');
  }
  checkAccess();
  let pr = api.find(branch,expected);
  const present = api.checkBranch(started ? target : undefined);
  ensure(started || (!pr && !present),'Гілка або PR вже існує без запису публікації.');
  ensure(present || (!pushed && !pr),'Зникла гілка публікації.');
  ensure(pr || !opened,'Зник PR публікації.');
  if (!started) log.confirm('intent',intent);
  if (!present) {
    guard();
    push();
    ensure(api.checkBranch(target),'Не знайдено гілку після push.');
  }
  log.confirm('pushed',{ branch, head, tree, base });
  if (!pr) {
    checkAccess();
    ensure(api.checkBranch(target),'Зникла гілка перед створенням PR.');
    pr = api.find(branch,expected);
    if (!pr) {
      guard();
      const url = api.publish(target,draft);
      pr = api.find(branch,expected);
      ensure(pr && pr.resultUrl === url,'GitHub ще не підтвердив створений PR. Повторіть команду.');
    }
  }
  ensure(pr.status === 'OPEN' && pr.branch === branch && pr.target === 'main' && pr.head === head
    && (!integration?.resultUrl || integration.resultUrl === pr.resultUrl),
  'Потрібен відкритий PR погодженого коміту. Повторне створення заборонено.');
  ensure(api.checkBranch(target),'Гілка PR зникла.');
  guard();
  const observed = { branch, head, resultUrl:pr.resultUrl, status:pr.status };
  log.confirm('pull',observed);
  return { intent, observed };
}

export function publishAiChat(task, record, data, adapters) {
  const { taskId:id, evidenceHash } = data.binding;
  const { integration } = task.state;
  function guard() {
    ensure(!existsSync(stopPath),'STOP активний.');
    const current = verifiedTask(id);
    ensure(equal(current.state,task.state) && equal(proof(current).binding,data.binding),
      'Перед публікацією змінилися Task або рішення G8.');
  }
  guard();
  const pr = draft(data);
  const api = adapters.pulls(id);
  const result = adapters.repository(id).prepare(data,null,(target,push) => {
    ensure(target.evidenceHash === evidenceHash && target.base === data.binding.baseSha
      && target.branch === 'factory/' + id,'Невідповідність G8.');
    const log = receipts(directory(['logs','integration',id,'publish',evidenceHash],true));
    return deliver({ target, draft:pr, api, push, log, guard, integration });
  },pr.title);
  if (!integration) record('START_INTEGRATION',result.intent);
  if (!integration?.resultUrl) record('OBSERVE_PR',result.observed);
  const { head, status, resultUrl } = task.state.integration;
  return [id,task.state.status,status,resultUrl,head].join(' · ');
}
