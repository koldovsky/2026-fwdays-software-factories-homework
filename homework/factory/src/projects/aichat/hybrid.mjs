import { isDeepStrictEqual as equal } from 'node:util';
import { join } from 'node:path';
import { root } from '../../runs/budget.mjs';
import { read } from '../../workspace/files.mjs';
import { ensure, sha256 } from '../../verification/gates.mjs';
import { latest } from './baseline.mjs';
import { component, newTest } from './files-cases.mjs';
import { validateFiles, isFilesTask } from './files-control.mjs';
import { validateReference } from './regression.mjs';

// Виняток тільки для погодженої браузерної функції. Невідомі зміни потребують окремого перегляду.
export function route({ taskId, changed, windowsRequired, source }) {
  if (windowsRequired !== false || !isFilesTask(taskId) || !equal([...changed].sort(), [component, newTest].sort())) {
    return 'isolated-windows';
  }
  const system = /\b(?:win32|windows|powershell|cmd\.exe|process\s*\.|node:|[a-z]:\\|navigator\s*\.\s*(?:platform|userAgent))/i;
  return [component, newTest].every(path => typeof source[path] === 'string' && !system.test(source[path]))
    ? 'docker-relative' : 'isolated-windows';
}

function contract(taskId) {
  const paths = ['projects/aichat/regression.mjs', 'projects/aichat/docker.mjs', 'projects/aichat/hybrid.mjs',
    'projects/aichat/candidate.mjs', 'projects/aichat/baseline.mjs', 'runs/aichat.mjs'];
  return { profile: 'docker-relative', windowsRequired: false, fallback: 'isolated-windows',
    supplement: sha256(read(join(root, 'drafts', taskId, 'regression-v2.md'))),
    hashes: Object.fromEntries(paths.map(path => [path, sha256(read(join(root, 'src', path)))])) };
}

export function hybridFiles(original, previous, revision, reference) {
  const { ['seal.json']: seal, ...files } = original;
  const manifest = files['manifest.json'];
  ensure(previous.version === 1 && manifest.version === 1 && manifest.adapter === 'aichat-files'
    && reference.sourceHash === manifest.base.sourceHash, 'Потрібна вихідна перевірена версія Control.');
  return { ...files,
    'manifest.json': { ...manifest, version: 2, hybrid: { previous, revision, ...contract(manifest.binding.taskId) } },
    'evaluators/web.json': { ...files['evaluators/web.json'], regression: 'docker-relative' },
    'references/regression.json': reference };
}

export function validateHybrid(files, original, binding, criteria, base, state, anchor) {
  const { ['seal.json']: seal, ...data } = files;
  const { previous, revision } = data['manifest.json'].hybrid;
  const reference = data['references/regression.json'];
  ensure(anchor.version === 2 && (equal(anchor, state.control)
    || (state.status === 'READY' && equal(previous, state.control) && revision === state.revision)),
  'Невідповідна версія або ревізія Control.');
  validateFiles(original, binding, criteria, 1, base);
  validateReference(reference, latest());
  ensure(equal(data, hybridFiles(original, previous, revision, reference)),
    'Змінено правила, покриття або еталони Control v2.');
  return { manifest: data['manifest.json'], coverage: data['coverage.json'] };
}
