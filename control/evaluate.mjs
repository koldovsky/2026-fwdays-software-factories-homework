import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const cases = JSON.parse(readFileSync(new URL('cases.json', import.meta.url)));
export const PUBLIC = 2;

const fields = ['name', 'date', 'time', 'guests'];
const valid = test => Number.isInteger(test?.criterion) && Array.isArray(test.requests) && test.requests.length &&
  Number.isInteger(test.expected?.bookings) && Array.isArray(test.expected.ids) && test.expected.ids.length === test.requests.length;

// Критерії з картки, для яких немає жодного кейса.
export function uncovered(card, suite) {
  const section = card.split(/^## Критерії приймання.*$/m)[1]?.split(/^## /m)[0] ?? '';
  const ids = [...section.matchAll(/^(\d+)\. /gm)].map(match => Number(match[1]));
  return ids.length ? ids.filter(id => !suite.some(test => test?.criterion === id)) : ['немає критеріїв'];
}

// Кандидат повертає лише сирий стан. Порівняння з еталоном виконує цей процес.
function matches({ requests, expected }, actual) {
  const { store, ids } = actual ?? {};
  if (!Array.isArray(store) || !Array.isArray(ids) || !ids.every(id => typeof id === 'string' && id)) return false;
  const order = ids.map(id => [...new Set(ids)].indexOf(id));
  const saved = ids.every((id, index) => {
    const found = store.filter(booking => booking?.id === id);
    const first = requests[ids.indexOf(id)];
    return found.length === 1 && typeof found[0].phone === 'string' &&
      found[0].phone.replace(/\D/g, '') === first.phone.replace(/\D/g, '') &&
      fields.every(field => isDeepStrictEqual(found[0][field], first[field]));
  });
  return saved && isDeepStrictEqual({ bookings: store.length, ids: order }, expected);
}

export function evaluate(candidate, suite, stopped = () => false) {
  const gates = [];
  const finish = verdict => ({ verdict, gates, release: 'WAIT_FOR_HUMAN' });
  if (stopped() || !Array.isArray(suite) || suite.length <= PUBLIC || !suite.every(valid)) return finish('NOT_EARNED');
  for (const [name, group] of [['public', suite.slice(0, PUBLIC)], ['holdout', suite.slice(PUBLIC)]]) {
    if (stopped()) return finish('NOT_EARNED');
    const start = performance.now();
    const script = `import { book } from ${JSON.stringify(pathToFileURL(candidate).href)};
      import { readFileSync } from 'node:fs';
      const inputs = JSON.parse(readFileSync(0, 'utf8'));
      process.stdout.write(JSON.stringify(inputs.map(requests => {
        const store = [];
        return { ids: requests.map(request => book(store, request)), store };
      })));`;
    const child = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${candidate}`, '--input-type=module', '-e', script], {
      input: JSON.stringify(group.map(({ requests }) => requests)), encoding: 'utf8', timeout: 3000,
      killSignal: 'SIGKILL', maxBuffer: 65536, windowsHide: true, env: {}
    });
    let actual;
    try { actual = JSON.parse(child.stdout); } catch { actual = null; }
    const complete = child.status === 0 && Array.isArray(actual) && actual.length === group.length;
    const passed = complete ? group.filter((test, index) => matches(test, actual[index])).length : null;
    gates.push({ name, passed, total: group.length, ms: Math.round(performance.now() - start) });
    if (!complete || stopped()) return finish('NOT_EARNED');
    if (passed !== group.length) return finish('REJECTED');
  }
  return finish('ACCEPTED');
}
