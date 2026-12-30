import { join } from 'node:path';
import { acceptedRun } from '../lib/fixture.mjs';

const isAlive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const outcome = async (copy, limits, maker) => {
  copy.policy(policy => Object.assign(policy.limits, limits));
  if (maker) copy.scenario({ maker });
  await copy.ready();
  const result = await copy.factory('run');
  return { ...result, escalations: copy.escalations(), makerAlive: copy.calls('maker').some(call => isAlive(call.pid)) };
};
const stopped = (codes, makerCalls) => ({ exit: 1, codes, makerCalls, reviewerCalls: 0,
  escalations: [codes.at(-1).split(' ')[1]], makerAlive: false });
const noChange = [{ say: 'I changed nothing.' }];

export default {
  title: 'attempts, time, money and STOP end the run and call a person',
  kind: 'refusal',
  limit: 'The scripted maker stands in for Claude Code. The money cap inside one call is enforced by Claude Code itself.',
  cases: [
    acceptedRun,
    { name: 'two attempts are used up', run: copy => outcome(copy, {}, noChange),
      expected: stopped(['REJECTED GATE_REGRESSION', 'REJECTED GATE_REGRESSION', 'NOT_EARNED LIMIT_ATTEMPTS'], 2) },
    { name: 'the maker hangs longer than the time of one attempt', run: copy => outcome(copy, { attemptSeconds: 2 }, [{ then: 'hang' }]),
      expected: stopped(['NOT_EARNED LIMIT_TIME'], 1) },
    { name: 'the rest of the money is less than the next attempt may cost', run: copy => outcome(copy, { runCents: 280 }, noChange),
      expected: stopped(['REJECTED GATE_REGRESSION', 'NOT_EARNED LIMIT_MONEY'], 1) },
    { name: 'STOP appears while the maker works', run: copy => outcome(copy, {}, [{ write: { [join(copy.own, 'STOP')]: '' }, then: 'hang' }]),
      expected: stopped(['NOT_EARNED STOP'], 1) },
    { name: 'STOP is there before the start', run: async copy => { await copy.ready(); copy.write('STOP', ''); return copy.factory('run'); },
      expected: { exit: 1, codes: ['NOT_EARNED STOP'], makerCalls: 0, reviewerCalls: 0 } },
  ],
};
