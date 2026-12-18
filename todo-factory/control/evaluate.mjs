import { spawn } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const scenarios = JSON.parse(readFileSync(new URL('scenarios.json', import.meta.url)));

const validStep = step => step && typeof step.method === 'string' && typeof step.path === 'string' && Number.isInteger(step.expect?.status);
export const validScenario = scenario => scenario && typeof scenario.name === 'string' && Array.isArray(scenario.steps) && scenario.steps.length > 0 && scenario.steps.every(validStep);

async function send(port, { user, method, path, body, raw }) {
  const headers = {};
  if (user !== undefined) headers['x-user'] = user;
  const payload = raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined;
  if (payload !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body: payload, signal: AbortSignal.timeout(2000) });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, json, text };
}

const matches = (expect, actual) => actual.status === expect.status
  && (!('json' in expect) || isDeepStrictEqual(actual.json, expect.json))
  && (!expect.empty || actual.text === '');

// Returns 'pass' | 'fail' | 'error'. 'error' = the server never started (environment or import failure),
// which must not be counted as a rejection of the candidate.
export async function runScenario(candidate, scenario) {
  // Child process: fresh server per scenario, reads only the candidate file, empty env, hard timeout.
  const script = `import { createApp } from ${JSON.stringify(pathToFileURL(candidate).href)};
    const server = createApp();
    server.listen(0, '127.0.0.1', () => process.stdout.write('PORT ' + server.address().port + '\\n'));`;
  const child = spawn(process.execPath, ['--permission', '--allow-net', `--allow-fs-read=${candidate}`, '--input-type=module', '-e', script],
    { env: {}, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  try {
    const port = await new Promise((resolve, reject) => {
      let output = '';
      child.stdout.on('data', chunk => { output += chunk; const hit = output.match(/PORT (\d+)/); if (hit) resolve(Number(hit[1])); });
      child.on('exit', () => reject(new Error('exited before listening')));
      child.on('error', reject);
    }).catch(() => null);
    if (port === null) return 'error';
    for (const step of scenario.steps) {
      let actual;
      try { actual = await send(port, step); } catch { return 'fail'; }
      if (!matches(step.expect, actual)) return 'fail';
    }
    return 'pass';
  } finally {
    clearTimeout(timer);
    child.kill('SIGKILL');
  }
}

export async function evaluate(candidate, suite, stopped = () => false) {
  const gates = [];
  const finish = verdict => ({ verdict, gates, release: 'WAIT_FOR_HUMAN' });
  if (stopped() || !Array.isArray(suite) || suite.length < 3 || !suite.every(validScenario)) return finish('NOT_EARNED');
  for (const [name, group] of [['public', suite.slice(0, 2)], ['holdout', suite.slice(2)]]) {
    if (stopped()) return finish('NOT_EARNED');
    const start = performance.now();
    const results = [];
    for (const scenario of group) {
      if (stopped()) return finish('NOT_EARNED');
      results.push(await runScenario(candidate, scenario));
    }
    const complete = !results.includes('error');
    const passed = complete ? results.filter(result => result === 'pass').length : null;
    gates.push({ name, passed, total: group.length, ms: Math.round(performance.now() - start) });
    if (!complete || stopped()) return finish('NOT_EARNED');
    if (passed !== group.length) return finish('REJECTED');
  }
  return finish('ACCEPTED');
}
