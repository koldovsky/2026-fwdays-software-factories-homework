import { acceptedRun } from '../lib/fixture.mjs';

export default {
  title: 'full values are compared before any model gives an opinion',
  kind: 'refusal',
  limit: 'The comparison is exact for the cases of the oracle. It says nothing about inputs outside it.',
  cases: [
    acceptedRun,
    { name: 'the decision is right, the name of the rule is wrong', run: async copy => {
      copy.policy(policy => { policy.limits.attempts = 1; });
      copy.scenario({ maker: [{ write: { 'guard.mjs': copy.fixed.replace("return 'RESET_HARD'", "return 'RESET'") } }] });
      await copy.ready();
      const result = await copy.factory('run');
      const { passed, total, failed } = copy.runs()[0].gates.at(-1);
      return { ...result, passed, total, failed };
    }, expected: { exit: 1, codes: ['REJECTED GATE_PUBLIC', 'NOT_EARNED LIMIT_ATTEMPTS'], makerCalls: 1, reviewerCalls: 0, passed: 8, total: 9, failed: ['P2'] } },
  ],
};
