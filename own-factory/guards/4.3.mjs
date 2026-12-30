import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { acceptedRun } from '../lib/fixture.mjs';

export default {
  title: 'no acceptance and no release without the record of every gate',
  kind: 'refusal',
  limit: 'The check finds a lost or foreign record. Someone who rewrites all records together can still forge them.',
  cases: [
    acceptedRun,
    { name: 'the record of the regression gate is lost while the later gates run', run: async copy => {
      await copy.ready();
      return copy.factory('run', { onWrite: { file: 'gates/holdout.json', act: "fs.rmSync(String(file).replace('holdout.json', 'regression.json'));" } });
    }, expected: { exit: 1, codes: ['NOT_EARNED EVIDENCE_MISSING'], makerCalls: 1, reviewerCalls: 1 } },
    { name: 'the record is deleted after the acceptance, then a release is asked for', run: async copy => {
      await copy.ready();
      await copy.factory('run');
      const [{ dir, id, candidate }] = copy.runs();
      rmSync(join(copy.own, dir, 'gates', 'regression.json'));
      const result = await copy.factory('release', id, '--digest', candidate, '--by', JSON.parse(copy.read('policy.json')).owner);
      return { ...result, released: existsSync(join(copy.own, 'runs', 'releases.json')) };
    }, expected: { exit: 1, codes: ['BLOCKED EVIDENCE_MISSING'], makerCalls: 0, reviewerCalls: 0, released: false } },
  ],
};
