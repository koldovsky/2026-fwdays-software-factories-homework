import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export const image = 'node@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f';

// Only stdin crosses into the worker. No repository, Docker socket, credentials or answers.
export function isolated(source) {
  const name = 'aichat-' + randomUUID();
  const result = spawnSync('docker', [
    'run', '--pull=never', '--rm', '-i', '--name', name, '--network', 'none',
    '--read-only', '--user', 'node', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--memory', '128m', '--cpus', '1', '--pids-limit', '32',
    image, 'timeout', '5', 'node', '--input-type=module-typescript', '-',
  ], { input: source, encoding: 'utf8', timeout: 15000, maxBuffer: 65536, windowsHide: true });
  if (result.error) {
    spawnSync('docker', ['rm', '-f', name], { timeout: 4000, windowsHide: true });
    throw result.error;
  }
  if (result.status !== 0) throw new Error('Worker failed, exit ' + result.status);
  return JSON.parse(result.stdout);
}
