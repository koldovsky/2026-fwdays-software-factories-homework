// Усе, що стосується замовлення: контракт, вимога, приклади та їхні хеші.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { parseContract } from './contract.mjs';
import { digest, hashTree, readTree } from './hash.mjs';

function loadCases(path) {
  const cases = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(cases) || !cases.length || !cases.every(x => x && typeof x.name === 'string' && 'input' in x && 'expected' in x))
    throw new Error(`Некоректні або порожні приклади: ${path}`);
  return cases;
}

export function loadContext(dir) {
  const root = resolve(dir, '..');
  const contractText = readFileSync(join(dir, 'contract.json'), 'utf8');
  const contract = parseContract(contractText);
  const order = JSON.parse(readFileSync(join(dir, 'order/order.json'), 'utf8'));
  const change = join(root, 'openspec/changes', order.change);
  const requirement = new Map([
    ['proposal.md', readFileSync(join(change, 'proposal.md'))],
    ...[...readTree(join(change, 'specs'))].map(([path, bytes]) => [`specs/${path}`, bytes])
  ]);
  const publicText = readFileSync(join(dir, order.public));
  const base = readTree(join(dir, 'order/workspace'));
  const engine = new Map(readdirSync(import.meta.dirname).filter(x => x.endsWith('.mjs') && !x.endsWith('.test.mjs') && x !== 'fixture.mjs')
    .map(name => [name, readFileSync(join(import.meta.dirname, name))]));
  return {
    dir, root, contract, order, base, requirement,
    runs: join(dir, 'runs'), evidence: join(dir, 'evidence'),
    publicCases: loadCases(join(dir, order.public)),
    hiddenCases: loadCases(join(dir, order.hidden)),
    hashes: {
      requirement: hashTree(new Map([...requirement, ['order.json', JSON.stringify(order)], ['public.json', publicText],
        ...[...base].map(([path, bytes]) => [`workspace/${path}`, bytes])])),
      contract: digest(contractText),
      oracle: digest(readFileSync(join(dir, order.hidden))),
      engine: hashTree(engine)
    },
    stopped: () => existsSync(join(dir, 'STOP')),
    validateSpec() {
      const child = spawnSync('openspec', ['validate', order.change, '--type', 'change', '--strict', '--no-interactive'],
        { cwd: root, encoding: 'utf8', timeout: contract.limits.checkSeconds * 1000, env: { ...process.env, OPENSPEC_TELEMETRY: '0' } });
      if (child.error || child.status === null) return { status: 'ERROR', reason: `OpenSpec не запустився: ${child.error?.code ?? child.signal}` };
      return child.status === 0 ? { status: 'PASS' } : { status: 'FAIL', reason: 'openspec validate --strict не пройшла' };
    }
  };
}
