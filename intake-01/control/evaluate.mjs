// Незалежний checker INTAKE-01. Виконавець не бачить цю теку.
// Порядок етапів: дешеві першими — approval → static → public → holdout → crash.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { runCase } from './harness.mjs';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const read = path => existsSync(path) ? readFileSync(path) : null;
const json = path => { const b = read(path); return b ? JSON.parse(b) : null; };

export function sources(root = '.') {
  const contract = read(`${root}/target/task.md`);
  const publicCases = read(`${root}/control/cases.public.json`);
  const holdout = read(`${root}/control/holdout.json`);
  const checker = [read(`${root}/control/evaluate.mjs`), read(`${root}/control/harness.mjs`)];
  return {
    checker: checker.every(Boolean) ? digest(Buffer.concat(checker)) : null,
    contract: contract && digest(contract),
    publicCases: publicCases && digest(publicCases),
    holdout: holdout && digest(holdout),
    oracle: publicCases && holdout ? digest(Buffer.concat([publicCases, holdout])) : null,
    cases: { public: publicCases ? JSON.parse(publicCases) : [], holdout: holdout ? JSON.parse(holdout) : [] },
    approvals: { requirement: json(`${root}/approvals/requirement.json`), holdout: json(`${root}/approvals/holdout.json`) }
  };
}

const ALLOWED = new Set(['node:fs', 'fs', 'node:path', 'path', 'node:crypto', 'crypto']);
const FORBIDDEN = /\bimport\s*\(|\brequire\s*\(|child_process|\beval\s*\(|\bnew\s+Function\b|process\.binding|\bpromises\b|worker_threads|\bfetch\s*\(|node:(net|http|https|dgram|dns|tls|vm)\b/;

export function staticRules(code) {
  const specifiers = [...code.matchAll(/\bfrom\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]/g)].map(m => m[1] ?? m[2]);
  return [
    ['експорт handle', /export\s+(async\s+)?function\s+handle\b|export\s*\{[^}]*\bhandle\b[^}]*\}/.test(code)],
    ['лише node:fs, node:path, node:crypto', specifiers.every(s => ALLOWED.has(s))],
    ['без мережі, процесів, eval та асинхронного fs', !FORBIDDEN.test(code)],
    ['розмір до 20 КБ', Buffer.byteLength(code) <= 20000]
  ];
}

// stopped() — файл STOP; deadlineMs — загальний ліміт перевірки.
export function evaluate(candidate, src, { stopped = () => false, deadlineMs = 120000, timeout = 5000 } = {}) {
  const started = performance.now();
  const gates = [];
  const failures = [];
  const finish = (verdict, reason = null) => ({ verdict, reason, gates, failures, release: 'WAIT_FOR_HUMAN' });
  const gate = (name, passed, total, t0) => gates.push({ name, passed, total, ms: Math.round(performance.now() - t0) });
  if (stopped()) return finish('NOT_EARNED', 'STOP');

  let t0 = performance.now();
  const req = src.approvals.requirement, hold = src.approvals.holdout;
  const approval = [
    req?.contract === src.contract && !!src.contract,
    req?.publicCases === src.publicCases && !!src.publicCases,
    hold?.holdout === src.holdout && !!src.holdout && src.cases.holdout.length > 0
  ];
  gate('approval', approval.filter(Boolean).length, approval.length, t0);
  if (!approval.every(Boolean)) return finish('NOT_EARNED', ['вимогу змінено або не погоджено', 'публічні кейси змінено або не погоджено', 'приховані кейси змінено або не погоджено'].filter((_, i) => !approval[i]).join('; '));

  t0 = performance.now();
  const code = read(candidate);
  const rules = code ? staticRules(code.toString('utf8')) : [];
  gate('static', rules.filter(([, ok]) => ok).length, 4, t0);
  if (!code || rules.some(([, ok]) => !ok)) {
    failures.push(...(code ? rules.filter(([, ok]) => !ok).map(([name]) => `static: ${name}`) : ['static: файл відсутній']));
    return finish('REJECTED', 'static');
  }

  const groups = [
    ['public', src.cases.public, true],
    ['holdout', src.cases.holdout.filter(c => !c.steps.some(s => s.crash === 'each')), false],
    ['crash', src.cases.holdout.filter(c => c.steps.some(s => s.crash === 'each')), false]
  ];
  for (const [name, group, explain] of groups) {
    if (stopped()) return finish('NOT_EARNED', 'STOP');
    t0 = performance.now();
    let passed = 0;
    for (const c of group) {
      if (performance.now() - started > deadlineMs) { gate(name, null, group.length, t0); return finish('NOT_EARNED', 'ліміт часу перевірки'); }
      const r = runCase(candidate, c, { timeout });
      if (r.pass) passed++; else if (explain) failures.push(`${c.id}: ${r.reason}`);
    }
    gate(name, passed, group.length, t0);
    if (stopped()) return finish('NOT_EARNED', 'STOP');
    if (passed !== group.length) return finish('REJECTED', explain ? name : `${name}: деталі приховані`);
  }
  return finish('ACCEPTED');
}
