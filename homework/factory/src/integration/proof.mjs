import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { audit, get, report } from '../runs/manager.mjs';
import { linkedRun } from '../runs/orchestrator.mjs';
import { root } from '../runs/budget.mjs';
import { openControl, directory } from '../verification/control.mjs';
import { ensure, json, sha256 } from '../verification/gates.mjs';
import { loadSnapshot } from '../workspace/index.mjs';
import { fingerprint, folder } from '../workspace/files.mjs';
import { head } from '../workspace/git.mjs';
import { inspect } from '../storage/tasks.mjs';
import { readDocument } from '../storage/documents.mjs';
import { requireMode, requireContext, loadPolicy } from '../security/policy.mjs';
import { confirmFile, verifyArchive } from './archive.mjs';

// Відбиток останньої події Run охоплює ланцюг подій та перевірені audit() файли.
export function proof(task, { checkWork = true } = {}) {
  const { state, task: { id } } = task;
  ensure(['ACCEPTANCE_REVIEW', 'ACCEPTED', 'INTEGRATING', 'COMPLETED'].includes(state.status), 'Немає результату для G8.');
  const { state: run, context } = linkedRun(audit(state.lastRunId), task);
  const { runId, candidateHash, attempt } = run;
  const live = context.mode === 'aichat-files';
  ensure(run.status === 'PASSED' && run.taskId === id && candidateHash === state.candidateHash,
    'Немає підтвердженого результату Run.');
  if (live) ensure(context.profile === 'feature' && context.control.version === 2
    && context.policyHash === loadPolicy().hash && context.baseSha === context.base.sha,
  'AiChat · змінилась база, політика або профіль перевірок.');
  else ensure(context.mode === 'training' && context.profile === 'search-model', 'Лише перевірений навчальний Run.');
  if (context.security) requireContext(context);
  const policyHash = live ? context.policyHash : requireMode('training', 'feature').policyHash;
  const { manifest } = openControl(id, state);
  if (live) ensure(manifest.adapter === context.mode && isDeepStrictEqual(manifest.base, context.base)
    && context.regression === 'docker-relative' && context.windowsRequired === false,
  'AiChat · контекст Run не відповідає Control.');
  for (const field of ['approvals', 'control', 'documentHashes']) {
    ensure(isDeepStrictEqual(context[field], state[field]), 'Змінилися документи або Control.');
  }
  const g0 = report(runId, 'G0.json');
  const evidence = report(runId, 'attempt-' + attempt + '/evidence.json');
  const ref = evidence.snapshot;
  if (live) ensure(g0.image === context.image && evidence.gates.G3?.comparison === context.regression
    && /^[a-f0-9]{64}$/.test(evidence.gates.G5?.receipt),
  'AiChat · немає підтвердження ізоляції, регресії або закритої перевірки.');
  ensure(g0.status === 'PASSED' && g0.baseSha === context.baseSha && g0.baselineHash === ref.baselineHash
    && isDeepStrictEqual(g0.control, state.control) && ref.runId === runId && ref.attempt === attempt
    && ref.baseSha === context.baseSha && ref.candidateHash === candidateHash
    && evidence.status === 'PASSED' && evidence.taskId === id && evidence.runId === runId
    && evidence.controlHash === state.control.sha256 && evidence.candidateHash === candidateHash
    && evidence.attempt === attempt && [1,2,3,4,5,6,7].every(n => evidence.gates['G' + n]?.status === 'PASSED'),
  'Результати перевірок не відповідають кандидату.');
  const { patch } = loadSnapshot(root, ref);
  const exists = checkWork && inspect(join(root,'workspaces')) && inspect(join(root,'workspaces',runId));
  const archived = checkWork && live && state.status === 'COMPLETED' && !exists;
  if (checkWork && !archived && (live || exists)) {
    const workspaces = directory(['workspaces']);
    const source = folder(folder(workspaces, runId), 'source');
    if (live) ensure(head(source) === ref.baseSha, 'AiChat · змінилась база робочої копії.');
    ensure(fingerprint(source).candidateHash === candidateHash, 'Змінився код у робочій копії. Потрібен новий Run.');
  }
  const pack = get(runId, 'proof-pack.md');
  const body = { taskId: id, runId, attempt, baseSha: ref.baseSha, candidateHash, runHash: run.lastHash,
    controlHash: state.control.sha256, policyHash, proofHash: sha256(pack), patchHash: sha256(patch),
    mode: live ? context.mode : 'local-test' };
  const binding = { ...body, evidenceHash: sha256(json(body)) };
  if (state.status !== 'ACCEPTANCE_REVIEW') {
    const approval = state.resultApproval;
    ensure(state.g8 === 'APPROVED' && isDeepStrictEqual(approval?.binding, binding), 'Потрібне чинне G8.');
    const saved = JSON.parse(readDocument(id, approval.file));
    ensure(saved.decision === 'APPROVED' && Object.entries(binding).every(([k,v]) => saved[k] === v),
      'Погодження G8 не відповідає доказам.');
  }
  const data = { binding, ref, patch, pack, run, context };
  if (archived) {
    const {files,receipt} = verifyArchive(task,data);
    confirmFile(join(files.dir,'cleanup-intent.json'),receipt,false);
    const done = join(files.dir,'cleaned.json');
    if (inspect(done)) confirmFile(done,receipt,false);
    data.archived = true;
  }
  return data;
}

export function showProof(task) {
  const { binding, pack, patch, run, context } = proof(task);
  const { state, task: { id } } = task;
  const live = context.mode === 'aichat-files';
  const prefix = 'node factory.mjs ';
  const rev = ' --revision ' + state.revision;
  const actions = state.status === 'ACCEPTANCE_REVIEW' ? [
    'approve result ' + id + rev + ' --sha256 ' + binding.candidateHash + ' --evidence ' + binding.evidenceHash,
    'task defect ' + id + rev + ' --reason "Опис дефекту"',
    'task revise ' + id + ' requirements' + rev + ' --reason "Що змінилося"',
    'task cancel ' + id + rev,
  ] : live ? (state.status === 'ACCEPTED' ? ['integration publish ' + id + ' --dry-run','integration publish ' + id]
    : state.status === 'INTEGRATING' ? [(state.integration?.resultUrl ? 'integration sync ' : 'integration publish ') + id] : [])
    : state.status === 'ACCEPTED' ? ['integration publish ' + id]
    : state.status === 'INTEGRATING' ? ['integration sync ' + id] : [];
  return [id + ' · ' + state.status + ' · G8 ' + state.g8 + (live ? ' · ревізія ' + state.revision : ' · тільки локальний стенд'),
    ...(live ? [run.runId + ' · спроба ' + run.attempt + ' · Control v' + context.control.version,
      'SHA-256 кандидата · ' + binding.candidateHash] : []),
    'SHA-256 доказів · ' + binding.evidenceHash,
    'Тривалість Run · ' + (run.elapsedMs ?? Date.parse(run.finishedAt) - Date.parse(run.createdAt)) + ' мс',
    live ? 'AiChat · G8 не запускає публікацію.' :
      'Імітації · ' + context.simulatedRoles.join(', ') + '. Токени та вартість моделей для цього Run не застосовуються.',
    'Пакет на момент завершення Run · runs/' + run.runId + '/proof-pack.md', pack.toString(),
    'Зміни кандидата', patch.toString(), 'Чинний стан · ' + state.status + ' · G8 ' + state.g8,
    ...(live && state.resultApproval ? ['Рішення · tasks/' + id + '/' + state.resultApproval.file] : []),
    ...(live && state.integration ? [state.integration.branch + ' · ' + state.integration.head,
      state.integration.resultUrl ?? 'Потрібне підтвердження PR'] : []),
    ...(live && state.integration?.mergeSha ? [state.integration.mergeKind + ' · ' + state.integration.mergeSha] : []),
    ...(live && state.status === 'COMPLETED' && inspect(join(root,'tasks',id,'completion.md'))
      ? ['Фінальний звіт · tasks/' + id + '/completion.md'] : []),
    ...actions.map(a => prefix + a)].join('\n');
}
