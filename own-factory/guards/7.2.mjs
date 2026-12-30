import { cpSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Two released versions: the change of the maker, then the same code with one more comment.
async function twoReleases(copy) {
  const { owner } = JSON.parse(copy.read('policy.json'));
  const folder = join(copy.base, 'candidate');
  cpSync(join(copy.own, 'target'), folder, { recursive: true });
  writeFileSync(join(folder, 'guard.mjs'), `${copy.fixed}// The second version.\n`);
  await copy.ready();
  await copy.factory('run');
  await copy.factory('check', folder, '0');
  const versions = copy.runs().map(({ id, candidate }) => ({ id, candidate }));
  for (const { id, candidate } of versions) await copy.factory('release', id, '--digest', candidate, '--by', owner);
  const current = () => versions.findIndex(item => item.candidate === JSON.parse(copy.read('runs/current.json')).candidate) + 1;
  return { owner, current };
}

export default {
  title: 'the owner of the signals can bring the previous version back',
  kind: 'refusal',
  limit: 'A rehearsal in a copy. The current version is a digest in a file; nothing is deployed, and no live signal starts the rollback.',
  cases: [
    { name: 'the owner rolls back from version 2 to version 1, and the restored version is checked', run: async copy => {
      const { owner, current } = await twoReleases(copy);
      const before = current();
      const { exit, codes } = await copy.factory('rollback', '--by', owner);
      const checked = copy.out.includes('11 published cases pass');
      await copy.factory('report');
      return { before, exit, codes, checked, after: current(), report: (await copy.factory('report', '--check')).codes, again: (await copy.factory('rollback', '--by', owner)).codes };
    }, expected: { before: 2, exit: 0, codes: ['OK ROLLED_BACK'], checked: true, after: 1, report: ['OK REPORT_MATCHES'], again: ['BLOCKED NOTHING_TO_ROLL_BACK_TO'] } },
    { name: 'the previous version fails a case that was added later', run: async copy => {
      const { owner, current } = await twoReleases(copy);
      copy.edit('control/regression.json', text => JSON.stringify(JSON.parse(text).map(item => ({ ...item, expected: { decision: 'ask', rule: 'NEW' } }))));
      const { exit, codes } = await copy.factory('rollback', '--by', owner);
      return { exit, codes, after: current() };
    }, expected: { exit: 1, codes: ['BLOCKED PREVIOUS_VERSION_FAILS'], after: 2 } },
    { name: 'the controller is killed in the middle of a rollback, then the command is repeated', run: async copy => {
      const { owner, current } = await twoReleases(copy);
      await copy.factory('rollback', '--by', owner, { onWrite: { file: 'rollbacks.json', act: "process.kill(process.pid, 'SIGKILL');" } });
      const before = current();
      const { exit, codes } = await copy.factory('rollback', '--by', owner);
      await copy.factory('report');
      return { before, exit, codes, after: current(), report: (await copy.factory('report', '--check')).codes };
    }, expected: { before: 2, exit: 1, codes: ['BLOCKED UNFINISHED_STEP'], after: 1, report: ['OK REPORT_MATCHES'] } },
    { name: 'somebody else asks for the rollback', run: async copy => {
      const { current } = await twoReleases(copy);
      const { exit, codes } = await copy.factory('rollback', '--by', 'Somebody Else');
      return { exit, codes, after: current() };
    }, expected: { exit: 1, codes: ['BLOCKED NO_ROLLBACK_ROLE'], after: 2 } },
  ],
};
