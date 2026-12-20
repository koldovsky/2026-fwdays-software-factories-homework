import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { summarize } from '../export/metrics.mjs';
import { root, stopPath } from '../runs/budget.mjs';
import { audit, get, report } from '../runs/manager.mjs';
import { owner } from '../runs/ownership.mjs';
import { inspect, withTaskLock } from '../storage/tasks.mjs';
import { verifiedTask } from '../tasks/verified.mjs';
import { directory } from '../verification/control.mjs';
import { ensure } from '../verification/gates.mjs';
import { cleanupWorkspace } from '../workspace/index.mjs';
import { checkContents, confirmFile, verifyArchive } from './archive.mjs';
import { proof } from './proof.mjs';

function duration(ms) {
  const s = Math.round(ms / 1000);
  return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,'0')).join(':');
}

function usageRows(task,runId) {
  const entries = [];
  const add = (usage,attempt=null) => {
    if (usage) entries.push({ taskId:task.task.id, runId:attempt ? runId : null, attempt, usage });
  };
  for (const e of task.history) add(e.details?.usage);
  for (const e of audit(runId).history) {
    add(e.details.usage,e.attempt);
    for (const key of Object.keys(e.artifacts)) {
      if (/^attempt-\d+\/(builder|review|gates\/G6)\.json$/.test(key)) add(report(runId,key).usage,e.attempt);
    }
  }
  const {calls,totals} = summarize(entries,[task.task.id]);
  const money = value=>value == null ? '—' : value.toFixed(6);
  return [
    '| Роль | Етап | Модель | Вхід | Вихід | Кеш, читання | Кеш, запис | USD за звітом CLI |',
    '|---|---|---|---:|---:|---:|---:|---:|',
    ...calls.map(c=>'| ' + [c.role,c.attempt ? 'Спроба ' + c.attempt : 'Підготовка',c.model,c.input,c.output,
      c.cacheRead,c.cacheWrite,money(c.reportedUsd)].map(v=>v??'—').join(' | ') + ' |'),
    '', 'У таблиці наведено токени за зареєстрованими викликами. Прочерк означає відсутність даних.',
    'CLI повідомили ' + money(totals.reportedUsd.known) + ' USD за ' + (calls.length-totals.reportedUsd.missing)
      + ' із ' + calls.length + ' викликів. Фактична вартість ' + (totals.actualUsd.missing ? 'невідома.' : money(totals.actualUsd.known) + ' USD.'),
  ];
}

export function completion(task,data) {
  const {binding:b,run} = data;
  const {state:s} = task, t=s.integration;
  const dir = 'attempt-' + b.attempt + '/';
  const {gates:g} = report(b.runId,dir+'evidence.json');
  const e2e = report(b.runId,dir+'gates/G3.json').e2e.length;
  const sum = key=>Object.values(g.G3.counts).reduce((n,item)=>n+item[key],0);
  const req = get(b.runId,'inputs/requirements.md').toString();
  const runPath = '../../runs/' + b.runId + '/';
  const version = s.approvals.requirements.version;
  const snapshot = runPath + 'snapshots/attempt-' + String(b.attempt).padStart(3,'0') + '/changes.patch';
  const sync = '../../logs/integration/' + b.taskId + '/sync/' + b.evidenceHash + '/' + t.syncHash + '.json';
  const git = 'https://github.com/' + t.repository + '/commit/';
  const counts = gate=>gate.passed + '/' + gate.total;
  return [
    '# ' + b.taskId + ' · ' + task.task.title,'',
    '**COMPLETED** · [' + t.branch + ' → main](' + t.resultUrl + ') · ' + t.mergeKind + ' · ' + t.mergedAt,'',
    '## Запит і погоджені вимоги','',task.request.trim(),'',
    ...req.split(/\r?\n/).filter(line=>/^- FR-\d+/.test(line)),'',
    '[Вимоги v' + version + '](versions/requirements/v' + version + '.md) · [Технічний план](versions/plan/v'
      + s.approvals.plan.version + '.md) · [Рішення G8](' + s.resultApproval.file + ')','',
    '## Виконання','',
    '- ' + b.runId + ' · ' + run.status + ' · спроб розробки ' + b.attempt + ' · Control v' + s.control.version,
    '- Активний час Run ' + duration(run.elapsedMs) + ', з урахуванням пауз ' + duration(Date.parse(run.finishedAt)-Date.parse(run.createdAt)) + '.',
    '- Від створення завдання до злиття ' + duration(Date.parse(t.mergedAt)-Date.parse(task.task.createdAt)) + '. Час подано у форматі год:хв:с.','',
    ...usageRows(task,b.runId),'',
    '## Перевірки','',
    '| Етап | Результат | Що перевірено |','|---|---|---|',
    '| G0 | PASSED | База та ізоляція |',
    '| G1 | ' + g.G1.status + ' | Змінено файлів у погоджених межах — ' + t.changed.length + ' |',
    '| G2 | ' + g.G2.status + ' | TypeScript і збірка |',
    '| G3 | ' + g.G3.status + ' | Docker порівняно з базою. Успішних тестів ' + sum('passed') + ', із них нових '
      + g.G3.added.length + '. Відомих падінь ' + g.G3.retained.length + ', пропущено ' + sum('skipped') + '. E2E ' + e2e + ' |',
    '| G4 | ' + g.G4.status + ' | Відкриті сценарії ' + counts(g.G4) + ' |',
    '| G5 | ' + g.G5.status + ' | Приховані сценарії ' + counts(g.G5) + ' |',
    '| G6 | ' + g.G6.status + ' | Додаткові сценарії QA ' + counts(g.G6) + ' |',
    '| G7 | ' + g.G7.status + ' | Окреме рев’ю |',
    '| G8 | ' + s.g8 + ' | Власник погодив саме цей результат |','',
    'Браузерні сценарії виконано у Chromium на синтетичних даних. Кандидата на Windows не запускали.','',
    '## Інтеграція та докази','',
    '- База Git ' + b.baseSha,
    '- [Коміт PR](' + git + t.head + ') ' + t.head,
    '- [Коміт у main](' + git + t.mergeSha + ') ' + t.mergeSha,
    '- Дерево Git після злиття ' + t.mergedTree,
    '- SHA-256 кандидата ' + b.candidateHash,
    '- SHA-256 доказів G8 ' + b.evidenceHash,'',
    '[Патч](' + snapshot + ') · [Перевірки](' + runPath + dir + 'evidence.json) · [Квитанція злиття](' + sync
      + ') · [Журнал Task](history.jsonl) · [Журнал Run](' + runPath + 'history.jsonl)','',
    'У [пакеті Run](' + runPath + 'proof-pack.md) зафіксовано стан до рішення G8. Фінальний стан наведено вище.','',
  ].join('\n');
}

export function finish(id, action) {
  ensure(['archive','cleanup'].includes(action),'Невідома дія завершення.');
  return withTaskLock(id,()=>{
    const task = verifiedTask(id);
    ensure(task.state.status === 'COMPLETED' && task.state.resultApproval?.binding.mode === 'aichat-files',
      'Ця дія доступна тільки після підтвердженого злиття AiChat.');
    const runId = task.state.lastRunId;
    const guard = () => ensure(!existsSync(stopPath) && !owner(runId),'Активний STOP або виконавець Run.');
    guard();
    const data = proof(task);
    const work = join(directory(['workspaces']),runId);
    const present = Boolean(inspect(work));
    const {files,refs,receipt} = verifyArchive(task,data,action === 'archive' && present,completion(task,data));
    const lines = [id + ' · COMPLETED · ' + runId + ' · відновлено з архіву ' + refs.length + ' спроб',
      'Дерево Git · ' + task.state.integration.tree, 'tasks/' + id + '/completion.md', files.path + '/archive.json'];
    if (action === 'archive') return lines.join('\n');
    const done = join(files.dir,'cleaned.json');
    if (present) {
      ensure(!inspect(done),'Робочу теку створено повторно. Очищення зупинено.');
      const inputs = Object.fromEntries(['requirements.md','plan.md','public.json'].map(k=>[k,get(runId,'inputs/'+k)]));
      if (data.context.rework) inputs['instructions.md'] = data.context.rework.reason;
      checkContents(work,inputs,refs);
      ensure(equal(verifiedTask(id).state,task.state),'Змінився Task.');
      guard();
      confirmFile(join(files.dir,'cleanup-intent.json'),receipt,true);
      cleanupWorkspace({root, runId, baseSha:data.binding.baseSha, baselineHash:data.ref.baselineHash},refs);
    }
    ensure(!inspect(work),'Робоча тека залишилася.');
    confirmFile(done,receipt,true);
    lines.push('workspaces/' + runId + (present ? ' · очищено' : ' · уже очищено'));
    return lines.join('\n');
  });
}
