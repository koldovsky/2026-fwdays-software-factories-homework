import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const MAX_ATTEMPTS = 2;
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const cases = JSON.parse(readFileSync(new URL('cases.json', import.meta.url)));

// All reports for one task, in every series folder. Changing task.md must not reset the count.
export const attemptReports = (root, task) => !existsSync(root) ? [] : readdirSync(root, { recursive: true })
  .filter(name => name.endsWith('.json'))
  .map(name => JSON.parse(readFileSync(join(root, name))))
  .filter(report => report.task === task);

// Files that no longer match what the human approved. Any change needs a new approval.
export const changedSinceApproval = root => {
  const { files } = JSON.parse(readFileSync(join(root, 'approval.json')));
  return Object.entries(files)
    .filter(([file, sha]) => digest(readFileSync(join(root, file))) !== sha)
    .map(([file]) => file);
};

export const attemptsExhausted = reports =>
  reports.filter(report => report.verdict !== 'ACCEPTED').length >= MAX_ATTEMPTS;

export function evaluate(candidate, suite, stopped = () => false) {
  const gates = [];
  const finish = verdict => ({ verdict, gates, release: 'WAIT_FOR_HUMAN' });
  if (stopped() || !suite?.public?.length || !suite?.holdout?.length) return finish('NOT_EARNED');

  for (const name of ['public', 'holdout']) {
    if (stopped()) return finish('NOT_EARNED');
    const group = suite[name];
    const start = performance.now();
    // Runs in a separate process. It gets the trades, never the expected answers.
    const script = `import { calculate } from ${JSON.stringify(pathToFileURL(candidate).href)};
      import { readFileSync } from 'node:fs';
      const inputs = JSON.parse(readFileSync(0, 'utf8'));
      process.stdout.write(JSON.stringify(inputs.map(trades => {
        try { return calculate(trades.map(([type, quantity, price]) => ({ type, quantity, price }))); }
        catch { return 'ERROR'; }
      })));`;
    const child = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${candidate}`, '--input-type=module', '-e', script], {
      input: JSON.stringify(group.map(test => test.trades)), encoding: 'utf8', timeout: 3000,
      killSignal: 'SIGKILL', maxBuffer: 65536, env: {}
    });
    let actual;
    try { actual = JSON.parse(child.stdout); } catch { actual = null; }
    const complete = child.status === 0 && Array.isArray(actual) && actual.length === group.length;
    const passed = complete ? group.filter((test, index) => isDeepStrictEqual(actual[index], test.expected)).length : null;
    // Why the run did not finish: a time-out code, or the error code Node printed.
    const reason = complete ? undefined : child.error?.code ?? child.stderr?.match(/ERR_[A-Z_]+/)?.[0] ?? 'CRASHED';
    gates.push({ name, passed, total: group.length, ms: Math.round(performance.now() - start), ...(reason && { reason }) });
    if (!complete || stopped()) return finish('NOT_EARNED');
    if (passed !== group.length) return finish('REJECTED');
  }
  return finish('ACCEPTED');
}
