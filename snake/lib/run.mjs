// Запуск step в окремому процесі. Процес отримує лише входи, відповіді порівнює батьківський.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const TIMEOUT = 3000;

const script = url => `import { readFileSync } from 'node:fs';
const { parse, stringify } = JSON;
const write = process.stdout.write.bind(process.stdout);
const inputs = parse(readFileSync(0, 'utf8'));
// JSON мовчки губить undefined і NaN, тому робимо їх видимими для порівняння.
const plain = (key, value) => value === undefined || ['function', 'symbol', 'bigint'].includes(typeof value) ? '!' + typeof value
  : typeof value === 'number' && !Number.isFinite(value) ? '!' + value : value;
const { step } = await import(${JSON.stringify(url)});
write(stringify(inputs.map(({ state, keys, rand }) => {
  const result = step(state, keys, rand);
  return stringify([result, state, keys], plain);
})));`;

/**
 * Виконує приклади над копією байтів модуля, тож перевірено саме те, що пораховано в SHA.
 * Повертає { failure } або { outcomes: [{ item, actual, equal, mutated }] }.
 * Текст помилки процесу навмисно не повертаємо: у ньому можуть бути приховані входи.
 */
export function runCases(bytes, suite) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'snake-run-')));
  try {
    const file = join(folder, 'snake.mjs');
    writeFileSync(file, bytes);
    const child = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${file}`, '--input-type=module', '-e', script(pathToFileURL(file).href)], {
      input: JSON.stringify(suite.map(({ state, keys, rand }) => ({ state, keys, rand }))), encoding: 'utf8', cwd: folder,
      timeout: TIMEOUT, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: {}
    });
    if (child.error?.code === 'ETIMEDOUT') return { failure: 'тайм-аут процесу' };
    if (child.status !== 0) return { failure: 'збій процесу' };
    let answers;
    try {
      answers = JSON.parse(child.stdout).map(answer => JSON.parse(answer));
    } catch {
      return { failure: 'збій процесу: непридатний вивід' };
    }
    if (answers.length !== suite.length || !answers.every(answer => Array.isArray(answer) && answer.length === 3)) {
      return { failure: 'збій процесу: неповний вивід' };
    }
    return { outcomes: suite.map((item, index) => {
      const [actual, state, keys] = answers[index];
      return { item, actual, equal: isDeepStrictEqual(actual, item.expected),
        mutated: !isDeepStrictEqual(state, item.state) || !isDeepStrictEqual(keys, item.keys) };
    }) };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
