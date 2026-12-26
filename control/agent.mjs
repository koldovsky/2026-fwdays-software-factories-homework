import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest } from './evaluate.mjs';

export const LIMITS = { attempts: 2, timeoutMs: 180000, usdPerAttempt: 0.5 };

const prompt = feedback => `Прочитай task.md, public.test.mjs і book.mjs. Виправ book.mjs за вимогою. Інших файлів не змінюй.${
  feedback ? `\nПопередню спробу відхилено: ${feedback}. Подробиць контрольних перевірок не буде.` : ''}`;

// Виконавець не має Bash і мережевих інструментів, а файлові інструменти обмежені робочою текою.
const args = ['--print', '--output-format', 'json', '--restricted', '--strict-mcp-config', '--tools', 'Read,Edit,Write',
  '--permission-mode', 'acceptEdits', '--permission-prompts', 'none', '--disable-slash-commands',
  '--no-session-persistence', '--max-budget-usd', String(LIMITS.usdPerAttempt)];
const visible = ['PATH', 'HOME', 'USER', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'LANG',
  'HTTPS_PROXY', 'NODE_EXTRA_CA_CERTS', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR'];

export function claude(cwd, feedback, model) {
  const env = Object.fromEntries(visible.filter(name => process.env[name]).map(name => [name, process.env[name]]));
  const child = spawnSync(process.platform === 'win32' ? 'claude.exe' : 'claude', model ? [...args, '--model', model] : args, { cwd, env, input: prompt(feedback),
    encoding: 'utf8', timeout: LIMITS.timeoutMs, killSignal: 'SIGKILL', maxBuffer: 4194304, windowsHide: true });
  let result;
  try { result = JSON.parse(child.stdout); } catch { result = {}; }
  return { ok: child.status === 0 && result.is_error === false, usd: result.total_cost_usd ?? null,
    maker: `claude:${Object.keys(result.modelUsage ?? {}).join('+') || '?'}`,
    denied: result.permission_denials?.length ?? null,
    error: child.error?.code ?? (result.is_error ? String(result.result).slice(0, 200) : undefined) };
}

const snapshot = folder => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter(entry => !entry.isDirectory())
  .map(entry => join(entry.parentPath, entry.name))
  .map(path => [path.slice(folder.length + 1), digest(readFileSync(path))]));

// Одна спроба в одноразовій копії target/. Назовні виходить лише book.mjs.
export function attempt(source, previous, feedback, model, execute = claude) {
  const cwd = mkdtempSync(join(tmpdir(), 'r-01-'));
  try {
    cpSync(source, cwd, { recursive: true });
    if (previous) cpSync(previous, join(cwd, 'book.mjs'));
    const before = snapshot(cwd);
    const result = execute(cwd, feedback, model);
    const after = snapshot(cwd);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(name => before[name] !== after[name]);
    const outside = changed.filter(name => name !== 'book.mjs');
    return { ...result, changed, outside, bytes: after['book.mjs'] ? readFileSync(join(cwd, 'book.mjs')) : null };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
