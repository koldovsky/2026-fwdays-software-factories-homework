// Evidence: written once, tied to the candidate by its digest, checked for private data before it is committed.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { digestOf, irregularFiles, manifest, manifestDigest } from './digest.mjs';

export const newId = () => `${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}-${randomBytes(4).toString('hex')}`;

export function writeOnce(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}

export function copyFiles(from, to, paths, mode = 0o644) {
  for (const path of paths) {
    mkdirSync(dirname(join(to, path)), { recursive: true });
    writeFileSync(join(to, path), readFileSync(join(from, path)), { flag: 'wx', mode });
  }
}

// The candidate is judged from this copy, never from the folder where it was made. A file that `mayStore` refuses is only
// named: the evidence is public, and such a file can hold anything.
export function takeSnapshot(source, runDir, mayStore) {
  const dir = join(runDir, 'snapshot');
  mkdirSync(dir, { recursive: true });
  const all = manifest(source);
  copyFiles(source, dir, all.filter(mayStore).map(file => file.path), 0o444);
  // Computed from the copy: the source may change while it is read.
  const files = manifest(dir);
  writeOnce(join(runDir, 'manifest.json'), files);
  return { dir, digest: digestOf(files), refused: [...irregularFiles(source), ...all.filter(file => !mayStore(file)).map(file => file.path)] };
}

// Names what no longer matches the digest in the report.
export const verifySnapshot = (runDir, digest) => [
  ['snapshot', irregularFiles(join(runDir, 'snapshot')).length ? null : manifestDigest(join(runDir, 'snapshot'))],
  ['manifest.json', digestOf(JSON.parse(readFileSync(join(runDir, 'manifest.json'), 'utf8')))],
].filter(([, actual]) => actual !== digest).map(([name]) => name);

// A run that crashed has events and no report. It may have cost money, so it is shown, and its cost is unknown.
function readReport(runDir, id) {
  const [report, log] = ['report.json', 'events.jsonl'].map(name => join(runDir, name));
  if (existsSync(report)) return JSON.parse(readFileSync(report, 'utf8'));
  const [first] = existsSync(log) ? readFileSync(log, 'utf8').split('\n') : [];
  if (!first) return null;
  const { at, task } = JSON.parse(first);
  return { id, started: at, task, maker: '—', oracle: '—', candidate: null, verdict: 'NOT_EARNED', reason: 'UNFINISHED', gates: [], costCents: null };
}
export const readReports = seriesDir => readdirSync(seriesDir, { withFileTypes: true })
  .filter(item => item.isDirectory()).map(item => readReport(join(seriesDir, item.name), item.name)).filter(Boolean)
  .sort((left, right) => left.started < right.started ? -1 : 1);

const PRIVATE = [
  ['home path', /\/(?:Users|home)\/[A-Za-z]/],
  ['e-mail', /[\w.+-]+@(?!users\.noreply\.github\.com)[\w-]+\.[a-z]{2,}/i],
  ['token', /\b(?:sk-ant-[\w-]{16}|gh[pousr]_[A-Za-z0-9]{20}|github_pat_\w{20}|AKIA[A-Z0-9]{12})|-{5}BEGIN [A-Z ]*PRIVATE KEY/],
  ['canary', /canary-[0-9a-f]{24}/],
];
// Gives the kinds of private data in a text. It never repeats the value itself.
export const scanText = (text, holdoutInputs) => [
  ...PRIVATE.filter(([, pattern]) => pattern.test(text)).map(([kind]) => kind),
  ...(holdoutInputs.some(input => text.includes(input) || text.includes(JSON.stringify(input).slice(1, -1))) ? ['holdout'] : []),
];
// The same record without the private cases.
export const hidePrivate = (record, holdoutInputs) => JSON.parse(holdoutInputs
  .reduce((text, input) => text.replaceAll(JSON.stringify(input).slice(1, -1), '<private case>'), JSON.stringify(record)));
