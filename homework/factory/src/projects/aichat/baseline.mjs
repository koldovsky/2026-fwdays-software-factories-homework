import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { stripVTControlCharacters, isDeepStrictEqual } from 'node:util';
import { readdirSync } from 'node:fs';
import { directory } from '../../verification/control.mjs';
import { ensure, sha256, json } from '../../verification/gates.mjs';
import { save, read } from '../../workspace/files.mjs';
import { claimLock, inspect } from '../../storage/tasks.mjs';
import { root } from '../../runs/budget.mjs';
import { inClone, profile, original } from './source.mjs';
import { imageFor, withContainers } from './docker.mjs';
import { withWindowsBase } from './windows.mjs';

export const checks = [['typecheck'], ['--filter', '@aichat/web', 'build'], ['test'], ['e2e']];
export function summarize(result) {
  const { output, command, exitCode, hash, durationMs } = result;
  const text = stripVTControlCharacters(output).replaceAll('\r','');
  const row = { command, exitCode, hash, durationMs, status: exitCode === 0 ? 'PASSED' : 'FAILED' };
  if (command.at(-1) === 'test') {
    row.packages = [...text.matchAll(/packages\/(\w+) test:\s+Tests\s+([^\n]+)/g)].map(([, name, line]) => ({
      name, passed: Number(line.match(/(\d+) passed/)?.[1] ?? 0), skipped: Number(line.match(/(\d+) skipped/)?.[1] ?? 0),
      total: Number(line.match(/\((\d+)\)/)?.[1] ?? 0),
    }));
    row.files = [...text.matchAll(/packages\/(\w+) test:\s+[✓❯]\s+(\S+\.test\.tsx?)\s+\((\d+) tests?/g)]
      .map(([, name, path, count]) => ({ path: name + '/' + path, count: Number(count) })).sort((a,b) => a.path.localeCompare(b.path));
    row.failures = [...text.matchAll(/packages\/(\w+) test:\s+FAIL\s+(.+)/g)].map(([, name, id]) => name + '/' + id.trim());
    row.passed = row.packages.reduce((sum, p) => sum + p.passed, 0);
    row.skipped = row.packages.reduce((sum, p) => sum + p.skipped, 0);
    if (!exitCode && (!isDeepStrictEqual(row.packages.map(p => p.name).sort(), ['server','shared','web'])
      || row.failures.length || row.packages.some(p => !p.passed || p.passed + p.skipped !== p.total
        || row.files.filter(f => f.path.startsWith(p.name + '/')).reduce((s,f) => s + f.count, 0) !== p.total))) {
      row.status = 'NOT_EARNED';
    }
  }
  if (command.at(-1) === 'e2e') {
    row.cases = [...text.matchAll(/\b\d+\s+\[chromium\] › (.+?) \([\d.]+(?:ms|s|m)\)/g)].map(m => m[1].replaceAll('\\','/'));
    row.passed = Number(text.match(/\b(\d+) passed \(/)?.[1] ?? 0);
    row.clean = text.includes('server stopped, data dir removed');
    if (!exitCode && (row.passed !== 6 || new Set(row.cases).size !== 6 || !row.clean)) row.status = 'NOT_EARNED';
  }
  return row;
}

function execute(run, list) {
  for (const args of checks) {
    const result = run(args);
    const entry = summarize(result);
    list.push(entry);
    if (entry.status !== 'PASSED') break;
  }
}

export function evaluate(report) {
  const { windows, docker } = report;
  const complete = (rows, expectedFailure = -1) => rows?.length === checks.length && rows.every((r,i) =>
    r.status === (i === expectedFailure ? 'FAILED' : 'PASSED') && isDeepStrictEqual(r.command, ['pnpm', ...checks[i]]));
  const differences = docker?.checks?.[2]?.failures ?? [];
  const known = differences.length === 2 && differences.some(name => name.startsWith('server/src/adapters/codex.test.ts >')
      && name.endsWith('win32: the global binary is matched by its own process name'))
    && differences.some(name => name.startsWith('server/src/adapters/isolation.test.ts > Codex home > config.toml:'));
  if (!complete(windows?.checks) || windows.checks[2].passed < 982 || windows.checks[2].skipped > 2
    || !docker?.smoke || !complete(docker.checks, known ? 2 : -1) || !report.unchanged) return 'BLOCKED';
  return known ? 'READY_WINDOWS_ONLY' : 'READY';
}

export async function baseline(build) {
  const dir = directory(['logs','aichat'], true);
  const release = claimLock(dir);
  const id = 'BASE-' + Date.now() + '-' + randomUUID();
  const report = { id, startedAt: new Date().toISOString(), status: 'BLOCKED' };
  const dest = directory(['logs','aichat',id], true);
  try {
    const config = profile();
    await inClone((repo, before) => {
      Object.assign(report, { before, base: { branch: config.branch, sha: config.baseSha,
        sourceHash: repo.candidateHash, files: repo.files.length, remote: false, manifests: repo.digest } });
      const image = imageFor(repo, build);
      withWindowsBase(repo, (run, dependencies) => {
        report.windows = { node: process.version, pnpm: '11.3.0', checks: [],
          install: { exitCode: dependencies.exitCode, durationMs: dependencies.durationMs, hash: dependencies.hash } };
        ensure(!dependencies.exitCode, 'Windows · помилка встановлення залежностей.');
        execute(run, report.windows.checks);
      });
      withContainers(repo, image, env => {
        report.docker = { isolation: env.isolation, checks: [] };
        const rows = report.docker.checks;
        execute(env.run, rows);
        if (rows.length === 3) rows.push(summarize(env.run(checks[3])));
        if (rows[1]?.status === 'PASSED') {
          const { screenshot, ...smoke } = env.smoke();
          report.docker.smoke = { ...smoke, screenshotHash: save(join(dest, 'new-chat.png'), Buffer.from(screenshot, 'base64')) };
        }
      });
    }, config);
    report.after = original(config);
    report.unchanged = isDeepStrictEqual(report.before, report.after);
    report.status = evaluate(report);
  } finally {
    try {
      report.endedAt = new Date().toISOString();
      const digest = save(join(dest, 'report.json'), json(report));
      save(join(dir, id + '.sha256'), digest);
    } finally { release(); }
  }
  ensure(report.status !== 'BLOCKED', 'BLOCKED · logs/aichat/' + id + '/report.json');
  return describe(report);
}

export function latest() {
  if (!inspect(join(root,'logs/aichat'))) return null;
  const dir = directory(['logs','aichat']);
  const id = readdirSync(dir).filter(name => /^BASE-\d{13}-[a-f0-9-]{36}$/.test(name)).sort().at(-1);
  if (!id) return null;
  const folder = directory(['logs','aichat',id]);
  const raw = read(join(folder,'report.json'));
  ensure(sha256(raw) === read(join(dir,id + '.sha256')).toString(), 'Змінено звіт базової перевірки.');
  const report = JSON.parse(raw);
  ensure(report.id === id && report.base?.sha === profile().baseSha && report.status !== 'BLOCKED'
    && evaluate(report) === report.status && sha256(read(join(folder,'new-chat.png'))) === report.docker.smoke.screenshotHash,
  'BLOCKED · перевірте logs/aichat/' + id + '/report.json');
  return report;
}

export function describe(r) {
  const lines = ['AiChat · ' + r.status + ' · main ' + r.base.sha];
  for (const mode of ['windows','docker']) {
    for (const row of r[mode].checks) {
      lines.push([mode, row.command.join(' '), row.status, row.passed ? row.passed + ' пройдено' : '',
        row.skipped ? row.skipped + ' пропущено' : ''].filter(Boolean).join(' · '));
    }
  }
  return [...lines, 'Playwright · ' + r.docker.smoke.browser + ' · fake · 0 чатів',
    'Оригінал без змін · logs/aichat/' + r.id + '/report.json'].join('\n');
}
