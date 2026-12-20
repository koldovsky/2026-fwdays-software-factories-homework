import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { withTaskLock } from '../storage/tasks.mjs';
import { verifiedTask } from '../tasks/verified.mjs';
import { directory } from '../verification/control.mjs';
import { ensure, json } from '../verification/gates.mjs';
import { save } from '../workspace/files.mjs';
import { report } from '../runs/manager.mjs';
import { stopPath } from '../runs/budget.mjs';
import { adaptersFor } from './adapters.mjs';
import { proof } from './proof.mjs';

export function draft(data) {
  const { taskId, runId, attempt, candidateHash, baseSha, controlHash } = data.binding;
  const prefix = 'attempt-' + attempt + '/';
  const { gates } = report(runId,prefix + 'evidence.json');
  const { G3, G4, G5, G6 } = gates;
  const units = Object.values(G3.counts);
  const sum = key => units.reduce((n,r) => n + r[key],0);
  const e2e = report(runId,prefix + 'gates/G3.json').e2e.length;
  const count = g => g.passed + '/' + g.total;
  const title = 'feat(files): add file size sorting [' + taskId + ']';
  const body = [
    '## Сортування за розміром у вкладці «Файли»','',
    'Одна кнопка перемикає три режими. Список сортується за числом байтів після фільтрації. '
      + 'За однакового розміру зберігається початковий порядок. Додано компонентні тести.',
    '', '## Як перевірити', '',
    '1. Відкрийте вкладку з файлами a.txt (90 Б), b.txt (1000 Б), c.txt (90 Б) у такому порядку від найновішого.',
    '2. Натисніть «Спочатку нові». У режимі «Спочатку менші» очікується a, c, b, далі «Спочатку більші» дає b, a, c. Третє натискання повертає a, b, c.',
    '3. Повторіть за допомогою Enter та пробілу. Закрийте вкладку в іншому режимі й відкрийте знову. Спершу мають відображатися нові файли.',
    '4. Застосуйте пошук і фільтр автора. Перемикання має зберігати фільтри, а очищення фільтрів — режим сортування. Перевірте також порожній чат, нуль і один збіг.',
    '', '## Перевірки фабрики', '',
    '- G0–G2 · база, межі змін, TypeScript і збірка пройдені.',
    '- G3 · Docker відносно бази. Успішних модульних тестів ' + sum('passed') + ', з них нових ' + G3.added.length
      + '. Відомих падінь ' + G3.retained.length + ', пропущено ' + sum('skipped') + '. Нових регресій немає. Пройдено e2e ' + e2e + '.',
    '- G4 · відкриті сценарії ' + count(G4) + '. G5 · приховані ' + count(G5) + '. G6 · додаткові ' + count(G6) + '.',
    '- G7 · окреме рев’ю пройдено. G8 · власник погодив результат. Злиття залишається за людиною.',
    '- Браузерні сценарії виконано в Chromium на синтетичних даних. На Windows кандидата не запускали.',
    '', '## Версії', '', '- ' + taskId + ' · ' + runId + ' · спроба ' + attempt,
    '- База Git ' + baseSha, '- SHA-256 кандидата ' + candidateHash, '- Control v2 SHA-256 ' + controlHash, '',
  ].join('\n');
  return { title, body };
}

// Спільні операції prepare та find. У репетиції немає push, publish і переходів Task.
export function preparePreview(data, adapters) {
  const { taskId, baseSha } = data.binding;
  const git = adapters.repository(taskId,false);
  const api = adapters.pulls(taskId);
  const target = git.prepare(data,null,staged => staged);
  ensure(target.base === baseSha && target.evidenceHash === data.binding.evidenceHash,
    'Результат підготовки не відповідає G8.');
  const remote = api.access(baseSha);
  const previous = api.find(target.branch);
  ensure(!previous, 'У цієї гілки вже є PR. Потрібно звірити його стан і SHA без створення дубліката.');
  api.checkBranch();
  return { target, remote, branchExists:false, pullExists:false };
}

export function preview(id) {
  return withTaskLock(id,() => {
    ensure(!existsSync(stopPath),'STOP активний.');
    const task = verifiedTask(id);
    ensure(task.state.status === 'ACCEPTED' && task.state.g8 === 'APPROVED' && !task.state.integration,
      'Для репетиції потрібне чинне G8 у стані ACCEPTED.');
    const data = proof(task);
    const adapters = adaptersFor(data.binding.mode,'preview');
    const pr = draft(data);
    const result = preparePreview(data,adapters);
    const current = verifiedTask(id);
    ensure(!existsSync(stopPath) && equal(task.state,current.state) && equal(proof(current).binding,data.binding),
      'Змінилися рішення G8 або умови запуску.');
    const parts = ['logs','integration',id,'dry-run',randomUUID()];
    const output = directory(parts,true);
    const bodyHash = save(join(output,'pull-request.md'),pr.body);
    const summary = { kind:'dry-run', time:new Date().toISOString(), revision:task.state.revision,
      approval:data.binding, ...result, title:pr.title, bodyHash,
      remoteWrites:false, commitCreated:false, taskTransition:false };
    const digest = save(join(output,'report.json'),json(summary));
    save(join(output,'report.sha256'),digest);
    const { target, remote } = result;
    return [
      id + ' · репетиція PASSED · G8 APPROVED · ревізія ' + task.state.revision,
      'GitHub · ' + remote.repository + ' · ' + remote.login + ' · читання, право push та PR підтверджено',
      target.branch + ' → ' + remote.base + ' · гілки та PR немає',
      'База · ' + target.base, 'Дерево Git · ' + target.tree,
      'Кандидат SHA-256 · ' + data.binding.candidateHash, target.summary,
      ...(remote.branchRules === 'unavailable-plan' ? ['Правила гілки · GitHub API недоступне за тарифом (403).'] : []),
      'Без коміту, push, PR та зміни Task. Фактичний запис не перевірявся.',
      pr.title, parts.join('/') + '/report.json', parts.join('/') + '/pull-request.md',
    ].join('\n');
  });
}
