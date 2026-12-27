// Запуск виконавця INTAKE-01 (Claude Code CLI) в одноразовому workspace лише з копією target/.
//   node agent.mjs run [--dry-run]     наступна спроба (максимум 2 на серію)
//   node agent.mjs promote <attempt>   людина переносить перевірений diff у target/intake.mjs
// Виконавець не бачить control/, runs/, approvals/ і прихованих кейсів.
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { digest, sources } from './control/evaluate.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const LIMITS = { model: 'sonnet', budgetUsd: 0.5, attempts: 2, timeoutMs: 15 * 60 * 1000 };
const CLAUDE = process.env.CLAUDE_BIN || `${process.env.HOME}/.nvm/versions/node/v22.14.0/bin/claude`;
const NODE_BIN = dirname(process.execPath);
const [mode, arg] = process.argv.slice(2);
const now = () => new Date().toISOString();
const log = entry => { mkdirSync('runs', { recursive: true }); appendFileSync('runs/log.jsonl', JSON.stringify({ at: now(), ...entry }) + '\n'); };
const src = sources();
const series = `${(src.contract || 'none').slice(0, 12)}-${(src.oracle || 'none').slice(0, 12)}`;
const attemptsFile = 'runs/agent/attempts.jsonl';
const attempts = () => existsSync(attemptsFile) ? readFileSync(attemptsFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []; // ліміт спільний для INTAKE-01, не скидається новою серією
const snapshot = dir => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
  .map(e => join(e.parentPath, e.name)).map(p => [p.slice(dir.length + 1), digest(readFileSync(p))]));

const PROMPT = `Прочитай task.md. Коротко назви критерії приймання та план.
Потім реалізуй рішення: змінюй тільки intake.mjs. Перевіряй рішення командою \`node public.test.mjs\` — саме так, без інших аргументів і без інших команд.
Інші файли й команди недоступні, не намагайся їх обійти.
Наприкінці коротко опиши зміну та межі перевірки: що публічні тести не доводять.`;

if (mode === 'run') {
  const dry = process.argv.includes('--dry-run');
  if (existsSync('STOP')) throw new Error('STOP: нова спроба не стартує');
  const a = src.approvals;
  if (a.requirement?.contract !== src.contract || a.holdout?.holdout !== src.holdout) throw new Error('Вимога або приховані кейси не погоджені для поточних файлів');
  const done = attempts();
  if (done.length >= LIMITS.attempts) throw new Error(`Ліміт ${LIMITS.attempts} спроби вичерпано: передайте рішення людині`);
  const n = done.length + 1;
  // Повторна спроба отримує лише статус і кількість пройдених кейсів попередньої.
  let feedback = '';
  if (n > 1) {
    const prev = done.at(-1);
    const report = readdirSync('runs/check').flatMap(d => readdirSync(`runs/check/${d}`).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(`runs/check/${d}/${f}`))))
      .filter(r => r.maker === `claude-${LIMITS.model}:${prev.id}` && r.checker === src.checker).sort((x, y) => x.started.localeCompare(y.started)).at(-1);
    if (!report) throw new Error(`Спочатку перевірте спробу ${prev.id}: node agent.mjs promote ${prev.id} і node factory.mjs check`);
    feedback = `\n\nПопередня спроба: ${report.verdict} · ${report.gates.map(g => `${g.name} ${g.passed ?? '?'}/${g.total}`).join(' · ')}. Виправ рішення в intake.mjs.`;
  }
  const id = `a${n}-${randomUUID().slice(0, 8)}`;
  const out = `runs/agent/${id}`;
  const tmpRoot = realpathSync(tmpdir());
  const ws = mkdtempSync(join(tmpRoot, `intake-ws-${id}-`));
  cpSync('target', ws, { recursive: true });
  if (n > 1) cpSync(`runs/agent/${done.at(-1).id}/intake.mjs`, join(ws, 'intake.mjs'));
  const before = snapshot(ws);
  const prompt = PROMPT + feedback;
  const argv = ['-p', '--model', LIMITS.model, '--max-budget-usd', String(LIMITS.budgetUsd),
    '--output-format', 'stream-json', '--verbose',
    '--restricted', '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands',
    '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
    '--tools', 'Read,Glob,Grep,Edit,Write,Bash',
    '--allowedTools', 'Read', 'Glob', 'Grep', 'Edit(./intake.mjs)', 'Write(./intake.mjs)', 'Bash(node public.test.mjs)', 'Bash(node public.test.mjs:*)', 'Bash(echo:*)'];
  // Чисте оточення: без ANTHROPIC_BASE_URL та інших змінних батьківського процесу.
  const env = { HOME: process.env.HOME, USER: process.env.USER, LANG: 'en_US.UTF-8', TMPDIR: tmpRoot + '/', PATH: `${NODE_BIN}:/usr/bin:/bin` };
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/command.json`, JSON.stringify({ cwd: ws, claude: CLAUDE, argv, env: { ...env, HOME: '$HOME', USER: '$USER' }, prompt, limits: LIMITS }, null, 2) + '\n');
  if (dry) {
    console.log(`DRY RUN ${id}: workspace ${ws}\n${readdirSync(ws).join(', ')}\n${CLAUDE} ${argv.join(' ')} < prompt\n--- prompt ---\n${prompt}`);
    rmSync(out, { recursive: true, force: true }); rmSync(ws, { recursive: true, force: true });
    process.exit(0);
  }
  appendFileSync(attemptsFile, JSON.stringify({ id, n, series, started: now() }) + '\n');
  log({ id, role: 'executor', stage: 'attempt', status: 'STARTED', attempt: n, model: LIMITS.model, budget: LIMITS.budgetUsd });
  const started = now();
  const child = spawnSync(CLAUDE, argv, { cwd: ws, env, input: prompt, encoding: 'utf8', timeout: LIMITS.timeoutMs, killSignal: 'SIGTERM', maxBuffer: 64 * 1024 * 1024 });
  writeFileSync(`${out}/transcript.jsonl`, child.stdout || '');
  writeFileSync(`${out}/stderr.txt`, child.stderr || '');
  const result = (child.stdout || '').trim().split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(e => e?.type === 'result').at(-1);
  const after = snapshot(ws);
  const changed = Object.keys({ ...before, ...after }).filter(f => before[f] !== after[f]);
  const tampered = changed.filter(f => f !== 'intake.mjs');
  cpSync(join(ws, 'intake.mjs'), `${out}/intake.mjs`);
  const base = n > 1 ? `runs/agent/${done.at(-1).id}/intake.mjs` : 'target/intake.mjs';
  const diff = spawnSync('git', ['diff', '--no-index', '--no-color', base, `${out}/intake.mjs`], { encoding: 'utf8' }).stdout;
  writeFileSync(`${out}/intake.diff`, diff);
  const record = { id, attempt: n, series, started, finished: now(), role: 'executor', model: LIMITS.model, budget_usd: LIMITS.budgetUsd,
    exit: child.status, signal: child.signal, timed_out: child.error?.code === 'ETIMEDOUT',
    subtype: result?.subtype ?? null, is_error: result?.is_error ?? null, num_turns: result?.num_turns ?? null,
    usd: typeof result?.total_cost_usd === 'number' ? result.total_cost_usd : null,
    base_sha256: digest(readFileSync(base)), result_sha256: digest(readFileSync(`${out}/intake.mjs`)),
    changed_files: changed, tampered_files: tampered };
  writeFileSync(`${out}/attempt.json`, JSON.stringify(record, null, 2) + '\n');
  log({ id, role: 'executor', stage: 'attempt', status: tampered.length ? 'TAMPERED' : 'FINISHED', usd: record.usd, result_sha256: record.result_sha256, tampered });
  rmSync(ws, { recursive: true, force: true });
  console.log(JSON.stringify(record, null, 2));
  console.log(`diff: ${out}/intake.diff\nДалі людина переглядає diff і виконує: node agent.mjs promote ${id}`);
  if (tampered.length) process.exitCode = 1;
} else if (mode === 'promote' && arg) {
  const record = JSON.parse(readFileSync(`runs/agent/${arg}/attempt.json`));
  if (record.tampered_files.length) throw new Error(`Спроба змінила інші файли: ${record.tampered_files.join(', ')}`);
  // Виконавець бачив лише контракт і публічні кейси; зміна прихованих кейсів не робить спробу застарілою.
  if (record.series.split('-')[0] !== series.split('-')[0]) throw new Error('Спроба виконувалася за іншою вимогою');
  cpSync(`runs/agent/${arg}/intake.mjs`, 'target/intake.mjs');
  log({ id: arg, role: 'human', stage: 'promote', status: 'PROMOTED', sha256: record.result_sha256 });
  const cost = record.usd === null ? 'na' : String(record.usd);
  console.log(`target/intake.mjs ← ${arg} (${record.result_sha256.slice(0, 12)})\nnode factory.mjs check ${cost} claude-${record.model}:${arg}`);
} else {
  throw new Error('node agent.mjs run [--dry-run] | node agent.mjs promote <attempt-id>');
}
