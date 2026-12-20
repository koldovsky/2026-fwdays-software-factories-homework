import { isDeepStrictEqual } from 'node:util';
import { beforeGate, ensure, json, sha256, validateGraph } from './gates.mjs';

const operations = ['baseline', 'scope', 'build', 'regression', 'acceptance', 'holdout', 'explore', 'review'];
const mandatory = {
  documentation: [0, 1, 4],
  bugfix: [0, 1, 2, 3, 4, 7],
  feature: [0, 1, 2, 3, 4, 5, 6, 7],
  high: [0, 1, 2, 3, 4, 5, 6, 7],
};

export function policy(name, extra = []) {
  ensure(Object.hasOwn(mandatory, name) && extra.every(n => [2, 5, 6, 7].includes(n)), 'Невідомий профіль або етап.');
  const required = [], optional = [], skip = {};
  const checks = operations.map((command, i) => {
    const id = 'G' + i;
    const dependsOn = required.slice(-1);
    if (mandatory[name].includes(i) || extra.includes(i)) required.push(id);
    else {
      optional.push(id);
      skip[id] = 'Не передбачено профілем ' + name;
    }
    return { id, command, dependsOn, timeoutMs: 300000 };
  });
  return { checks, profile: { name, required, optional, skip, extra } };
}

export function validatePolicy(manifest) {
  const { checks, profile } = manifest;
  ensure(isDeepStrictEqual({ checks, profile }, policy(profile.name, profile.extra)), 'Зміна команд чи дозволів.');
  return validateGraph(checks, profile);
}

const sensitive = /(^|\/)(\.github|\.gitlab|\.husky|\.git|hooks|ci|\.npmrc|\.pnpmfile|package\.json|[^/]*lock\b|dockerfile|jenkinsfile|\.env|migrations|permissions|api)([./-]|$)/i;
const testFile = /(^|\/)(tests?|__tests__|e2e)\/|\.(test|spec)\./i;
export function scope(base, files, allowed, profile) {
  const changed = [...new Set([...Object.keys(base), ...Object.keys(files)])]
    .filter(p => files[p] !== base[p]).sort();
  const protectedPaths = changed.filter(p => sensitive.test(p));
  const alteredTests = changed.filter(p => testFile.test(p) && Object.hasOwn(base, p));
  const outside = changed.filter(p => !allowed.includes(p));
  const risk = protectedPaths.length || profile === 'high' ? 'HIGH'
    : changed.some(p => !/\.(md|txt)$/i.test(p)) ? 'MEDIUM' : 'LOW';
  const human = risk === 'HIGH' || (risk === 'MEDIUM' && profile === 'documentation');
  const status = human ? 'BLOCKED' : !changed.length || alteredTests.length || outside.length ? 'FAILED' : 'PASSED';
  return { status, risk, changed, protectedPaths, alteredTests, outside, human };
}

export function regression(baseline, actual) {
  if (!Array.isArray(baseline) || !baseline.length || !Array.isArray(actual)
      || !actual.length || new Set(actual.map(r => r.id)).size !== actual.length
      || actual.some(r => !r.id || !['PASSED', 'FAILED', 'SKIPPED'].includes(r.status))) {
    return { status: 'NOT_EARNED' };
  }
  const lost = baseline.filter(r => !actual.some(a => a.id === r.id && a.status === 'PASSED')).map(r => r.id);
  return { status: lost.length || actual.some(r => r.status !== 'PASSED') ? 'FAILED' : 'PASSED', lost, actual };
}

// Окремий виконавець на кожну операцію. Ніяких команд із відповіді моделі.
export async function runPipeline(manifest, identity, handlers) {
  const order = validatePolicy(manifest);
  const gates = {};
  let first;
  for (const id of order) {
    const check = manifest.checks.find(c => c.id === id);
    let result = beforeGate(check, manifest.profile, gates);
    if (result.ready) {
      const started = Date.now();
      try {
        result = await handlers[check.command]({ ...identity, gate: id }, gates);
        if (!['PASSED', 'FAILED', 'BLOCKED', 'NOT_EARNED'].includes(result?.status)
            || result.simulated || result.status === 'PASSED' && result.mode === 'simulation') {
          result = { status: 'NOT_EARNED' };
        }
      } catch (error) {
        result = { status: 'BLOCKED', reason: error.publicCode ?? 'CHECK_UNAVAILABLE' };
      }
      const durationMs = Date.now() - started;
      if (durationMs > check.timeoutMs) result = { status: 'BLOCKED', reason: 'TIMEOUT' };
      result = { ...result, durationMs };
      if (result.status !== 'PASSED') first ??= id;
    }
    gates[id] = result;
  }
  const report = { identity, gates, first: first ?? null, status: first ? gates[first].status : 'PASSED' };
  return { ...report, sha256: sha256(json(report)) };
}
