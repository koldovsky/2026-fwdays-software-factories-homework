// Shared by the factory hooks: reading hook input and writing the action log.
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKSPACE = realpathSync.native(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'));
export const ROLES = ['po-agent', 'architect-agent', 'fe-maker'];

// Writes at once. On Windows, process.stdout.write can lose text when the process exits right after it.
export function print(text) {
  const data = Buffer.from(text);
  for (let done = 0; done < data.length; ) done += writeSync(1, data, done);
}

export const readInput = () => JSON.parse(readFileSync(0, 'utf8'));

// Hides common secret formats. It cannot recognise every secret.
export function redact(text) {
  return String(text)
    .replace(/\b(sk-|gh[pousr]_|github_pat_|npm_|xox[abprs]-|AKIA)[\w-]{8,}/g, '$1[redacted]')
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 [redacted]')
    .replace(/((?:token|secret|passw(?:or)?d|api[_-]?key|authorization)["']?\s*[=:]\s*)(?!["']?(?:Bearer|Basic)\s)("[^"]*"|'[^']*'|[^\s"'&;]+)/gi, '$1[redacted]')
    .replace(/(:\/\/[^\s:/@]+:)[^\s@/]+@/g, '$1[redacted]@');
}

const short = (text, max) => {
  const clean = redact(text);
  return clean.length > max ? `${clean.slice(0, max)}… (${clean.length} characters)` : clean;
};

// Says what a call acts on, without file contents, prompts or messages.
function describe(input) {
  const t = input.tool_input ?? {};
  const file = t.file_path ?? t.notebook_path;
  if (typeof file === 'string') return relative(WORKSPACE, resolve(input.cwd ?? WORKSPACE, file)).replaceAll('\\', '/');
  if (typeof t.command === 'string') return short(t.command, 500);
  if (input.tool_name === 'Agent') return short(`${t.subagent_type ?? 'default'}: ${t.description ?? ''}`, 200);
  if (input.tool_name === 'SendMessage') return short(`to ${t.to}`, 200);
  return short([t.pattern, t.path].filter(Boolean).join(' in '), 200) || null;
}

export function record(input, outcome, detail) {
  const time = new Date();
  const entry = {
    time: time.toISOString(),
    role: input.agent_type ?? 'main-chat',
    model: input.model?.id ?? input.model ?? null,
    effort: input.effort?.level ?? input.effort ?? null,
    agentId: input.agent_id ?? null,
    sessionId: input.session_id ?? null,
    callId: input.tool_use_id ?? null,
    tool: input.tool_name ?? null,
    target: describe(input),
    outcome,
  };
  if (typeof input.duration_ms === 'number') entry.durationMs = input.duration_ms;
  if (detail) entry.detail = short(detail, 500);
  const folder = join(WORKSPACE, 'factory', 'logs', 'actions');
  mkdirSync(folder, { recursive: true });
  appendFileSync(join(folder, `${time.toISOString().slice(0, 10)}.jsonl`), `${JSON.stringify(entry)}\n`);
}

// Blocks the call. A logging problem must not turn a block into a pass.
export function block(hook, input, reason) {
  try {
    if (input) record(input, 'blocked', `${hook}: ${reason}`);
  } catch {}
  process.stderr.write(`Blocked by ${hook}: ${reason}\n`);
  process.exit(2);
}
