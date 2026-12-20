import { isDeepStrictEqual as equal } from 'node:util';
import { ensure, json, sha256 } from '../../verification/gates.mjs';
import { withContainers } from './docker.mjs';
import { summarize } from './baseline.mjs';
import { newTest } from './files-cases.mjs';

export const packages = ['shared', 'server', 'web'];
const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const valid = message => 'BLOCKED · неповний звіт Vitest · ' + message;

export function parsePackage(pkg, result, data) {
  ensure(packages.includes(pkg) && data?.testResults?.length && Array.isArray(data.testResults), valid(pkg));
  const rows = [];
  for (const suite of data.testResults) {
    const path = suite.name?.replace(/^\/app\/packages\//, '');
    ensure(path?.startsWith(pkg + '/src/') && !suite.message && suite.assertionResults?.length, valid(pkg));
    const failed = suite.assertionResults.some(r => r.status === 'failed');
    ensure(suite.status === (failed ? 'failed' : 'passed'), valid(pkg));
    for (const row of suite.assertionResults) {
      const id = [path, ...row.ancestorTitles, row.title].join(' > ');
      ensure(row.title?.trim() && ['passed','failed','skipped'].includes(row.status)
        && Array.isArray(row.failureMessages) && row.failureMessages.every(m => typeof m === 'string' && m.trim())
        && (row.status === 'failed') === Boolean(row.failureMessages.length), valid(pkg));
      rows.push({ id, status: row.status, ...(row.status === 'failed'
        ? { reason: sha256(json(row.failureMessages)) } : {}) });
    }
  }
  const count = status => rows.filter(r => r.status === status).length;
  ensure(new Set(rows.map(r => r.id)).size === rows.length && data.numTotalTests === rows.length
    && data.numPassedTests === count('passed') && data.numFailedTests === count('failed')
    && data.numPendingTests === count('skipped') && data.numTodoTests === 0
    && data.success === !data.numFailedTests && result.exitCode === (data.success ? 0 : 1)
    && !/Unhandled (Error|Rejection|Exception)/i.test(result.output), valid(pkg));
  return rows.sort(byId);
}

export function collectUnits(env) {
  const rows = [], checks = [], invalid = [];
  for (const pkg of packages) {
    const file = '/tmp/' + pkg + '.json';
    const result = env.run(['--filter', '@aichat/' + pkg, 'test', '--maxWorkers=2',
      '--reporter=default', '--reporter=json', '--outputFile.json=' + file]);
    const { command, exitCode, hash } = result;
    checks.push({ command, exitCode, hash });
    // Кожний пакет запускається незалежно від результату попереднього.
    try {
      const data = env.inspect("console.log(require('fs').readFileSync('" + file + "','utf8'))");
      rows.push(...parsePackage(pkg, result, JSON.parse(data)));
    } catch { invalid.push(pkg); }
  }
  ensure(!invalid.length, valid(invalid.join(', ')));
  return { rows, checks };
}

export function countUnits(rows) {
  return Object.fromEntries(packages.map(pkg => {
    const group = rows.filter(r => r.id.startsWith(pkg + '/'));
    return [pkg, Object.fromEntries(['passed','failed','skipped'].map(status =>
      [status, group.filter(r => r.status === status).length]))];
  }));
}

export function validateReference(reference, report) {
  const { rows, cases, image, sourceHash } = reference;
  const known = report.docker.checks[2].failures;
  const failures = rows.filter(r => r.status === 'failed');
  const linuxSkip = rows.filter(r => r.status === 'skipped');
  const inventory = new Map();
  for (const row of rows) {
    const path = row.id.split(' > ')[0];
    inventory.set(path, (inventory.get(path) ?? 0) + 1);
  }
  const expected = report.windows.checks[2].files;
  ensure(inventory.size === expected.length && expected.every(f => inventory.get(f.path) === f.count),
    'BLOCKED · не збігається кількість тестів у файлах бази 14А.');
  ensure(sourceHash === report.base.sourceHash && image === report.docker.isolation.image
    && rows.length === report.windows.checks[2].passed + report.windows.checks[2].skipped
    && new Set(rows.map(r => r.id)).size === rows.length
    && rows.every(r => packages.some(pkg => r.id.startsWith(pkg + '/src/'))
      && ['passed','failed','skipped'].includes(r.status))
    && packages.every(pkg => rows.some(r => r.id.startsWith(pkg + '/') && r.status === 'passed'))
    && known.length === 2 && equal(failures.map(r => r.id).sort(), [...known].sort())
    && failures.every(r => /^[a-f0-9]{64}$/.test(r.reason))
    && linuxSkip.length === 1 && linuxSkip[0].id.endsWith('win32: rejects NTFS streams and stores the canonical case')
    && equal(cases, [...report.docker.checks[3].cases].sort()),
  'BLOCKED · Docker-база відрізняється від перевіреного складу 14А.');
}

export function compareRegression(reference, actual) {
  const prior = new Map(reference.rows.map(r => [r.id, r]));
  const current = new Map(actual.rows.map(r => [r.id, r]));
  const problems = [];
  if (reference.image !== actual.image || !actual.image || current.size !== actual.rows.length
      || prior.size !== reference.rows.length || !prior.size || !reference.cases.length) {
    return { status: 'BLOCKED', reason: 'Непорівнювані середовища або неоднозначні ідентифікатори.' };
  }
  const retained = [], resolved = [], added = [];
  for (const [id, expected] of prior) {
    const row = current.get(id);
    if (!row) problems.push({ id, reason: 'missing' });
    else if (row.status === 'passed') {
      if (expected.status !== 'passed') resolved.push(id);
    } else if (!equal(row, expected)) problems.push({ id, reason: row.status === 'skipped' ? 'skipped' : 'failure' });
    else if (row.status === 'failed') retained.push(id);
  }
  for (const [id, row] of current) {
    if (prior.has(id)) continue;
    if (row.status !== 'passed' || !id.startsWith(newTest.slice('packages/'.length) + ' > ')) {
      problems.push({ id, reason: 'unexpected' });
    } else added.push(id);
  }
  if (!added.length) problems.push({ reason: 'missing-new-tests' });
  if (!equal(reference.cases, actual.cases)) problems.push({ reason: 'e2e' });
  return { status: problems.length ? 'FAILED' : 'PASSED', comparison: 'docker-relative',
    retained, resolved, added, problems, counts: countUnits(actual.rows) };
}

// Запуск тестів та збірка з e2e отримують різні файлові системи.
export function measureDocker(repo, image) {
  const { rows, checks } = withContainers(repo, image, collectUnits);
  const cases = withContainers(repo, image, env => {
    for (const args of [['typecheck'], ['--filter', '@aichat/web', 'build'], ['e2e']]) {
      const row = summarize(env.run(args));
      checks.push(row);
      ensure(row.status === 'PASSED', 'FAILED · ' + row.command.join(' '));
      if (row.cases) return row.cases.sort();
    }
  });
  return { rows, cases, image, sourceHash: repo.candidateHash, checks };
}
