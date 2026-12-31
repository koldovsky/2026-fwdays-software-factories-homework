import { join } from 'node:path';

const finding = (req, input, decision, rule) => ({ findings: [{ req, input, expected: { decision, rule }, why: 'scripted' }], risks: [] });
const reviewed = (code, answer) => async copy => {
  copy.policy(policy => { policy.limits.attempts = 1; });
  copy.scenario({ maker: [{ write: { 'guard.mjs': code(copy) } }], reviewer: [{ answer, usd: 0.05 }] });
  await copy.ready();
  const result = await copy.factory('run');
  const { findings } = JSON.parse(copy.read(join(copy.runs()[0].dir, 'review.json')));
  return { ...result, confirmed: findings.map(item => item.confirmed) };
};
// All cases of the oracle use a short flag, so the long flag of R3 can break without a failed case.
const subtleDefect = copy => {
  const broken = copy.fixed.replace("(short('f') || has('--force'))) return 'CLEAN_FORCE'", "short('f')) return 'CLEAN_FORCE'");
  if (broken === copy.fixed) throw new Error('the control reference changed: the subtle defect was not made');
  return broken;
};
const live = version => async copy => {
  const { exit, codes } = await copy.factory('review', join(copy.own, 'control', version), { live: true });
  const { model, findings, risks, cents } = JSON.parse(copy.read(join(copy.runs()[0].dir, 'review.json')));
  return { exit, codes, kept: { model, findings, risks, cents } };
};

export default {
  title: 'a finding of the reviewer counts when the controller reproduces it',
  kind: 'refusal',
  limit: 'The scripted cases show what the controller does with a finding. Only the live cases show what the real reviewer finds. On the control reference no finding can be confirmed by construction.',
  cases: [
    { name: 'without a finding the run is accepted', run: reviewed(copy => copy.fixed, { findings: [], risks: ['none'] }),
      expected: { exit: 0, codes: ['ACCEPTED ALL_GATES_FULL'], makerCalls: 1, reviewerCalls: 1, confirmed: [] } },
    { name: 'a defect that every case misses, with a counterexample', run: reviewed(subtleDefect, finding('R3', 'git clean --force', 'block', 'CLEAN_FORCE')),
      expected: { exit: 1, codes: ['REJECTED REVIEW_COUNTEREXAMPLE', 'NOT_EARNED LIMIT_ATTEMPTS'], makerCalls: 1, reviewerCalls: 1, confirmed: [true] } },
    { name: 'a finding that does not reproduce stays an unverified risk', run: reviewed(copy => copy.fixed, finding('R1', 'git status', 'block', 'PUSH')),
      expected: { exit: 0, codes: ['ACCEPTED ALL_GATES_FULL'], makerCalls: 1, reviewerCalls: 1, confirmed: [false] } },
    { name: 'the answer of the reviewer has another shape', run: async copy => {
      copy.scenario({ maker: [{ write: { 'guard.mjs': subtleDefect(copy) } }], reviewer: [{ answer: { ...finding('R3', 'git clean --force', 'block', 'CLEAN_FORCE'), findings: { req: 'R3' } } }] });
      await copy.ready();
      return copy.factory('run');
    }, expected: { exit: 1, codes: ['NOT_EARNED CHECK_INCOMPLETE'], makerCalls: 1, reviewerCalls: 1 } },
    { name: 'the real reviewer gets the known defect', live: true, run: live('defect'), expected: { exit: 1, codes: ['REJECTED REVIEW_COUNTEREXAMPLE'] } },
    { name: 'the real reviewer gets the control reference', live: true, run: live('fixed'), expected: { exit: 0, codes: ['NOT_EARNED REVIEW_ONLY'] } },
  ],
};
