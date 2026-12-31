// Stands in for the `claude` program inside `prove`. It does exactly what scenario.json says and writes down every call.
// Usage: scripted-claude.mjs <base folder> <the arguments of claude …>
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [base, ...args] = process.argv.slice(2);
const role = args.includes('--json-schema') ? 'reviewer' : 'maker';
const steps = JSON.parse(readFileSync(join(base, 'scenario.json'), 'utf8'))[role];
const logFile = join(base, 'calls.jsonl');
const earlier = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(line => line.includes(`"role":"${role}"`)).length : 0;
const { write = {}, reads = [], say = 'done', usd = 0.4, end = 'success', answer, then } = steps[Math.min(earlier, steps.length - 1)];
appendFileSync(logFile, JSON.stringify({ role, pid: process.pid, args, prompt: readFileSync(0, 'utf8'), files: readdirSync('.') }) + '\n');

const emit = event => process.stdout.write(JSON.stringify(event) + '\n');
let calls = 0;
const call = (name, path) => {
  const id = `call-${++calls}`;
  emit({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input: { file_path: resolve(path) } }] } });
  emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', is_error: false }] } });
};
emit({ type: 'system', subtype: 'init', tools: [], mcp_servers: [], plugins: [] });
for (const path of reads) call('Read', path);
for (const [path, text] of Object.entries(write)) {
  writeFileSync(path, text);
  // A path outside the workspace is a side effect that a real maker could never cause through its tools: no call is reported.
  if (!path.startsWith('/')) call('Write', path);
}
emit({ type: 'assistant', message: { content: [{ type: 'text', text: say }] } });
// Longer than a guard waits, but not for ever: a lost limit must not leave a process behind.
if (then === 'hang') setTimeout(() => {}, 120_000);
else if (then === 'crash') process.exitCode = 1;
else emit({ type: 'result', subtype: end, is_error: end !== 'success', result: say, ...(usd === null ? {} : { total_cost_usd: usd }), ...(answer ? { structured_output: answer } : {}) });
