// Рішення людини, прив'язані до хешів. Підпису немає: це обмеження навчального стенда.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const file = ctx => join(ctx.evidence, 'approvals.json');
const list = ctx => existsSync(file(ctx)) ? JSON.parse(readFileSync(file(ctx), 'utf8')) : [];
const BOUND = ['requirement', 'contract', 'oracle'];
const bound = ctx => Object.fromEntries(BOUND.map(key => [key, ctx.hashes[key]]));
const same = (ctx, item) => BOUND.every(key => item[key] === ctx.hashes[key]);

function add(ctx, entry, by) {
  if (!by?.trim()) throw new Error('Вкажіть, хто погоджує');
  mkdirSync(ctx.evidence, { recursive: true });
  const item = { ...entry, ...bound(ctx), by: by.trim(), at: new Date().toISOString() };
  writeFileSync(file(ctx), JSON.stringify([...list(ctx), item], null, 2) + '\n');
  return item;
}

export const requirementApproved = ctx => list(ctx).some(x => x.kind === 'requirement' && same(ctx, x));
export const approveRequirement = (ctx, by) => add(ctx, { kind: 'requirement' }, by);

export function candidateApproval(ctx, candidate) {
  const items = list(ctx).filter(x => x.kind === 'candidate');
  if (items.some(x => x.candidate === candidate && same(ctx, x))) return 'valid';
  return items.length ? 'stale' : 'none';
}
export function approveCandidate(ctx, candidate, by) {
  const waiting = existsSync(ctx.runs) && readdirSync(ctx.runs).some(id => {
    const path = join(ctx.runs, id, 'report.json');
    if (!existsSync(path)) return false;
    const report = JSON.parse(readFileSync(path, 'utf8'));
    return report.candidate === candidate && same(ctx, report) && report.checks.at(-1)?.type === 'approval' && report.verdict !== 'ACCEPTED';
  });
  if (!waiting) throw new Error('Цей кандидат не чекає рішення людини за поточними вимогою й контрактом');
  return add(ctx, { kind: 'candidate', candidate }, by);
}
