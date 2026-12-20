import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { directory } from '../verification/control.mjs';
import { ensure, sha256 } from '../verification/gates.mjs';
import { read } from '../workspace/files.mjs';

export const roles = ['analyst', 'architect', 'qa-before', 'developer', 'qa-after', 'reviewer'];
const inputs = ['request', 'docs', 'base', 'decisions', 'requirements', 'plan', 'public', 'feedback',
  'source', 'test-app', 'diff', 'results'];
const levels = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const integrations = ['gitAuth', 'hooks', 'projectSettings', 'globalSkills', 'mcp', 'childProcess'];
const list = (items, expected) => Array.isArray(items) && items.length === expected.length
  && expected.every(item => items.includes(item));

export function loadPolicy() {
  const dir = directory(['config', 'security']);
  const policy = {};
  for (const name of ['roles', 'risks', 'commands', 'network']) {
    policy[name] = JSON.parse(read(join(dir, name + '.json')));
  }
  const { commands, network, risks } = policy;
  const invalid = 'BLOCKED · перевірте config/security.';
  ensure(list(Object.keys(policy.roles), roles) && list(Object.keys(risks), levels), invalid);
  for (const name of roles) {
    const role = policy.roles[name];
    ensure(list(Object.keys(role), ['read', 'write']) && Array.isArray(role.read) && role.read.length
      && role.read.every(key => inputs.includes(key))
      && list(role.write, ['output/' + name, ...(name === 'developer' ? ['source'] : [])]), invalid);
  }
  const actions = new Set();
  for (const [index, level] of levels.entries()) {
    const risk = risks[level];
    ensure(risk.humanBefore === (index >= 2) && typeof risk.profile === 'string'
      && Array.isArray(risk.actions) && risk.actions.length, invalid);
    for (const key of risk.actions) {
      ensure(/^[a-z-]+$/.test(key) && !actions.has(key), invalid);
      actions.add(key);
    }
  }
  ensure(risks.LOW.actions.includes('text') && risks.MEDIUM.actions.includes('feature')
    && ['api', 'dependency', 'file-processing'].every(key => risks.HIGH.actions.includes(key))
    && risks.CRITICAL.actions.includes('permissions') && risks.CRITICAL.actions.includes('delete-data')
    && risks.CRITICAL.actions.includes('migration'), invalid);
  ensure(isDeepStrictEqual(commands.agentCommands, [])
    && isDeepStrictEqual(commands.controllerChecks, [['--check', 'search.mjs'], ['regression.mjs']])
    && list(Object.keys(commands.integrations), integrations)
    && integrations.every(key => commands.integrations[key] === false)
    && network.default === 'deny' && isDeepStrictEqual(network.allowedHosts, []), invalid);
  return { ...policy, hash: sha256(JSON.stringify(policy)) };
}

// Ресурси є іменами каналів контролера. Шлях чи команду від агента не виконуємо.
export function permits(policy, role, action, resource) {
  if (!roles.includes(role)) return false;
  const { commands, network } = policy;
  switch (action) {
    case 'read':
    case 'write': return policy.roles[role][action].includes(resource);
    case 'command': return commands.agentCommands.some(argv => isDeepStrictEqual(argv, resource));
    case 'integration': return Object.hasOwn(commands.integrations, resource) && commands.integrations[resource] === true;
    case 'connect': return network.allowedHosts.includes(resource);
    default: return false;
  }
}

export function classify(policy, action) {
  const level = levels.find(level => policy.risks[level].actions.includes(action));
  ensure(level, 'BLOCKED · невідомий ризик.');
  return { level, profile: policy.risks[level].profile, humanBefore: policy.risks[level].humanBefore };
}

// Звіт є діагностикою. Жодне значення у звіті не надає доступу до реального проєкту.
export function requireMode(mode, action, policy = loadPolicy()) {
  ensure(mode === 'training', 'BLOCKED · дозволено лише довірений навчальний режим.');
  const risk = classify(policy, action);
  ensure(!risk.humanBefore && action === 'feature'
    && ['requirements', 'plan', 'public', 'feedback', 'source'].every(key => permits(policy, 'developer', 'read', key))
    && permits(policy, 'developer', 'write', 'source'), 'BLOCKED · дія поза навчальним профілем.');
  return { policyHash: policy.hash, risk };
}

export function requireContext(context) {
  const current = requireMode(context.mode, 'feature');
  ensure(context.profile === 'search-model' && isDeepStrictEqual(context.security, current),
    'BLOCKED · політика безпеки змінилася або відсутня.');
}

export function requireCheck(argv) {
  ensure(argv[0] === process.execPath && loadPolicy().commands.controllerChecks.some(
    args => isDeepStrictEqual(args, argv.slice(1))), 'BLOCKED · непогоджена команда перевірки.');
}

export function testEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => /^(systemroot|windir|temp|tmp)$/i.test(key)));
}
