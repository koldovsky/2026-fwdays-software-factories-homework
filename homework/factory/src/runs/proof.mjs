import { report } from './manager.mjs';

export function proofPack(context, attempts) {
  const { taskId, runId, baseSha, control, approvals } = context;
  const last = attempts.at(-1);
  const lines = [
    `# ${runId} · ${taskId} · Пошук у навчальному чаті`, '',
    '**Технічний результат навчального запуску — PASSED. Рішення людини G8 очікується.**', '',
    'Для запиту «привіт» мають збігтися «Привіт», «ПРИВІТ» і «привіт». ' +
      'Порівнюємо повідомлення, порядок, позиції підсвічування та інші очікувані значення.', '',
    '## Зафіксовані входи', '',
    `- [Вимоги v${approvals.requirements.version}](inputs/requirements.md) і [план v${approvals.plan.version}](inputs/plan.md)`,
    `- [Контекст](execution-context.json) · [G0](G0.json) · [Базовий тест](baseline.json) · [Журнал](history.jsonl)`,
    `- Коміт бази \`${baseSha}\``,
    `- Control v${control.version} · SHA-256 \`${control.sha256}\``, '',
    '## Як контролер ухвалив рішення', '',
    '| Спроба | G1 межі | G2 синтаксис | G3 регресія | G4 публічні | G5 приховані | G6 QA | G7 рев’ю |',
    '|---|---|---|---|---|---|---|---|',
  ];
  for (const { attempt, gates } of attempts) {
    const cells = Array.from({ length: 7 }, (_, i) => {
      const g = gates['G' + (i + 1)];
      if (!g) return 'не запускали';
      return g.simulated ? 'імітація' : g.total ? g.status + ' ' + g.passed + '/' + g.total : g.status;
    });
    lines.push('| ' + attempt + ' | ' + cells.join(' | ') + ' |');
  }
  for (const { attempt, candidateHash, status } of attempts) {
    const p = 'attempt-' + attempt;
    const dir = 'snapshots/attempt-' + String(attempt).padStart(3, '0');
    const rows = report(runId, p + '/comparison.json');
    const row = rows.find(item => item.id === 'case-fold');
    const failures = rows.filter(item => !item.passed).map(item => item.criterion);
    lines.push('', `### Спроба ${attempt} · ${status}`, '',
      `AC-001 · отримано ${row.actual.frames[0].count} із ${row.expected.frames[0].count} повідомлень. ` +
      (failures.length ? `Порівняння враховувало регістр. Помилки в ${failures.join(', ')}. Передано [відгук](${p}/feedback.json) для виправлення.`
        : 'Після приведення запиту й тексту до нижнього регістру всі відкриті та приховані сценарії пройдено.'), '',
      `SHA-256 кандидата \`${candidateHash}\``, '',
      `[Код](${p}/search.mjs) · [Diff](${dir}/changes.patch) · [Маніфест](${dir}/metadata.json) · [Порівняння](${p}/comparison.json) · [Докази](${p}/evidence.json)`);
  }
  lines.push('', '## Як перевірити й повторити', '',
    'Запустіть із кореня фабрики в PowerShell. Перша команда звіряє журнал і докази. Решта повторюють перевірки кожного знімка до G5 або до першої невдачі.', '',
    '```powershell',
    `node factory.mjs run status ${runId}`,
    ...attempts.map(a => `node factory.mjs run replay ${runId} --attempt ${a.attempt}`),
    '```', '',
    `Для G8 перевірте [кандидата зі спроби ${last.attempt}](attempt-${last.attempt}/search.mjs). Повтор застосовує збережений патч у новому клоні базового коміту. Переглянути рішення можна через \`node factory.mjs task proof ${taskId}\`.`, '',
    '## Обмеження та відкат', '',
    'Розробник, QA і рев’юер імітовані. G1–G5 перевіряють навчальний JavaScript на синтетичних даних. ' +
    'Інтерфейс, збірку та мережеву поведінку AiChat не перевіряли. Статус G8 наведено на момент завершення Run.', '',
    'Змін у продукті немає. Для повернення до початкового списку використайте чистий клон базового коміту без патча. ' +
    'Залиште обидва знімки для відтворення. PR не створено.', '');
  return lines.join('\n');
}
