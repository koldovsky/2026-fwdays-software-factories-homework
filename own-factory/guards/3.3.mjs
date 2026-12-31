import { readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { acceptedRun } from '../lib/fixture.mjs';

const isAlive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const outcome = async (copy, limits, maker, reviewer) => {
  copy.policy(policy => Object.assign(policy.limits, limits));
  copy.scenario({ maker, ...(reviewer ? { reviewer } : {}) });
  await copy.ready();
  const result = await copy.factory('run');
  return { ...result, escalations: copy.escalations(), sessionAlive: ['maker', 'reviewer'].some(role => copy.calls(role).some(call => isAlive(call.pid))) };
};
const stopped = (codes, makerCalls, reviewerCalls = 0) => ({ exit: 1, codes, makerCalls, reviewerCalls,
  escalations: [codes.at(-1).split(' ')[1]], sessionAlive: false });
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
    { name: 'the rest of the money is less than the next attempt may cost', run: copy => outcome(copy, { runCents: 320 }, noChange),
      expected: stopped(['REJECTED GATE_REGRESSION', 'NOT_EARNED LIMIT_MONEY'], 1) },
    { name: 'the maker hangs longer than the time of the whole run', run: copy => outcome(copy, { runSeconds: 2 }, [{ then: 'hang' }]),
      expected: stopped(['NOT_EARNED LIMIT_TIME'], 1) },
    { name: 'a maker call without a price counts as the full cap', run: copy => outcome(copy, { runCents: 400 }, [{ usd: null }]),
      expected: stopped(['REJECTED GATE_REGRESSION', 'NOT_EARNED LIMIT_MONEY'], 1) },
    { name: 'the reviewer hangs longer than its time', run: copy => outcome(copy, { reviewSeconds: 2 }, [{ write: { 'guard.mjs': copy.fixed } }], [{ then: 'hang' }]),
      expected: stopped(['NOT_EARNED CHECK_INCOMPLETE'], 1, 1) },
    { name: 'STOP appears while the reviewer works', run: copy => outcome(copy, {}, [{ write: { 'guard.mjs': copy.fixed } }], [{ write: { [join(copy.own, 'STOP')]: '' }, then: 'hang' }]),
      expected: stopped(['NOT_EARNED STOP'], 1, 1) },
    { name: 'the controller itself fails after a paid call', run: async copy => {
      copy.replace('factory.mjs', "log({ stage: 'snapshot',", "throw new Error('broken disk'); log({ stage: 'snapshot',");
      const result = await outcome(copy, {}, noChange);
      await copy.factory('report');
      return { ...result, cost: copy.out.match(/cents (\S+)/)[1], report: (await copy.factory('report', '--check')).codes };
    }, expected: { exit: 1, codes: [], makerCalls: 1, reviewerCalls: 0, escalations: ['CONTROLLER_ERROR'], sessionAlive: false, cost: 'unknown', report: ['OK REPORT_MATCHES'] } },
    { name: 'the controller is killed after a refusal, then the run is resumed', run: async copy => {
      copy.scenario({ maker: noChange });
      await copy.ready();
      await copy.factory('run', { onWrite: { file: 'state.json', act: "process.kill(process.pid, 'SIGKILL');" } });
      const [state] = readdirSync(join(copy.own, 'runs'), { recursive: true }).filter(file => file.endsWith('state.json'));
      return { ...await copy.factory('resume', basename(join(state, '..'))), escalations: copy.escalations() };
    }, expected: { exit: 1, codes: ['REJECTED GATE_REGRESSION'], makerCalls: 0, reviewerCalls: 0, escalations: ['GATE_REGRESSION'] } },
    { name: 'STOP appears while the maker works', run: copy => outcome(copy, {}, [{ write: { [join(copy.own, 'STOP')]: '' }, then: 'hang' }]),
      expected: stopped(['NOT_EARNED STOP'], 1) },
    { name: 'STOP is there before the start', run: async copy => { await copy.ready(); copy.write('STOP', ''); return copy.factory('run'); },
      expected: { exit: 1, codes: ['NOT_EARNED STOP'], makerCalls: 0, reviewerCalls: 0 } },
  ],
};
