// Публічні тести. Виконавець отримує цей файл як public.test.mjs разом із public-cases.json, обидва лише для читання.
// Код гри виконується в окремому процесі, який може прочитати тільки snake.mjs.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const folder = realpathSync(fileURLToPath(new URL('.', import.meta.url)));
const cases = JSON.parse(readFileSync(join(folder, 'public-cases.json'), 'utf8'));
const module = join(folder, 'snake.mjs');
const script = `import { readFileSync } from 'node:fs';
const { step } = await import(${JSON.stringify(pathToFileURL(module).href)});
console.log('\\n' + JSON.stringify(JSON.parse(readFileSync(0, 'utf8')).map(({ state, keys, rand }) => {
  try { return { actual: step(state, keys, rand), state, keys }; } catch (error) { return { error: String(error) }; }
})));`;
const child = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${module}`, '--input-type=module', '-e', script],
  { input: JSON.stringify(cases), encoding: 'utf8', cwd: folder, env: {}, timeout: 5000, killSignal: 'SIGKILL' });
if (child.status !== 0) {
  console.error(child.error?.code === 'ETIMEDOUT' ? 'Тайм-аут: step не завершився за 5 секунд.' : child.stderr);
  process.exit(1);
}
const answers = JSON.parse(child.stdout.trim().split('\n').at(-1));
let failed = 0;
for (const [index, item] of cases.entries()) {
  const { actual, state, keys, error } = answers[index];
  const mutated = !error && (!isDeepStrictEqual(state, item.state) || !isDeepStrictEqual(keys, item.keys));
  if (!error && !mutated && isDeepStrictEqual(actual, item.expected)) { console.log(`ok   ${item.requirement} ${item.id}`); continue; }
  failed++;
  console.log(`FAIL ${item.requirement} ${item.id}${mutated ? ': змінено вхідні state або keys' : ''}`);
  console.log(`  вхід:       ${JSON.stringify({ state: item.state, keys: item.keys, rand: item.rand })}`);
  console.log(`  очікувано:  ${JSON.stringify(item.expected)}`);
  console.log(`  отримано:   ${error ?? JSON.stringify(actual)}`);
}
console.log(`Пройдено ${cases.length - failed} з ${cases.length}`);
process.exitCode = failed ? 1 : 0;
