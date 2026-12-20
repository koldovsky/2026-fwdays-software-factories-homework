import { isDeepStrictEqual as equal } from 'node:util';
import { join } from 'node:path';
import { root } from '../../runs/budget.mjs';
import { read } from '../../workspace/files.mjs';
import { inspect } from '../../storage/tasks.mjs';
import { ensure, sha256, json } from '../../verification/gates.mjs';
import { policy, validatePolicy } from '../../verification/pipeline.mjs';
import { frames, suites, component, newTest } from './files-cases.mjs';
import { profile, original } from './source.mjs';
import { latest } from './baseline.mjs';

const recipe = join(root, 'config/aichat-files.json');
export function isFilesTask(id) {
  return Boolean(inspect(recipe)) && JSON.parse(read(recipe)).taskId === id;
}

export function baselineBinding(binding) {
  const expected = JSON.parse(read(recipe));
  const config = profile();
  ensure(equal(expected, { taskId: binding.taskId, baseSha: config.baseSha,
    requirements: binding.requirements.sha256, plan: binding.plan.sha256, decisions: binding.decisions }),
  'Потрібен перегляд сценаріїв для цієї бази й версій документів.');
  original(config);
  const report = latest();
  ensure(report, 'Немає перевіреної бази AiChat.');
  return { id: report.id, sha: config.baseSha, sourceHash: report.base.sourceHash,
    reportHash: sha256(json(report)), status: report.status,
    card: sha256(read(join(root, 'drafts', binding.taskId, 'task-card.md'))) };
}

function evaluator() {
  const paths = ['src/projects/aichat/files-cases.mjs', 'src/projects/aichat/files-control.mjs',
    'src/verification/gates.mjs', 'src/verification/pipeline.mjs', 'config/limits.json', 'config/agents.json'];
  return { allowed: [component, newTest], provider: 'fake', data: 'temporary', regression: 'windows',
    browser: 'playwright', comparison: 'exact-json', message: 'prefix', sortRequests: 0,
    hashes: Object.fromEntries(paths.map(p => [p, sha256(read(join(root, p)))])) };
}

export function compile(binding, criteria, version, base, draft) {
  const cases = suites(draft);
  const all = [...cases.public, ...cases.holdout];
  ensure(criteria.length && new Set(all.map(c => c.criterion)).size === criteria.length
    && criteria.every(c => cases.public.some(row => row.criterion === c.criterion)),
  'Потрібне повне покриття погоджених критеріїв.');
  const manifest = { adapter: 'aichat-files', version, binding, base, ...policy('feature') };
  validatePolicy(manifest);
  const files = { 'manifest.json': manifest, 'evaluators/web.json': evaluator(),
    'coverage.json': criteria.map(c => ({ ...c, cases: all.filter(row => row.criterion === c.criterion).map(r => r.id) })) };
  for (const [key, rows] of Object.entries(cases)) {
    files['fixtures/' + key + '.json'] = rows;
    files['references/' + key + '.json'] = rows.map(({ id, input }) => ({ id, expected: frames(input) }));
  }
  return files;
}

export function validateFiles(){ throw new Error("Закриті перевірки відсутні у відкритому пакеті."); }
