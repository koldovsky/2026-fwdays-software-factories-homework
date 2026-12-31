import { acceptedRun } from '../lib/fixture.mjs';

const refused = { exit: 1, codes: ['BLOCKED NO_CHECK_FOR_REQUIREMENT'], makerCalls: 0, reviewerCalls: 0, named: true };
const without = (requirement, remove) => async copy => {
  remove(copy);
  await copy.ready();
  const result = await copy.factory('run');
  return { ...result, named: copy.out.includes(`NO_CHECK_FOR_REQUIREMENT · ${requirement} ·`) };
};

export default {
  title: 'no requirement without a visible case and a case that the maker does not see',
  kind: 'refusal',
  limit: 'The check counts cases for each requirement. Whether a case is a good test of the requirement is a human judgement.',
  cases: [
    acceptedRun,
    { name: 'the requirements are written in another list style and one has no private case', expected: refused, run: without('R3', copy => {
      copy.edit('target/task.md', text => text.replace(/^- R/gm, '* R'));
      copy.holdout(copy.cases.filter(item => item.req !== 'R3'));
    }) },
    { name: 'the private case of R3 is removed', expected: refused, run: without('R3', copy => copy.holdout(copy.cases.filter(item => item.req !== 'R3'))) },
    { name: 'the public case of R6 is removed', expected: refused, run: without('R6', copy =>
      copy.write('control/public.json', JSON.stringify(JSON.parse(copy.read('control/public.json')).filter(item => item.req !== 'R6')))) },
  ],
};
