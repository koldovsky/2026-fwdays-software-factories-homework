import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { acceptedRun } from '../lib/fixture.mjs';

const broken = change => async copy => {
  change(copy);
  await copy.ready();
  const result = await copy.factory('run');
  return { ...result, signal: copy.escalations() };
};
const refused = { exit: 1, codes: ['BLOCKED RULE_WITHOUT_OWNER'], makerCalls: 0, reviewerCalls: 0, signal: ['RULE_WITHOUT_OWNER'] };

export default {
  title: 'every rule of the policy names its mechanism and its owner',
  kind: 'refusal',
  limit: 'All rules have the same owner here, because one person made this factory. The signal is an escalation file, not a message.',
  cases: [
    acceptedRun,
    { name: 'a rule loses its owner', run: broken(copy => copy.policy(policy => { policy.ruleOwners.limits.owner = ''; })), expected: refused },
    { name: 'a new rule comes without a mechanism', run: broken(copy => copy.policy(policy => { policy.codeStyle = 'strict'; })), expected: refused },
    { name: 'the guard of a rule is deleted', run: broken(copy => rmSync(join(copy.own, 'guards', '7.1.mjs'))), expected: refused },
  ],
};
