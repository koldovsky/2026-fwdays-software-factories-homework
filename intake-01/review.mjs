// Незалежне рев’ю INTAKE-01 у чистому контексті (proof-pack.md).
//   node review.mjs <accepted-report-id> <rejected-report-id> [--dry-run]
// Рев’юер отримує лише вимогу, diff і JSON-звіти. Без пояснень автора, журналу виконавця й прихованих кейсів.
// Інструменти лише для читання в одноразовому workspace.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { digest } from './control/evaluate.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const LIMITS = { model: 'sonnet', budgetUsd: 0.5, timeoutMs: 10 * 60 * 1000 };
const CLAUDE = process.env.CLAUDE_BIN || `${process.env.HOME}/.nvm/versions/node/v22.14.0/bin/claude`;
const [acceptedId, rejectedId] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const dry = process.argv.includes('--dry-run');
if (!acceptedId || !rejectedId) throw new Error('node review.mjs <accepted-report-id> <rejected-report-id> [--dry-run]');
if (existsSync('STOP')) throw new Error('STOP: рев’ю не стартує');
const now = () => new Date().toISOString();
const find = id => readdirSync('runs/check').map(d => `runs/check/${d}/${id}`).find(p => existsSync(`${p}.json`));
const [acc, rej] = [find(acceptedId), find(rejectedId)];
if (!acc || !rej) throw new Error('Звіт не знайдено');
const accepted = JSON.parse(readFileSync(`${acc}.json`)), rejected = JSON.parse(readFileSync(`${rej}.json`));
if (accepted.verdict !== 'ACCEPTED' || rejected.verdict !== 'REJECTED') throw new Error('Потрібні один ACCEPTED і один REJECTED звіт');
if (accepted.checker !== rejected.checker || accepted.contract !== rejected.contract || accepted.oracle !== rejected.oracle) throw new Error('Звіти з різних серій');

const id = `r-${randomUUID().slice(0, 8)}`;
const out = `runs/review/${id}`;
const tmpRoot = realpathSync(tmpdir());
const ws = mkdtempSync(join(tmpRoot, `intake-review-${id}-`));
writeFileSync(join(ws, 'requirement.md'), readFileSync('target/task.md'));
writeFileSync(join(ws, 'base.mjs'), readFileSync(`${rej}.mjs`));
writeFileSync(join(ws, 'candidate.mjs'), readFileSync(`${acc}.mjs`));
const diff = spawnSync('git', ['diff', '--no-index', '--no-color', '--', `${rej}.mjs`, `${acc}.mjs`], { encoding: 'utf8' }).stdout
  .replaceAll(`${rej}.mjs`, 'base.mjs').replaceAll(`${acc}.mjs`, 'candidate.mjs');
writeFileSync(join(ws, 'candidate.diff'), diff);
mkdirSync(join(ws, 'results'));
writeFileSync(join(ws, 'results', 'rejected-base.json'), JSON.stringify(rejected, null, 2));
writeFileSync(join(ws, 'results', 'accepted-candidate.json'), JSON.stringify(accepted, null, 2));

const prompt = `Ти незалежний рев’юер. У цій теці: requirement.md (вимога), base.mjs (версія з відомим дефектом), candidate.mjs (кандидат), candidate.diff, results/*.json (результати автоматичної перевірки; деталі прихованих кейсів не розкриваються).
Спробуй спростувати приймання. Наведи контрприклад, файл і рядок та спосіб відтворення. Якщо дефект не підтверджено, назви неперевірені ризики.
Перевір також, чи відмова base.mjs сталася з очікуваної причини.
Формат відповіді українською:
ВЕРДИКТ: ДЕФЕКТ ПІДТВЕРДЖЕНО | ДЕФЕКТ НЕ ПІДТВЕРДЖЕНО
КОНТРПРИКЛАДИ: для кожного — файл:рядок, вхід (сховище до + послідовність подій/збій), очікувано, отримано, як відтворити.
НЕПЕРЕВІРЕНІ РИЗИКИ: список.
Не вигадуй результатів запуску: у тебе немає інструментів виконання коду, лише читання.`;
const argv = ['-p', '--model', LIMITS.model, '--max-budget-usd', String(LIMITS.budgetUsd),
  '--output-format', 'stream-json', '--verbose',
  '--restricted', '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands',
  '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
  '--tools', 'Read,Glob,Grep', '--allowedTools', 'Read', 'Glob', 'Grep'];
const env = { HOME: process.env.HOME, USER: process.env.USER, LANG: 'en_US.UTF-8', TMPDIR: tmpRoot + '/', PATH: `${dirname(process.execPath)}:/usr/bin:/bin` };
mkdirSync(out, { recursive: true });
const given = Object.fromEntries(readdirSync(ws, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
  .map(e => join(e.parentPath, e.name)).map(p => [p.slice(ws.length + 1), digest(readFileSync(p))]));
writeFileSync(`${out}/command.json`, JSON.stringify({ claude: CLAUDE, argv, prompt, given, accepted: acceptedId, rejected: rejectedId, limits: LIMITS }, null, 2) + '\n');
if (dry) { console.log(`DRY RUN ${id}\n${Object.keys(given).join('\n')}\n${argv.join(' ')}`); rmSync(out, { recursive: true }); rmSync(ws, { recursive: true }); process.exit(0); }

appendFileSync('runs/log.jsonl', JSON.stringify({ at: now(), id, role: 'reviewer', stage: 'review', status: 'STARTED', sha256: accepted.sha256 }) + '\n');
const started = now();
const child = spawnSync(CLAUDE, argv, { cwd: ws, env, input: prompt, encoding: 'utf8', timeout: LIMITS.timeoutMs, killSignal: 'SIGTERM', maxBuffer: 64 * 1024 * 1024 });
writeFileSync(`${out}/transcript.jsonl`, child.stdout || '');
writeFileSync(`${out}/stderr.txt`, child.stderr || '');
const result = (child.stdout || '').trim().split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(e => e?.type === 'result').at(-1);
const text = result?.result ?? '';
writeFileSync(`${out}/review.md`, text + '\n');
const verdict = /ДЕФЕКТ НЕ ПІДТВЕРДЖЕНО/.test(text) ? 'NOT_REFUTED' : /ДЕФЕКТ ПІДТВЕРДЖЕНО/.test(text) ? 'REFUTED' : 'UNKNOWN';
const record = { id, role: 'reviewer', model: LIMITS.model, started, finished: now(), reviewed_sha256: accepted.sha256, accepted: acceptedId, rejected: rejectedId,
  checker: accepted.checker, exit: child.status, subtype: result?.subtype ?? null, num_turns: result?.num_turns ?? null,
  usd: typeof result?.total_cost_usd === 'number' ? result.total_cost_usd : null, verdict, denials: result?.permission_denials ?? [] };
writeFileSync(`${out}/review.json`, JSON.stringify(record, null, 2) + '\n');
appendFileSync('runs/log.jsonl', JSON.stringify({ at: now(), id, role: 'reviewer', stage: 'review', status: verdict, usd: record.usd, sha256: accepted.sha256 }) + '\n');
rmSync(ws, { recursive: true, force: true });
console.log(JSON.stringify(record, null, 2));
console.log(`${out}/review.md`);
