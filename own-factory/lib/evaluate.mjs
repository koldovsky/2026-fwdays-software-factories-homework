// The verdict comes from gate results only. Gates run in a fixed order, cheap ones first, and stop at the first failure.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { manifest, sha256 } from './digest.mjs';

const MIN_CASES = 3;

// The published oracle is what everyone can read. The private one adds the holdout, which stays outside the repository.
export function loadOracle({ controlDir, holdoutFile, label }) {
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const suites = { public: read(join(controlDir, 'public.json')), regression: read(join(controlDir, 'regression.json')) };
  const meta = join(controlDir, 'holdout.meta.json');
  if (label === 'private' && existsSync(holdoutFile) && existsSync(meta)) {
    const bytes = readFileSync(holdoutFile);
    if (sha256(bytes) === read(meta).sha256) suites.holdout = JSON.parse(bytes);
  }
  return { label, suites, digest: sha256(JSON.stringify(suites)) };
}

export function oracleProblem({ label, suites }) {
  if (label === 'private' && !suites.holdout?.length) return 'HOLDOUT_UNAVAILABLE';
  return Object.values(suites).flat().length < MIN_CASES ? 'TOO_FEW_CASES' : null;
}

export async function evaluate({ gates, interrupt }) {
  const done = [];
  const finish = (verdict, reason) => ({ verdict, reason, gates: done, release: 'WAIT_FOR_HUMAN' });
  for (const { name, run } of gates) {
    const stop = interrupt();
    if (stop) return finish('NOT_EARNED', stop);
    const start = performance.now();
    const { passed, total, failed } = await run();
    done.push({ name, passed, total, failed, ms: Math.round(performance.now() - start) });
    if (passed === null || total === 0) return finish('NOT_EARNED', 'CHECK_INCOMPLETE');
    if (passed !== total) return finish('REJECTED', `GATE_${name.toUpperCase()}`);
  }
  const stop = interrupt();
  return stop ? finish('NOT_EARNED', stop) : finish('ACCEPTED', 'ALL_GATES_FULL');
}

const counted = (total, failed) => ({ total, passed: total - failed.length, failed: failed.sort() });

// The maker may change product code only: flat *.mjs files, a limited number, and never the protected files.
export const boundaryGate = ({ candidate, base, product, irregular }) => ({ name: 'boundary', run: async () => {
  const before = new Map(manifest(base).map(file => [file.path, file.sha256]));
  const files = manifest(candidate);
  const changed = files.filter(file => before.get(file.path) !== file.sha256).map(file => file.path);
  const missing = [product.entry, ...product.protected].filter(path => !files.some(file => file.path === path));
  const failed = new Set([...irregular, ...missing]);
  for (const path of changed) {
    if (product.protected.includes(path) || !/^[\w-]+\.mjs$/.test(path) || changed.length > product.maxChangedFiles) failed.add(path);
  }
  return counted(files.length + irregular.length + missing.length, [...failed]);
} });

// Two exact forms are allowed. Whatever remains of these words after them is a way out of the candidate folder.
const IMPORT = /^import \{[\w\s,]*\} from (['"])\.\/([\w-]+\.mjs)\1;$/gm;
const EXPORT = /\bexport\s+(?:(?:async\s+)?function|const|let|class)\b|\bexport\s*\{[\w\s,]*\};/g;
const WAY_OUT = /\b(?:import|export|process|require|globalThis|getBuiltinModule)\b/;

// Each product file parses, and imports only files of the candidate itself. Nothing is executed here.
// This is a cheap text check, not a boundary: the boundary for running code is the container.
export const structureGate = (candidate, protectedFiles = []) => ({ name: 'structure', run: async () => {
  const files = manifest(candidate).map(file => file.path).filter(path => path.endsWith('.mjs') && !protectedFiles.includes(path));
  const failed = files.filter(path => {
    const source = readFileSync(join(candidate, path), 'utf8');
    return [...source.matchAll(IMPORT)].some(match => !files.includes(match[2]))
      || WAY_OUT.test(source.replace(IMPORT, '').replace(EXPORT, ''))
      || spawnSync(process.execPath, ['--check', join(candidate, path)], { stdio: 'ignore' }).status !== 0;
  });
  return counted(files.length, failed);
} });

// `runner` takes inputs and gives answers or null. Expected values never leave this process.
export const caseGates = (suites, runner) => Object.entries(suites).map(([name, cases]) => ({ name, run: async () => {
  const answers = cases.length ? await runner(cases.map(item => item.input)) : null;
  if (!Array.isArray(answers) || answers.length !== cases.length) return { passed: null, total: cases.length, failed: [] };
  const wrong = cases.filter((item, index) => !isDeepStrictEqual(answers[index], item.expected));
  // A failed holdout case is named by its requirement: a case ID would point at one private case.
  const failed = name === 'holdout' ? [...new Set(wrong.map(item => item.req))] : wrong.map(item => item.id);
  return { passed: cases.length - wrong.length, total: cases.length, failed: failed.sort() };
} }));
