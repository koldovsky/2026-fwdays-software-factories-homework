// Shared set-up of the tests. Every test works in a throw-away copy of the factory inside the
// system temporary folder; approvals, permissions and releases are never written here. The
// executor is always the stand-in CLI, so no test can reach a model.
import { spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkCandidate } from '../lib/check.mjs';
import { controlDigest, coveredFiles, sha256, writeApproval } from '../lib/control.mjs';
import { runSeries } from '../lib/executor.mjs';
import { writePage } from '../lib/page.mjs';
import { qualify } from '../lib/qualify.mjs';
import { allowRelease } from '../lib/release.mjs';

export const REAL_ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');

const folders = [];
after(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }); });

export function tempDir(prefix = 'factory-test-') {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), prefix));
  folders.push(folder);
  return folder;
}

export const read = path => readFileSync(path, 'utf8');
export const json = path => JSON.parse(read(path));
export function put(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}
export const putJson = (path, value) => put(path, `${JSON.stringify(value, null, 2)}\n`);
export function changeJson(path, change) {
  const value = json(path);
  change(value);
  putJson(path, value);
}
// Replaces a text that must occur exactly once, so that a fault can never silently change nothing.
export function replaceOnce(path, find, value) {
  const parts = read(path).split(find);
  if (parts.length !== 2) throw new Error(`${path}: expected exactly one "${find}", found ${parts.length - 1}`);
  put(path, parts.join(value));
}

export const version = name => read(join(REAL_ROOT, 'pack', 'versions', name, 'booking.mjs'));
export const FIXED = version('fixed');
export const DEFECTIVE = version('defective');
export const STUB = read(join(REAL_ROOT, 'pack', 'target', 'booking.mjs'));
export const publicCases = () => json(join(REAL_ROOT, 'pack', 'target', 'public-cases.json')).cases;
export const holdoutCases = () => json(join(REAL_ROOT, 'pack', 'holdout-cases.json')).cases;

export const approve = (root, kind = 'control') => writeApproval(root, { by: 'test', kind });

// Approves a pack that `approve` itself would refuse, so that the check meets the broken part.
export function forgeApproval(root) {
  const files = coveredFiles(root);
  putJson(join(root, 'permits', 'approval.json'), {
    schema: 1, requirement: 'forged', controlDigest: controlDigest(root),
    files: Object.fromEntries([...files].map(([path, bytes]) => [path, sha256(bytes)])),
    approvedBy: 'test', approvedAt: new Date().toISOString()
  });
}

export function bareCopy() {
  const root = tempDir();
  for (const part of ['factory.mjs', 'lib', 'pack']) cpSync(join(REAL_ROOT, part), join(root, part), { recursive: true });
  return root;
}

// level: 'bare' no approval, 'approved' control only, 'ready' both approvals and a qualification.
const bases = new Map();
async function base(level) {
  if (!bases.has(level)) {
    bases.set(level, (async () => {
      const root = bareCopy();
      if (level !== 'bare') await approve(root);
      if (level === 'ready') {
        await approve(root, 'factory');
        const record = await qualify(root);
        if (!record.passed) throw new Error('the unchanged factory did not qualify');
      }
      return root;
    })());
  }
  return bases.get(level);
}

export async function copyFactory(level = 'approved') {
  const source = await base(level);
  const root = tempDir();
  cpSync(source, root, { recursive: true });
  return root;
}

// `allow` needs a page that shows what the records give, so the human's two steps: `page`, `allow`.
export async function allowPaged(root, permission) {
  await writePage(root);
  return allowRelease(root, permission);
}

// After a deliberate change of the copy: approve it anew and qualify it.
export async function renew(root) {
  await approve(root);
  await approve(root, 'factory');
  return qualify(root);
}

let candidates = 0;
export function candidate(root, files) {
  const folder = join(root, 'candidates', `c${candidates += 1}`);
  const list = typeof files === 'string' ? { 'booking.mjs': files } : files;
  mkdirSync(folder, { recursive: true });
  for (const [name, content] of Object.entries(list)) put(join(folder, name), content);
  return folder;
}
export const check = (root, files, role = 'external') => checkCandidate({ root, source: candidate(root, files), role });

export const cliResult = (more = {}) => JSON.stringify({
  type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.1, num_turns: 3,
  session_id: 'stand-in-session-id', result: 'done, all tests pass', permission_denials: [],
  modelUsage: { 'stand-in': {} }, ...more
});
// One launch of the stand-in: `code` becomes booking.mjs; null writes nothing.
export const launchOf = (code, more = {}, entry = {}) =>
  ({ files: code === null ? {} : { 'booking.mjs': code }, stdout: cliResult(more), ...entry });

export function standIn(root, { launches = [], loggedIn = true, version: cliVersion = '2.1.257' } = {}) {
  const planFile = join(tempDir('factory-plan-'), 'plan.json');
  putJson(planFile, { version: cliVersion, loggedIn, launches });
  const command = [process.execPath, join(root, 'lib', 'stand-in-cli.mjs'), planFile];
  const log = () => existsSync(`${planFile}.log`)
    ? read(`${planFile}.log`).split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
  return { command, log, planFile };
}

export async function series(root, launches, options = {}) {
  const cli = standIn(root, { launches, ...options });
  const result = await runSeries({ root, command: cli.command });
  return { ...result, log: cli.log() };
}

export const ledger = root => existsSync(join(root, 'proof', 'executor'))
  ? readdirSync(join(root, 'proof', 'executor')).filter(name => name.endsWith('.json')).sort() : [];

// The command line of a copy. PATH holds nothing, so no installed CLI can ever be started.
export function cli(root, args, options = {}) {
  const env = { ...process.env, PATH: tempDir('factory-path-') };
  delete env.NODE_TEST_CONTEXT;
  const child = spawnSync(process.execPath, [join(root, 'factory.mjs'), ...args],
    { encoding: 'utf8', env, cwd: tempDir('factory-cwd-'), timeout: 120000, ...options });
  return { code: child.status, out: child.stdout, err: child.stderr };
}
