// Контролер приймання: рішення лише за доказами для одного знімка кандидата.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { classify } from './contract.mjs';
import { readTree, hashTree } from './hash.mjs';
import { runCases } from './cases.mjs';
import { review } from './review.mjs';
import { requirementApproved, candidateApproval } from './approvals.mjs';

const VERDICT = { FAIL: 'REJECTED', ERROR: 'NOT_EARNED', WAIT: 'WAITING_HUMAN' };

const CHECKS = {
  spec(ctx) {
    if (!requirementApproved(ctx)) return { status: 'ERROR', reason: 'Цю версію вимоги й контракту людина не погоджувала' };
    return ctx.validateSpec();
  },
  cases: (ctx, check, run) => runCases(ctx, run.dir, check.secret ? ctx.hiddenCases : ctx.publicCases, check.secret),
  command(ctx, check, run) {
    const [program, ...args] = check.run.map(x => x.replaceAll('{candidate}', run.dir));
    const child = spawnSync(program, args, { cwd: ctx.dir, encoding: 'utf8', timeout: ctx.contract.limits.checkSeconds * 1000, killSignal: 'SIGKILL' });
    if (child.error || child.status === null) return { status: 'ERROR', reason: `Перевірка не запустилася: ${child.error?.code ?? child.signal}` };
    return child.status === 0 ? { status: 'PASS' } : { status: 'FAIL', reason: `Код завершення ${child.status}` };
  },
  review: (ctx, check, run) => review(ctx, run),
  approval(ctx, check, run) {
    const state = candidateApproval(ctx, run.candidate);
    if (state === 'valid') return { status: 'PASS' };
    if (state === 'stale') return { status: 'ERROR', reason: 'Погодження видано для іншої версії' };
    return { status: 'WAIT', reason: 'Потрібне погодження людини для цього кандидата' };
  }
};

export async function evaluate(ctx, source, meta = {}) {
  const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const files = readTree(resolve(source));
  const dir = join(ctx.runs, id, 'candidate');
  for (const [path, bytes] of files) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), bytes); }

  const changed = [...new Set([...files.keys(), ...ctx.base.keys()])].filter(path => !files.get(path)?.equals(ctx.base.get(path) ?? Buffer.from([0]))
    || !ctx.base.has(path)).sort();
  const risk = classify(ctx.contract, changed);
  const report = { id, started: new Date().toISOString(), order: ctx.order.change, attempt: meta.attempt ?? null, source: meta.source ?? 'check',
    candidate: hashTree(files), ...ctx.hashes, changed, risk, checks: [], usd: meta.usd ?? null, verdict: 'ACCEPTED', release: 'WAIT_FOR_HUMAN' };
  const run = { id, dir, candidate: report.candidate, log: join(ctx.runs, id, 'review.jsonl'), usdLeft: meta.usdLeft,
    get msLeft() { return meta.deadline ? meta.deadline - Date.now() : undefined; } };

  if (!changed.length) Object.assign(report, { verdict: 'NOT_EARNED', reason: 'Кандидат нічого не змінив' });
  else for (const name of ctx.contract.risk[risk].checks) {
    if (ctx.stopped()) { Object.assign(report, { verdict: 'NOT_EARNED', reason: 'Зупинено людиною' }); break; }
    const check = ctx.contract.checks[name];
    const start = performance.now();
    let result;
    try { result = await CHECKS[check.type](ctx, check, run); } catch (error) { result = { status: 'ERROR', reason: error.message }; }
    report.checks.push({ name, type: check.type, ...result, ms: Math.round(performance.now() - start) });
    if (result.status !== 'PASS') { report.verdict = VERDICT[result.status] ?? 'NOT_EARNED'; break; }
  }
  writeFileSync(join(ctx.runs, id, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}
