import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const [command, stepId] = process.argv.slice(2);

if (command === 'check') {
  const candidate = resolve(stepId || 'target/projection.mjs');
  const { checkCandidate } = await import('./control/calc-check.mjs');
  const report = await checkCandidate(candidate);
  const id = `${new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')}-${randomUUID().slice(0, 8)}`;
  const reportPath = resolve('runs/check', `${id}.json`);
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, JSON.stringify({ id, candidate, ...report }, null, 2) + '\n');
  const group = report.groups[0];
  console.log(`${report.verdict} · ${group.name} ${group.passed}/${group.total} · код SHA ${report.sha256.slice(0, 12)} · Checker ${report.checkerSha256.slice(0, 12)} · дозвіл на реліз: очікує людину`);
  if (report.failures.length) console.log(`Перший збій: ${report.failures[0].reason}`);
  console.log(`Звіт Checker · ${id}`);
  for (const item of report.groups) console.log(`${item.name} · ${item.passed}/${item.total}`);
  for (const failure of report.failures) console.log(`Причина · ${failure.reason}`);
  if (report.verdict !== 'ACCEPTED') process.exitCode = 1;
  process.exit();
}

if (command !== 'test' || !['1.1', '1.2', '1.3', '1.4'].includes(stepId)) {
  throw new Error('Usage: node factory.mjs test 1.1 | 1.2 | 1.3 | 1.4 | node factory.mjs check [candidate-path]');
}

const step = await import(pathToFileURL(new URL(`./steps/${stepId}.mjs`, import.meta.url).pathname));
const approval = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('./approvals/requirement.json', import.meta.url), 'utf8'));

function runCase(name, data, expected) {
  const job = {
    id: approval.id,
    sha: approval.sha256,
    task: data.task,
    run: `${stepId}-${name}-${randomUUID()}`,
  };
  const result = step.check(structuredClone(job), structuredClone(data));
  const passed = result.ok === expected;
  const outcome = passed ? (result.ok ? 'PASS' : 'STOP (очікувана відмова)') : 'FAIL';
  console.log(`${outcome} ${name} · ${result.ok ? 'пропущено' : 'зупинено'} · ${result.reason}`);
  return passed;
}

const labels = {
  '1.1': ['погоджена версія', 'змінена версія зі старим дозволом'],
  '1.2': ['вимога з тестом', 'вимога без пов’язаного тесту'],
  '1.3': ['низький ризик: текст кнопки', 'високий ризик: формула без відкату'],
  '1.4': ['повний опис задачі', 'розмите формулювання без критеріїв'],
}[stepId];

const badPassed = runCase(labels[1], step.bad, false);
const goodPassed = runCase(labels[0], step.good, true);

if (stepId === '1.4') {
  const task = await (await import('node:fs/promises')).readFile(new URL('./target/task.md', import.meta.url), 'utf8');
  const result = step.validateTaskText(task);
  console.log(`${result.ok ? 'PASS' : 'STOP'} CALC-01 · ${result.reason}`);
  if (!result.ok) process.exitCode = 1;
}

if (stepId === '1.2') {
  const tests = await (await import('node:fs/promises')).readFile(new URL('./target/projection.test.mjs', import.meta.url), 'utf8').catch(() => '');
  const linked = /Requirement:\s*CALC-01\b/.test(tests) && /\btest\s*\(/.test(tests) && /\bassert\./.test(tests);
  console.log(`${linked ? 'PASS' : 'STOP'} CALC-01 · ${linked ? 'є пов’язані публічні тести' : 'немає пов’язаних тестів з перевірками'}`);
  if (!linked) process.exitCode = 1;
}

if (!goodPassed || !badPassed) process.exitCode = 1;
