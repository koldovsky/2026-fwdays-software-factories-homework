// Код кандидата працює в окремому процесі. Очікувані значення туди не передаються.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function execute(ctx, dir, inputs) {
  const real = realpathSync(dir);
  const mark = randomUUID();
  const script = `import { readFileSync, writeSync } from 'node:fs';
    const inputs = JSON.parse(readFileSync(0, 'utf8'));
    const { ${ctx.order.export}: fn } = await import(${JSON.stringify(pathToFileURL(join(real, ctx.order.entry)).href)});
    const out = inputs.map(input => {
      const before = JSON.stringify(input);
      try { const value = fn(input); return { value, mutated: JSON.stringify(input) !== before }; }
      catch (error) { return { error: String(error) }; }
    });
    writeSync(1, '\\n${mark}' + JSON.stringify(out));`;
  const child = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${real}`, '--input-type=module', '-e', script], {
    input: JSON.stringify(inputs), encoding: 'utf8', timeout: ctx.contract.limits.checkSeconds * 1000,
    killSignal: 'SIGKILL', maxBuffer: 1 << 20, env: {}
  });
  if (child.error || child.status === null) return { status: 'ERROR', reason: `Запуск перервано: ${child.error?.code ?? child.signal}` };
  let results;
  try { results = JSON.parse(child.stdout.slice(child.stdout.lastIndexOf(mark) + mark.length)); } catch { /* нижче */ }
  if (child.status !== 0 || !child.stdout.includes(mark) || !Array.isArray(results) || results.length !== inputs.length)
    return { status: 'FAIL', reason: 'Код кандидата не запускається або завершився з помилкою' };
  return { status: 'PASS', results };
}

export function runCases(ctx, dir, cases, secret) {
  const run = execute(ctx, dir, cases.map(x => x.input));
  if (!run.results) return { status: run.status, passed: run.status === 'FAIL' ? 0 : null, total: cases.length, reason: run.reason };
  const failed = cases.map((x, i) => ({ ...x, actual: run.results[i] }))
    .filter(x => x.actual.error || x.actual.mutated || !isDeepStrictEqual(x.actual.value, x.expected));
  const result = { status: failed.length ? 'FAIL' : 'PASS', passed: cases.length - failed.length, total: cases.length };
  if (failed.length && secret) result.rules = [...new Set(failed.map(x => x.rule ?? x.name))];
  if (failed.length && !secret) result.failed = failed.map(({ name, input, expected, actual }) => ({ name, input, expected, actual }));
  return result;
}
