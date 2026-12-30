export default {
  title: 'new work stops when too many accepted changes wait for a person',
  kind: 'refusal',
  limit: 'The queue is the list of accepted changes that can still be released. There is no command to decline one. The limit in the copy is one, so that one run fills it.',
  cases: [
    { name: 'the queue is full, then the person closes one item', run: async copy => {
      copy.policy(policy => { policy.limits.waitingForPerson = 1; });
      await copy.ready();
      const first = await copy.factory('run');
      const [{ id, candidate }] = copy.runs();
      const second = await copy.factory('run');
      await copy.factory('release', id, '--digest', candidate, '--by', JSON.parse(copy.read('policy.json')).owner);
      const third = await copy.factory('run');
      return { first: first.codes, second, third: third.codes };
    }, expected: { first: ['ACCEPTED ALL_GATES_FULL'], second: { exit: 1, codes: ['BLOCKED QUEUE_FULL'], makerCalls: 0, reviewerCalls: 0 }, third: ['ACCEPTED ALL_GATES_FULL'] } },
    { name: 'a change that the new rules made stale does not hold its place', run: async copy => {
      copy.policy(policy => { policy.limits.waitingForPerson = 1; });
      await copy.ready();
      const first = await copy.factory('run');
      copy.policy(policy => { policy.limits.gateSeconds = 16; });
      await copy.ready();
      return { first: first.codes, ...await copy.factory('admit') };
    }, expected: { first: ['ACCEPTED ALL_GATES_FULL'], exit: 0, codes: ['OK ADMITTED'], makerCalls: 0, reviewerCalls: 0 } },
    { name: 'a candidate without a change does not hold a place', run: async copy => {
      copy.policy(policy => { policy.limits.waitingForPerson = 1; });
      copy.write('target/guard.mjs', copy.fixed);
      await copy.ready();
      const first = await copy.factory('run');
      return { first: first.codes, ...await copy.factory('admit') };
    }, expected: { first: ['ACCEPTED ALL_GATES_FULL'], exit: 0, codes: ['OK ADMITTED'], makerCalls: 0, reviewerCalls: 0 } },
  ],
};
