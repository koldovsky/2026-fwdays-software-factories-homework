// Counts failed attempts. Shared by attempts.mjs (which counts) and attempt-limit.mjs (which stops the roles).
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { WORKSPACE } from './shared.mjs';

export const LIMIT = 5;
export const FACTORY = join(WORKSPACE, 'factory');
const FOLDER = join(FACTORY, 'logs', 'attempts');
const FILE = join(FOLDER, 'state.json');

// counts: failures by test or check. A test that has run before is always listed, even at 0.
// settledReviews: FAIL answers that no longer count because the human reset them.
export function load() {
  if (!existsSync(FILE)) return { counts: {}, settledReviews: [] };
  const state = JSON.parse(readFileSync(FILE, 'utf8'));
  if (typeof state?.counts !== 'object' || !Array.isArray(state.settledReviews)) throw new Error('the attempt state is damaged');
  return state;
}

export function save(state) {
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(`${FILE}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(`${FILE}.tmp`, FILE);
}

// External FAIL answers that still count, by story. Files that break the format are left to the handoff rules.
export function openReviewFails(state) {
  const folder = join(FACTORY, 'handoff', 'answers');
  const fails = {};
  if (!existsSync(folder)) return fails;
  for (const file of readdirSync(folder)) {
    const [, id, story] = /^((US-\d+)_r\d+_[0-9a-f]{12})\.json$/.exec(file) ?? [];
    if (!id || state.settledReviews.includes(id)) continue;
    let answer;
    try {
      answer = JSON.parse(readFileSync(join(folder, file), 'utf8'));
    } catch {
      continue;
    }
    if (answer?.verdict === 'FAIL' && answer.requestId === id) (fails[story] ??= []).push(id);
  }
  return fails;
}

export function reached(state) {
  const tasks = Object.entries(state.counts).filter(([, n]) => n >= LIMIT).map(([task, n]) => ({ task, failures: n }));
  for (const [story, ids] of Object.entries(openReviewFails(state)))
    if (ids.length >= LIMIT) tasks.push({ task: `${story} external review`, failures: ids.length });
  return tasks;
}
