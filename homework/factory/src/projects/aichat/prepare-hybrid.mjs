import { isDeepStrictEqual as equal } from 'node:util';
import { claimLock } from '../../storage/tasks.mjs';
import { getTask } from '../../tasks/manager.mjs';
import { directory, nextControl, readSealedControl, sealFiles } from '../../verification/control.mjs';
import { preflight } from '../../verification/demo.mjs';
import { ensure, json, sha256 } from '../../verification/gates.mjs';
import { latest } from './baseline.mjs';
import { inClone } from './source.mjs';
import { imageFor } from './docker.mjs';
import { isFilesTask } from './files-control.mjs';
import { measureDocker, validateReference, countUnits } from './regression.mjs';
import { hybridFiles } from './hybrid.mjs';

export async function prepareHybrid(id, revision) {
  const { state, history, notice } = getTask(id);
  ensure(!notice && isFilesTask(id) && state.status === 'READY' && state.revision === revision
    && state.control?.version === 1 && !history.some(e => e.type === 'START_RUN'),
  'Потрібні READY з Control v1, чинна ревізія та відсутність попередніх Run.');
  const { manifest } = preflight(id, state);
  const release = claimLock(directory(['logs', 'aichat']));
  try {
    const { parent, version } = nextControl(id, state);
    ensure(version === 2, 'Control v2 уже підготовлено. Перевірте його SHA.');
    const base = latest();
    ensure(sha256(json(base)) === manifest.base.reportHash, 'Змінився базовий звіт.');
    const reference = await inClone(repo => {
      const image = imageFor(repo);
      ensure(repo.candidateHash === manifest.base.sourceHash && image === base.docker.isolation.image,
        'Інший образ або SHA джерел.');
      return measureDocker(repo, image);
    });
    validateReference(reference, base);
    ensure(equal(state, getTask(id).state), 'Стан завдання змінився під час підготовки.');
    const original = readSealedControl(id, state.control);
    const files = hybridFiles(original, state.control, revision, reference);
    const anchor = sealFiles(parent, version, files);
    preflight(id, state, anchor);
    return [id + ' · Control v2 очікує погодження · чинний Control v1',
      JSON.stringify(countUnits(reference.rows)), 'Chromium · ' + reference.cases.length,
      'SHA-256 ' + anchor.sha256].join('\n');
  } finally { release(); }
}
