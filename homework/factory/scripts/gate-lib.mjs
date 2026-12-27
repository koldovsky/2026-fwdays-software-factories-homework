// Facts the gate decides on: hashes, records and answers. Used by gate.mjs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { WORKSPACE } from '../hooks/shared.mjs';

export { WORKSPACE };
export const FACTORY = join(WORKSPACE, 'factory');
export const APP = 'alerts-statistic';

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const read = (path) => readFileSync(join(WORKSPACE, path), 'utf8');
export const list = (folder) => (existsSync(join(WORKSPACE, folder)) ? readdirSync(join(WORKSPACE, folder)) : []);
export const git = (...args) => execFileSync('git', args, { cwd: WORKSPACE, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

// Writes under a temporary name first, so that nobody reads a half-written file.
export function writeJson(path, value) {
  const file = join(WORKSPACE, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

export function story(id) {
  const path = `factory/stories/${id}.md`;
  if (!existsSync(join(WORKSPACE, path))) throw new Error(`there is no story file ${path}`);
  const text = read(path);
  return { id, path, text, sha256: sha256(readFileSync(join(WORKSPACE, path))), criteria: [...new Set(text.match(new RegExp(`${id}-AC\\d+`, 'g')) ?? [])] };
}

// The hash from the last approval line for the story, or null.
export function approvedHash(id) {
  const path = 'factory/stories/approvals.md';
  if (!existsSync(join(WORKSPACE, path))) return null;
  const rows = [...read(path).matchAll(/^\|[^|]*\|\s*(US-\d+)\s*\|\s*([0-9a-f]{64})\s*\|/gm)].filter((m) => m[1] === id);
  return rows.at(-1)?.[2] ?? null;
}

// The change as described in rules/review-handoff.md. The base commit is HEAD: each story is one commit.
export function change() {
  const parts = git('diff', '--name-status', '--no-renames', '--relative', '-z', 'HEAD', '--', APP).split('\0').filter(Boolean);
  const files = [];
  for (let i = 0; i < parts.length; i += 2) files.push({ path: parts[i + 1], status: { A: 'added', D: 'deleted' }[parts[i]] ?? 'modified' });
  for (const path of git('ls-files', '--others', '--exclude-standard', '-z', '--', APP).split('\0').filter(Boolean)) files.push({ path, status: 'added' });
  for (const f of files) {
    if (!existsSync(join(WORKSPACE, f.path))) f.status = 'deleted';
    f.sha256 = f.status === 'deleted' ? null : sha256(readFileSync(join(WORKSPACE, f.path)));
  }
  const line = (f) => `${f.sha256 ?? 'deleted'} ${f.path}\n`;
  const byPath = (a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path));
  files.sort(byPath);
  return { sha256: sha256(files.map(line).join('')), baseCommit: git('rev-parse', 'HEAD').trim(), files };
}

export const short = (hash) => hash.slice(0, 12);

export function requests(id) {
  return list('factory/handoff/requests')
    .map((name) => /^(US-\d+)_r(\d+)_[0-9a-f]{12}\.json$/.exec(name))
    .filter((m) => m?.[1] === id)
    .map((m) => ({ id: m[0].slice(0, -5), round: Number(m[2]) }))
    .sort((a, b) => a.round - b.round);
}

// Returns null while there is no answer. An invalid answer has a list of problems.
export function answer(requestId) {
  const path = `factory/handoff/answers/${requestId}.json`;
  if (!existsSync(join(WORKSPACE, path))) return null;
  const request = JSON.parse(read(`factory/handoff/requests/${requestId}.json`));
  let a;
  try {
    a = JSON.parse(read(path));
  } catch (error) {
    return { problems: [`it is not valid JSON (${error.message})`] };
  }
  const problems = [];
  const need = (ok, text) => ok || problems.push(text);
  need(a?.schemaVersion === 1, 'schemaVersion is not 1');
  need(a?.requestId === requestId, 'requestId does not match the file name');
  need(a?.storySha256 === request.story.sha256, 'storySha256 differs from the request');
  need(a?.changeSha256 === request.change.sha256, 'changeSha256 differs from the request');
  need(['PASS', 'FAIL'].includes(a?.verdict), 'verdict is not PASS or FAIL');
  need(typeof a?.reviewer === 'string' && a.reviewer, 'reviewer is missing');
  need(a?.model === null || typeof a?.model === 'string', 'model is missing');
  need(!Number.isNaN(Date.parse(a?.answeredAt)), 'answeredAt is not a date');
  need(Array.isArray(a?.comments), 'comments is not a list');
  for (const c of Array.isArray(a?.comments) ? a.comments : [])
    need(c?.id && c.problem && c.reproduce && 'file' in c && 'line' in c, `comment ${c?.id ?? '?'} is incomplete`);
  need(a?.verdict !== 'FAIL' || a.comments?.length, 'a FAIL needs at least one comment');
  return { ...a, problems };
}
