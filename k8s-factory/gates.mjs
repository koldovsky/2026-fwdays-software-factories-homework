// Шари перевірки від дешевого до дорогого. Очікувані відповіді не потрапляють у контейнер з кандидатом.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const here = fileURLToPath(new URL('.', import.meta.url));
export const IMAGE = 'node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e';
export class EnvironmentFailure extends Error {}

export function exec(command, args, { input = '', cwd, env, timeout = 60000, stopped = () => false } = {}) {
  return new Promise(resolve => {
    const child = spawn(command, args, { cwd, env, windowsHide: true });
    let stdout = '', stderr = '', killed = null;
    const kill = reason => { killed ??= reason; child.kill('SIGKILL'); };
    const timer = setTimeout(kill, timeout, 'TIMEOUT');
    const watch = setInterval(() => stopped() && kill('STOP'), 300);
    const finish = status => { clearTimeout(timer); clearInterval(watch); resolve({ status, stdout, stderr, killed }); };
    const room = () => stdout.length + stderr.length < 4e6 || kill('забагато виводу');
    child.stdout.on('data', chunk => { if (room()) stdout += chunk; });
    child.stderr.on('data', chunk => { if (room()) stderr += chunk; });
    child.stdin.on('error', () => {});
    child.on('error', error => { stderr += error; finish(null); });
    child.on('close', finish);
    child.stdin.end(input);
  });
}

async function sandbox(mounts, argv, input, seconds = 30) {
  const name = `k8s-factory-${randomUUID()}`;
  const result = await exec('docker', ['run', '--rm', '-i', '--name', name, '--network', 'none', '--read-only', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges', '--memory', '256m', '--pids-limit', '64', '--user', '1000:1000', '--workdir', '/work',
    ...mounts.flatMap(([src, dst]) => ['--mount', `type=bind,src=${src},dst=${dst},readonly`]),
    IMAGE, 'timeout', String(seconds), ...argv], { input, timeout: (seconds + 60) * 1000 });
  if (result.killed) await exec('docker', ['rm', '-f', name]);
  // 125–127 — помилка Docker, а не кандидата. Збій середовища не є відмовою за правилом.
  if (result.killed || result.status === null || [125, 126, 127].includes(result.status))
    throw new EnvironmentFailure(`Docker: ${result.killed ?? result.stderr.trim().slice(0, 200)}`);
  // Тайм-аут не відрізняє нескінченний цикл від повільної машини: доказів бракує, але це не порушення вимоги.
  if (result.status === 124) throw new EnvironmentFailure(`тайм-аут ${seconds} с`);
  return result;
}

// Це швидкий фільтр, а не межа безпеки: межею є контейнер, а перед релізом diff читає людина.
const forbidden = /\b(import|require|process|globalThis|eval|Function|constructor|fetch|console)\b|\\[ux]|[\0-\x08\x0e-\x1f]/g;
export function staticGate(source) {
  const words = [...new Set(source.match(forbidden) ?? [])];
  const lines = source.trimEnd().split('\n').length;
  const checks = [
    [!words.length, `заборонені слова: ${words.map(word => JSON.stringify(word).slice(1, -1)).join(', ')}`],
    [lines <= 60, `рядків ${lines}, дозволено 60`],
    [/^export function check\(/m.test(source), 'немає export function check'],
  ];
  return checks.map(([ok, message], index) => ({ id: `S${index + 1}`, req: 'R7', ok, message }));
}

const same = (left, right) => Array.isArray(left) && isDeepStrictEqual([...left].sort(), [...right].sort());
export async function runCases(candidate, cases, seconds) {
  if (!cases.length) throw new EnvironmentFailure('Набір прикладів порожній');
  const { stdout } = await sandbox([[candidate, '/work/policy.mjs'], [join(here, 'runner.mjs'), '/work/runner.mjs']],
    ['node', 'runner.mjs'], JSON.stringify(cases.map(item => item.input)), seconds);
  let answers = [];
  try { answers = JSON.parse(stdout); } catch {}
  return cases.map(({ id, req, expected }, index) => {
    const answer = answers[index] ?? { error: 'немає відповіді' };
    return { id, req, expected, got: answer.error ?? answer.out ?? null, ok: !answer.error && same(answer.out, expected) };
  });
}

export async function productGate(candidate, home) {
  const mounts = [[candidate, '/work/policy.mjs'], [join(home, 'product/guard.mjs'), '/work/guard.mjs'],
    [join(home, 'product/examples'), '/work/examples'], [join(here, 'node_modules/yaml'), '/work/node_modules/yaml']];
  const scenarios = JSON.parse(readFileSync(join(home, 'control/product.json')));
  const { stdout } = await sandbox(mounts, ['sh', '-c', 'cd examples; for files; do node ../guard.mjs $files; echo "exit $?"; done', 'sh', ...scenarios.map(item => item.file)]);
  const parts = stdout.split(/(?<=^exit \d+\n)/m);
  return scenarios.map((item, index) => {
    const expected = `${item.stdout}exit ${item.exit}\n`, got = parts[index] ?? null;
    return { id: item.file, req: 'CLI', expected, got, ok: got === expected };
  });
}
