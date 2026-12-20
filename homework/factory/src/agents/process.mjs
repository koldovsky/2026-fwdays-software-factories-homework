import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { stopPath } from '../runs/budget.mjs';
import { eventStream } from './stream.mjs';

function terminate(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    const r = spawnSync(join(process.env.SystemRoot, 'System32/taskkill.exe'),
      ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 4000 });
    if (r.status !== 0) child.kill();
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

export function bounded({ program, args, env, cwd, prompt, provider, timeoutMs, maxOutputBytes, projectResponse, textOnly = false }) {
  const start = Date.now();
  const stream = eventStream(provider, projectResponse, textOnly);
  if (existsSync(stopPath)) throw new Error('STOP активний.');
  return new Promise(resolve => {
    const child = spawn(program, args, { cwd, env, windowsHide: true, shell: false, detached: process.platform !== 'win32' });
    let outputBytes = 0, stderr = '', stopped, grace, settled = false;
    function stop(code) {
      if (stopped || settled) return;
      stopped = code;
      terminate(child);
      grace = setTimeout(() => {
        for (const pipe of child.stdio) pipe?.destroy();
        child.unref();
        finish(null, null, 'TREE_UNCONFIRMED');
      }, 3000);
    }
    const clock = setTimeout(() => stop('TIMEOUT'), timeoutMs);
    const watch = setInterval(() => { if (existsSync(stopPath)) stop('STOP'); }, 100);
    function finish(exitCode, signal, error) {
      if (settled) return;
      settled = true;
      clearTimeout(clock);
      clearInterval(watch);
      clearTimeout(grace);
      resolve({ exitCode, signal, durationMs: Date.now() - start, outputBytes,
        ...stream.finish(exitCode, stderr, error ?? stopped) });
    }
    function collect(chunk, isError) {
      if (stopped) return;
      outputBytes += chunk.length;
      if (outputBytes > maxOutputBytes) return stop('OUTPUT_LIMIT');
      if (isError) stderr = (stderr + chunk.toString()).slice(-8192);
      else try { stream.push(chunk); } catch { stop('FORMAT'); }
    }
    child.on('error', () => finish(null, null, 'UNAVAILABLE'));
    child.on('close', (code, signal) => finish(code, signal));
    child.stdout.on('data', chunk => collect(chunk, false));
    child.stderr.on('data', chunk => collect(chunk, true));
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}
