import test from 'node:test';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFactory } from '../lib/factory.mjs';

export const source = fileURLToPath(new URL('..', import.meta.url));
export const defect = name => join(source, `control/defects/${name}.mjs`);
export const good = join(tmpdir(), `intake-good-${process.pid}.mjs`);
writeFileSync(good, readFileSync(defect('last-only'), 'utf8').replace('.slice(-1)', ''));
test.after(() => rmSync(good, { force: true }));

export const review = (findings = []) => () => ({ ok: true, usd: 0.02, findings, risks: [] });
export const build = (...files) => { let n = 0; return ({ workspace, feedback }) => { build.feedback = feedback; copyFileSync(files[Math.min(n++, files.length - 1)], join(workspace, 'intake.mjs')); return { ok: true, usd: 0.05, text: 'done' }; }; };
export const blocked = code => error => error.code === code;

export function lab(t, agents = {}, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'intake-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['control', 'target']) cpSync(join(source, name), join(root, name), { recursive: true });
  rmSync(join(root, 'control/approval.json'), { force: true });
  mkdirSync(join(root, 'product'));
  const factory = createFactory({ root, agents: { builder: build(good), reviewer: review(), ...agents }, ...options });
  return { root, factory, approved: () => (factory.approveContract('Тест'), factory) };
}
