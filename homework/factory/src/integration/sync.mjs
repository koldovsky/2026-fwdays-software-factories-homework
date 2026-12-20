import { existsSync } from 'node:fs';
import { isDeepStrictEqual as equal } from 'node:util';
import { stopPath } from '../runs/budget.mjs';
import { verifiedTask } from '../tasks/verified.mjs';
import { directory } from '../verification/control.mjs';
import { ensure, json, sha256 } from '../verification/gates.mjs';
import { destination, getGitHub, readRepository } from './github.mjs';
import { verifyPublishedTree } from './aichat-git.mjs';
import { proof } from './proof.mjs';
import { receipts } from './publish.mjs';

const isSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);

// Звіряємо конкретний номер PR. Після закриття GitHub може вже видалити вихідну гілку.
export function inspectPull(target, cfg, get = getGitHub) {
  const { repository, repositoryId, base, head, branch, tree, resultUrl } = target;
  const number = Number(resultUrl?.match(/\/pull\/([1-9]\d*)$/)?.[1]);
  ensure(repository === cfg.repository && repositoryId === cfg.repositoryId && cfg.base === 'main'
    && Number.isSafeInteger(number) && resultUrl === 'https://github.com/' + repository + '/pull/' + number
    && [base,head,tree].every(isSha) && /^factory\/TASK-\d{3,}$/.test(branch),
  'Немає підтвердженої цілі GitHub. Перевірте квитанцію публікації.');
  readRepository(cfg,get);
  const repo = 'repos/' + repository;
  function ref(name) {
    const r = get(repo + '/git/ref/heads/' + name);
    ensure(r.ref === 'refs/heads/' + name && r.object?.type === 'commit' && isSha(r.object.sha),
      'GitHub · невідома гілка ' + name);
    return r.object.sha;
  }
  function parents(sha) {
    const commit = get(repo + '/git/commits/' + sha);
    ensure(commit.sha === sha && commit.tree?.sha === tree && Array.isArray(commit.parents),
      'GitHub · дерево коміту не відповідає G8.');
    return commit.parents.map(p => p.sha);
  }
  const pr = get(repo + '/pulls/' + number);
  ensure(pr.number === number && pr.html_url === resultUrl && pr.user?.id === cfg.userId
    && pr.base?.repo?.id === repositoryId && pr.head?.repo?.id === repositoryId
    && pr.base.ref === cfg.base && pr.head.ref === branch && pr.head.sha === head,
  'GitHub · інший PR, автор, гілка або SHA кандидата.');
  ensure(equal(parents(head),[base]),'GitHub · кандидат з іншої бази.');
  const mainSha = ref(cfg.base);
  const observed = { branch, head, resultUrl };
  if (pr.merged === false) {
    // У відкритого PR може бути SHA пробного злиття. Він не є доказом інтеграції.
    ensure(pr.merged_at === null && ['open','closed'].includes(pr.state),'Суперечливий стан PR.');
    if (pr.state === 'open') {
      ensure(ref(branch) === head,'GitHub · змінився SHA гілки PR.');
      ensure(mainSha === base && pr.base.sha === base,'GitHub · змінилася база main, потрібен перегляд.');
    }
    return { ...observed, status:pr.state.toUpperCase(), mainSha };
  }
  const mergeSha = pr.merge_commit_sha;
  ensure(pr.merged === true && pr.state === 'closed' && typeof pr.merged_at === 'string'
    && Number.isFinite(Date.parse(pr.merged_at)) && isSha(mergeSha) && ![head,base].includes(mergeSha),
  'GitHub · неповне підтвердження злиття.');
  const mergeParents = parents(mergeSha);
  const mergeKind = equal(mergeParents,[base,head]) ? 'MERGE_COMMIT'
    : equal(mergeParents,[base]) ? 'SQUASH_COMPATIBLE' : null;
  ensure(mergeKind,'GitHub · сторонні батьківські коміти або змінилася база злиття.');
  if (mainSha !== mergeSha) {
    const comparison = get(repo + '/compare/' + mergeSha + '...' + mainSha + '?per_page=1');
    ensure(comparison.status === 'ahead' && comparison.merge_base_commit?.sha === mergeSha
      && comparison.base_commit?.sha === mergeSha,'GitHub · злиття не підтверджене в історії main.');
  }
  return { ...observed, status:'MERGED', merged:true, mergeSha, mergeKind,
    mergedAt:pr.merged_at, mergeParents, mergedTree:tree, mainSha };
}

export function syncEvent(target, observed) {
  if (target.status === 'MERGED') {
    ensure(observed.status === 'MERGED' && target.mergeSha === observed.mergeSha
      && target.mergeKind === observed.mergeKind && target.mergedAt === observed.mergedAt,
    'GitHub · змінилося підтверджене злиття.');
  }
  if (target.status === observed.status) return null;
  return observed.status === 'MERGED' ? 'CONFIRM_MERGE' : 'OBSERVE_PR';
}

export function syncAiChat(task, record, data) {
  const target = task.state.integration;
  const { taskId:id, runId, baseSha, candidateHash, evidenceHash } = data.binding;
  ensure(target?.resultUrl && target.branch === 'factory/' + id && target.base === baseSha
    && target.evidenceHash === evidenceHash, 'Спочатку завершіть публікацію погодженого результату.');
  ensure(!existsSync(stopPath),'STOP активний.');
  // Для очищеного Run proof вже відтворив дерево з локального Git-архіву.
  if (task.state.status !== 'COMPLETED' || !data.archived) verifyPublishedTree(data,target);
  const observed = inspectPull(target,destination());
  const event = syncEvent(target,observed);
  const current = verifiedTask(id);
  ensure(!existsSync(stopPath) && equal(current.state,task.state) && equal(proof(current).binding,data.binding),
    'Під час синхронізації змінилися Task, G8 або умови запуску.');
  const report = { taskId:id, runId, candidateHash, evidenceHash, repository:target.repository,
    repositoryId:target.repositoryId, base:baseSha, tree:target.tree, ...observed };
  const syncHash = sha256(json(report));
  const path = ['logs','integration',id,'sync',evidenceHash];
  receipts(directory(path,true)).confirm(syncHash,report);
  if (event) record(event,{ ...observed, syncHash });
  const note = observed.merged ? observed.mergeKind + ' · ' + observed.mergeSha
    : observed.status === 'OPEN' ? 'PR відкритий. Очікуємо рішення власника.'
    : 'PR закритий без злиття. Потрібне рішення власника.';
  return [
    [id,task.state.status,observed.status,'ревізія ' + task.state.revision,observed.resultUrl].join(' · '),
    target.branch + ' · ' + target.head, 'main · ' + observed.mainSha, note,
    path.join('/') + '/' + syncHash + '.json',
  ].join('\n');
}
