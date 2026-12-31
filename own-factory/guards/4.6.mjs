export default {
  title: 'the maker sees how its own version behaves, without the oracle',
  kind: 'refusal',
  limit: 'The maker sees the answers for the visible examples only, and only after a refused attempt.',
  cases: [
    { name: 'a version that prints its own list of answers does not cost the second attempt', run: async copy => {
      copy.scenario({ maker: [{ write: { 'guard.mjs': `console.log('[]'); process.exit(0);\n${copy.fixed}` } }, { write: { 'guard.mjs': copy.fixed } }] });
      await copy.ready();
      return copy.factory('run');
    }, expected: { exit: 0, codes: ['REJECTED GATE_STRUCTURE', 'ACCEPTED ALL_GATES_FULL'], makerCalls: 2, reviewerCalls: 1 } },
    { name: 'the second attempt gets the answers of the first version for the nine visible examples', run: async copy => {
      copy.scenario({ maker: [{ say: 'I changed nothing.' }, { write: { 'guard.mjs': copy.fixed } }] });
      await copy.ready();
      const result = await copy.factory('run');
      const { prompt } = copy.calls('maker')[1];
      const saved = JSON.parse(copy.read('control/regression.json')).map(item => item.input);
      return { ...result, answers: prompt.split('\n').filter(line => /^P\d+ ".*" → \{"decision":/.test(line)).length,
        savedCase: saved.some(input => prompt.includes(input)), privateCase: copy.cases.some(item => prompt.includes(item.input)) };
    }, expected: { exit: 0, codes: ['REJECTED GATE_REGRESSION', 'ACCEPTED ALL_GATES_FULL'], makerCalls: 2, reviewerCalls: 1, answers: 9, savedCase: false, privateCase: false } },
    { name: 'the output of the product holds a private case', run: async copy => {
      const { input } = copy.cases[2];
      // The value is put together at run time, so it is only in the output, not in a file.
      copy.scenario({ maker: [{ write: { 'guard.mjs': `const parts = ${JSON.stringify([input.slice(0, 9), input.slice(9)])};\nexport const decide = () => ({ decision: 'ask', rule: parts.join('') });\n` } }] });
      await copy.ready();
      return copy.factory('run');
    }, expected: { exit: 1, codes: ['REJECTED GATE_PUBLIC', 'BLOCKED HOLDOUT_LEAK'], makerCalls: 1, reviewerCalls: 0 } },
  ],
};
