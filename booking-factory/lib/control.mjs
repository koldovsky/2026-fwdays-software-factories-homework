// Kernel. The control digest covers every regular file under pack/ (requirement, cases,
// checker, limits, versions, drill faults) and the engine files that run a candidate and set
// its verdict: lib/check.mjs, lib/control.mjs, lib/isolation.mjs, lib/json-cases.mjs. A human approves
// that digest. After any change to a covered file every check is NOT_EARNED until the next
// approval. Without this code: list those files, LC_ALL=C sort, sha256sum, then sha256sum.
// A second digest, over factory.mjs and all of lib/, has its own approval, which gates.mjs
// asks for before the executor and before a release.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, hostname, tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const KERNEL = Object.freeze(['lib/check.mjs', 'lib/control.mjs', 'lib/isolation.mjs', 'lib/json-cases.mjs']);

// A candidate is a child of the controller, and the permission model does not restrict signals.
// A Node process without a SIGUSR1 listener opens its debugger when it receives that signal,
// and the child could then run code here, where the verdict is set. This listener replaces that
// default. It is in this module because every command loads it, whatever runner a pack uses.
// Drills load copies of this module into one process; one listener is enough.
if (process.listenerCount('SIGUSR1') === 0) process.on('SIGUSR1', () => {});

// How a candidate can be run: the first is the default of a candidate and of a version.
export const ADAPTERS = Object.freeze(['node', 'python']);

export const REASONS = Object.freeze([
  'COUNTEREXAMPLE', 'STRUCTURE_VIOLATION', 'UNSAFE_CONTENT',
  'STOPPED', 'CONTROL_PACKAGE_INVALID',
  'APPROVAL_MISSING', 'APPROVAL_INVALID', 'APPROVAL_STALE',
  'CONFIG_REVIEW_MISSING', 'CONFIG_REVIEW_INVALID', 'CONFIG_REVIEW_STALE',
  'RULE_WITHOUT_CASE', 'CHECK_NOT_RUN', 'LIMIT_WITHOUT_OWNER',
  'CANDIDATE_MISSING', 'CANDIDATE_FAILED', 'TIMEOUT', 'ACCESS_DENIED',
  'ROLE_TOO_POWERFUL', 'CONTEXT_TOO_LARGE', 'CONTEXT_FILE_UNLISTED',
  'EXECUTOR_UNAVAILABLE', 'EXECUTOR_TIMEOUT', 'EXECUTOR_RESULT_INVALID', 'EXECUTOR_FAILED',
  'COST_UNKNOWN', 'BUDGET_EXCEEDED', 'ATTEMPTS_EXHAUSTED', 'ALREADY_ACCEPTED', 'NO_ACCEPTED_CHANGES',
  'OUT_OF_SCOPE_CHANGE', 'NO_CHANGE', 'RECORD_INVALID',
  'REPORT_MISSING', 'REPORT_INVALID', 'NOT_ACCEPTED', 'CANDIDATE_DIGEST_MISMATCH',
  'PERMISSION_MISSING', 'PERMISSION_INVALID', 'RELEASE_DIGEST_MISMATCH', 'RELEASE_INCOMPLETE', 'ALREADY_RELEASED',
  'CLEAN_COPY_FAILED', 'QUALIFICATION_FAILED', 'QUALIFICATION_STALE',
  'PAGE_MISSING', 'PAGE_MISMATCH',
  'REVIEW_CONTEXT_LEAK', 'REVIEW_FAILED', 'REVIEW_INVALID', 'REVIEWER_NOT_QUALIFIED', 'FINDING_NOT_REPRODUCED',
  'REVIEW_FOUND_DEFECT', 'REVIEW_MISSING', 'TRACE_BROKEN',
  'NOTHING_TO_REPAIR', 'REVIEW_NOT_NEEDED',
  'ISOLATION_UNAVAILABLE', 'ISOLATION_BROKEN', 'ADAPTER_NOT_SUPPORTED',
  'INTERNAL_ERROR'
]);

export class Refusal extends Error {
  constructor(reason, detail = '') {
    if (!REASONS.includes(reason)) throw new Error(`unknown reason code: ${reason}`);
    super(detail ? `${reason}: ${detail}` : reason);
    this.reason = reason;
    this.detail = oneLine(detail);
  }
}

export const toRefusal = error => error instanceof Refusal ? error : new Refusal('INTERNAL_ERROR', error?.message ?? String(error));

// Text that may end up in a report or on the console: no local paths, no hidden characters.
const HIDDEN = /(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const LOCAL_PATH = /(?<![\p{L}\p{N}_.-])(?:[A-Za-z]:)?[\\/](?:[^\s\\/'"<>|:*?]+[\\/])+[^\s\\/'"<>|:*?]*/gu;

// The account and machine names, as whole words; a candidate can read and answer them. An
// encoded form of a name cannot be caught. userInfo() throws only for a user without an account
// entry, which then has no account name to hide.
function localNames() {
  const names = [hostname()];
  try { names.push(userInfo().username); } catch { /* no account entry */ }
  return names.filter(name => name.length >= 3)
    .map(name => new RegExp(`(?<![\\p{L}\\p{N}_])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'gu'));
}
const LOCAL_NAMES = localNames();

// Content that must never be kept: hidden or direction-changing characters, text shaped like a
// credential, absolute paths of a machine. The patterns are assembled from parts, so that this
// file does not contain what it looks for.
const UNSEEN = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
const START = '(?<![A-Za-z0-9])';
const CREDENTIALS = [
  ['-----BEGIN ', '[A-Z ]*', 'PRIVATE', ' KEY-----'],
  [START, 'AK', 'IA[0-9A-Z]{16}'],
  [START, 'gh', '[pousr]_[A-Za-z0-9]{30,}'],
  [START, 's', 'k-[A-Za-z0-9_-]{20,}'],
  [START, 'xo', 'x[abprs]-[A-Za-z0-9-]{10,}'],
  [START, 'AI', 'za[0-9A-Za-z_-]{35}'],
  [START, 'ey', 'J[A-Za-z0-9_-]{8,2000}\\.ey', 'J[A-Za-z0-9_-]{8,2000}\\.[A-Za-z0-9_-]{8,2000}'],
  ['[a-z][a-z0-9+.-]{0,30}://', '[^\\s/:@\'"]+:[^\\s/@\'"]+@'],
  ['(?:pass', 'word|pass', 'wd|sec', 'ret|to', 'ken|api[_-]?k', 'ey)[\'"]?\\s*[:=]\\s*[\'"][^\'"\\s]{8,}[\'"]']
].map(parts => new RegExp(parts.join(''), 'gi'));
// Below, after the usual folders: any absolute path, which is a slash that no name or closing
// bracket precedes and no colon and slash (as in an address with a scheme), then either a name of
// two or more characters with a letter and a further name, or a name of one letter and two further
// names. A further name of the first form is not the flags of a regular expression, nor its test,
// exec, source or flags. It also finds an address path such as one of a web route.
const MACHINE_PATHS = new RegExp([
  `(?<![\\p{L}\\p{N}_.~-])/(?:${['home', 'Users', 'root', 'tmp', 'var', 'etc', 'opt', 'mnt', 'projects'].join('|')})/[\\p{L}\\p{N}_.~-]+`,
  `(?<![A-Za-z])[A-Za-z]:[\\\\/]+(?:${['Users', 'Windows', 'Program'].join('|')})`,
  `(?<![\\p{L}\\p{N}_.~)\\]}-])(?<!:/)/(?:(?=[\\p{N}_.~-]{0,100}\\p{L})[\\p{L}\\p{N}_.~-]{2,255}/+` +
    `(?!(?:[dgimsuvy]+(?![\\p{L}\\p{N}_.~/-])|[dgimsuvy]*\\.(?:test|exec|source|flags)(?![\\p{L}\\p{N}_~/-])))[\\p{L}\\p{N}_.~-]` +
    '|\\p{L}/+[\\p{L}\\p{N}_.~-]{1,255}/+[\\p{L}\\p{N}_.~-])',
  '(?<![\\p{L}\\p{N}_])file:/+[\\p{L}\\p{N}_.~-]',
  // Not after a backslash: the pattern of a time holds text such as that of a drive.
  '(?<![A-Za-z\\\\])[A-Za-z]:[\\\\/]+[\\p{L}\\p{N}_.~$-]{1,255}[\\\\/]+[\\p{L}\\p{N}_.~$-]'
].join('|'), 'u');

// The 1-based numbers of the lines that hold such content; the content itself is not returned.
export function findUnsafe(text) {
  const unsafe = line => UNSEEN.test(line) || MACHINE_PATHS.test(line) ||
    [tmpdir(), homedir()].some(folder => folder.length > 1 && line.includes(`${folder}/`)) ||
    CREDENTIALS.some(pattern => line.search(pattern) !== -1);
  return text.replace(/^\uFEFF/, '').split('\n').flatMap((line, index) => unsafe(line) ? [index + 1] : []);
}

// Text of the form of an e-mail address, which the CLI could add by itself.
const EMAIL = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,24}/g;

// The two known folders first, as whole text: they may hold spaces. Then any other path.
export function cleanText(value, max = 500) {
  let text = CREDENTIALS.reduce((found, pattern) => found.replace(pattern, '<credential>'), String(value));
  for (const folder of [tmpdir(), homedir()]) if (folder.length > 1) text = text.replaceAll(folder, '<path>');
  text = text.replace(LOCAL_PATH, '<path>').replaceAll('<path><path>', '<path>');
  text = text.replace(EMAIL, '<email>');
  for (const name of LOCAL_NAMES) text = text.replace(name, '<name>');
  return text.replace(HIDDEN, ' ').slice(0, max);
}

// A detail is printed as one line, so a candidate's text in it cannot pose as another line.
export const oneLine = value => cleanText(value).replaceAll('\n', ' ');

// Width and depth are bounded: a short but deeply nested answer must not become a huge record.
export function cleanValue(value, depth = 0) {
  if (typeof value === 'string') return cleanText(value, 200);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= 8) return '<nested>';
  if (Array.isArray(value)) return value.slice(0, 50).map(item => cleanValue(item, depth + 1));
  return Object.fromEntries(Object.entries(value).slice(0, 50)
    .map(([name, item]) => [cleanText(name, 100), cleanValue(item, depth + 1)]));
}

// Shapes: a function is a test of one value, an object is an exact set of properties.
export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const isText = value => typeof value === 'string' && value.length > 0;
export const isHex = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
export const isTime = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value);
export const isName = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 90 && !/[\p{Cc}\p{Cf}]/u.test(value);
const isCount = value => Number.isInteger(value) && value > 0;
const isAmount = value => Number.isFinite(value) && value > 0;
const isTexts = value => Array.isArray(value) && value.length > 0 && value.every(isText);
export const isRelativePath = value => typeof value === 'string' && /^[A-Za-z0-9._/-]+$/.test(value) &&
  !value.startsWith('/') && !value.split('/').some(part => part === '..' || part === '.');

export function matches(value, shape) {
  if (typeof shape === 'function') return shape(value);
  if (!isObject(value)) return false;
  const names = Object.keys(shape);
  return Object.keys(value).length === names.length &&
    names.every(name => Object.hasOwn(value, name) && matches(value[name], shape[name]));
}

export const readJson = file => JSON.parse(readFileSync(file, 'utf8'));

// flag 'wx' refuses to overwrite; without it the file is replaced in one rename.
export function writeBytes(file, bytes, { flag } = {}) {
  mkdirSync(dirname(file), { recursive: true });
  if (flag) return writeFileSync(file, bytes, { flag });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, bytes, { flag: 'wx' });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export const writeJson = (file, value, options) => writeBytes(file, `${JSON.stringify(value, null, 2)}\n`, options);

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// One digest for a set of files: one "<sha256>  <path>" line per file, sorted by path bytes.
export function treeDigest(files) {
  const names = [...files.keys()].sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)));
  return sha256(names.map(name => `${sha256(files.get(name))}  ${name}\n`).join(''));
}

// Every entry below a folder that is not a folder itself; links are listed, never followed.
export function walk(folder, prefix = '') {
  return readdirSync(join(folder, prefix), { withFileTypes: true }).flatMap(entry => {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? walk(folder, path) : [{ path, regular: entry.isFile() }];
  });
}

export function coveredFiles(root) {
  const files = new Map();
  const add = path => {
    if (!isRelativePath(path) || !lstatSync(join(root, path)).isFile()) throw new Refusal('CONTROL_PACKAGE_INVALID', path);
    files.set(path, readFileSync(join(root, path)));
  };
  let current = 'pack';
  try {
    if (!lstatSync(join(root, current)).isDirectory()) throw new Refusal('CONTROL_PACKAGE_INVALID', current);
    for (const entry of walk(join(root, current))) add(current = `pack/${entry.path}`);
    for (const path of KERNEL) add(current = path);
  } catch (error) {
    throw error instanceof Refusal ? error : new Refusal('CONTROL_PACKAGE_INVALID', current);
  }
  return files;
}

export const controlDigest = root => treeDigest(coveredFiles(root));

export function factoryFiles(root) {
  const files = new Map();
  let current = 'factory.mjs';
  const add = path => {
    current = path;
    if (!isRelativePath(path) || !lstatSync(join(root, path)).isFile()) throw new Refusal('CONFIG_REVIEW_INVALID', path);
    files.set(path, readFileSync(join(root, path)));
  };
  try {
    add('factory.mjs');
    current = 'lib';
    for (const entry of walk(join(root, 'lib'))) add(`lib/${entry.path}`);
  } catch (error) {
    throw error instanceof Refusal ? error : new Refusal('CONFIG_REVIEW_INVALID', current);
  }
  return files;
}

export const factoryDigest = root => treeDigest(factoryFiles(root));

export function assertNotStopped(root) {
  if (existsSync(join(root, 'STOP'))) throw new Refusal('STOPPED', 'the STOP file exists');
}

// The two approvals: the same record over two sets of files.
const APPROVALS = {
  control: {
    file: 'approval.json', digest: 'controlDigest', files: coveredFiles,
    missing: 'APPROVAL_MISSING', invalid: 'APPROVAL_INVALID', stale: 'APPROVAL_STALE'
  },
  factory: {
    file: 'factory-approval.json', digest: 'factoryDigest', files: factoryFiles,
    missing: 'CONFIG_REVIEW_MISSING', invalid: 'CONFIG_REVIEW_INVALID', stale: 'CONFIG_REVIEW_STALE'
  }
};
const approvalShape = digest => ({
  schema: value => value === 1,
  requirement: isText,
  [digest]: isHex,
  files: value => isObject(value) && Object.values(value).every(isHex),
  approvedBy: isName,
  approvedAt: isTime
});

function assertApproved(root, kind, files) {
  const { file, digest, missing, invalid, stale } = APPROVALS[kind];
  const name = `permits/${file}`;
  if (!existsSync(join(root, name))) throw new Refusal(missing, name);
  let approval;
  try { approval = readJson(join(root, name)); } catch { throw new Refusal(invalid, name); }
  if (!matches(approval, approvalShape(digest))) throw new Refusal(invalid, name);
  if (approval[digest] !== treeDigest(files)) {
    const changed = [...new Set([...files.keys(), ...Object.keys(approval.files)])]
      .filter(path => !files.has(path) || approval.files[path] !== sha256(files.get(path)));
    throw new Refusal(stale, `changed: ${changed.sort().join(', ')}`);
  }
  return approval;
}

export const assertFactoryApproved = root => assertApproved(root, 'factory', factoryFiles(root));

// The host process with the permission model, or a container from an image fixed by digest.
const isImage = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._/:-]*@sha256:[0-9a-f]{64}$/.test(value);
const HOST_ISOLATION = { mode: value => value === 'node-permission' };
const CONTAINER_ISOLATION = {
  mode: value => value === 'container',
  // One image for each adapter that runs, the default one always.
  images: value => isObject(value) && isImage(value[ADAPTERS[0]]) &&
    Object.entries(value).every(([name, image]) => ADAPTERS.includes(name) && isImage(image)),
  memoryMb: isCount, pids: isCount, startupMs: isCount
};
// What a candidate of another adapter may change. The default one has `editablePaths`.
const isAdapters = value => isObject(value) && Object.entries(value).every(([name, found]) =>
  ADAPTERS.slice(1).includes(name) && matches(found, { editablePaths: paths => isTexts(paths) && paths.every(isRelativePath) }));

// The efforts the CLI accepts.
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const POLICY = {
  requirement: isText,
  requirementVersion: isCount,
  contentRule: value => typeof value === 'string' && /^[A-Z]\d+$/.test(value),
  editablePaths: value => isTexts(value) && value.every(isRelativePath),
  checkTimeoutMs: isCount,
  maxCandidateBytes: isCount,
  isolation: value => matches(value, HOST_ISOLATION) || matches(value, CONTAINER_ISOLATION),
  executor: {
    maxAttempts: isCount,
    maxUsdPerAttempt: isAmount,
    cliBudgetUsd: isAmount,
    timeoutMs: isCount,
    model: isText,
    tools: isTexts,
    allowedTools: isTexts,
    minimumVersion: value => typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value)
  },
  // The clean-context review: another model, one call for one command.
  review: {
    model: isText,
    effort: value => EFFORTS.includes(value),
    maxCalls: isCount,
    maxUsdPerCall: isAmount,
    cliBudgetUsd: isAmount,
    timeoutMs: isCount,
    maxFindings: isCount
  },
  context: { files: value => isTexts(value) && value.every(isRelativePath), maxBytes: isCount },
  // Both agents read text written by a model, so no other value is true for them.
  roles: { executor: { untrustedInput: value => value === true }, reviewer: { untrustedInput: value => value === true } },
  qualification: { repeats: isCount },
  owners: isObject
};

// Limits that are not numbers; every number of the policy is a limit too.
const OWNED = ['editablePaths', 'isolation.mode', 'executor.tools', 'executor.allowedTools'];

// Every limit names what enforces it and who answers for it. A new limit is caught by the same walk.
function assertOwned({ owners, ...policy }) {
  const limits = [];
  const visit = (value, path) => {
    if (typeof value === 'number' || OWNED.includes(path)) limits.push(path);
    else if (isObject(value)) for (const [name, item] of Object.entries(value)) visit(item, path ? `${path}.${name}` : name);
  };
  visit(policy, '');
  limits.push(...Object.keys(policy.adapters ?? {}).map(name => `adapters.${name}.editablePaths`));
  const missing = limits.filter(path => !(Object.hasOwn(owners, path) && matches(owners[path], { mechanism: isText, owner: isText })));
  if (missing.length) throw new Refusal('LIMIT_WITHOUT_OWNER', missing.join(', '));
}

const VERSION = {
  name: value => typeof value === 'string' && /^[a-z0-9-]+$/.test(value),
  demo: value => typeof value === 'boolean',
  reference: value => typeof value === 'boolean',
  expect: {
    verdict: value => value === 'ACCEPTED' || value === 'REJECTED',
    reason: value => value === null || REASONS.includes(value),
    failedChecks: value => Array.isArray(value) && value.every(isText)
  }
};

// A version of another adapter has a folder of its own and takes no part in the demo.
function isVersion(item) {
  if (!isObject(item)) return false;
  const { adapter, ...rest } = item;
  if (adapter === undefined) return matches(rest, VERSION) || matches(rest, VARIANT);
  return ADAPTERS.slice(1).includes(adapter) && matches(rest, VERSION) && !rest.demo && !rest.reference;
}

// A variant of another version: one text replaced once, so that it needs no files of its own.
const VARIANT = {
  ...VERSION,
  from: isText,
  edit: { path: isRelativePath, find: isText, replace: value => typeof value === 'string' }
};
const versionFolder = name => `pack/versions/${name}/`;

// The files of one version as {path inside the candidate folder: bytes}, taken from hashed bytes.
export function versionFiles(files, { name, from, edit }) {
  const prefix = versionFolder(from ?? name);
  const own = new Map([...files].filter(([path]) => path.startsWith(prefix)).map(([path, bytes]) => [path.slice(prefix.length), bytes]));
  if (edit) {
    const parts = own.get(edit.path)?.toString('utf8').split(edit.find);
    if (parts?.length !== 2) throw new Refusal('CONTROL_PACKAGE_INVALID', `pack/versions.json: the edit of ${name} does not fit`);
    own.set(edit.path, Buffer.from(parts.join(edit.replace)));
  }
  return own;
}

const broken = part => new Refusal('CONTROL_PACKAGE_INVALID', part);

function parsePart(files, path) {
  try { return JSON.parse(files.get(path).toString('utf8')); } catch { throw broken(path); }
}

// The list of prepared versions. Reading it needs no approval: it starts nothing.
export function readVersions(root, files = coveredFiles(root)) {
  const list = parsePart(files, 'pack/versions.json');
  const versions = list?.versions;
  const valid = matches(list, { versions: value => Array.isArray(value) && value.every(isVersion) }) &&
    new Set(versions.map(item => item.name)).size === versions.length &&
    versions.filter(item => item.reference).length === 1 &&
    versions.find(item => item.reference).expect.verdict === 'ACCEPTED' &&
    versions.filter(item => item.demo).map(item => item.expect.verdict).sort().join() === 'ACCEPTED,REJECTED' &&
    // demo and the reference have folders of their own; a variant starts from such a folder.
    versions.every(item => item.from === undefined
      ? [...files.keys()].some(path => path.startsWith(versionFolder(item.name)))
      : !item.demo && !item.reference && versions.some(other => other.name === item.from && other.from === undefined));
  if (!valid) throw broken('pack/versions.json');
  for (const version of versions) versionFiles(files, version);
  return versions;
}

// Reads the pack through the parts the engine relies on. Everything parsed here comes from
// the same bytes that were hashed.
async function loadPack(root, files) {
  const policy = parsePart(files, 'pack/policy.json');
  const { adapters, ...required } = isObject(policy) ? policy : {};
  if (!matches(required, POLICY) || (adapters !== undefined && !isAdapters(adapters)) ||
    policy.executor.cliBudgetUsd > policy.executor.maxUsdPerAttempt ||
    policy.review.cliBudgetUsd > policy.review.maxUsdPerCall) throw broken('pack/policy.json');
  if (policy.review.model === policy.executor.model) throw broken('pack/policy.json: the reviewer must be another model than the executor');

  const base = new Map([...files].filter(([path]) => path.startsWith('pack/target/'))
    .map(([path, bytes]) => [path.slice('pack/target/'.length), bytes]));
  const task = base.get('task.md')?.toString('utf8') ?? '';
  const rules = [...task.matchAll(/^- \*\*([A-Z]\d+)\.\*\*/gm)].map(found => found[1]);
  if (rules.length === 0) throw broken('pack/target/task.md');

  const versions = readVersions(root, files);
  // Such an adapter would be listed as not run on every machine, and never fail.
  if (Object.keys(adapters ?? {}).some(name => !policy.isolation.images?.[name])) {
    throw broken('pack/policy.json: an adapter has no image, so it can never run');
  }
  if (versions.some(version => version.adapter !== undefined && !Object.hasOwn(adapters ?? {}, version.adapter))) {
    throw broken('pack/versions.json: the policy does not name an adapter of a version');
  }
  if (!files.has('pack/checker.mjs')) throw broken('pack/checker.mjs');
  let checker;
  try {
    checker = await import(`${pathToFileURL(join(root, 'pack', 'checker.mjs')).href}?control=${treeDigest(files)}`);
  } catch (error) {
    throw broken(`pack/checker.mjs: ${error.message}`);
  }
  for (const name of ['coverage', 'inspect', 'judge']) {
    if (typeof checker[name] !== 'function') throw broken(`pack/checker.mjs ${name}`);
  }
  return { policy, base, rules, versions, checker };
}

// A pack whose checker reads case files reads and validates them here.
async function coverageOf(pack) {
  try { return await pack.checker.coverage(); } catch (error) { throw broken(`pack/checker.mjs coverage: ${error.message}`); }
}

// Every rule of the requirement needs at least one check. The content scan is the engine's
// own check, reported under policy.contentRule.
async function checkIdsOf(pack) {
  const coverage = await coverageOf(pack);
  if (!isObject(coverage) || !Object.values(coverage).every(ids => Array.isArray(ids) && ids.every(isText))) {
    throw broken('pack/checker.mjs coverage');
  }
  const unknown = Object.keys(coverage).filter(rule => !pack.rules.includes(rule));
  if (unknown.length) throw broken(`pack/checker.mjs coverage: unknown rule ${unknown.join(', ')}`);
  const { contentRule } = pack.policy;
  if (Object.values(coverage).flat().includes(contentRule)) {
    throw broken(`pack/checker.mjs coverage: ${contentRule} is the engine's own check`);
  }
  const uncovered = pack.rules.filter(rule => rule !== contentRule && !coverage[rule]?.length);
  if (uncovered.length) throw new Refusal('RULE_WITHOUT_CASE', uncovered.join(', '));
  return [...new Set([contentRule, ...Object.values(coverage).flat()])];
}

export async function loadControl(root) {
  const files = coveredFiles(root);
  const approval = assertApproved(root, 'control', files);
  const pack = await loadPack(root, files);
  assertOwned(pack.policy);
  return { ...pack, root, files, approval, controlDigest: approval.controlDigest, checkIds: await checkIdsOf(pack) };
}

// The only step that reads an unapproved pack: the human is about to approve these bytes.
export async function writeApproval(root, { by, kind = 'control' }) {
  const { file, digest, invalid, files: filesOf } = APPROVALS[kind];
  if (!isName(by)) throw new Refusal(invalid, 'the approver name must be 1 to 90 printable characters');
  const files = filesOf(root);
  let requirement;
  if (kind === 'control') {
    const pack = await loadPack(root, files);
    // So that cases which no candidate could pass are not approved.
    await coverageOf(pack);
    ({ requirement } = pack.policy);
  } else {
    ({ requirement } = parsePart(coveredFiles(root), 'pack/policy.json'));
  }
  if (!isText(requirement)) throw broken('pack/policy.json');
  const approval = {
    schema: 1,
    requirement,
    [digest]: treeDigest(files),
    files: Object.fromEntries([...files].map(([path, bytes]) => [path, sha256(bytes)]).sort()),
    approvedBy: by,
    approvedAt: new Date().toISOString()
  };
  writeJson(join(root, 'permits', file), approval);
  return approval;
}
