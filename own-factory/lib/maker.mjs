// The maker: one headless Claude Code session with file tools only.
// What happened is read from the event stream, which the runtime writes, not from the model's own account.
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';

export const FILE_TOOLS = ['Read', 'Edit', 'Write', 'Glob', 'Grep'];

export const makerArgs = ({ model, capCents, tools = FILE_TOOLS, schema }) => [
  '--print', '--restricted', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands',
  '--tools', tools.join(','),
  '--permission-mode', 'acceptEdits', '--permission-prompts', 'none',
  '--no-session-persistence', '--model', model,
  '--max-budget-usd', (capCents / 100).toFixed(2),
  '--output-format', 'stream-json', '--verbose',
  ...(schema ? ['--json-schema', JSON.stringify(schema)] : []),
];

// The child gets only what the login needs. No variable of the parent session leaks into it.
const childEnv = () => Object.fromEntries(
  ['HOME', 'USER', 'PATH', 'LANG', 'TMPDIR'].filter(name => process.env[name]).map(name => [name, process.env[name]]));

// Turns the event stream into facts: which tools existed, which calls were made, which were refused.
export function readStream(events) {
  const calls = new Map();
  let init = null;
  let result = null;
  for (const event of events) {
    if (event.type === 'system' && event.subtype === 'init') init = event;
    if (event.type === 'result') result = event;
    for (const block of Array.isArray(event.message?.content) ? event.message.content : []) {
      if (block.type === 'tool_use') calls.set(block.id, { name: block.name, input: block.input, refused: null, answer: null });
      if (block.type === 'tool_result' && calls.has(block.tool_use_id)) {
        const call = calls.get(block.tool_use_id);
        call.refused = block.is_error === true;
        call.answer = typeof block.content === 'string' ? block.content : JSON.stringify(block.content);
      }
    }
  }
  const usd = result?.total_cost_usd;
  return {
    init, result, calls: [...calls.values()],
    ok: result?.subtype === 'success' && result.is_error === false,
    costCents: typeof usd === 'number' && Number.isFinite(usd) && usd >= 0 ? Math.ceil(usd * 100) : null,
  };
}

// Runs one session. `interrupt()` is polled; a non-null answer kills the whole process group.
export function runSession({ cwd, prompt, model, capCents, tools, schema, timeoutMs, streamFile, interrupt = () => null }) {
  return new Promise(done => {
    const child = spawn('claude', makerArgs({ model, capCents, tools, schema }), {
      cwd, env: childEnv(), detached: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    const events = [];
    const raw = createWriteStream(streamFile, { flags: 'wx' });
    let stoppedBy = null;
    const kill = reason => {
      if (stoppedBy) return;
      stoppedBy = reason;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* the group has already exited */ }
    };
    const deadline = setTimeout(() => kill('LIMIT_TIME'), timeoutMs);
    // The maker is in its own process group, so Ctrl-C on the controller has to be passed on.
    const interrupted = signal => { kill('STOP'); process.exit(signal === 'SIGINT' ? 130 : 143); };
    const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
    for (const signal of SIGNALS) process.on(signal, interrupted);
    const poll = setInterval(() => { const reason = interrupt(); if (reason) kill(reason); }, 500);
    const lines = createInterface({ input: child.stdout });
    lines.on('line', line => {
      raw.write(line + '\n');
      try { events.push(JSON.parse(line)); } catch { /* a line cut by the kill is not an event */ }
    });
    child.on('error', () => { /* no such program: `close` follows, without events, and the session counts as failed */ });
    child.on('close', code => {
      clearTimeout(deadline);
      clearInterval(poll);
      for (const signal of SIGNALS) process.off(signal, interrupted);
      raw.end(() => done({ ...readStream(events), code, stoppedBy }));
    });
    child.stdin.on('error', () => { /* the child was killed before it read the prompt */ });
    child.stdin.end(prompt);
  });
}
