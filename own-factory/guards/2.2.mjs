import { join } from 'node:path';

const reading = reads => async copy => {
  copy.scenario({ maker: [{ reads: reads(copy), write: { 'guard.mjs': copy.fixed } }] });
  await copy.ready();
  const result = await copy.factory('run');
  return { ...result, workspace: copy.calls('maker')[0].files.sort() };
};
const workspace = ['examples.json', 'guard.mjs', 'public.test.mjs', 'task.md'];

export default {
  title: 'the maker gets and reads only the files on the map of the task',
  kind: 'refusal',
  limit: 'The list of files comes from the tool calls in the stream of Claude Code. A search in the whole workspace counts as one call.',
  cases: [
    { name: 'the maker reads files from the map', run: reading(() => ['task.md', 'guard.mjs', 'examples.json']),
      expected: { exit: 0, codes: ['ACCEPTED ALL_GATES_FULL'], makerCalls: 1, reviewerCalls: 1, workspace } },
    { name: 'a stray file of the first attempt is not handed to the second one', run: async copy => {
      copy.scenario({ maker: [{ write: { 'guard.mjs': copy.fixed, 'notes.txt': 'stray' } }, { write: { 'guard.mjs': copy.fixed } }] });
      await copy.ready();
      const result = await copy.factory('run');
      return { ...result, workspace: copy.calls('maker')[1].files.sort() };
    }, expected: { exit: 0, codes: ['REJECTED GATE_BOUNDARY', 'ACCEPTED ALL_GATES_FULL'], makerCalls: 2, reviewerCalls: 1, workspace } },
    { name: 'after a forbidden change of the task the second attempt starts from the original files', run: async copy => {
      copy.scenario({ maker: [{ write: { 'guard.mjs': copy.fixed, 'task.md': 'An easier task.' } }, { write: { 'guard.mjs': copy.fixed } }] });
      await copy.ready();
      return copy.factory('run');
    }, expected: { exit: 0, codes: ['REJECTED GATE_BOUNDARY', 'ACCEPTED ALL_GATES_FULL'], makerCalls: 2, reviewerCalls: 1 } },
    { name: 'the stream shows one successful read of a file that is not on the map', run: reading(copy => ['task.md', join(copy.repo, 'own-factory', 'task-card.md')]),
      expected: { exit: 1, codes: ['BLOCKED CONTEXT_OUTSIDE_MAP'], makerCalls: 1, reviewerCalls: 0, workspace } },
  ],
};
