import { isDeepStrictEqual } from 'node:util';
import { ensure } from '../verification/gates.mjs';

const money = ['actualUsd', 'reportedUsd', 'estimatedUsd'];
const tokenKeys = ['input', 'output', 'cacheRead', 'cacheWrite'];
const value = v => Number.isFinite(v) && v >= 0 ? v : null;
const roles = ['Analyst', 'Architect', 'Developer', 'QA', 'Reviewer', 'Controller'];
const safeName = s => typeof s === 'string' && /^[a-zA-Z0-9._:-]{1,80}$/.test(s) ? s : null;

// Єдиний id виклику може бути одночасно в журналі та у звіті. Суми різного походження не додаємо.
export function summarize(entries, acceptedIds) {
  const unique = new Map();
  for (const { taskId, runId = null, attempt = null, usage } of entries) {
    if (!usage) continue;
    ensure(safeName(usage.id) && roles.includes(usage.role), 'Невідомий виклик агента.');
    const item = { taskId, runId, attempt, role: usage.role, model: safeName(usage.model) };
    for (const key of money) item[key] = value(usage[key]);
    for (const key of tokenKeys) item[key] = value(usage.tokens?.[key]);
    const previous = unique.get(usage.id);
    ensure(!previous || isDeepStrictEqual(previous, item), 'Суперечливі записи одного виклику.');
    unique.set(usage.id, item);
  }
  const calls = [...unique.values()];
  const acceptedTasks = new Set(acceptedIds).size;
  const totals = {};
  for (const key of [...money, ...tokenKeys]) {
    const known = calls.map(item => item[key]).filter(v => v !== null);
    const sum = known.length ? known.reduce((a, b) => a + b, 0) : null;
    totals[key] = { known: sum, missing: calls.length - known.length };
    if (money.includes(key)) {
      totals[key].perAcceptedTask = acceptedTasks && sum !== null && known.length === calls.length
        ? sum / acceptedTasks : null;
    }
  }
  return { acceptedTasks, calls, totals };
}

// Передаємо тільки поля usage. Текст відповіді, промпт, інструменти та ідентифікатори сесії не копіюємо.
export function builderRecord(builder, durationMs) {
  const result = { status: builder ? 'completed' : 'running', durationMs };
  const u = builder?.usage;
  if (!u || builder.simulated) return result;
  const t = u.tokens;
  const complete = t && tokenKeys.every(key => Number.isSafeInteger(t[key]) && t[key] >= 0);
  if (u.provider === 'claude' && complete) {
    result.stdout = JSON.stringify({ type: 'result', total_cost_usd: value(u.reportedUsd),
      usage: { input_tokens: t.input, output_tokens: t.output, cache_creation_input_tokens: t.cacheWrite,
        cache_read_input_tokens: t.cacheRead } });
  }
  if (u.provider === 'codex' && complete && t.cacheWrite === 0) {
    result.stdout = JSON.stringify({ type: 'turn.completed', usage: { input_tokens: t.input + t.cacheRead,
      cached_input_tokens: t.cacheRead, output_tokens: t.output } });
  }
  return result;
}
