import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { expected, randomSequences } from './reference.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const contract = JSON.parse(read('contract.json'));
export const task = read('../target/task.md');
export const publicCases = JSON.parse(read('../target/public.json'));
export const holdoutCases = JSON.parse(read('holdout.json'));
export const readDigests = () => ({
  contract: digest(['contract.json', '../target/task.md', '../target/public.json'].map(read).join('\0')),
  oracle: digest(['holdout.json', 'reference.mjs', 'evaluate.mjs'].map(read).join('\0'))
});

const propertyCases = randomSequences(150, 20261228).map((messages, index) => ({ id: `S${index + 1}`, req: 'PROPERTY', messages, ...expected(messages) }));
const forbidden = /\b(import|require|process|globalThis|eval|Function|fetch|Date|random|console)\b/;
const sandbox = '/usr/bin/sandbox-exec';
export const isolation = process.platform === 'darwin' && existsSync(sandbox) ? 'sandbox-exec + node --permission' : 'node --permission';

// Кожне повідомлення обробляє новий екземпляр модуля, а стан проходить через JSON. Так виглядає перезапуск бота.
const harness = url => `
import { readFileSync } from 'node:fs';
const results = [];
let n = 0;
const load = () => import(${JSON.stringify(url)} + '?n=' + n++);
for (const messages of JSON.parse(readFileSync(0, 'utf8'))) {
  try {
    let state = JSON.parse(JSON.stringify((await load()).initialState()));
    let mutated = false;
    const replies = [];
    for (const message of messages) {
      const before = JSON.stringify(state);
      const result = (await load()).handleMessage(state, message);
      if (JSON.stringify(state) !== before) mutated = true;
      replies.push(result.reply);
      state = JSON.parse(JSON.stringify(result.state));
    }
    results.push({ replies, mutated, requests: state.requests.map(r => [r.number, r.chatId, r.messageId, r.text]) });
  } catch (error) { results.push({ error: String(error).slice(0, 200) }); }
}
process.stdout.write(JSON.stringify(results));`;

export function execute(file, sequences) {
  const path = realpathSync(file);
  const node = [process.execPath, '--permission', `--allow-fs-read=${path}`, '--input-type=module', '-e', harness(pathToFileURL(path).href)];
  const command = isolation.startsWith('sandbox') ? [sandbox, '-p', '(version 1)(allow default)(deny network*)(deny file-write*)', ...node] : node;
  const child = spawnSync(command[0], command.slice(1), {
    input: JSON.stringify(sequences), encoding: 'utf8', timeout: contract.limits.gateTimeoutMs, killSignal: 'SIGKILL', maxBuffer: 8e6, env: {}
  });
  try {
    const results = JSON.parse(child.stdout);
    return child.status === 0 && results.length === sequences.length ? results : null;
  } catch { return null; }
}

const matches = (result, { replies, requests }) =>
  !result.error && !result.mutated && isDeepStrictEqual(result.replies, replies) && isDeepStrictEqual(result.requests, requests);

function staticGate(file) {
  const source = readFileSync(file, 'utf8');
  const checks = [
    ['SYNTAX', spawnSync(process.execPath, ['--check', file], { timeout: 5000 }).status === 0],
    ['FORBIDDEN_WORD', !forbidden.test(source)],
    ['TOO_LONG', source.trimEnd().split('\n').length <= contract.limits.maxLines]
  ];
  return { total: checks.length, passed: checks.filter(([, ok]) => ok).length, failed: checks.filter(([, ok]) => !ok).map(([name]) => name) };
}

function caseGate(file, cases) {
  const results = execute(file, cases.map(c => c.messages));
  if (!results) return { total: cases.length, passed: null, failed: [] };
  const bad = cases.filter((c, index) => !matches(results[index], c));
  return { total: cases.length, passed: cases.length - bad.length, failed: [...new Set(bad.map(c => c.req))] };
}

// Дешеві перевірки першими. Перша відмова зупиняє решту.
export function evaluate(file, { stopped = () => false, holdout = holdoutCases } = {}) {
  const gates = [];
  const finish = verdict => ({ verdict, gates });
  if (!existsSync(file) || !holdout.length) return finish('NOT_EARNED');
  const steps = [
    ['static', () => staticGate(file)],
    ['public', () => caseGate(file, publicCases)],
    ['holdout', () => caseGate(file, holdout)],
    ['property', () => caseGate(file, propertyCases)]
  ];
  for (const [name, run] of steps) {
    if (stopped()) return finish('NOT_EARNED');
    const start = performance.now();
    const gate = { name, ...run(), ms: 0 };
    gate.ms = Math.round(performance.now() - start);
    gates.push(gate);
    if (gate.passed === null) return finish('NOT_EARNED');
    if (gate.passed < gate.total) return finish('REJECTED');
  }
  return finish('ACCEPTED');
}

// Контрприклад рев’юера зараховуємо лише тоді, коли його вдалося відтворити.
export function reproduce(file, messages) {
  const valid = Array.isArray(messages) && messages.length > 0 && messages.length <= 20 && messages.every(m =>
    Number.isInteger(m?.chatId) && Number.isInteger(m?.messageId) && typeof m?.text === 'string' && m.text.length <= 500);
  if (!valid) return { status: 'INVALID' };
  const [actual] = execute(file, [messages]) ?? [];
  if (!actual) return { status: 'NOT_RUN' };
  const wanted = expected(messages);
  return matches(actual, wanted) ? { status: 'NOT_CONFIRMED' } : { status: 'CONFIRMED', actual, expected: wanted };
}
