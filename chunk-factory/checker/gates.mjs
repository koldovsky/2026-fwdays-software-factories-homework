import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';

const IMAGE = 'node@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400';
const RUNNER = fileURLToPath(new URL('runner.mjs', import.meta.url));
const MAX_BYTES = 8192;

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Одноразовий контейнер: без мережі, без запису, без прав. Повертає null, якщо результату немає.
export function execute(candidate, inputs) {
  const name = `rag01-${randomUUID()}`;
  // --init обов'язковий: без нього node стає PID 1 і ігнорує KILL від timeout.
  const child = spawnSync('docker', ['run', '--rm', '-i', '--init', '--name', name, '--network', 'none', '--read-only', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges', '--user', '65534', '--memory', '256m', '--cpus', '1', '--pids-limit', '64',
    '-v', `${candidate}:/candidate.mjs:ro`, '-v', `${RUNNER}:/runner.mjs:ro`, IMAGE,
    'timeout', '-s', 'KILL', '5', 'node', '/runner.mjs'],
  { input: JSON.stringify(inputs), encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', maxBuffer: 1 << 20 });
  if (child.error) spawnSync('docker', ['kill', name], { stdio: 'ignore', timeout: 10000 });
  try {
    const results = JSON.parse(child.stdout);
    return child.status === 0 && Array.isArray(results) && results.length === inputs.length ? results : null;
  } catch { return null; }
}

export const matches = (result, test) => test.throws
  ? result?.throws === test.throws
  : isDeepStrictEqual(result?.value, test.expect);

function format(candidate) {
  const source = readFileSync(candidate, 'utf8');
  if (Buffer.byteLength(source) > MAX_BYTES) return `файл більший за ${MAX_BYTES} байтів`;
  if (/\bimport\b|\brequire\s*\(/.test(source)) return 'імпорти заборонені контрактом';
  if (!/export\s+(function|const)\s+chunk\b/.test(source)) return 'немає export chunk';
  if (spawnSync(process.execPath, ['--check', candidate]).status !== 0) return 'синтаксична помилка';
  return null;
}

// Від дешевого до дорогого. Перша невдача зупиняє решту.
export function runGates(candidate, publicCases, hiddenCases, stopped = () => false) {
  const gates = [];
  const finish = (verdict, reason, feedback = reason) => ({ verdict, reason, feedback, gates });
  if (stopped()) return finish('NOT_EARNED', 'STOP');

  const problem = format(candidate);
  gates.push({ name: 'format', passed: problem ? 0 : 1, total: 1 });
  if (problem) return finish('REJECTED', `format: ${problem}`);

  for (const [name, cases] of [['public', publicCases], ['holdout', hiddenCases]]) {
    if (stopped()) return finish('NOT_EARNED', 'STOP');
    const started = performance.now();
    const results = execute(candidate, cases.map(test => test.args));
    const failed = results && cases.filter((test, index) => !matches(results[index], test));
    gates.push({ name, passed: results ? cases.length - failed.length : null, total: cases.length, ms: Math.round(performance.now() - started) });
    if (!results) return finish('NOT_EARNED', `${name}: немає результату виконання`);
    if (failed.length) {
      // Вимоги видно людині у звіті. Виконавець для holdout отримує тільки кількість.
      const count = `${name}: пройдено ${cases.length - failed.length}/${cases.length}`;
      const requirements = [...new Set(failed.map(test => test.req))].join(', ');
      const details = name === 'public' ? `${count}\n${failed.map(test => JSON.stringify({ ...test, actual: results[cases.indexOf(test)] })).join('\n')}` : count;
      return finish('REJECTED', `${count}, порушено ${requirements}`, details);
    }
  }
  return finish('GATES_PASSED', 'усі детерміновані перевірки пройдено');
}
