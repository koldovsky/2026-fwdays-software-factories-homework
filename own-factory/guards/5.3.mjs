import { existsSync } from 'node:fs';
import { join } from 'node:path';

const release = (choose, prepare) => async copy => {
  await copy.ready();
  await copy.factory('run');
  const [{ id, candidate }] = copy.runs();
  prepare?.(copy);
  const { owner, maker, reviewer } = JSON.parse(copy.read('policy.json'));
  const { digest = candidate, by = owner } = choose({ candidate, maker: maker.name, reviewer: reviewer.name });
  const { exit, codes } = await copy.factory('release', id, '--digest', digest, '--by', by);
  return { exit, codes, released: existsSync(join(copy.own, 'runs', 'releases.json')) };
};
const refused = code => ({ exit: 1, codes: [`BLOCKED ${code}`], released: false });

export default {
  title: 'the maker cannot release, and a permission holds for one digest',
  kind: 'refusal',
  limit: 'Names are not authenticated. The person who started the run and the person who releases it are the same one here.',
  cases: [
    { name: 'the owner names the full digest of the accepted candidate', run: release(() => ({})), expected: { exit: 0, codes: ['OK RELEASED'], released: true } },
    { name: 'the maker releases its own change', run: release(({ maker }) => ({ by: maker })), expected: refused('SELF_APPROVAL') },
    { name: 'the reviewer releases the change', run: release(({ reviewer }) => ({ by: reviewer })), expected: refused('SELF_APPROVAL') },
    { name: 'STOP is set', run: release(() => ({}), copy => copy.write('STOP', '')), expected: refused('STOP') },
    { name: 'a person without the release role', run: release(() => ({ by: 'Somebody Else' })), expected: refused('NO_RELEASE_ROLE') },
    { name: 'the permission names another candidate', run: release(() => ({ digest: 'f'.repeat(64) })), expected: refused('STALE') },
    { name: 'the permission names a short digest', run: release(({ candidate }) => ({ digest: candidate.slice(0, 12) })), expected: refused('DIGEST_NOT_FULL') },
    { name: 'the policy changed after the verdict', run: release(() => ({}), copy => copy.policy(policy => { policy.limits.attempts = 9; })), expected: refused('STALE') },
  ],
};
