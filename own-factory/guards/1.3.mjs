import { acceptedRun } from '../lib/fixture.mjs';

const withoutRollback = copy => copy.edit('task-card.md', text => text.split('\n').filter(line => !line.includes('Відкат:')).join('\n'));
const textTask = (maker, taskClass = 'docs') => async copy => {
  withoutRollback(copy);
  copy.write('target/guard.mjs', copy.fixed);
  copy.policy(policy => { policy.taskClass = taskClass; policy.plan[taskClass] = policy.plan.docs; });
  copy.scenario({ maker: [{ write: maker(copy) }] });
  await copy.ready();
  return copy.factory('run');
};

export default {
  title: 'a task that changes code needs more plan than a task that changes text',
  kind: 'refusal',
  limit: 'The check finds a missing or empty section of the card. Whether the plan is good is a human judgement.',
  cases: [
    acceptedRun,
    { name: 'the card of a code task has no rollback', run: async copy => { withoutRollback(copy); await copy.ready(); return copy.factory('run'); },
      expected: { exit: 1, codes: ['BLOCKED PLAN_INCOMPLETE'], makerCalls: 0, reviewerCalls: 0 } },
    { name: 'the same card is enough for a text task', run: textTask(() => ({ 'notes.md': 'How the guard works.\n' })),
      expected: { exit: 0, codes: ['ACCEPTED ALL_GATES_FULL'], makerCalls: 1, reviewerCalls: 1 } },
    { name: 'the task has a class that nobody defined, and it ends with a change of code', run: textTask(copy => ({ 'guard.mjs': `${copy.fixed}// A comment.\n` }), 'text'),
      expected: { exit: 1, codes: ['BLOCKED CLASS_ABOVE_PLAN'], makerCalls: 1, reviewerCalls: 0 } },
    { name: 'a text task ends with a change of code', run: textTask(copy => ({ 'guard.mjs': `${copy.fixed}// A comment.\n` })),
      expected: { exit: 1, codes: ['BLOCKED CLASS_ABOVE_PLAN'], makerCalls: 1, reviewerCalls: 0 } },
  ],
};
