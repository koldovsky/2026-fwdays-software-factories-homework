import { report } from './manager.mjs';
import { prefix } from './live-agents.mjs';

export function liveProof(run, evidence) {
  const { runId, context, taskId } = run;
  const { gates, attempt, candidateHash, negativeHash } = evidence;
  const dir = prefix(run);
  const snapshot = 'snapshots/attempt-' + String(attempt).padStart(3,'0') + '/changes.patch';
  const row = report(runId,dir + 'comparison.json').find(row => row.id === 'bytes');
  const g3 = report(runId,dir + 'gates/G3.json');
  const text = [
    '# ' + taskId + ' · ' + runId + ' · AiChat · сортування файлів',
    '', 'G0–G7 пройдено. G8 очікує рішення людини. Публікацію не виконано.',
    '', '- База Git ' + context.baseSha, '- Control v2 SHA-256 ' + context.control.sha256,
    '- [Кандидат](' + snapshot + ') SHA-256 ' + candidateHash,
    '- [Докази спроби ' + attempt + '](' + dir + 'evidence.json)',
    '', '## Перевірки',
    '', 'Developer працював через Codex. Перевірки виконано на відтвореному знімку.',
    'G1 підтвердив межі двох файлів. G2 підтвердив TypeScript і збірку.',
    'G3 порівнює Docker з базою Docker. Кандидата на Windows не запускали.',
    'Збережених відомих падінь ' + gates.G3.retained.length + ', нових успішних тестів ' +
      gates.G3.added.length + ', e2e ' + g3.e2e.length + '. [Повний звіт](' + dir + 'regression.json).',
    '', ...g3.checks.map(c => '- ' + c.command.join(' ') + ' · exit ' + c.exitCode),
    '', 'G4–G6 використовують Playwright, Chromium, fake та синтетичні відповіді API.',
    ...['G4','G5','G6'].map(g => '- ' + g + ' · ' + gates[g].passed + '/' + gates[g].total),
    '- [Сценарій QA After від Claude Code](' + dir + 'gates/G6.json)',
    '- [Окрема сесія Reviewer Claude Code](' + dir + 'review.json)',
    '', '## AC-002 · [відкрита перевірка bytes](' + dir + 'comparison.json)',
    '', 'a.txt = 90 Б, b.txt = 1000 Б, c.txt = 90 Б. Натиснути кнопку тричі.',
    '', '| Режим | Очікували | Отримали |','|---|---|---|',
    ...row.expected.map((frame,i) => '| ' + frame.label + ' | ' + frame.names.join(', ') +
      ' | ' + row.actual[i].names.join(', ') + ' |'),
  ];
  if (negativeHash) {
    const copy = report(runId,dir + 'negative/G4.json');
    const bad = copy.verdict.rows.find(r => r.id === 'bytes');
    text.push('', '## Негативна перевірка G4',
      '', 'Контролер навмисно замінив числове порівняння текстовим в окремому клоні.',
      'Це окремий експеримент із тим самим G4 і Control v2. Патч Developer залишився незмінним.',
      '', '- [Тестова копія](' + dir + 'negative/changes.patch) SHA-256 ' + negativeHash,
      '- [G4 FAILED](' + dir + 'negative/G4.json) · очікували ' + bad.expected[1].names.join(', ') +
        ', отримали ' + bad.actual[1].names.join(', '));
  }
  for (let i=1;i<attempt;i++) {
    const old = report(runId,'attempt-' + i + '/evidence.json');
    text.push('', '[Відхилена спроба ' + i + '](attempt-' + i + '/evidence.json) SHA-256 ' + old.candidateHash,
      '[Відгук](attempt-' + i + '/feedback.json)');
  }
  text.push('', 'Запуск через node factory.mjs run start ' + taskId + '.',
    'Перевірити стан через node factory.mjs run status ' + runId + '.',
    'Переглянути докази через node factory.mjs task proof ' + taskId + '.', '');
  return text.join('\n');
}
