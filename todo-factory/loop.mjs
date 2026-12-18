// Керований цикл: агент (Claude Code) у ізольованій теці, максимум MAX_ATTEMPTS спроб.
// Агент бачить лише копію target/. Між спробами він отримує тільки статус і кількість пройдених кейсів.
// Запуск: node loop.mjs
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
process.chdir(root);
const MAX_ATTEMPTS = 2;
const evidence = 'evidence/loop';
mkdirSync(evidence, { recursive: true });

const workspace = mkdtempSync(join(tmpdir(), 'todo-agent-'));
cpSync('target', workspace, { recursive: true });
console.log('Робочий простір агента:', workspace, '(лише копія target/)');

const basePrompt = 'Прочитай task.md. Назви критерії приймання своїми словами та коротко запропонуй план. ' +
  'Потім зміни тільки server.mjs, запусти node public.test.mjs і покажи diff та межі перевірки: що ці тести не доводять.';

let usdTotal = 0, usdKnown = true, verdict = 'NOT_EARNED', summary = '';
for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
  if (existsSync('STOP')) { console.log('STOP: цикл зупинено людиною'); verdict = 'NOT_EARNED'; break; }
  const prompt = attempt === 1 ? basePrompt
    : `${basePrompt}\n\nПопередня спроба відхилена приймальним процесом. Статус: ${summary}. ` +
      'Деталей перевірки немає. Перечитай task.md, знайди розбіжності між вимогами та своїм кодом і виправ server.mjs.';
  console.log(`\n--- Спроба ${attempt}/${MAX_ATTEMPTS} ---`);
  const run = spawnSync('claude', ['-p', prompt, '--output-format', 'json',
    '--allowedTools', 'Read', 'Edit(server.mjs)', 'Bash(node public.test.mjs)', '--permission-mode', 'dontAsk'],
    { cwd: workspace, encoding: 'utf8', timeout: 480000, maxBuffer: 16 * 1024 * 1024 });
  let out = {};
  try { out = JSON.parse(run.stdout); } catch { /* keep empty */ }
  const usd = typeof out.total_cost_usd === 'number' ? out.total_cost_usd : null;
  if (usd === null) usdKnown = false; else usdTotal += usd;
  writeFileSync(`${evidence}/attempt-${attempt}-agent.json`, JSON.stringify({
    attempt, usd, turns: out.num_turns ?? null, duration_ms: out.duration_ms ?? null,
    exit: run.status, result: out.result ?? null }, null, 2));

  copyFileSync(join(workspace, 'server.mjs'), 'target/server.mjs');
  const check = spawnSync(process.execPath, ['factory.mjs', 'check', ...(usd === null ? [] : [usd.toFixed(4)])], { encoding: 'utf8' });
  writeFileSync(`${evidence}/attempt-${attempt}-check.txt`, check.stdout + check.stderr);
  const line = check.stdout.split('\n')[0];
  console.log('Вердикт:', line, '| вартість спроби:', usd === null ? 'н/д' : `$${usd.toFixed(4)}`);
  verdict = line.split(' ')[0];
  summary = line.replace(/ WAIT_FOR_HUMAN$/, '');
  if (verdict === 'ACCEPTED') break;
}
console.log(`\nПідсумок: ${verdict}. Загальна вартість: ${usdKnown ? '$' + usdTotal.toFixed(4) : 'н/д'}.`);
if (verdict !== 'ACCEPTED') console.log('ЕСКАЛАЦІЯ ДО ЛЮДИНИ: автоматичні спроби вичерпано або зупинено.');
writeFileSync(`${evidence}/summary.json`, JSON.stringify({ verdict, attempts_max: MAX_ATTEMPTS, usd_total: usdKnown ? usdTotal : null }, null, 2));
process.exitCode = verdict === 'ACCEPTED' ? 0 : 1;
