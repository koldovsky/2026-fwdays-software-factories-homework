import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { acceptedRun } from '../lib/fixture.mjs';

// The last commit as a plain folder: no repository, no ignored files, no private state, no chat.
function exported(copy) {
  const folder = join(copy.base, 'export');
  mkdirSync(folder);
  execFileSync('git', ['archive', '--format=tar', '-o', join(copy.base, 'head.tar'), 'HEAD'], { cwd: copy.sourceRepo });
  execFileSync('tar', ['-xf', join(copy.base, 'head.tar'), '-C', folder]);
  return join(folder, 'own-factory');
}

export default {
  title: 'the verdicts can be repeated from the committed files alone',
  kind: 'refusal',
  limit: 'The copy still needs Node.js, Git, Docker and the pinned image. The private verdict cannot be repeated without the holdout.',
  cases: [
    { name: 'the demo gives the same verdicts in an exported copy of the last commit', run: copy => copy.factory('demo', { root: exported(copy) }),
      expected: { exit: 0, codes: ['REJECTED GATE_REGRESSION', 'REJECTED GATE_REGRESSION', 'ACCEPTED ALL_GATES_FULL'], makerCalls: 0, reviewerCalls: 0 } },
    acceptedRun,
    { name: 'a run starts from files that are not committed', run: async copy => { await copy.ready(); copy.edit('target/guard.mjs', text => `${text}// not committed\n`); return copy.factory('run'); },
      expected: { exit: 1, codes: ['BLOCKED DIRTY_TREE'], makerCalls: 0, reviewerCalls: 0 } },
    { name: 'a required file is missing in the copy', run: async copy => {
      const root = exported(copy);
      rmSync(join(root, 'control', 'regression.json'));
      return { ...await copy.factory('demo', { root }), named: copy.out.includes('FILE_MISSING · control/regression.json') };
    }, expected: { exit: 1, codes: ['BLOCKED FILE_MISSING'], makerCalls: 0, reviewerCalls: 0, named: true } },
  ],
};
