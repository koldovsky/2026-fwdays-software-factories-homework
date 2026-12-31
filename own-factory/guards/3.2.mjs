const gatesAfter = maker => async copy => {
  copy.policy(policy => { policy.limits.attempts = 1; });
  copy.scenario({ maker: [maker(copy)] });
  await copy.ready();
  const result = await copy.factory('run');
  return { ...result, gates: copy.runs()[0].gates.map(gate => gate.name) };
};

export default {
  title: 'cheap checks run first, the paid reviewer last',
  kind: 'refusal',
  limit: 'The order is fixed in lib/evaluate.mjs. The price of the local checks is counted as zero.',
  cases: [
    { name: 'without the fault all six gates run, the reviewer last', run: gatesAfter(copy => ({ write: { 'guard.mjs': copy.fixed } })),
      expected: { exit: 0, codes: ['ACCEPTED ALL_GATES_FULL'], makerCalls: 1, reviewerCalls: 1, gates: ['boundary', 'structure', 'public', 'regression', 'holdout', 'review'] } },
    { name: 'the candidate has a syntax error', run: gatesAfter(copy => ({ write: { 'guard.mjs': copy.fixed.replace('export function decide(command) {', 'export function decide(command {') } })),
      expected: { exit: 1, codes: ['REJECTED GATE_STRUCTURE', 'NOT_EARNED LIMIT_ATTEMPTS'], makerCalls: 1, reviewerCalls: 0, gates: ['boundary', 'structure'] } },
  ],
};
