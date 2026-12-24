import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
// Each case is [input, expected result, name].
export const cases = JSON.parse(readFileSync(new URL('cases.json', import.meta.url)));
// Names are only labels: renaming a case does not make it a new set of examples.
export const oracleOf = suite => digest(JSON.stringify(suite.map(([input, expected]) => [input, expected])));

export function evaluate(candidate, suite, stopped = () => false) {
  const gates = [];
  const finish = verdict => ({ verdict, gates, release: 'WAIT_FOR_HUMAN' });
  if (stopped() || !Array.isArray(suite) || suite.length < 3 || !suite.every(test =>
    Array.isArray(test) && test.length >= 2 && typeof test[0] === 'string' &&
    Array.isArray(test[1]?.orders) && Array.isArray(test[1].errors))) {
    return finish('NOT_EARNED');
  }
  for (const [name, group] of [['public', suite.slice(0, 2)], ['holdout', suite.slice(2)]]) {
    if (stopped()) return finish('NOT_EARNED');
    const start = performance.now();
    const script = `import { importOrders } from ${JSON.stringify(pathToFileURL(candidate).href)};
      import { readFileSync } from 'node:fs';
      const inputs = JSON.parse(readFileSync(0, 'utf8'));
      process.stdout.write(JSON.stringify(inputs.map(text => importOrders(text))));`;
    const child = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${candidate}`, '--input-type=module', '-e', script], {
      input: JSON.stringify(group.map(([input]) => input)), encoding: 'utf8', timeout: 3000,
      killSignal: 'SIGKILL', maxBuffer: 65536, windowsHide: true, env: {}
    });
    let actual;
    try { actual = JSON.parse(child.stdout); } catch { actual = null; }
    const complete = child.status === 0 && Array.isArray(actual) && actual.length === group.length;
    const failures = complete ? group.flatMap(([input, expected, title], index) =>
      isDeepStrictEqual(actual[index], expected) ? [] : [{ title, input, expected, actual: actual[index] }]) : [];
    const passed = complete ? group.length - failures.length : null;
    gates.push({ name, passed, total: group.length, ms: Math.round(performance.now() - start), failures });
    if (!complete || stopped()) return finish('NOT_EARNED');
    if (passed !== group.length) return finish('REJECTED');
  }
  return finish('ACCEPTED');
}
