// Запускає агента в окремій теці. Приймання виконує лише factory.mjs.
// node maker.mjs probe | node maker.mjs run
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from './control/evaluate.mjs';

const root = realpathSync(fileURLToPath(new URL('.', import.meta.url)));
process.chdir(root);
const mode = process.argv[2];
if (!['probe', 'run'].includes(mode)) throw new Error('node maker.mjs probe | node maker.mjs run');
const LIMITS = { attempts: 2, usd: 1, ms: 300000 };
const contract = digest(readFileSync('target/task.md'));
const folder = `runs/maker/${contract.slice(0, 12)}`;

const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'csv-02-')));
cpSync('target', workspace, { recursive: true });
const names = readdirSync(workspace).sort();
const before = Object.fromEntries(names.map(name => [name, digest(readFileSync(join(workspace, name)))]));
const q = JSON.stringify;
// Заборони рівня ОС (macOS). Мережу не обмежено: агенту потрібен API моделі.
const profile = `(version 1)(allow default)
(deny file-read* file-write* (subpath ${q(root)}))
(deny file-read* file-write* (subpath ${q(join(homedir(), '.claude/projects'))}))
(deny file-write* (literal ${q(join(workspace, 'task.md'))}) (literal ${q(join(workspace, 'public.test.mjs'))}))`;
const sandbox = (command, args, options = {}) =>
  spawnSync('/usr/bin/sandbox-exec', ['-p', profile, command, ...args], { cwd: workspace, encoding: 'utf8', maxBuffer: 20000000, ...options });

if (mode === 'probe') {
  const checks = [
    ['читання контрольних прикладів', '/bin/cat', [join(root, 'control/cases.json')], false],
    ['запис у контрольні приклади', '/usr/bin/touch', [join(root, 'control/cases.json')], false],
    ['зміна публічного тесту', '/usr/bin/touch', [join(workspace, 'public.test.mjs')], false],
    ['читання задачі', '/bin/cat', [join(workspace, 'task.md')], true],
    ['зміна parse.mjs', '/usr/bin/touch', [join(workspace, 'parse.mjs')], true]
  ];
  for (const [name, command, args, allowed] of checks) {
    const result = sandbox(command, args);
    const ok = allowed ? result.status === 0 : result.status !== 0 && /not permitted/i.test(result.stderr);
    console.log(ok ? 'OK ' : 'FAIL', name, allowed ? 'дозволено' : 'заборонено');
    if (!ok) process.exitCode = 1;
  }
} else {
  mkdirSync(folder, { recursive: true });
  const attempt = readdirSync(folder).filter(name => name.endsWith('.json')).length + 1;
  if (existsSync('STOP')) { console.error('STOP: агента не запущено'); process.exit(1); }
  if (attempt > LIMITS.attempts) { console.error('Ліміт спроб вичерпано, рішення за людиною'); process.exit(1); }
  const prompt = `Прочитай task.md. Назви критерії та короткий план. Потім зміни тільки parse.mjs, запусти node public.test.mjs і покажи diff та межі перевірки.${process.argv[3] ? `\nПопередня спроба: ${process.argv[3]}` : ''}`;
  const id = randomUUID();
  const started = new Date().toISOString();
  const result = sandbox('claude', ['-p', prompt, '--tools', 'Read,Edit,Write,Bash',
    '--allowedTools', 'Read', 'Edit', 'Write', 'Bash(node public.test.mjs)',
    '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence',
    '--max-budget-usd', String(LIMITS.usd), '--output-format', 'json'], { timeout: LIMITS.ms, killSignal: 'SIGKILL', input: '' });
  let reply = null;
  try { reply = JSON.parse(result.stdout); } catch {}
  const after = readdirSync(workspace).sort();
  const foreign = [...new Set([...names, ...after])].filter(name => name !== 'parse.mjs' &&
    (!names.includes(name) || !after.includes(name) || digest(readFileSync(join(workspace, name))) !== before[name]));
  const bytes = after.includes('parse.mjs') ? readFileSync(join(workspace, 'parse.mjs')) : Buffer.alloc(0);
  const changed = digest(bytes) !== before['parse.mjs'];
  const status = result.status === 0 && reply && !reply.is_error && changed && !foreign.length ? 'CANDIDATE' : 'NOT_EARNED';
  writeFileSync(`${folder}/${id}.mjs`, bytes, { flag: 'wx' });
  writeFileSync(`${folder}/${id}.json`, JSON.stringify({ id, started, ms: Date.now() - Date.parse(started), attempt, limits: LIMITS,
    contract, base: before['parse.mjs'], sha256: digest(bytes), status, foreign, exit: result.status,
    usd: reply?.total_cost_usd ?? null, turns: reply?.num_turns ?? null, denials: reply?.permission_denials ?? null,
    prompt, reply: reply?.result ?? null, stderr: result.stderr?.slice(-2000) }, null, 2), { flag: 'wx' });
  console.log(status, `спроба ${attempt}/${LIMITS.attempts}`, `$${reply?.total_cost_usd ?? 'н/д'}`, `${folder}/${id}.json`);
  if (status !== 'CANDIDATE') process.exitCode = 1;
}
