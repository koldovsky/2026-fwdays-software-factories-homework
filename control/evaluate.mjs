import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const cases = JSON.parse(readFileSync(new URL('cases.json', import.meta.url)));
const hidden = new URL('private.json', import.meta.url);
export const privateCases = existsSync(hidden) ? JSON.parse(readFileSync(hidden)) : [];
export const PUBLIC = 3;
const isValue = value => Array.isArray(value) && value.length && value.every(item => typeof item === 'string');
const isError = value => typeof value?.error === 'string' && Object.keys(value).length === 1;

export function evaluate(candidate, suite, stopped = () => false) {
  const gates = [];
  const finish = verdict => ({ verdict, gates, release: 'WAIT_FOR_HUMAN' });
  if (stopped() || !Array.isArray(suite) || suite.length <= PUBLIC || !suite.every(test =>
    Array.isArray(test) && test.length === 2 && typeof test[0] === 'string' &&
    (isValue(test[1]) || isError(test[1])))) {
    return finish('NOT_EARNED');
  }
  for (const [name, group] of [['public', suite.slice(0, PUBLIC)], ['holdout', suite.slice(PUBLIC)]]) {
    if (stopped()) return finish('NOT_EARNED');
    const start = performance.now();
    const script = `import { parse } from ${JSON.stringify(pathToFileURL(candidate).href)};
      import { readFileSync } from 'node:fs';
      const inputs = JSON.parse(readFileSync(0, 'utf8'));
      process.stdout.write(JSON.stringify(inputs.map(line => {
        try { return parse(line); } catch (error) { return { error: error?.name + ': ' + error?.message }; }
      })));`;
    const child = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${candidate}`, '--input-type=module', '-e', script], {
      input: JSON.stringify(group.map(([input]) => input)), encoding: 'utf8', timeout: 3000,
      killSignal: 'SIGKILL', maxBuffer: 65536, windowsHide: true, env: {}
    });
    let actual;
    try { actual = JSON.parse(child.stdout); } catch { actual = null; }
    const complete = child.status === 0 && Array.isArray(actual) && actual.length === group.length;
    const passed = complete ? group.filter(([, expected], index) => isDeepStrictEqual(actual[index], expected)).length : null;
    gates.push({ name, passed, total: group.length, ms: Math.round(performance.now() - start) });
    if (!complete || stopped()) return finish('NOT_EARNED');
    if (passed !== group.length) return finish('REJECTED');
  }
  return finish('ACCEPTED');
}
