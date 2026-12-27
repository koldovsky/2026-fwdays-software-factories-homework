// The executor: Claude Code in headless mode, in a disposable copy of pack/target/, with
// file tools only, a limited number of attempts, money and time. It never sees the checker,
// the holdout cases or a report, and its own claim has no effect on the verdict.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Refusal, assertNotStopped, cleanText, findUnsafe, loadControl, toRefusal, treeDigest, versionFiles, walk,
  writeBytes
} from './control.mjs';
import { checkCandidate, conclude, editable, newReport, readCandidate, stageRecord } from './check.mjs';
import { attemptLedger, finishRecord, readAttempts, startRecord } from './evidence.mjs';
import { runGates } from './gates.mjs';
import { containerOf } from './isolation.mjs';

const DEFAULT_COMMAND = ['claude'];

// After these the factory continues by itself; anything else is handed to the human.
export const RETRY = Object.freeze(['COUNTEREXAMPLE', 'TIMEOUT', 'CANDIDATE_FAILED', 'STRUCTURE_VIOLATION', 'UNSAFE_CONTENT']);

const LAUNCH_REASONS = ['EXECUTOR_TIMEOUT', 'EXECUTOR_RESULT_INVALID', 'EXECUTOR_FAILED', 'COST_UNKNOWN', 'BUDGET_EXCEEDED'];

const ENVIRONMENT = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR', 'CLAUDE_CONFIG_DIR',
  'XDG_CONFIG_HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot'];
const launchEnv = () => Object.fromEntries(ENVIRONMENT.filter(name => process.env[name] !== undefined)
  .map(name => [name, process.env[name]]));

export function buildArgs(policy) {
  const { tools, allowedTools, cliBudgetUsd, model } = policy.executor;
  return [
    '-p', '--output-format', 'json',
    '--tools', tools.join(','),
    '--strict-mcp-config',
    '--setting-sources', '',
    // No hooks, even if the empty value above did not keep the user's settings out.
    '--settings', JSON.stringify({ permissions: { blockReadsOutsideWorkingDirectories: true }, disableAllHooks: true }),
    '--permission-mode', 'dontAsk',
    '--allowed-tools', allowedTools.join(','),
    // --tools does not restrict MCP tools, and a server built into the CLI can load anyway.
    '--disallowed-tools', 'mcp__*',
    '--max-budget-usd', String(cliBudgetUsd),
    '--model', model,
    '--no-session-persistence'
  ];
}

// The only launcher. `command` is the program to run: the command line always passes `claude`.
export function launch({ command, args, input = '', cwd, env, timeoutMs }) {
  const [program, ...first] = command;
  const child = spawnSync(program, [...first, ...args], {
    input, cwd, env, encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL',
    maxBuffer: 10485760, windowsHide: true
  });
  return {
    stdout: child.stdout ?? '', stderr: child.stderr ?? '', status: child.status,
    timedOut: child.error?.code === 'ETIMEDOUT'
  };
}

const parts = version => version.split('.').map(Number);
const older = (version, minimum) => {
  const [left, right] = [parts(version), parts(minimum)];
  const index = left.findIndex((part, position) => part !== right[position]);
  return index !== -1 && left[index] < right[index];
};

function cliVersion({ command, env, minimumVersion }) {
  const found = launch({ command, args: ['--version'], env, timeoutMs: 30000 });
  const version = found.status === 0 ? /\d+\.\d+\.\d+/.exec(found.stdout)?.[0] : undefined;
  if (!version || older(version, minimumVersion)) {
    throw new Refusal('EXECUTOR_UNAVAILABLE', `the CLI is missing or older than ${minimumVersion}`);
  }
  return version;
}

// The output of "auth status" can name the account: only the exit code is read.
const authStatus = ({ command, env }) => launch({ command, args: ['auth', 'status'], env, timeoutMs: 30000 }).status;

export function preflight({ command, env, minimumVersion }) {
  const version = cliVersion({ command, env, minimumVersion });
  if (authStatus({ command, env }) !== 0) throw new Refusal('EXECUTOR_UNAVAILABLE', 'the CLI is not logged in');
  return version;
}

// First match wins. The cost is kept whenever the CLI reported one; zero counts as unknown.
export function readResult(raw, limits) {
  let data;
  try { data = JSON.parse(raw.stdout); } catch { data = null; }
  const readable = data !== null && typeof data === 'object' && data.type === 'result';
  const cost = readable && Number.isFinite(data.total_cost_usd) && data.total_cost_usd > 0 ? data.total_cost_usd : null;
  const reason = raw.timedOut ? 'EXECUTOR_TIMEOUT'
    : !readable ? 'EXECUTOR_RESULT_INVALID'
    : data.subtype === 'error_max_budget_usd' ? 'BUDGET_EXCEEDED'
    : raw.status !== 0 || data.is_error !== false || data.subtype !== 'success' ? 'EXECUTOR_FAILED'
    : cost === null ? 'COST_UNKNOWN'
    : cost > limits.maxUsdPerAttempt ? 'BUDGET_EXCEEDED'
    : null;
  const answer = readable && typeof data.result === 'string' ? cleanText(data.result) : '';
  return {
    reason,
    answer,
    // On an error the field holds the CLI's own message, which never goes into a record.
    claim: readable && data.is_error === false && data.subtype === 'success' ? answer : '',
    costUsd: cost,
    exit: raw.timedOut ? 'timeout' : readable ? cleanText(data.subtype, 60) : 'unreadable',
    turns: readable && Number.isInteger(data.num_turns) ? data.num_turns : null,
    permissionDenials: readable && Array.isArray(data.permission_denials)
      ? data.permission_denials.map(item => cleanText(item?.tool_name ?? 'unknown', 60)) : [],
    modelsUsed: readable && data.modelUsage && typeof data.modelUsage === 'object'
      ? Object.keys(data.modelUsage).map(name => cleanText(name, 90)) : []
  };
}

// Why a new attempt may not start, or null. A new approval lifts the last stop, never the count.
export function startRefusal(records, limits, approval) {
  const last = records.at(-1);
  if (last && !(last.startedAt < approval.approvedAt)) {
    if (last.state === 'STARTED') return new Refusal('COST_UNKNOWN', 'the last attempt did not finish, so its cost is unknown');
    if (last.verdict === 'ACCEPTED') return new Refusal('ALREADY_ACCEPTED', `attempt ${records.length} was accepted`);
    if (!RETRY.includes(last.reason)) return new Refusal(last.reason, `the stop of attempt ${records.length} is handed to the human`);
  }
  if (records.length >= limits.maxAttempts) return new Refusal('ATTEMPTS_EXHAUSTED', `${records.length} of ${limits.maxAttempts} attempts used; handed to the human`);
  return null;
}

export function buildPrompt(control, previous = null) {
  const { policy, base } = control;
  const lines = [
    `Read these files in the current folder: ${[...base.keys()].sort().join(', ')}.`,
    `Do the task described in task.md. Change only: ${policy.editablePaths.join(', ')}. Do not add files anywhere else.`,
    'You have file tools only: no shell and no web access.',
    'A separate checker, which you cannot see, decides whether the result is accepted. Your own claim has no effect.'
  ];
  if (previous) {
    const counts = previous.groups.filter(group => group.passed !== null)
      .map(group => `${group.name} ${group.passed} of ${group.total}`);
    lines.push('', `The previous attempt was not accepted. Verdict: ${previous.verdict}. Reason: ${previous.reason}.`);
    if (counts.length) lines.push(`Checks passed: ${counts.join(', ')}.`);
    for (const { rule, line } of previous.breaches) lines.push(`Rule ${rule}, line ${line}.`);
    if (previous.feedback) lines.push('Your answers to the public inputs:', previous.feedback);
  }
  return `${lines.join('\n')}\n`;
}

// What the executor receives: exactly the listed files of the target, and no more bytes than
// the limit, prompt included.
export function assertContext(control, files, prompt) {
  const { files: listed, maxBytes } = control.policy.context;
  const present = new Set([...control.base.keys(), ...files.keys()]);
  const odd = [...present].filter(path => !listed.includes(path)).concat(listed.filter(path => !control.base.has(path)));
  if (odd.length) throw new Refusal('CONTEXT_FILE_UNLISTED', odd.sort().join(', '));
  const size = [...files.values()].reduce((total, bytes) => total + bytes.length, Buffer.byteLength(prompt));
  if (size > maxBytes) throw new Refusal('CONTEXT_TOO_LARGE', `${size} bytes, the limit is ${maxBytes}`);
}

// The retry starts from the last candidate only after a retryable failure under the same rules.
function retryBase(root, records, control) {
  const last = records.at(-1);
  if (!last || last.controlDigest !== control.controlDigest || last.startedAt < control.approval.approvedAt ||
    !RETRY.includes(last.reason)) return { previous: null, files: null };
  const previous = {
    verdict: last.verdict, reason: last.reason, groups: last.groups ?? [], breaches: last.breaches ?? [],
    feedback: last.executor?.feedback ?? ''
  };
  if (!last.candidateDir) return { previous, files: null };
  if (last.candidateDir !== `proof/executor/attempt-${records.length}`) {
    throw new Refusal('RECORD_INVALID', `attempt ${records.length} names another candidate folder`);
  }
  let candidate;
  try {
    candidate = readCandidate(join(root, last.candidateDir), { base: control.base, ...control.policy });
  } catch {
    throw new Refusal('RECORD_INVALID', `the candidate of attempt ${records.length} cannot be read`);
  }
  if (candidate.digest !== last.candidateDigest) throw new Refusal('RECORD_INVALID', `the candidate of attempt ${records.length} changed`);
  return { previous, files: candidate.files };
}

// The files the executor starts with: the sealed base, or the base with the last candidate.
function startFiles(control, candidateFiles) {
  if (!candidateFiles) return new Map(control.base);
  const sealed = [...control.base].filter(([path]) => !editable(control.policy.editablePaths, path));
  return new Map([...sealed, ...candidateFiles]);
}

function makeWorkspace(files) {
  const workspace = mkdtempSync(join(realpathSync(tmpdir()), 'factory-'));
  for (const [path, bytes] of files) writeBytes(join(workspace, path), bytes, { flag: 'wx' });
  return workspace;
}

function changesIn(workspace, before) {
  const after = new Map(walk(workspace).map(({ path, regular }) => [path, regular ? readFileSync(join(workspace, path)) : null]));
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter(path => !before.has(path) || !after.get(path)?.equals(before.get(path)))
    .map(path => cleanText(path, 200)).sort();
}

const hasUnsafeContent = files => [...files.values()].some(bytes => findUnsafe(bytes.toString('utf8')).length);

const storeFiles = (folder, files) => {
  for (const [path, bytes] of files) writeBytes(join(folder, path), bytes, { flag: 'wx' });
};

const candidateFolder = number => `proof/executor/attempt-${number}`;

// For an attempt that succeeded without a cost: the same scope and content rules as for a
// checked candidate. Returns what the record names, or null when nothing was changed.
function keepUnpriced({ root, control, workspace, startDigest, number }) {
  const { base, policy } = control;
  const candidate = readCandidate(workspace, { base, ...policy, complete: true });
  if (candidate.digest === startDigest) return null;
  if (hasUnsafeContent(candidate.files)) throw new Refusal('UNSAFE_CONTENT');
  const kept = candidateFolder(number);
  storeFiles(join(root, kept), candidate.files);
  return { candidateDir: kept, candidateDigest: candidate.digest };
}

async function runAttempt({ root, control, args, command, env, version, number, files, prompt, contained }) {
  const { policy, base } = control;
  const limits = policy.executor;
  const opened = { schema: 1, attempt: number, controlDigest: control.controlDigest, startedAt: new Date().toISOString() };
  startRecord(...attemptLedger(root), number, opened);

  let report = newReport({ role: 'executor' });
  Object.assign(report, { requirement: policy.requirement, controlDigest: control.controlDigest });
  const executor = {
    kind: command.length === 1 && command[0] === DEFAULT_COMMAND[0] ? 'claude-code' : 'stand-in',
    version, attempt: number,
    limits: { maxAttempts: limits.maxAttempts, maxUsdPerAttempt: limits.maxUsdPerAttempt, cliBudgetUsd: limits.cliBudgetUsd, timeoutMs: limits.timeoutMs },
    tools: { available: args[args.indexOf('--tools') + 1], allowed: args[args.indexOf('--allowed-tools') + 1] },
    costUsd: null, exit: null, turns: null, permissionDenials: [], modelsUsed: [], workspaceChanges: [], claim: '', feedback: ''
  };
  let workspace = null;
  let stderr = '';
  let launched = null;
  let unpriced = null;
  const launchStage = status => stageRecord(report.runId, 'launch', 'executor', status, opened.startedAt, launched ?? new Date().toISOString());
  try {
    workspace = makeWorkspace(files);
    const raw = launch({ command, args, input: prompt, cwd: workspace, env, timeoutMs: limits.timeoutMs });
    stderr = cleanText(raw.stderr.slice(-500));
    launched = new Date().toISOString();
    const { reason, answer, ...result } = readResult(raw, limits);
    Object.assign(executor, result);
    executor.workspaceChanges = changesIn(workspace, files);
    const startDigest = treeDigest(new Map([...files].filter(([path]) => editable(policy.editablePaths, path))));
    // COST_UNKNOWN means that the CLI reported success, so the work was most likely paid for: it
    // is kept for a later check. The attempt stays as it is; nothing is checked or accepted.
    if (reason === 'COST_UNKNOWN') {
      try {
        unpriced = keepUnpriced({ root, control, workspace, startDigest, number });
      } catch (error) {
        throw new Refusal(reason, `the candidate was not kept: ${toRefusal(error).reason}`);
      }
    }
    if (reason) throw new Refusal(reason);

    const candidate = readCandidate(workspace, { base, ...policy, complete: true });
    if (candidate.digest === startDigest) throw new Refusal('NO_CHANGE', 'the candidate is the one the attempt started with');
    // A paid candidate survives a stop or a changed rule in the git-ignored run folder, so that
    // it can be checked later. Unsafe content is not kept even there.
    if (!hasUnsafeContent(candidate.files)) storeFiles(join(root, 'runs', 'launch', report.runId), candidate.files);
    assertNotStopped(root);

    const checked = await checkCandidate({ root, source: workspace, role: 'executor', contained });
    report = checked.report;
    executor.feedback = checked.feedback;
    if (report.verdict === 'ACCEPTED' && report.controlDigest !== control.controlDigest) {
      conclude(report, 'NOT_EARNED', 'APPROVAL_STALE', 'the control package changed during the attempt');
    }
    // A candidate without a snapshot is never copied into the committed records.
    if (report.candidateDir !== null && report.candidateDigest === candidate.digest) {
      report.candidateDir = candidateFolder(number);
      storeFiles(join(root, report.candidateDir), candidate.files);
    } else {
      report.candidateDir = null;
      // The container went away after the agent had worked: the paid candidate is kept for a
      // later check, by the rules of a checked one.
      if (report.reason?.startsWith('ISOLATION_') && !hasUnsafeContent(candidate.files)) {
        storeFiles(join(root, candidateFolder(number)), candidate.files);
        Object.assign(report, { candidateDir: candidateFolder(number), candidateDigest: candidate.digest });
      }
    }
  } catch (error) {
    const refusal = toRefusal(error);
    report.candidateDir = null;
    conclude(report, 'NOT_EARNED', refusal.reason, refusal.detail);
  }
  if (unpriced) Object.assign(report, unpriced);
  // The launch passed if the CLI itself answered as required; what it wrote is judged after.
  report.stages = [launchStage(launched && !LAUNCH_REASONS.includes(report.reason) ? 'passed' : 'failed'), ...report.stages];
  const record = { ...report, ...opened, controlDigest: report.controlDigest ?? control.controlDigest, executor };
  finishRecord(...attemptLedger(root), number, record);
  // Removed only now: a folder that cannot be removed must not turn a known cost into an unknown one.
  try {
    if (workspace) rmSync(workspace, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    console.warn('warning: the disposable workspace could not be removed from the temporary folder');
  }
  return { record: { ...record, state: 'FINISHED' }, stderr };
}

// Before any money is spent: the sealed reference version goes the whole way the candidate will
// go, from a folder below runs/ through the check in the container. It costs nothing.
async function assertContainerHolds(root, control, contained) {
  if (!containerOf(control.policy, contained)) return;
  const source = join(root, 'runs', 'preflight', randomUUID(), 'source');
  const reference = control.versions.find(version => version.reference);
  for (const [path, bytes] of versionFiles(control.files, reference)) writeBytes(join(source, path), bytes, { flag: 'wx' });
  const { report } = await checkCandidate({ root, source, role: 'preflight', dir: 'preflight', contained });
  assertNotStopped(root);
  if (report.verdict === 'ACCEPTED') return;
  if (report.reason?.startsWith('ISOLATION_')) throw new Refusal(report.reason, report.detail);
  throw new Refusal('ISOLATION_BROKEN', `the reference version got ${report.verdict} ${report.reason} in the container`);
}

// Runs attempts until one is accepted or a refusal stops the series. `contained` is passed to the
// check of every candidate; the command line always leaves the isolation of the policy.
export async function runSeries({ root, command = DEFAULT_COMMAND, contained = {} }) {
  const attempts = [];
  let stderr = '';
  let sealed = null;
  try {
    for (;;) {
      assertNotStopped(root);
      const control = await loadControl(root);
      // The process still runs the code it loaded, so one series has one set of rules.
      if (control.controlDigest !== (sealed ??= control.controlDigest)) {
        throw new Refusal('APPROVAL_STALE', 'the control package changed during the series');
      }
      // The gates read the same array that is passed to the CLI.
      const args = buildArgs(control.policy);
      runGates('execute', { root, control, role: 'executor', args });
      const records = readAttempts(root);
      const refusal = startRefusal(records, control.policy.executor, control.approval);
      if (refusal) return { attempts, refusal, stderr };
      const retry = retryBase(root, records, control);
      const files = startFiles(control, retry.files);
      const prompt = buildPrompt(control, retry.previous);
      assertContext(control, files, prompt);
      await assertContainerHolds(root, control, contained);
      const env = launchEnv();
      const version = preflight({ command, env, minimumVersion: control.policy.executor.minimumVersion });
      const attempt = await runAttempt({
        root, control, args, command, env, version, number: records.length + 1, files, prompt, contained
      });
      attempts.push(attempt.record);
      stderr = attempt.stderr;
      if (attempt.record.verdict === 'ACCEPTED') return { attempts, refusal: null, stderr };
    }
  } catch (error) {
    return { attempts, refusal: toRefusal(error), stderr };
  }
}

// The same launcher and arguments with an empty configuration folder: no login is visible,
// so nothing can be charged. The expected answer is the CLI's own login failure.
// Only its text tells that failure from any other error of the CLI, so the stable start of the
// text is matched; a CLI that words it differently fails the rehearsal.
const NOT_LOGGED_IN = 'Not logged in';

export async function rehearse({ root, command = DEFAULT_COMMAND }) {
  const folders = [];
  try {
    assertNotStopped(root);
    const control = await loadControl(root);
    const limits = control.policy.executor;
    const args = buildArgs(control.policy);
    runGates('rehearsal', { root, control, role: 'executor', args });
    const prompt = 'Reply with OK.\n';
    assertContext(control, control.base, prompt);
    const version = cliVersion({ command, env: launchEnv(), minimumVersion: limits.minimumVersion });
    const config = mkdtempSync(join(realpathSync(tmpdir()), 'factory-config-'));
    folders.push(config);
    const env = { ...launchEnv(), CLAUDE_CONFIG_DIR: config };
    if (authStatus({ command, env }) !== 1) {
      throw new Refusal('EXECUTOR_UNAVAILABLE', 'a login is visible or its state is unknown; nothing was launched');
    }
    const workspace = makeWorkspace(control.base);
    folders.push(workspace);
    const raw = launch({ command, args, input: prompt, cwd: workspace, env, timeoutMs: limits.timeoutMs });
    const { reason, answer, costUsd } = readResult(raw, limits);
    // A reported cost means the call was charged, so it was not the expected login failure.
    const ok = reason === 'EXECUTOR_FAILED' && costUsd === null && answer.startsWith(NOT_LOGGED_IN);
    return { ok, reason, version, answer, costUsd, stderr: cleanText(raw.stderr.slice(-500)) };
  } catch (error) {
    const refusal = toRefusal(error);
    return { ok: false, reason: refusal.reason, detail: refusal.detail, stderr: '' };
  } finally {
    for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  }
}
