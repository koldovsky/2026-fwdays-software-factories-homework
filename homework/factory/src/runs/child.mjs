import { execFile, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { signal } from './budget.mjs';

// PID походить тільки від власного spawn. Файл сигналу не містить команд або PID для завершення.
const { program, args, options, deadline, owner, dir } = deserialize(readFileSync(0));
const windows = process.platform === 'win32';
let interrupted;

function check() {
  try { process.kill(owner, 0); } catch { return 'OWNER_EXITED'; }
  return signal(dir) ?? (Date.now() >= deadline ? 'LIMIT' : null);
}

function send(data) {
  process.stdout.write(serialize(data));
}

function execute() {
  const { input, timeout, ...params } = options;
  const child = execFile(program, args, { ...params, encoding: options.encoding ?? 'buffer',
    detached: !windows, windowsHide: true }, (error, stdout, stderr) => {
    clearInterval(timer);
    if (interrupted) return send({ code: interrupted, message: interrupted === 'LIMIT'
      ? 'Вичерпано час контрольованого виклику.' : 'Зупинено процес · ' + interrupted });
    if (error && typeof error.code !== 'number') return send({ code: error.code || 'CHILD', message: error.message });
    send({ status: error?.code ?? 0, stdout, stderr });
  });
  child.stdin.on('error', () => {});
  child.stdin.end(input);
  const timer = setInterval(() => {
    if (interrupted || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
    interrupted = check();
    if (!interrupted) return;
    if (windows) {
      const kill = spawnSync(join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
        ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 });
      if (kill.status !== 0 && child.kill()) interrupted = 'TREE_UNCONFIRMED';
    } else {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    }
  }, 30);
}

const pending = check();
if (pending) send({ code: pending, message: 'Виклик зупинено · ' + pending });
else execute();
