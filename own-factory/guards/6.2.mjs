import { join } from 'node:path';

const traced = change => async copy => {
  await copy.ready();
  await copy.factory('run');
  const [{ dir, candidate }] = copy.runs();
  change?.(copy, dir, candidate);
  const { exit, codes } = await copy.factory('trace', 'GG-01');
  return { exit, codes, detail: copy.out.trim().split('\n').at(-1).split(' · ')[1] };
};

export default {
  title: 'requirement, diff, tests, review and verdict are linked by task and digest',
  kind: 'refusal',
  limit: 'The chain shows that the records fit together. It does not prove who wrote them.',
  cases: [
    { name: 'the chain is found by the task ID and is complete', run: traced(), expected: { exit: 0, codes: ['OK CHAIN_COMPLETE'], detail: 'ACCEPTED ALL_GATES_FULL' } },
    { name: 'the digest in one test record is swapped', run: traced((copy, dir, candidate) => copy.edit(join(dir, 'gates', 'public.json'), text => text.replace(candidate, 'f'.repeat(64)))),
      expected: { exit: 1, codes: ['BLOCKED CHAIN_BROKEN'], detail: 'test:public' } },
    { name: 'the stored diff is edited', run: traced((copy, dir) => copy.edit(join(dir, 'diff.patch'), text => `${text}\n`)),
      expected: { exit: 1, codes: ['BLOCKED CHAIN_BROKEN'], detail: 'diff' } },
  ],
};
