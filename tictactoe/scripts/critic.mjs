// Запуск агента-критика після приймання.
//   node scripts/critic.mjs [--dir=target] [--timeout=600] [--budget=1]
//   npm run check -- --dir=<тека> --label=<назва> && npm run critic -- --dir=<тека>
//
// Автентифікація: підписка Claude через CLAUDE_CODE_OAUTH_TOKEN (`claude setup-token`) з <корінь репозиторію>/.env
// або з середовища. Якщо токена нема, `claude` користується наявним логіном на цій машині.
// Дочірній процес отримує мінімальне середовище: ANTHROPIC_API_KEY з оболонки не потрапляє в нього й не переб'є підписку.
//
// Правила:
//  * критик стартує лише якщо для SHA теки є звіт з вердиктом ACCEPTED (3.2: дешеві перевірки першими);
//  * файл STOP у корені зупиняє запуск (3.3);
//  * критик радник: вердикт у звіті приймання не змінюється, результат пишеться окремо в runs/critic/;
//  * критик працює в тимчасовій теці: 3 файли кандидата, task.md, probe.mjs і Playwright; без control/, e2e/, evidence/;
//  * SHA кандидата до й після порівнюється: критик не міг змінити код.
// Це не пісочниця ОС: заборона виходу за межі теки спирається на режим прав Claude Code.
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseEnv } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const repo = resolve(root, '..');
process.chdir(root);
const sha = data => createHash('sha256').update(data).digest('hex');
const OWN = ['app.js', 'game.mjs', 'index.html'];
const manifest = dir => sha(OWN.map(n => `${n}\0${existsSync(resolve(dir, n)) ? sha(readFileSync(resolve(dir, n))) : 'missing'}\n`).join(''));

const flags = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => { const [k, v = 'true'] = a.slice(2).split('='); return [k, v]; }));
const dir = resolve(flags.dir ?? 'target');
const timeoutMs = Number(flags.timeout ?? 600) * 1000;
const budget = flags.budget ?? '1';
const agentFile = resolve(repo, '.claude/agents/ttt-critic.md');

const skip = (reason, code = 3) => { console.log('КРИТИК НЕ СТАРТУВАВ:', reason); process.exit(code); };
if (existsSync('STOP')) skip('є файл STOP');
if (!OWN.every(n => existsSync(resolve(dir, n)))) skip(`у ${dir} немає ${OWN.join(', ')}`, 2);
if (!existsSync(agentFile)) skip('немає .claude/agents/ttt-critic.md', 2);

// Токен: .env у корені репозиторію (не потрапляє в git), інакше середовище. Значення ніколи не друкується.
const envFile = resolve(repo, '.env');
const token = (existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')).CLAUDE_CODE_OAUTH_TOKEN : undefined) || process.env.CLAUDE_CODE_OAUTH_TOKEN || '';
const redact = text => (token ? String(text).split(token).join('***') : String(text));
const childEnv = Object.fromEntries(['PATH', 'HOME', 'USER', 'LANG', 'TMPDIR'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
if (token) childEnv.CLAUDE_CODE_OAUTH_TOKEN = token;
const auth = token ? 'CLAUDE_CODE_OAUTH_TOKEN' : 'наявний логін claude';

// Звіт приймання для цього SHA: без ACCEPTED платний критик не потрібен.
const candidate = manifest(dir);
const reports = ['check', 'demo'].flatMap(m => existsSync(`runs/${m}`)
  ? readdirSync(`runs/${m}`).filter(n => n.endsWith('.json')).map(n => JSON.parse(readFileSync(`runs/${m}/${n}`, 'utf8'))) : []);
const accepted = reports.filter(r => r.sha256 === candidate && r.verdict === 'ACCEPTED').sort((a, b) => a.started < b.started ? 1 : -1)[0];
if (!accepted) skip(`немає звіту ACCEPTED для SHA ${candidate.slice(0, 12)}. Спершу: npm run check -- --dir=${flags.dir ?? 'target'}`);

// Визначення агента: frontmatter (tools, description) і тіло (промпт).
const raw = readFileSync(agentFile, 'utf8');
const fm = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
if (!fm) skip('ttt-critic.md без frontmatter', 2);
const meta = Object.fromEntries(fm[1].split('\n').map(l => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const promptSha = sha(raw);

// Ізольована тека критика.
const ws = mkdtempSync(resolve(tmpdir(), 'ttt-critic-'));
for (const n of OWN) cpSync(resolve(dir, n), resolve(ws, n));
cpSync('target/task.md', resolve(ws, 'task.md'));
cpSync('scripts/probe.mjs', resolve(ws, 'probe.mjs'));
for (const pkg of ['@playwright/test', 'playwright', 'playwright-core']) cpSync(`node_modules/${pkg}`, resolve(ws, 'node_modules', pkg), { recursive: true });
const before = manifest(ws);

const agent = { description: meta.description, prompt: fm[2].trim(), tools: meta.tools.split(',').map(s => s.trim()) };
const started = new Date().toISOString();
const run = spawnSync('claude', [
  '-p', 'Проведи критичний огляд гри в поточній теці за інструкціями. Заверши відповідь JSON-блоком.',
  '--output-format', 'json',
  '--agents', JSON.stringify({ 'ttt-critic': agent }), '--agent', 'ttt-critic',
  '--tools', 'Read,Glob,Grep,Bash',
  '--allowedTools', 'Read,Glob,Grep,Bash(node probe.mjs:*)',
  '--permission-mode', 'dontAsk',
  '--max-budget-usd', String(budget),
  '--no-session-persistence', '--setting-sources', 'project',
], { cwd: ws, env: childEnv, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 });

// Розбір відповіді. Відсутній або зламаний JSON записуємо явно, а не як «знахідок немає».
let status = 'OK', problem, envelope, review, usd = null, model = null;
try { envelope = JSON.parse(run.stdout); } catch { /* нижче */ }
if (run.error?.code === 'ETIMEDOUT') { status = 'TIMEOUT'; problem = `перевищено ${timeoutMs / 1000} с`; }
else if (!envelope) { status = 'NO_OUTPUT'; problem = redact(run.stderr || run.error?.message || 'порожній вивід').slice(0, 300); }
else {
  usd = typeof envelope.total_cost_usd === 'number' ? envelope.total_cost_usd : null;   // невідомо = null (н/д), не 0. На підписці це оцінка, не списання
  model = Object.keys(envelope.modelUsage ?? {}).join(',') || null;
  if (envelope.is_error) { status = 'AGENT_ERROR'; problem = redact(envelope.result ?? envelope.terminal_reason).slice(0, 300); }
  else {
    const blocks = [...String(envelope.result).matchAll(/```json\s*([\s\S]*?)```/g)];
    try { review = JSON.parse(blocks.at(-1)[1]); } catch { status = 'UNPARSEABLE'; problem = 'немає валідного JSON-блока у відповіді'; }
    if (review && (!Array.isArray(review.findings) || typeof review.summary !== 'string')) { status = 'UNPARSEABLE'; problem = 'JSON без summary або findings'; review = undefined; }
  }
}
const after = manifest(ws);
if (after !== before) { status = 'TAMPERED'; problem = 'критик змінив код кандидата'; }

const id = randomUUID();
mkdirSync(`runs/critic/${id}`, { recursive: true });
if (existsSync(resolve(ws, 'shots'))) cpSync(resolve(ws, 'shots'), `runs/critic/${id}/shots`, { recursive: true });
const report = {
  id, started, advisory: true, status, problem,
  candidate_sha256: candidate, accepted_report: accepted.id, accepted_verdict: accepted.verdict,
  manifest_before: before, manifest_after: after,
  agent: 'ttt-critic', prompt_sha256: promptSha, model, usd,
  summary: review?.summary, findings: review?.findings ?? [], checked: review?.checked ?? [], not_checked: review?.not_checked ?? [],
};
writeFileSync(`runs/critic/${id}.json`, JSON.stringify(report, null, 2), { flag: 'wx' });
rmSync(ws, { recursive: true, force: true });

const bySeverity = s => report.findings.filter(f => f.severity === s).length;
console.log(`КРИТИК ${status.padEnd(11)} ${candidate.slice(0, 12)}  high ${bySeverity('high')} · medium ${bySeverity('medium')} · low ${bySeverity('low')}  ціна ${usd === null ? 'н/д' : '$' + usd.toFixed(4)}  авт.: ${auth}  (вердикт приймання не змінено: ${accepted.verdict})`);
if (problem) console.log('  ', problem);
if (report.summary) console.log('  ', report.summary);
for (const f of report.findings) console.log(`   [${f.severity}] ${f.id} ${f.area}: ${f.title}\n        ${f.steps}`);
console.log(`Звіт: runs/critic/${id}.json`);
process.exitCode = status === 'OK' ? 0 : 1;
