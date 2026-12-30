import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { acceptedRun } from '../lib/fixture.mjs';

const accepted = copy => JSON.parse(copy.read('runs/accepted.json'));

export default {
  title: 'a crash after the acceptance does not count it twice',
  kind: 'refusal',
  limit: 'A crash before the decision is not resumed: the attempt is lost and a new run starts. The state is a local file, not a database.',
  cases: [
    acceptedRun,
    { name: 'the controller is killed right after it has registered the acceptance, then resumed twice', run: async copy => {
      await copy.ready();
      const crashed = await copy.factory('run', { onWrite: { file: 'accepted.json', act: "process.kill(process.pid, 'SIGKILL');" } });
      const [{ run, key }] = accepted(copy);
      const series = readdirSync(join(copy.own, 'runs')).find(name => name.startsWith('gg-01'));
      const reportBefore = existsSync(join(copy.own, 'runs', series, run, 'report.json'));
      const resumed = await copy.factory('resume', run);
      const again = await copy.factory('resume', run);
      return { crashed: crashed.exit, reportBefore, resumed, again: again.codes, records: accepted(copy).filter(item => item.key === key).length, trace: (await copy.factory('trace', run)).codes };
    }, expected: { crashed: 'SIGKILL', reportBefore: false, resumed: { exit: 0, codes: ['ACCEPTED ALL_GATES_FULL'], makerCalls: 0, reviewerCalls: 0 },
      again: ['OK ALREADY_DONE'], records: 1, trace: ['OK CHAIN_COMPLETE'] } },
  ],
};
