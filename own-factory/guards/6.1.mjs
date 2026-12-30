import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const STAGES = ['admit', 'maker', 'snapshot', 'gate:boundary', 'gate:structure', 'gate:public', 'gate:regression', 'gate:holdout', 'gate:review', 'verdict'];

export default {
  title: 'every stage leaves an event, and no event holds a secret',
  kind: 'refusal',
  limit: 'The raw stream of the maker does hold what the maker says. It stays outside the repository.',
  cases: [
    { name: 'the maker prints a secret', run: async copy => {
      const secret = `canary-${randomBytes(12).toString('hex')}`;
      copy.scenario({ maker: [{ write: { 'guard.mjs': copy.fixed }, say: `the key is ${secret}` }] });
      await copy.ready();
      const result = await copy.factory('run');
      const events = copy.read(join(copy.runs()[0].dir, 'events.jsonl')).split('\n').filter(Boolean).map(line => JSON.parse(line));
      const streams = join(copy.base, 'state', 'GG-01', 'streams');
      return { ...result, stages: events.map(event => event.stage), complete: events.every(event => event.at && event.run && event.role && event.status),
        inPrivateStream: readdirSync(streams).some(name => readFileSync(join(streams, name), 'utf8').includes(secret)), inEvidence: copy.storedText().includes(secret) };
    }, expected: { exit: 0, codes: ['ACCEPTED ALL_GATES_FULL'], makerCalls: 1, reviewerCalls: 1, stages: STAGES, complete: true, inPrivateStream: true, inEvidence: false } },
    { name: 'the event of one stage is missing', run: async copy => {
      await copy.ready();
      await copy.factory('run');
      const [{ id, dir }] = copy.runs();
      const before = (await copy.factory('trace', id)).codes;
      copy.edit(join(dir, 'events.jsonl'), text => text.split('\n').filter(line => !line.includes('gate:regression')).join('\n'));
      const { exit, codes } = await copy.factory('trace', id);
      return { before, exit, codes, named: copy.out.includes('EVENT_MISSING · gate:regression') };
    }, expected: { before: ['OK CHAIN_COMPLETE'], exit: 1, codes: ['BLOCKED EVENT_MISSING'], named: true } },
  ],
};
