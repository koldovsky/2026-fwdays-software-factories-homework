import { acceptedRun } from '../lib/fixture.mjs';

const changedAfterApproval = file => async copy => {
  await copy.ready();
  copy.edit(file, text => `${text}\nOne more sentence.\n`);
  copy.commit();
  return copy.factory('run');
};
const refused = { exit: 1, codes: ['BLOCKED REQUIREMENT_NOT_APPROVED'], makerCalls: 0, reviewerCalls: 0 };

export default {
  title: 'an approval holds for one exact requirement',
  kind: 'refusal',
  limit: 'The approval is a name next to a digest. The name is not authenticated.',
  cases: [
    acceptedRun,
    { name: 'a sentence is added to target/task.md after the approval', run: changedAfterApproval('target/task.md'), expected: refused },
    { name: 'a sentence is added to task-card.md after the approval', run: changedAfterApproval('task-card.md'), expected: refused },
  ],
};
