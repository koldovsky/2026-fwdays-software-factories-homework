// Мале тестове замовлення: double(x). Лише для тестів рушія.
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { loadContext } from './context.mjs';

export function put(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), typeof text === 'string' ? text : JSON.stringify(text));
  }
  return dir;
}
export const GOOD = 'export const run = x => x * 2;\n';
export const BAD = 'export const run = x => x === 1 ? 2 : 0;\n';

export function fixture(tune = () => {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'factory-')));
  const contract = JSON.parse(readFileSync(new URL('../contract.json', import.meta.url), 'utf8'));
  contract.risk.high.when = ['src/run.mjs'];
  contract.risk.medium.when = ['src/**'];
  contract.risk.high.checks = ['spec', 'public', 'hidden'];
  contract.risk.medium.checks = ['spec', 'public', 'hidden'];
  tune(contract);
  put(root, {
    'openspec/changes/demo/proposal.md': 'why',
    'openspec/changes/demo/specs/demo/spec.md': 'double the number',
    'evidence-factory/contract.json': contract,
    'evidence-factory/order/order.json': { change: 'demo', entry: 'src/run.mjs', export: 'run', public: 'order/public.json', hidden: 'control/hidden.json' },
    'evidence-factory/order/public.json': [{ name: 'one', input: 1, expected: 2 }],
    'evidence-factory/control/hidden.json': [{ name: 'секретний-кейс', rule: 'DOUBLE', input: 777123, expected: 1554246 }],
    'evidence-factory/order/workspace/src/run.mjs': 'export const run = () => null;\n',
    'evidence-factory/order/workspace/docs/readme.md': 'doc'
  });
  let n = 0;
  return {
    root,
    load: () => Object.assign(loadContext(join(root, 'evidence-factory')), { validateSpec: () => ({ status: 'PASS' }) }),
    candidate: (source, extra = {}) => put(join(root, `candidate-${n++}`), { 'src/run.mjs': source, 'docs/readme.md': 'doc', ...extra })
  };
}
