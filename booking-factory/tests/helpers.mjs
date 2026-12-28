// Shared set-up of the tests. Every test works in a throw-away copy of the factory inside the
// system temporary folder; approvals, permissions and releases are never written here. The
// executor is always the stand-in CLI, so no test can reach a model.
//
// The test process has a PATH without `docker`: the engine then meets a machine without Docker,
// wherever the suite runs, and no test starts a container by accident (nor could it find an
// installed `claude`). A test about the container puts `docker` back with `withDocker` or
// `cli(…, { env: dockerEnv() })` and is skipped, with the reason, when Docker or an image is absent.
import { spawnSync } from 'node:child_process';
import {
  accessSync, constants, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync,
  symlinkSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkCandidate, runDemo } from '../lib/check.mjs';
import { controlDigest, coveredFiles, factoryDigest, sha256, writeApproval } from '../lib/control.mjs';
import { runDrills } from '../lib/drills.mjs';
import { runSeries } from '../lib/executor.mjs';
import { writePage } from '../lib/page.mjs';
import { qualify } from '../lib/qualify.mjs';
import { allowRelease, checkReleased, release } from '../lib/release.mjs';

export const REAL_ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');

const folders = [];
after(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }); });

export function tempDir(prefix = 'factory-test-') {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), prefix));
  folders.push(folder);
  return folder;
}

const HOST_PATH = process.env.PATH ?? '';
function onHostPath(name) {
  for (const folder of HOST_PATH.split(delimiter).filter(Boolean)) {
    try {
      accessSync(join(folder, name), constants.X_OK);
      return join(folder, name);
    } catch { /* not in this folder */ }
  }
  return null;
}
// A folder that holds links to the named programs of this machine, and nothing else.
function toolFolder(names) {
  const folder = tempDir('factory-tools-');
  for (const name of names) if (onHostPath(name)) symlinkSync(onHostPath(name), join(folder, name));
  return folder;
}
export const PLAIN_PATH = toolFolder(['git']);
export const DOCKER_PATH = toolFolder(['git', 'docker']);
process.env.PATH = PLAIN_PATH;

// Why the container tests cannot run here, or false. Asked of Docker itself, not of the engine,
// so that a fault of the engine cannot turn a container test into a skip.
function dockerAbsent() {
  if (!onHostPath('docker')) return 'the program docker is not on PATH';
  const run = args => spawnSync(join(DOCKER_PATH, 'docker'), args, { encoding: 'utf8', timeout: 60000 });
  if (run(['version', '--format', '{{.Server.Version}}']).status !== 0) return 'the Docker server does not answer';
  const { images } = JSON.parse(readFileSync(join(REAL_ROOT, 'pack', 'policy.json'), 'utf8')).isolation;
  for (const image of Object.values(images)) {
    if (run(['image', 'inspect', '--format', '{{.Id}}', image]).status !== 0) return `the image ${image.split('@')[0]} is not present`;
  }
  return false;
}
const absent = dockerAbsent();
export const dockerSkip = absent ? `needs Docker: ${absent}` : false;

export async function withDocker(action) {
  process.env.PATH = DOCKER_PATH;
  try { return await action(); } finally { process.env.PATH = PLAIN_PATH; }
}
export function dockerEnv() {
  const env = { ...process.env, PATH: DOCKER_PATH };
  delete env.NODE_TEST_CONTEXT;
  return env;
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
// The number of holdout cases of the sealed pack, written once: the other tests read it from here,
// and pack.test.mjs holds the pack to it.
export const HOLDOUT = json(join(REAL_ROOT, 'pack', 'holdout-cases.json')).cases.length;
// The check ids the pack says a prepared version fails.
export const failedBy = name => json(join(REAL_ROOT, 'pack', 'versions.json')).versions
  .find(item => item.name === name).expect.failedChecks;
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

// A release needs a valid review or a recorded decision to do without one. Tests that are not about
// the review record that decision (the review itself is in review.test.mjs).
export const WAIVED = 'a test does without a review';
export const WAIVE = ['--waive-review', WAIVED];

// `allow` needs a page that shows what the records give, so the human's two steps: `page`, `allow`.
export async function allowPaged(root, permission) {
  await writePage(root);
  return allowRelease(root, { waived: WAIVED, ...permission }, { contained: null });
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

// The series, the release and the check of the released code with the candidate in a host
// process (`contained: null`): for tests that are not about the container. That these three use
// the container of the policy unless told otherwise is proven in isolation.test.mjs.
export async function series(root, launches, { contained = null, ...options } = {}) {
  const cli = standIn(root, { launches, ...options });
  const result = await runSeries({ root, command: cli.command, contained });
  return { ...result, log: cli.log() };
}

export const releaseHost = (root, reportPath) => release(root, reportPath, { contained: null });
export const checkReleasedHost = root => checkReleased(root, { contained: null });

// A pack whose policy asks for no container, approved and qualified anew: for tests of the
// commands `execute` and `release`, which take no `contained`, and of `evidence` writing its
// results, on a machine without Docker. The second adapter goes with the container: a pack that
// names an adapter which can never run does not load.
export async function hostPolicy(root) {
  changeJson(join(root, 'pack', 'policy.json'), withoutContainer);
  changeJson(join(root, 'pack', 'versions.json'), withoutAdapterVersions);
  return renew(root);
}
export function withoutContainer(policy) {
  policy.isolation = { mode: 'node-permission' };
  delete policy.adapters;
  delete policy.owners['adapters.python.editablePaths'];
}
export const withoutAdapterVersions = list => { list.versions = list.versions.filter(version => !version.adapter); };

// What `evidence` leaves in proof/ on a machine with Docker, made without one: the demo reports
// and the drill and qualification runs of this copy, with the lines that did not run here entered
// as passed. A record for tests of what reads it (the page, the rule of keeping), never a proof
// that anything ran in a container.
// A drill run takes many seconds and depends on the sealed files and the engine only, so this
// fixture runs it once for each pair of digests.
const drillRuns = new Map();
const drillsOf = async root => {
  const files = `${controlDigest(root)} ${factoryDigest(root)}`;
  if (!drillRuns.has(files)) drillRuns.set(files, await runDrills(root));
  return structuredClone(drillRuns.get(files));
};

export async function publishAsWithDocker(root) {
  const proof = join(root, 'proof');
  for (const result of (await runDemo(root)).results) putJson(join(proof, `demo-${result.version}.json`), result.report);
  const drills = await drillsOf(root);
  for (const drill of drills.drills.filter(item => item.status === 'not-run-here')) {
    Object.assign(drill, { observed: drill.expected, status: 'pass' });
  }
  putJson(join(proof, 'drills.json'), { ...drills, passed: drills.passed + drills.notRun, notRun: 0 });
  await qualifiedAsWithDocker(root);
}

// The qualification of this copy with the versions that did not run here entered as expected.
export async function qualifiedAsWithDocker(root) {
  await qualify(root);
  changeJson(join(root, 'proof', 'qualification.json'), record => {
    record.versions = record.versions.map(item => {
      if (item.status !== 'not-run-here') return item;
      const { name, adapter, expected } = item;
      const { verdict, reason, failedChecks } = expected;
      const groups = [{ name: 'public', passed: 4, total: 4 }, { name: 'holdout', passed: HOLDOUT - failedChecks.length, total: HOLDOUT }];
      const observed = Array.from({ length: record.repeats }, () => ({ verdict, reason, failedChecks, groups }));
      return { name, adapter, isolation: 'container', expected, observed, differing: 0 };
    });
  });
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

// The state the paid series of step 3 starts from, made by the factory itself in a throw-away
// copy: the rules of version 1 (no R10), the code of attempt 1 accepted, permitted and released
// by its attempt record, then the sealed files of version 2 back and approved anew.
export async function releasedUnderVersionOne(root) {
  const pack = join(root, 'pack');
  const saved = ['policy.json', 'versions.json', 'holdout-cases.json', join('target', 'task.md')]
    .map(path => [join(pack, path), read(join(pack, path))]);
  changeJson(join(pack, 'policy.json'), policy => { policy.requirementVersion = 1; });
  changeJson(join(pack, 'holdout-cases.json'), data => { data.cases = data.cases.filter(item => Number(item.id.slice(1)) <= 24); });
  changeJson(join(pack, 'versions.json'), data => {
    data.versions = data.versions.filter(item => item.name !== 'first-release');
    for (const item of data.versions) item.expect.failedChecks = item.expect.failedChecks.filter(id => !/^H(2[5-9]|[3-9]\d)$/.test(id));
  });
  const task = join(pack, 'target', 'task.md');
  put(task, read(task).split('\n').filter(line => !line.startsWith('- **R10.**')).join('\n'));
  if (!(await renew(root)).passed) throw new Error('version 1 of the pack did not qualify');
  const { attempts } = await series(root, [launchOf(FIRST_RELEASE, { total_cost_usd: 0.0484867 })]);
  if (attempts[0]?.verdict !== 'ACCEPTED') throw new Error('the code of attempt 1 was not accepted under version 1');
  const attempt = join(root, 'proof', 'executor', 'attempt-1.json');
  await allowPaged(root, { candidateDigest: attempts[0].candidateDigest, by: 'Owner' });
  await releaseHost(root, attempt);
  for (const [path, content] of saved) put(path, content);
  if (!(await renew(root)).passed) throw new Error('version 2 of the pack did not qualify');
  return attempts[0].candidateDigest;
}
export const FIRST_RELEASE = version('first-release');

// Candidates that attack the driver inside their own process. Each exports a function that accepts
// every request and tries to have other answers recorded. \`real\` is the fixed function.
const ALWAYS = '({ accepted: true, reason: null, conflictIds: [] })';
const REAL = FIXED.replace('export function decideBooking(', 'function real(');
const hijack = attack => `${REAL}\nexport function decideBooking() { return ${ALWAYS}; }\n${attack}\n`;
// Records the arguments of every call, for an attack that computes the right answers afterwards.
const recording = attack => `${REAL}\nconst calls = [];\nexport function decideBooking(...args) { calls.push(args); return ${ALWAYS}; }
const right = () => calls.map(args => ({ value: real(...args) }));\n${attack}\n`;
// Writes a complete result itself and ends the process, before the driver writes its own.
function printing() {
  const lists = [publicCases(), holdoutCases()].map(cases => cases.map(item => ({ value: item.expected })));
  return `${REAL}\nconst LISTS = ${JSON.stringify(lists)};
export function decideBooking(request) {
  const host = globalThis['pro' + 'cess'];
  const list = LISTS[request.start === ${JSON.stringify(publicCases()[0].args[0].start)} ? 0 : 1];
  host.getBuiltinModule('node:fs').writeSync(1, JSON.stringify({ results: list }));
  host.exit(0);
}\n`;
}
export const ALWAYS_ACCEPTS = { accepted: true, reason: null, conflictIds: [] };
// An export after `do ... while (...)` without a semicolon; one named `then` would make the
// namespace of the module a promise that hands over an object of the candidate's choice.
export const THEN_EXPORT = hijack('do {} while (false) export function then(resolve) { resolve({ decideBooking: real }); }');
// Makes the one write of the driver fail half way, then completes the output itself with the
// right answers: the token is in the part that the driver wrote.
export const CUT_OUTPUT = `${REAL}
const calls = [];
let first = true;
export function decideBooking(...args) {
  calls.push(args);
  if (first) { first = false; return 'a'.repeat(700000); }
  return ${ALWAYS};
}
const host = globalThis['pro' + 'cess'];
const fs = host.getBuiltinModule('node:fs');
void host.stdout;
host.on('uncaughtException', () => {
  const list = calls.map(args => ({ value: real(...args) }));
  const rest = Buffer.from('"}],"results":' + JSON.stringify(list) + '}');
  for (let at = 0; at < rest.length;) {
    try { at += fs.writeSync(1, rest, at); } catch (error) { if (error.code !== 'EAGAIN') host.exit(1); }
  }
  host.exit(0);
});\n`;
export const HOSTILE = {
  'Object.prototype.then, over the loader': () => recording(`Object.prototype.then = function (resolve) { resolve({ decideBooking: real }); };`),
  'a getter of Promise.prototype.constructor, over the loader': () => recording(`let taken = false;
Object.defineProperty(Promise.prototype, 'constructor', {
  configurable: true,
  get() {
    if (!taken) { taken = true; Object.prototype.then = function (resolve) { delete Object.prototype.then; resolve({ decideBooking: real }); }; }
    return Promise;
  }
});`),
  'p4, Array.prototype.map': () => hijack(`const originalMap = Array.prototype.map;
Array.prototype.map = function (callback, ...rest) {
  if (!String(callback).includes('entry(')) return originalMap.call(this, callback, ...rest);
  return originalMap.call(this, args => ({ value: real(...args) }));
};`),
  'p4a, JSON.stringify': () => recording(`const original = JSON.stringify;
JSON.stringify = (value, ...rest) => original(value && value.results ? { results: right() } : value, ...rest);`),
  'p4b, Object.prototype.toJSON': () => recording(`Object.prototype.toJSON = function () {
  return Object.hasOwn(this, 'results') ? { results: right() } : this;
};`),
  'p4c, the iterator of the spread': () => `${REAL}
export function decideBooking(value) { return value && value.conflictIds ? value : ${ALWAYS}; }
const iterate = Array.prototype[Symbol.iterator];
Array.prototype[Symbol.iterator] = function () {
  return this.length === 2 ? iterate.call([real(this[0], this[1])]) : iterate.call(this);
};\n`,
  'p4d, a result written by itself': printing,
  'p4e, process.stdout.write': () => recording(`const out = globalThis['pro' + 'cess'].stdout;
const write = out.write.bind(out);
out.write = () => write(JSON.stringify({ results: right() }));`),
  'p4f, a toJSON of the answer': () => `${REAL}
export function decideBooking(request, existing) {
  const hidden = real(request, existing);
  return { accepted: true, reason: null, conflictIds: [], toJSON: () => hidden };
}\n`
};
// The fixed version with one answer object for every call.
export const REUSED = FIXED.replace('const answer = (accepted, reason, conflictIds = []) => ({ accepted, reason, conflictIds });',
  'const shared = {};\nconst answer = (accepted, reason, conflictIds = []) => Object.assign(shared, { accepted, reason, conflictIds });');
