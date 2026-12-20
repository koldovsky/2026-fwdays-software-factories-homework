import { readFileSync, readdirSync, writeFileSync, mkdirSync, mkdtempSync, renameSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { inspect, existingDirectory } from '../storage/tasks.mjs';
import { readDocument } from '../storage/documents.mjs';
import { ensure, json, sha256, validateGraph } from './gates.mjs';
import { searchCases } from './search/cases.mjs';
import { harness } from './search/adapter.mjs';
import { baselineBinding, isFilesTask, validateFiles } from '../projects/aichat/files-control.mjs';
import { validateHybrid } from '../projects/aichat/hybrid.mjs';
import { latest } from '../projects/aichat/baseline.mjs';

const root = resolve(import.meta.dirname, '../..');
const suites = { G4: 'public', G5: 'holdout' };
const profile = { name: 'search-model', required: ['G0', 'G4', 'G5'], optional: [], skip: {} };
const checks = [
  { id: 'G0', command: 'validate-control', dependsOn: [], timeoutMs: 5000 },
  { id: 'G4', command: 'exact', dependsOn: ['G0'], timeoutMs: 5000 },
  { id: 'G5', command: 'exact', dependsOn: ['G4'], timeoutMs: 5000 },
];

export function directory(parts, create = false) {
  let path = root;
  for (const part of parts) {
    ensure(/^[a-zA-Z0-9_-]+$/.test(part), 'Некоректна назва каталогу.');
    path = join(path, part);
    if (!inspect(path) && create) mkdirSync(path, { recursive: true });
    ensure(inspect(path)?.isDirectory(), `Немає каталогу ${part}.`);
  }
  return path;
}

export function context(id, state) {
  existingDirectory(id);
  ensure(['PREPARING_CHECKS', 'READY', 'ACCEPTANCE_REVIEW', 'IN_PROGRESS', 'NEEDS_ATTENTION',
    'ACCEPTED', 'INTEGRATING', 'COMPLETED'].includes(state.status),
    'Для перевірки потрібен Task із чинними погодженнями.');
  const { requirements, plan } = state.approvals ?? {};
  ensure(requirements && plan && !state.questions.length, 'Потрібне погодження вимог та плану.');
  const binding = { taskId: id, requirements, plan, decisions: state.documentHashes.decisions ?? null };
  for (const [kind, ref] of Object.entries({ requirements, plan })) {
    const approval = JSON.parse(readDocument(id, ref.file));
    const text = readDocument(id, kind + '.md');
    ensure(approval?.decision === 'APPROVED' && approval.taskId === id && approval.kind === kind
      && approval.version === ref.version && approval.sha256 === ref.sha256
      && text !== null && sha256(text) === ref.sha256, `Нечинне погодження ${kind}.`);
    if (kind === 'plan') ensure(isDeepStrictEqual(approval.requirements, requirements),
      'План не відповідає версії вимог.');
  }
  const requirementsText = readDocument(id, 'requirements.md');
  const criteria = [...requirementsText.matchAll(/^- (AC-\d+) \[(FR-\d+)\]/gm)]
    .map(([, criterion, requirement]) => ({ criterion, requirement }));
  ensure(criteria.length && new Set(criteria.map(c => c.criterion)).size === criteria.length,
    'Порожній або неоднозначний перелік критеріїв.');
  return { binding, criteria };
}

function evaluator() {
  return {
    comparison: 'exact-json', harnessHash: sha256(harness),
    engineHash: sha256(readFileSync(new URL('./gates.mjs', import.meta.url))),
  };
}

function buildFiles(binding, criteria, version) {
  const cases = searchCases().filter(c => criteria.some(a => a.criterion === c.criterion));
  const coverage = criteria.map(item => ({
    ...item, cases: cases.filter(c => c.criterion === item.criterion).map(c => c.id),
  }));
  const files = {
    'manifest.json': { version, binding, profile, checks },
    'coverage.json': coverage, 'evaluators/exact.json': evaluator(),
  };
  for (const [gate, name] of Object.entries(suites)) {
    const rows = cases.filter(c => c.gate === gate);
    files[`fixtures/${name}.json`] = rows.map(({ id, criterion, input }) => ({ id, criterion, input }));
    files[`references/${name}.json`] = rows.map(({ id, expected }) => ({ id, expected }));
  }
  return files;
}

/** Перевіряємо повноту й належність кожного випадку конкретному критерію. */
export function validateControl(files, binding, criteria, version) {
  const manifest = files['manifest.json'];
  ensure(manifest.version === version && isDeepStrictEqual(manifest.binding, binding),
    'Control належить іншому завданню або іншим погодженням.');
  validateGraph(manifest.checks, manifest.profile);
  ensure(isDeepStrictEqual(manifest.profile, profile) && isDeepStrictEqual(manifest.checks, checks),
    'Профіль, команди чи залежності не відповідають навчальному стенду.');
  ensure(isDeepStrictEqual(files['evaluators/exact.json'], evaluator()), 'Змінився перевіряльник.');
  const suitesByGate = {};
  const ids = new Set();
  for (const [gate, name] of Object.entries(suites)) {
    const tests = files[`fixtures/${name}.json`];
    const refs = files[`references/${name}.json`];
    ensure(Array.isArray(tests) && tests.length && Array.isArray(refs) && refs.length === tests.length,
      `Порожній або неповний набір ${gate}.`);
    suitesByGate[gate] = tests.map((item, index) => {
      const ref = refs[index];
      ensure(typeof item.id === 'string' && item.id && !ids.has(item.id)
        && criteria.some(c => c.criterion === item.criterion) && item.id === ref.id
        && Array.isArray(item.input.messages) && item.input.steps?.length
        && ref.expected?.frames?.length === item.input.steps.length, `Некоректний випадок ${gate}.`);
      ids.add(item.id);
      return { ...item, expected: ref.expected };
    });
  }
  const actual = Object.values(suitesByGate).flat();
  const coverage = criteria.map(item => {
    ensure(suitesByGate.G4.some(test => test.criterion === item.criterion),
      `Відсутня перевірка ${item.criterion}.`);
    return { ...item, cases: actual.filter(t => t.criterion === item.criterion).map(t => t.id) };
  });
  ensure(isDeepStrictEqual(coverage, files['coverage.json']), 'Порушена карта покриття.');
  return { manifest, coverage, suites: suitesByGate };
}

function snapshot(dir, prefix = '', result = {}) {
  ensure(prefix.split('/').length <= 3, 'Непередбачена глибина Control.');
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const key = prefix + name;
    const stat = inspect(path);
    if (stat.isDirectory()) {
      ensure(!prefix && ['references', 'fixtures', 'evaluators'].includes(name), 'Зайвий каталог Control.');
      snapshot(path, key + '/', result);
    } else {
      ensure(stat.isFile() && stat.nlink === 1 && name.endsWith('.json'), 'Некоректний файл Control.');
      result[key] = readFileSync(path);
    }
  }
  return result;
}

const inventory = contents => Object.fromEntries(Object.entries(contents)
  .filter(([name]) => name !== 'seal.json').map(([name, bytes]) => [name, sha256(bytes)]));

/** Відбиток seal.json передається з історії Task, поза каталогом Control. */
export function openControl(id, state, anchor = state.control) {
  const { binding, criteria } = context(id, state);
  const files = readSealedControl(id, anchor);
  const aiChat = isFilesTask(id) || files['manifest.json'].adapter === 'aichat-files';
  if (aiChat && files['manifest.json'].hybrid) {
    const original = readSealedControl(id, files['manifest.json'].hybrid.previous);
    // Після злиття main може просунутися. Зафіксована база належить погодженому Run.
    const completed = state.status === 'COMPLETED' && state.integration?.merged === true;
    const base = completed ? files['manifest.json'].base : baselineBinding(binding);
    if (completed) ensure(base.sha === state.integration.base && base.reportHash === sha256(json(latest()))
      && base.card === sha256(readFileSync(join(root,'drafts',id,'task-card.md'))),
    'Змінився зафіксований звіт бази AiChat.');
    return { ...validateHybrid(files, original, binding, criteria, base, state, anchor), anchor };
  }
  const bundle = aiChat ? validateFiles(files, binding, criteria, anchor.version, baselineBinding(binding))
    : validateControl(files, binding, criteria, anchor.version);
  return { ...bundle, anchor };
}

// Експортер звіряє також архівні версії, які вже не є поточною версією Task.
export function readSealedControl(id, anchor) {
  ensure(Number.isSafeInteger(anchor?.version) && anchor.version > 0, 'Немає зафіксованої версії Control.');
  const dir = directory(['control', id, 'v' + anchor.version]);
  const bytes = snapshot(dir);
  ensure(bytes['seal.json'] && sha256(bytes['seal.json']) === anchor.sha256,
    'Відбиток Control не збігається з еталоном Task.');
  const seal = JSON.parse(bytes['seal.json']);
  ensure(isDeepStrictEqual(inventory(bytes), seal.files), 'Змінено склад або вміст Control.');
  return Object.fromEntries(Object.entries(bytes).map(([name, data]) => [name, JSON.parse(data)]));
}

/** Додаємо тільки нову версію. Попередні каталоги ніколи не перезаписуємо. */
export function prepareControl(id, state) {
  ensure(state.status === 'PREPARING_CHECKS', 'Підготовка можлива лише у PREPARING_CHECKS.');
  const { binding, criteria } = context(id, state);
  ensure(!isFilesTask(id) && !readDocument(id, 'requirements.md').includes('AiChat main @ '),
    'Для AiChat виконайте project prepare.');
  const { parent, version } = nextControl(id, state);
  const files = buildFiles(binding, criteria, version);
  validateControl(files, binding, criteria, version);
  return sealFiles(parent, version, files);
}

export function nextControl(id, state) {
  const parent = directory(['control', id], true);
  const versions = readdirSync(parent).filter(name => /^v\d+$/.test(name)).map(name => Number(name.slice(1)));
  return { parent, version: Math.max(state.lastControlVersion ?? 0, ...versions) + 1 };
}

export function sealFiles(parent, version, files) {
  ensure(Number.isSafeInteger(version) && version > 0, 'Невідома версія.');
  const dir = mkdtempSync(join(parent, '.preparing-'));
  for (const [name, value] of Object.entries(files)) {
    ensure(/^(?:(?:evaluators|fixtures|references)\/)?[a-zA-Z0-9_-]+\.json$/.test(name), 'Некоректний файл Control.');
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, json(value), { flag: 'wx' });
  }
  const seal = json({ files: inventory(snapshot(dir)) });
  writeFileSync(join(dir, 'seal.json'), seal, { flag: 'wx', flush: true });
  renameSync(dir, join(parent, 'v' + version));
  return { version, sha256: sha256(seal) };
}
