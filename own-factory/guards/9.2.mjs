import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const added = (input, decision, rule) => async copy => {
  const file = join(copy.base, 'case.json');
  writeFileSync(file, JSON.stringify({ id: 'G3', req: 'R2', input, expected: { decision, rule } }));
  const { exit, codes } = await copy.factory('add-case', file);
  return { exit, codes, cases: JSON.parse(copy.read('control/regression.json')).length };
};

export default {
  title: 'a repeated defect becomes a regression case that is shown to catch it',
  kind: 'refusal',
  limit: 'The case is measured against the control versions of this repository, not against every possible defect.',
  cases: [
    { name: 'the case fails on a control defect and passes on the reference', run: added('git reset HEAD~2 --hard', 'block', 'RESET_HARD'),
      expected: { exit: 0, codes: ['OK CASE_ADDED'], cases: 3 } },
    { name: 'the case passes on every control defect', run: added('git reset --hard HEAD~2', 'block', 'RESET_HARD'),
      expected: { exit: 1, codes: ['BLOCKED CASE_PROVES_NOTHING'], cases: 2 } },
    { name: 'the case expects what the reference does not give', run: added('git reset HEAD~2 --hard', 'allow', null),
      expected: { exit: 1, codes: ['BLOCKED CASE_FAILS_ON_REFERENCE'], cases: 2 } },
  ],
};
