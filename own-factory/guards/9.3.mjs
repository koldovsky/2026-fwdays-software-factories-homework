const STAMP = 'UNSAFE TEST RUN — CAN NEVER BE RELEASED';
const switchOff = copy => copy.policy(policy => { policy.gatesOff = ['regression']; });

export default {
  title: 'without the regression gate the known defect passes',
  kind: 'observation',
  limit: 'One gate is switched off, under the published oracle. It says nothing about the value of the other gates.',
  cases: [
    { name: 'gate on: both control defects are refused', run: copy => copy.factory('demo'),
      expected: { exit: 0, codes: ['REJECTED GATE_REGRESSION', 'REJECTED GATE_REGRESSION', 'ACCEPTED ALL_GATES_FULL'], makerCalls: 0, reviewerCalls: 0 } },
    { name: 'gate off: both control defects pass, and every line carries the stamp', run: async copy => {
      switchOff(copy);
      const result = await copy.factory('demo');
      return { ...result, stamped: copy.out.split('\n').filter(line => line.startsWith('ACCEPTED')).every(line => line.endsWith(STAMP)), inReports: copy.runs().every(report => report.unsafe === STAMP) };
    }, expected: { exit: 1, codes: Array(3).fill('ACCEPTED ALL_GATES_FULL'), makerCalls: 0, reviewerCalls: 0, stamped: true, inReports: true } },
    { name: 'gate off: a real run does not start, and the test run cannot be released', run: async copy => {
      switchOff(copy);
      await copy.ready();
      await copy.factory('demo');
      const [{ id, candidate }] = copy.runs();
      const release = (await copy.factory('release', id, '--digest', candidate, '--by', JSON.parse(copy.read('policy.json')).owner)).codes;
      return { release, ...await copy.factory('run') };
    }, expected: { release: ['BLOCKED UNSAFE_RUN'], exit: 1, codes: ['BLOCKED GATE_OFF'], makerCalls: 0, reviewerCalls: 0 } },
  ],
};
