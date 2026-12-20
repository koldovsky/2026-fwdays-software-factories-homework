import { parseArgs } from 'node:util';
import { ensure } from '../verification/gates.mjs';
import { resultSummary, accept, defect, integrate } from '../integration/service.mjs';
import { runsCli } from './runs.mjs';

function flags(args, names) {
  const { tokens, values } = parseArgs({ args, tokens: true,
    options: Object.fromEntries(names.map(name => [name, { type: 'string' }])) });
  ensure(tokens.length === names.length && names.every(k => values[k]), 'Потрібні параметри --' + names.join(' --'));
  return values;
}

export function integrationCli([group, action, id, ...args]) {
  if (group === 'integration' && action === 'publish' && args.length === 1 && args[0] === '--dry-run') {
    return import('../integration/preview.mjs').then(module => module.preview(id));
  }
  if (group === 'approve') return accept(id, flags(args, ['revision', 'sha256', 'evidence']));
  if (group === 'task' && action === 'defect') {
    return defect(id, flags(args, ['revision', 'reason'])) ?? runsCli(['run', 'start', id, '--foreground']);
  }
  ensure(!args.length, 'Зайві параметри.');
  if (group === 'integration' && ['archive','cleanup'].includes(action)) {
    return import('../integration/completion.mjs').then(module => module.finish(id,action));
  }
  return group === 'task' ? resultSummary(id) : integrate(id, action);
}
