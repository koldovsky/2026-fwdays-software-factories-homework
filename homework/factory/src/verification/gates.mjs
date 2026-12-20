import { isDeepStrictEqual } from 'node:util';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const json = data => JSON.stringify(data, null, 2) + '\n';

export function ensure(condition, message) {
  if (!condition) throw new Error(message);
}

/** Пропуски є частиною зафіксованого профілю. Вони не надходять від кандидата. */
export function validateGraph(checks, profile) {
  ensure(Array.isArray(checks) && checks.length, 'Порожній набір перевірок.');
  const byId = new Map(checks.map(check => [check.id, check]));
  ensure(byId.size === checks.length, 'Повтор ID перевірки.');
  for (const id of profile.required) {
    ensure(byId.has(id), `Відсутня обов’язкова перевірка ${id}.`);
  }
  const order = new Set();
  const visiting = new Set();
  function visit(id) {
    if (order.has(id)) return;
    const check = byId.get(id);
    ensure(check, `Немає перевірки для залежності ${id}.`);
    ensure(!visiting.has(id), `Цикл залежностей біля ${id}.`);
    ensure(Array.isArray(check.dependsOn), `Не задано залежності ${id}.`);
    if (Object.hasOwn(profile.skip, id)) {
      ensure(!profile.required.includes(id) && profile.optional.includes(id)
        && typeof profile.skip[id] === 'string' && profile.skip[id].trim(),
      `Заборонений або необґрунтований пропуск ${id}.`);
    } else {
      ensure(check.command && Number.isSafeInteger(check.timeoutMs) && check.timeoutMs > 0,
        `Немає команди або ліміту ${id}.`);
    }
    visiting.add(id);
    for (const parent of check.dependsOn) visit(parent);
    visiting.delete(id);
    order.add(id);
  }
  for (const id of [...byId.keys(), ...Object.keys(profile.skip)]) visit(id);
  return [...order];
}

/** Викликати після validateGraph. Не запускаємо залежні етапи за відсутності успіху. */
export function beforeGate(check, profile, results) {
  if (Object.hasOwn(profile.skip, check.id)) {
    return { status: 'NOT_APPLICABLE', reason: profile.skip[check.id] };
  }
  for (const parent of check.dependsOn) {
    const status = results[parent]?.status;
    if (!status || status === 'PENDING') return { status: 'PENDING', reason: parent };
    if (status === 'PASSED') continue;
    if (status === 'NOT_APPLICABLE' && Object.hasOwn(profile.skip, parent)) continue;
    return { status: 'BLOCKED', reason: parent };
  }
  return { status: 'PENDING', ready: true };
}

/** Без повного набору достовірних результатів не можна довести проходження або дефект. */
export function assess(report, identity, cases) {
  const missing = { status: 'NOT_EARNED', reason: 'Неповний або невідповідний звіт.' };
  if (!isDeepStrictEqual(report?.identity, identity) || !cases.length ||
      !Array.isArray(report.results) || report.results.length !== cases.length) return missing;

  const rows = [];
  for (const [i, test] of cases.entries()) {
    const result = report.results[i];
    if (result?.id !== test.id || !Object.hasOwn(result, 'actual') || result.actual == null) return missing;
    const passed = isDeepStrictEqual(result.actual, test.expected);
    rows.push({ id: test.id, criterion: test.criterion, passed, expected: test.expected, actual: result.actual });
  }
  const passed = rows.filter(row => row.passed).length;
  const summary = { status: passed === cases.length ? 'PASSED' : 'FAILED', passed, total: cases.length };
  return identity.gate === 'G5' ? summary : { ...summary, rows };
}

export function assessFile(file, receipt, identity, cases) {
  try {
    const data = readFileSync(file);
    if (sha256(data) === receipt) return assess(JSON.parse(data), identity, cases);
  } catch (error) {
    if (!(error instanceof SyntaxError) && !['ENOENT', 'EACCES', 'EISDIR'].includes(error.code)) throw error;
  }
  return { status: 'NOT_EARNED', reason: 'Звіт відсутній, пошкоджений або підмінений.' };
}
