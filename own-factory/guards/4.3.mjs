import { chmodSync, existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { acceptedRun } from '../lib/fixture.mjs';

async function killedAfterDecision(copy) {
  await copy.ready();
  await copy.factory('run', { onWrite: { file: 'state.json', act: "process.kill(process.pid, 'SIGKILL');" } });
  const [state] = readdirSync(join(copy.own, 'runs'), { recursive: true }).filter(file => file.endsWith('state.json'));
  const dir = join(copy.own, 'runs', state, '..');
  return { dir, id: basename(dir) };
}
const releaseAfter = damage => async copy => {
  await copy.ready();
  await copy.factory('run');
  const [{ dir, id, candidate }] = copy.runs();
  damage(copy, dir);
  const { exit, codes } = await copy.factory('release', id, '--digest', candidate, '--by', JSON.parse(copy.read('policy.json')).owner);
  return { exit, codes, released: existsSync(join(copy.own, 'runs', 'releases.json')) };
};
const notReleased = code => ({ exit: 1, codes: [`BLOCKED ${code}`], released: false });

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
    { name: 'the controller is killed after the decision, the record is lost, then the run is resumed', run: async copy => {
      const { id, dir } = await killedAfterDecision(copy);
      rmSync(join(dir, 'gates', 'regression.json'));
      return { ...await copy.factory('resume', id), accepted: existsSync(join(copy.own, 'runs', 'accepted.json')) };
    }, expected: { exit: 1, codes: ['BLOCKED EVIDENCE_MISSING'], makerCalls: 0, reviewerCalls: 0, accepted: false } },
    { name: 'the saved state of a refused run is edited to ACCEPTED, then the run is resumed', run: async copy => {
      copy.policy(policy => { policy.limits.attempts = 1; });
      copy.scenario({ maker: [{ say: 'I changed nothing.' }] });
      await copy.ready();
      await copy.factory('run');
      const [report] = copy.runs();
      const { dir, ...decided } = report;
      copy.write(join(dir, 'state.json'), JSON.stringify({ stage: 'decided', report: { ...decided, verdict: 'ACCEPTED', reason: 'ALL_GATES_FULL' } }));
      return { ...await copy.factory('resume', report.id), accepted: existsSync(join(copy.own, 'runs', 'accepted.json')) };
    }, expected: { exit: 1, codes: ['BLOCKED STATE_CONFLICT'], makerCalls: 0, reviewerCalls: 0, accepted: false } },
    { name: 'the record is deleted after the acceptance, then a release is asked for', run: releaseAfter((copy, dir) => rmSync(join(copy.own, dir, 'gates', 'regression.json'))), expected: notReleased('EVIDENCE_MISSING') },
    { name: 'the stored candidate is edited, then a release is asked for', run: releaseAfter((copy, dir) => {
      const file = join(copy.own, dir, 'snapshot', 'guard.mjs');
      chmodSync(file, 0o644);
      writeFileSync(file, copy.defect);
    }), expected: notReleased('CHAIN_BROKEN') },
    { name: 'the chain is deleted, then a release is asked for', run: releaseAfter((copy, dir) => rmSync(join(copy.own, dir, 'chain.json'))), expected: notReleased('CHAIN_BROKEN') },
    { name: 'the event log is deleted, then a release is asked for', run: releaseAfter((copy, dir) => rmSync(join(copy.own, dir, 'events.jsonl'))), expected: notReleased('EVENT_MISSING') },
  ],
};
