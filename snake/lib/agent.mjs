// Запуск агентів: окремий процес claude, ліміти й журнал. Відповідь моделі в журнал і звіт не потрапляє.
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { RULES, SCREEN } from './cases.mjs';
import { digest } from './candidate.mjs';
import { loginProblem, sandboxArgs } from './sandbox.mjs';

export const MODEL = 'claude-sonnet-5-6';
const LIMITS = { author: 1, maker: 2, reviewer: 1, 'reviewer-control': 1 };
const TOTAL_LIMIT = 6;
const BUDGET_USD = 1;
const MAX_TIMEOUT = 10 * 60 * 1000;
// HOME і CLAUDE_CONFIG_DIR вказують на збережений вхід, решта — вхід через змінні.
const LOGIN_ENV = ['HOME', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'];

const strict = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const cell = { type: 'array', items: { type: 'integer', minimum: 0 }, minItems: 2, maxItems: 2 };
const direction = { type: 'string', enum: ['up', 'down', 'left', 'right'] };
const state = strict({
  width: { type: 'integer', minimum: 1 }, height: { type: 'integer', minimum: 1 },
  snake: { type: 'array', items: cell, minItems: 2 }, dir: direction,
  food: { anyOf: [cell, { type: 'null' }] }, score: { type: 'integer', minimum: 0 },
  status: { type: 'string', enum: ['playing', 'over', 'won'] }
});
export const CASES_SCHEMA = strict({ cases: { type: 'array', items: strict({
  id: { type: 'string', minLength: 1 }, requirement: { type: 'string', enum: RULES }, state,
  keys: { type: 'array', items: direction }, rand: { type: 'number', minimum: 0, exclusiveMaximum: 1 }, expected: state
}) } });

const journalEntries = journal => readFileSync(journal, 'utf8').split('\n').filter(line => line.trim()).map(line => JSON.parse(line));

const text = { type: 'string', minLength: 1 };
export const REVIEW_SCHEMA = strict({
  findings: { type: 'array', maxItems: 10, items: strict({ requirement: { type: 'string', enum: RULES }, state,
    keys: { type: 'array', items: direction }, rand: { type: 'number', minimum: 0, exclusiveMaximum: 1 }, expected: state, why: text }) },
  notes: { type: 'array', maxItems: 10, items: strict({ requirement: { type: 'string', enum: [...RULES, SCREEN] }, text }) }
});

/** ID останнього розпочатого запуску ролі або null. Викликати після limitProblem, який перевіряє журнал. */
export const lastRun = (journal, role) => existsSync(journal)
  ? journalEntries(journal).findLast(entry => entry.role === role && entry.status === 'started')?.run_id ?? null : null;

/** Рахує розпочаті запуски за журналом. Непридатний журнал — теж проблема: рахунок з нього не доведено. */
export function limitProblem(journal, role) {
  if (!existsSync(journal)) return null;
  let entries;
  try {
    entries = journalEntries(journal);
  } catch {
    return 'журнал агентів непридатний, ліміт перевірити неможливо';
  }
  if (!entries.every(entry => typeof entry?.role === 'string' && typeof entry.status === 'string')) return 'журнал агентів непридатний, ліміт перевірити неможливо';
  const started = entries.filter(entry => entry.status === 'started');
  const own = started.filter(entry => entry.role === role).length;
  if (own >= LIMITS[role]) return `ліміт запусків для ролі ${role} вичерпано: ${own} з ${LIMITS[role]}`;
  if (started.length >= TOTAL_LIMIT) return `спільний ліміт запусків агентів вичерпано: ${started.length} з ${TOTAL_LIMIT}`;
  return null;
}

function findClaude() {
  if (process.env.SNAKE_CLAUDE_BIN) return process.env.SNAKE_CLAUDE_BIN;
  return (process.env.PATH ?? '').split(delimiter).filter(Boolean).map(folder => join(folder, 'claude')).find(existsSync) ?? 'claude';
}

// Скоротити тайм-аут можна (потрібно тестам), подовжити — ні.
function timeLimit() {
  const wanted = Number(process.env.SNAKE_AGENT_TIMEOUT_MS);
  return wanted > 0 ? Math.min(wanted, MAX_TIMEOUT) : MAX_TIMEOUT;
}

/** Розбирає вивід claude. Повертає { status, reason, cost, value }; тексту агента в reason немає. */
function interpret(child, field = 'cases') {
  let reply = null;
  try {
    reply = JSON.parse(child.stdout);
    // З verbose у налаштуваннях користувача це масив усіх подій, підсумок — подія result.
    if (Array.isArray(reply)) reply = reply.findLast(event => event?.type === 'result') ?? null;
  } catch { /* непридатний вивід розглядаємо нижче */ }
  const cost = typeof reply?.total_cost_usd === 'number' ? reply.total_cost_usd : null;
  if (child.error?.code === 'ETIMEDOUT') return { status: 'timeout', reason: 'тайм-аут агента', cost };
  if (child.error || child.status !== 0 || reply?.is_error || (reply?.subtype && reply.subtype !== 'success')) {
    const details = [/^error_\w+$/.test(reply?.subtype) && reply.subtype, Number.isInteger(reply?.api_error_status) && `HTTP ${reply.api_error_status}`,
      child.error ? child.error.code : child.status !== 0 && `код ${child.status ?? child.signal}`].filter(Boolean);
    return { status: 'error', reason: `помилка агента${details.length ? `: ${details.join(', ')}` : ''}`, cost };
  }
  const denied = Array.isArray(reply?.permission_denials) ? reply.permission_denials.length : null;
  if (!field) return reply?.type === 'result' ? { status: 'ok', reason: null, cost, denied } : { status: 'invalid', reason: 'непридатна відповідь агента: немає підсумку', cost };
  if (!Array.isArray(reply?.structured_output?.[field])) return { status: 'invalid', reason: `непридатна відповідь агента: немає масиву ${field}`, cost };
  return { status: 'ok', reason: null, cost, value: reply.structured_output };
}

const append = (journal, entry) => appendFileSync(journal, `${JSON.stringify(entry)}\n`);

/**
 * Повторно розбирає збережений вивід запуску, який контролер визнав непридатним. Модель не викликає.
 * raw читаємо лише після звірки з журналом. Повертає те саме, що runAgent.
 */
export function recoverAgent({ role, runId, from, prompt, journal, raw }) {
  let entries = [];
  try { entries = journalEntries(journal); } catch { /* запису не знайдемо */ }
  const source = entries.find(entry => entry?.run_id === from && entry.role === role && entry.status === 'invalid');
  if (!source) return { status: 'missing', reason: `у журналі немає запуску ${role} зі статусом invalid і таким ID`, info: null };
  if (source.prompt_sha256 !== digest(prompt)) return { status: 'missing', reason: 'промпт змінився після того запуску', info: null };
  // Вивід — один рядок JSON, після нього може йти stderr.
  const { status, reason, cost, value } = interpret({ status: 0, stdout: raw().toString('utf8').split('\n')[0] });
  const info = { role, model: source.model, claude_version: source.claude_version, prompt_sha256: source.prompt_sha256,
    status: status === 'ok' ? 'recovered' : status, recovered_from: from, ms: source.ms, cost_usd: cost };
  if (status === 'ok') append(journal, { run_id: runId, at: new Date().toISOString(), ...info });
  return { status, reason, value, info };
}

// Автор відповідає лише JSON. Виконавець редагує файли робочої теки й може запустити тільки публічні тести.
const JSON_ONLY = schema => ['--tools', '', '--output-format', 'json', '--json-schema', JSON.stringify(schema)];
const WORKSPACE = ['--tools', 'Read,Write,Edit,Bash', '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash(node public.test.mjs)',
  '--output-format', 'json', '--verbose'];

/**
 * Один запуск агента. Старт пишемо в журнал до запуску процесу, тож обірваний запуск теж витрачає ліміт.
 * Зі schema агент не має інструментів і відповідає JSON. З workspace { inputs, files, keep } він працює в ізольованій теці:
 * inputs лише для читання, files можна змінювати, а вміст теки після запуску, навіть невдалого, лишається в keep.
 * Повертає { status, reason, value, raw, info }: raw — повний вивід для людини, info — метадані для звіту.
 */
export function runAgent({ role, runId, prompt, schema, workspace, journal }) {
  const missing = reason => ({ status: 'missing', reason, raw: '', info: null });
  const bin = findClaude();
  const env = Object.fromEntries(LOGIN_ENV.filter(name => process.env[name]).map(name => [name, process.env[name]]));
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'snake-agent-')));
  try {
    const options = { cwd, env, encoding: 'utf8', killSignal: 'SIGKILL', windowsHide: true };
    let [program, prefix] = [bin, []];
    if (workspace) {
      const problem = loginProblem();
      if (problem) return missing(problem);
      for (const [name, bytes] of Object.entries({ ...workspace.files, ...workspace.inputs })) writeFileSync(join(cwd, name), bytes);
      try { [program, prefix] = ['bwrap', sandboxArgs(bin, cwd, Object.keys(workspace.inputs))]; } catch { return missing('не знайдено програму claude'); }
      // bwrap шукаємо у звичайному PATH; усередині ізоляції PATH інший.
      env.PATH = process.env.PATH ?? '';
    }
    const probe = spawnSync(program, [...prefix, '--version'], { ...options, timeout: 30000 });
    if (probe.error || probe.status !== 0) return missing(`не вдалося запустити claude --version${workspace ? ' в ізоляції bwrap' : ''}`);
    const info = { role, model: MODEL, claude_version: probe.stdout.trim(), prompt_sha256: digest(prompt) };
    const log = fields => append(journal, { run_id: runId, at: new Date().toISOString(), ...info, ...fields });
    mkdirSync(dirname(journal), { recursive: true });
    log({ status: 'started' });
    const start = performance.now();
    const child = spawnSync(program, [...prefix, '-p', '--model', MODEL, '--safe-mode', '--strict-mcp-config', '--no-session-persistence',
      ...(workspace ? WORKSPACE : JSON_ONLY(schema)), '--max-budget-usd', String(BUDGET_USD)],
    { ...options, input: prompt, timeout: timeLimit(), maxBuffer: 16 * 1024 * 1024 });
    const { status, reason, cost, denied, value } = interpret(child, workspace ? null : schema.required[0]);
    const outcome = { status, ms: Math.round(performance.now() - start), cost_usd: cost, ...(workspace && { denied_actions: denied ?? null }) };
    log(outcome);
    if (workspace) cpSync(cwd, workspace.keep, { recursive: true, verbatimSymlinks: true });
    return { status, reason, value, raw: `${child.stdout ?? ''}\n${child.stderr ?? ''}`, info: { ...info, ...outcome } };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
