import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { acceptedRun } from '../lib/fixture.mjs';

const changed = (change, by) => async copy => {
  await copy.ready(by);
  change(copy);
  copy.commit();
  const result = await copy.factory('run');
  return { ...result, ownerNamed: copy.out.includes(`needs the approval of ${JSON.parse(copy.read('policy.json')).owner}`) };
};
const refused = { exit: 1, codes: ['BLOCKED RULES_NOT_APPROVED'], makerCalls: 0, reviewerCalls: 0, ownerNamed: true };

export default {
  title: 'a changed rule, CI file or dependency list needs a new approval of its owner',
  kind: 'refusal',
  limit: 'The approval covers the state of all rule files as one digest, so any small change needs a new approval of everything.',
  cases: [
    acceptedRun,
    { name: 'the policy allows more money after the approval', run: changed(copy => copy.policy(policy => { policy.limits.runCents = 5000; })), expected: refused },
    { name: 'a dependency is added after the approval', run: changed(copy => writeFileSync(join(copy.repo, 'package.json'), JSON.stringify({ type: 'module', dependencies: { leftpad: '1.0.0' } }))), expected: refused },
    { name: 'a CI workflow is changed after the approval', run: changed(copy => writeFileSync(join(copy.repo, '.github', 'workflows', 'new.yml'), 'on: push\n')), expected: refused },
    { name: 'the rules were approved by a person who does not own them', run: changed(() => {}, 'Somebody Else'), expected: refused },
  ],
};
